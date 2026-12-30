import { combineAnnotationAndMarkerHolds, markerTransitionHoldsForState } from '@/utils/markerTransitions';
import { animatedMarkerFramesUrl } from './animatedMarkerFrames';
import { assertExportCanvasUsable, assertRecordingCanvasResolution } from './exportCanvasResolution';
import { prepareBuildingFrame } from '@/components/map/buildingFrameReadiness';
import { calculateCurrentLiveStats } from '@/components/stats/liveStats';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { useI18n } from '@/i18n/useI18n';
import { useAppStore } from '@/store/useAppStore';
import { ACTION_CLIP_SELECTOR, drawActionClip, getActionClipLayout, getActionClipTime, getMapResolution, seekActionClip } from '@/utils/actionClip';
import type { StatId } from '@/types';
import { getActivityIconBackingUrl, getActivityIconOption, isSvgActivityIcon } from '@/utils/activityIcons';
import { interpolateTrackPoint } from '@/utils/gpx/interpolateTrackPoint';
import {
  buildJourneyDistanceProfile,
  getJourneyPointAtDistance,
  getJourneyPointAtProgress,
  getSegmentAtDistance,
  getSegmentAtProgress,
  type JourneyPoint,
} from '@/utils/journeyUtils';
import { mapGlobalRef } from '@/utils/mapRef';
import { waitForAerialTerrainPlan } from '@/utils/aerialTerrainPlan';
import { locationChapterIntroCameraRef, locationChapterIntroStagesRef } from '@/utils/locationChapterCamera';
import {
  deduplicateCameraPoses,
  getDeterministicIntroStartPose,
  getReplayWarmupPose,
  sampleCameraTransition,
} from '@/utils/replayCameraWarmupPlan';
import {
  getOpeningPreloadProgresses,
  resolveReplayCameraMode,
  type ReplayCameraPose,
} from '@/utils/replayCameraPlan';
import { usePreparedCinematicCameraKeyframes } from '@/hooks/useCinematicCameraKeyframes';
import { getStatAvailability, isStatAvailable } from '@/utils/statAvailability';
import {
  formatDistance,
  formatElevation,
  formatPace,
  formatSpeedFromKmh,
  formatStatsDuration,
} from '@/utils/units';
import { estimateFileSize, estimateVideoDuration } from '@/utils/videoExport';
import { resolveSharedRouteMoments } from '@/utils/sharedRouteMoments';
import { getIntroDuration } from '@/utils/locationChapterCamera';
import { OUTRO_DELAY, OUTRO_DURATION } from '@/components/playback/PlaybackProvider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { now as maplibreNow, restoreNow, setNow } from 'maplibre-gl';
import { drawExportFrame } from './drawExportFrame';
import { drawPicturePopup } from './drawPicturePopup';
import { MP4_MIME_TYPES } from './exportConfig';
import { getDeterministicHoldFrames, getDeterministicPhaseFrames } from './exportFrameTimeline';
import { createExportMapClock } from './exportMapClock';
import { waitForSettledFrame } from './exportMapSettle';
import { assertMapContextAvailable } from './mapContextReadiness';
import { getOverlayRefreshIntervalMs } from './exportOverlay';
import { detectDeviceCapabilities } from '@/utils/deviceCapabilities';
import { isExportProfilingEnabled, markExportProfileStage } from './exportProfiler';
import { isWebCodecsMp4Supported, type Mp4CanvasEncoder } from './mp4CanvasEncoder';
import { currentStudioTileDetail } from './studioTileDetailPreference';
import { applyStudioMapPresentation } from './studioMapPresentation';
import { BASEMAP_PRESENTATIONS } from '@/components/map/mapStyle';
import {
  CLOUD_MAX_RAISED_LEVELS,
  CLOUD_STUDIO_TILE_BUDGET,
  isFastReplayFlyover,
  planStudioTileZoom,
  STUDIO_TILE_BUDGET,
  type StudioTileZoomPlan,
  type TileZoomCalculator,
} from './studioTileDetail';
import { isHeadlessRenderMode } from '@/utils/headlessRenderBridge';
import type { CoveringTilesOptions } from 'maplibre-gl';
import type { StudioDeliveryJob, StudioDeliveryRequest } from './studioDelivery';
import { useExportOverlayCapture } from './useExportOverlayCapture';

const EXPORT_TILE_PRELOAD_TIMEOUT_MS = 6000;
/** Route poses sampled to plan a Studio export's imagery level. */
const STUDIO_TILE_PLAN_SAMPLES = 48;
const EXPORT_TILE_POSE_TIMEOUT_MS = 350;
const EXPORT_OPENING_WINDOW_MS = 20000;
const EXPORT_OPENING_SAMPLE_COUNT = 8;
// A studio frame stops waiting after this long so one unreachable tile cannot
// strand a 1800-frame export. Measured worst-case settle on satellite + terrain
// at 4K was 1.27s, so this leaves an order of magnitude of headroom.
const STUDIO_FRAME_SETTLE_TIMEOUT_MS = 10_000;
// Opening/closing flyovers change pose quickly, so waiting for every distant
// tile on every frame is expensive and brings little visible benefit.
const TRANSITION_SETTLE_TIMEOUT_MS = 120;
const TRANSITION_SETTLE_INTERVAL_FRAMES = 8;

export type StudioDeliveryStatus = 'idle' | 'registering' | 'uploading' | 'emailing' | 'sent' | 'failed';

// During picture/video holds the popup overlay was re-captured
// with html2canvas on every single frame (90+ page clones per 3s photo).
// Re-capture every N frames instead (default 6 = 5x per second at 30fps),
// tune with ?holdOverlayEvery=<frames>; 1 restores the old behaviour.
function getHoldOverlayEvery(): number {
  const value = Number(new URLSearchParams(window.location.search).get('holdOverlayEvery'));
  if (Number.isFinite(value) && value >= 1) return Math.round(value);
  return detectDeviceCapabilities().tier === 'low' ? 12 : 6;
}

export interface UseVideoExportRecorderOptions {
  studioDelivery?: StudioDeliveryRequest;
  coverImageUrl?: string | null;
}

export function useVideoExportRecorderCore(options: UseVideoExportRecorderOptions = {}) {
  const { t, language } = useI18n();
  const { studioDelivery, coverImageUrl } = options;
  const videoExportSettings = useAppStore((state) => state.videoExportSettings);
  const configuredStats = useAppStore((state) => state.settings.visibleStats);
  const showElevationProfile = useAppStore((state) => state.settings.showElevationProfile);
  const dynamicElevationProfile = useAppStore((state) => state.settings.dynamicElevationProfile);
  const elevationProfilePerRoute = useAppStore((state) => state.settings.elevationProfilePerRoute);
  const mapStyle = useAppStore((state) => state.settings.mapStyle);
  const show3DTerrain = useAppStore((state) => state.settings.show3DTerrain);
  const tracks = useAppStore((state) => state.tracks);
  const visibleStats = useMemo(() => {
    const availability = getStatAvailability(tracks);
    return configuredStats.filter((id) => isStatAvailable(id, availability));
  }, [configuredStats, tracks]);
  const pictures = useAppStore((state) => state.pictures);
  const videos = useAppStore((state) => state.videos);
  const journeySegments = useAppStore((state) => state.journeySegments);
  const textAnnotations = useAppStore((state) => state.textAnnotations);
  const annotationHoldDuration = useAppStore((state) => state.settings.annotationHoldDuration);
  const locationChapters = useAppStore((state) => state.settings.locationChapters);
  const trailStyle = useAppStore((state) => state.settings.trailStyle);
  const cameraSettings = useAppStore((state) => state.cameraSettings);
  const playback = useAppStore((state) => state.playback);
  const animationPhase = useAppStore((state) => state.animationPhase);
  const isExporting = useAppStore((state) => state.isExporting);
  const exportProgress = useAppStore((state) => state.exportProgress);
  const exportStage = useAppStore((state) => state.exportStage);
  const setIsExporting = useAppStore((state) => state.setIsExporting);
  const setIsDeterministicExport = useAppStore((state) => state.setIsDeterministicExport);
  const setExportProgress = useAppStore((state) => state.setExportProgress);
  const setExportStage = useAppStore((state) => state.setExportStage);
  const resetPlayback = useAppStore((state) => state.resetPlayback);
  const setSpeed = useAppStore((state) => state.setSpeed);
  const play = useAppStore((state) => state.play);
  const setCinematicPlayed = useAppStore((state) => state.setCinematicPlayed);
  const {
    activeTrack,
    cameraPathCoordinates,
    computedJourney,
    elevationData,
    segmentTimings,
    totalDistance,
  } = useComputedJourney();
  const cinematicKeyframes = usePreparedCinematicCameraKeyframes(cameraPathCoordinates);
  const replayCameraMode = resolveReplayCameraMode(cameraSettings.mode, cinematicKeyframes.filter((frame) => frame.scope !== 'local').length);
  const journeyDistanceProfile = useMemo(
    () => computedJourney ? buildJourneyDistanceProfile(computedJourney.coordinates) : null,
    [computedJourney],
  );

  const [exportedBlob, setExportedBlob] = useState<Blob | null>(null);
  const [studioDeliveryStatus, setStudioDeliveryStatus] = useState<StudioDeliveryStatus>('idle');
  const [studioDeliveryError, setStudioDeliveryError] = useState<string | null>(null);

  const studioSupported = useMemo(() => isWebCodecsMp4Supported(), []);
  const mp4Supported = useMemo(
    () => studioSupported || MP4_MIME_TYPES.some((mimeType) => MediaRecorder.isTypeSupported(mimeType)),
    [studioSupported]
  );
  const actualFormat = videoExportSettings.format === 'mp4' && !mp4Supported ? 'webm' : videoExportSettings.format;
  const annotations = resolveSharedRouteMoments(textAnnotations, journeySegments, tracks, playback.routeTimingMode);
  const estimatedDurationMs = estimateVideoDuration({ routeDuration: playback.totalDuration, annotations: combineAnnotationAndMarkerHolds(annotations, markerTransitionHoldsForState(useAppStore.getState())), annotationHoldDuration: annotationHoldDuration ?? 5000,
    introDuration: getIntroDuration(locationChapters, cameraSettings), outroDuration: OUTRO_DELAY + OUTRO_DURATION,
    includeCover: videoExportSettings.includeCover ?? false, pictures, videos });
  const estimatedSize = estimateFileSize(estimatedDurationMs, videoExportSettings);
  const includeStats = visibleStats.length > 0;
  const includeElevation = showElevationProfile;
  const overlayRefreshIntervalMs = useMemo(() => getOverlayRefreshIntervalMs(videoExportSettings.fps), [videoExportSettings.fps]);
  const getStatsValues = useCallback((progress: number): Partial<Record<StatId, string>> => {
    const state = useAppStore.getState();
    const routeTimingMode = computedJourney?.segmentTimings.some((segment) => segment.type === 'transport') ? 'recorded' : state.playback.routeTimingMode;
    let journeyPosition: JourneyPoint | null = null;
    if (computedJourney) {
      journeyPosition = routeTimingMode === 'uniform' && journeyDistanceProfile
        ? getJourneyPointAtDistance(
            journeyDistanceProfile,
            journeyDistanceProfile.totalDistance * progress,
          )
        : getJourneyPointAtProgress(progress, computedJourney.coordinates, segmentTimings);
    } else if (activeTrack) {
      const trackPosition = interpolateTrackPoint(activeTrack, activeTrack.totalDistance * progress);
      if (trackPosition) {
        journeyPosition = {
          ...trackPosition,
          segmentIndex: 0,
          segmentType: 'track',
          trackId: activeTrack.id,
        };
      }
    }
    if (!journeyPosition) return {};
    const currentStats = calculateCurrentLiveStats({
      activeTrack,
      computedJourney,
      currentPosition: journeyPosition,
      playbackProgress: progress,
      restartPerTrack: state.settings.journeyStatsMode === 'per-track',
      segmentTimings,
      totalDistance,
      tracks: state.tracks,
      videoDurationSeconds: state.playback.totalDuration / 1000,
    });
    const isInTransport = journeyPosition.segmentType === 'transport';
    const values: Partial<Record<StatId, string>> = {};

    visibleStats.forEach((id) => {
      switch (id) {
        case 'duration':
          values[id] = formatStatsDuration(currentStats.duration, { day: t('stats.dayShort'), week: t('stats.weekShort') });
          break;
        case 'movingDuration':
          values[id] = formatStatsDuration(currentStats.movingDuration, { day: t('stats.dayShort'), week: t('stats.weekShort') });
          break;
        case 'distance':
          values[id] = formatDistance(currentStats.distance, state.settings.unitSystem);
          break;
        case 'pace':
          values[id] = isInTransport
            ? '--'
            : formatPace(
                state.settings.paceMode === 'per-km'
                  ? currentStats.rollingSpeed
                  : currentStats.averageSpeed,
                state.settings.unitSystem,
              );
          break;
        case 'elevation':
          // Same rule as StatsOverlay: the running climb holds across a ferry.
          values[id] = isInTransport && state.settings.journeyStatsMode === 'per-track'
            ? '--'
            : formatElevation(currentStats.elevationGain, state.settings.unitSystem);
          break;
        case 'speed':
          values[id] = formatSpeedFromKmh(currentStats.currentSpeed, state.settings.unitSystem);
          break;
        case 'altitude':
          values[id] = currentStats.altitude !== null
            ? formatElevation(currentStats.altitude, state.settings.unitSystem)
            : '--';
          break;
        case 'heartRate':
          if (currentStats.heartRate) {
            values[id] = `${Math.round(currentStats.heartRate)} ${t('stats.bpm')}`;
          }
          break;
      }
    });

    return values;
  }, [activeTrack, computedJourney, journeyDistanceProfile, segmentTimings, t, totalDistance, visibleStats]);
  const getTrackLabel = useCallback((progress: number): { color: string; text: string } | null => {
    const state = useAppStore.getState();
    if (!state.settings.trailStyle.showTrackLabels) return null;

    if (!computedJourney) {
      return activeTrack
        ? {
            color: state.settings.trailStyle.trailColor,
            text: activeTrack.name,
          }
        : null;
    }

    const currentSegment = state.playback.routeTimingMode === 'uniform' && !segmentTimings.some((segment) => segment.type === 'transport') && journeyDistanceProfile
      ? getSegmentAtDistance(
          journeyDistanceProfile,
          journeyDistanceProfile.totalDistance * progress,
          segmentTimings,
        )
      : getSegmentAtProgress(progress, segmentTimings);
    const trackId = currentSegment?.segment.type === 'track'
      ? currentSegment.segment.trackId
      : undefined;
    const track = trackId ? state.tracks.find((candidate) => candidate.id === trackId) : null;
    return track
      ? {
          color: track.color || state.settings.trailStyle.trailColor,
          text: track.name,
        }
      : null;
  }, [activeTrack, computedJourney, journeyDistanceProfile, segmentTimings]);
  const {
    cachedOverlayRef,
    cachedPopupOverlayRef,
    drawElevationProgress,
    drawStatsValues,
    drawVideoFrame,
    loadHtml2Canvas,
    overlayBusyRef,
    overlayFramesSinceRefreshRef,
    overlayLastUpdateRef,
    resetOverlayCapture,
    updateOverlayAsync,
  } = useExportOverlayCapture({
    dynamicElevation: showElevationProfile && (dynamicElevationProfile || elevationProfilePerRoute),
    elevationData,
    getStatsValues,
    includeElevation,
    includeStats,
  });

  const actionClip = useAppStore((state) => state.actionClip);
  // The map keeps its own drawing code: with a clip it simply gets a smaller frame.
  const mapSettings = useMemo(() => ({
    ...videoExportSettings, resolution: getMapResolution(videoExportSettings.resolution, actionClip),
  }), [actionClip, videoExportSettings]);
  const actionClipHeldMsRef = useRef(0);

  const recordingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordingContextRef = useRef<CanvasRenderingContext2D | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStartTimeRef = useRef(0);
  const coverImageRef = useRef<HTMLImageElement | null>(null);
  const coverFrameStartTimeRef = useRef<number | null>(null);
  const isRecordingRef = useRef(false);
  const recordingCancelledRef = useRef(false);
  const mp4EncoderRef = useRef<Mp4CanvasEncoder | null>(null);
  const useWebCodecsRef = useRef(false);
  const setUseWebCodecs = useCallback((enabled: boolean) => {
    useWebCodecsRef.current = enabled;
  }, []);
  const frameRequestRef = useRef<number | null>(null);
  const frameCleanupRef = useRef<(() => void) | null>(null);
  const cachedLogoRef = useRef<HTMLImageElement | null>(null);
  const svgMarkerImageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const pendingSvgMarkerLoadsRef = useRef<Set<string>>(new Set());
  // Studio quality is decided once when the export starts. Reading the store
  // mid-export would let a settings change swap the frame pacing halfway
  // through a recording.
  const studioQualityRef = useRef(false);
  const studioMapClockRef = useRef(createExportMapClock({
    now: maplibreNow,
    restoreNow,
    setNow,
  }));
  const studioStatsRef = useRef({ frames: 0, timedOutFrames: 0, waitedMs: 0 });
  const studioMapPresentationRestoreRef = useRef<(() => void) | null>(null);
  const studioTileZoomPlanRef = useRef<StudioTileZoomPlan | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const hiddenSinceRef = useRef<number | null>(null);
  const hiddenMsRef = useRef(0);
  const studioDeliveryJobRef = useRef<StudioDeliveryJob | null>(null);

  const preloadSvgMarkerIcon = useCallback((url: string) => {
    if (!url || svgMarkerImageCacheRef.current.has(url) || pendingSvgMarkerLoadsRef.current.has(url)) {
      return;
    }

    pendingSvgMarkerLoadsRef.current.add(url);
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => {
      svgMarkerImageCacheRef.current.set(url, image);
      pendingSvgMarkerLoadsRef.current.delete(url);
    };
    image.onerror = () => {
      pendingSvgMarkerLoadsRef.current.delete(url);
    };
    image.src = url;
  }, []);

  useEffect(() => {
    const iconValues = new Set<string>([trailStyle.currentIcon]);
    tracks.forEach((track) => iconValues.add(track.activityIcon));

    iconValues.forEach((iconValue) => {
      if (!isSvgActivityIcon(iconValue) && !['animated', 'upload'].includes(getActivityIconOption(iconValue)?.kind ?? '')) return;
      const svgIconUrl = getActivityIconOption(iconValue)?.content;
      if (svgIconUrl) {
        preloadSvgMarkerIcon(svgIconUrl);
        const backingUrl = getActivityIconBackingUrl(iconValue);
        if (backingUrl) preloadSvgMarkerIcon(backingUrl);
      }
    });
  }, [preloadSvgMarkerIcon, tracks, trailStyle.currentIcon]);

  const prepareAnimatedMarkerFrames = useCallback(async () => {
    const state = useAppStore.getState();
    const values = [state.settings.trailStyle.currentIcon, ...state.tracks.map(track => track.activityIcon), ...state.comparisonTracks.map(track => track.track.activityIcon)];
    const urls = [...new Set(values.map(animatedMarkerFramesUrl).filter((url): url is string => !!url))];
    await Promise.all(urls.map(async (url) => {
      if (svgMarkerImageCacheRef.current.has(url)) return;
      const image = new Image();
      image.src = url;
      await image.decode();
      svgMarkerImageCacheRef.current.set(url, image);
    }));
  }, []);

  const loadCoverImage = useCallback(async () => {
    if (!videoExportSettings.includeCover) return;
    if (!coverImageUrl) throw new Error(t('export.videoCoverMissing'));
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(t('export.videoCoverLoadFailed')));
      image.src = coverImageUrl;
    });
    coverImageRef.current = image;
  }, [coverImageUrl, t, videoExportSettings.includeCover]);

  const drawVideoCoverFrame = useCallback(() => {
    const canvas = recordingCanvasRef.current;
    const context = recordingContextRef.current;
    const image = coverImageRef.current;
    if (!canvas || !context || !image) return false;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return true;
  }, []);

  const captureFrame = useCallback((timestampMs?: number) => {
    if (recordingCanvasRef.current) {
      assertRecordingCanvasResolution(recordingCanvasRef.current, videoExportSettings.resolution);
      assertRecordingCanvasResolution(recordingCanvasRef.current, useAppStore.getState().videoExportSettings.resolution);
    }
    const coverStartedAt = coverFrameStartTimeRef.current;
    if (
      videoExportSettings.includeCover
      && coverStartedAt !== null
      && performance.now() - coverStartedAt < 1000
      && drawVideoCoverFrame()
    ) return;
    if (mapGlobalRef.current) {
      assertExportCanvasUsable(mapGlobalRef.current, mapSettings.resolution);
    }
    const profileStartedAt = isExportProfilingEnabled() ? performance.now() : 0;
    const context = recordingContextRef.current;
    const split = actionClip && context ? getActionClipLayout(videoExportSettings.resolution, actionClip.share) : null;
    if (split && context) {
      drawActionClip(context, document.querySelector<HTMLVideoElement>(ACTION_CLIP_SELECTOR), split.clip);
      context.save();
      context.beginPath();
      context.rect(split.map.x, split.map.y, split.map.width, split.map.height);
      context.clip();
      context.translate(split.map.x, split.map.y);
    }
    try { drawExportFrame({
      recordingCanvasRef,
      recordingContextRef,
      videoExportSettings: mapSettings,
      cachedOverlayRef,
      cachedPopupOverlayRef,
      drawPicturePopup,
      drawVideoFrame,
      drawStatsValues,
      drawElevationProgress,
      svgMarkerImageCacheRef,
      preloadSvgMarkerIcon,
      markerTimeMs: timestampMs ?? Math.max(0, performance.now() - recordingStartTimeRef.current),
      getTrackLabel,
      cachedLogoRef,
      overlayLastUpdateRef,
      overlayBusyRef,
      overlayFramesSinceRefreshRef,
      overlayRefreshIntervalMs,
      updateOverlayAsync,
      t,
    }); } finally { if (split) context?.restore(); }
    if (profileStartedAt > 0) {
      markExportProfileStage('frameComposite', performance.now() - profileStartedAt);
    }
  }, [actionClip, cachedOverlayRef, cachedPopupOverlayRef, drawElevationProgress, drawStatsValues, drawVideoCoverFrame, drawVideoFrame, getTrackLabel, overlayBusyRef, overlayFramesSinceRefreshRef, overlayLastUpdateRef, overlayRefreshIntervalMs, preloadSvgMarkerIcon, t, updateOverlayAsync, mapSettings, videoExportSettings]);

  /** Shows the clip frame for an encoded timestamp. The clip rests while a photo or video holds the replay. */
  const prepareActionClip = useCallback(async (timestampMs: number) => {
    if (!actionClip) return;
    const video = document.querySelector<HTMLVideoElement>(ACTION_CLIP_SELECTOR);
    if (!video) throw new Error(t('export.clipUnsupported'));
    const elapsedMs = timestampMs - (videoExportSettings.includeCover ? 1000 : 0) - actionClipHeldMsRef.current;
    try {
      await seekActionClip(video, getActionClipTime(elapsedMs / 1000, actionClip.durationSeconds), 0.5 / videoExportSettings.fps);
    } catch (error) {
      console.warn('Clip frame failed during export', error);
      throw new Error(t('export.clipFailed'), { cause: error });
    }
  }, [actionClip, t, videoExportSettings.fps, videoExportSettings.includeCover]);

  // When encoding via WebCodecs, push the freshly drawn canvas to the encoder.
  // No-op for the MediaRecorder path, which samples the canvas stream itself.
  const encodeWebCodecsFrame = useCallback(async (timestampMicros?: number, durationMicros?: number) => {
    if (!useWebCodecsRef.current || !mp4EncoderRef.current || !recordingCanvasRef.current) return;
    const elapsedMicros = timestampMicros ?? (performance.now() - recordingStartTimeRef.current) * 1000;
    const profileStartedAt = isExportProfilingEnabled() ? performance.now() : 0;
    try {
      await mp4EncoderRef.current.encodeCanvas(recordingCanvasRef.current, elapsedMicros, durationMicros);
    } finally {
      if (profileStartedAt > 0) {
        markExportProfileStage('encode', performance.now() - profileStartedAt);
      }
    }
  }, []);

  const startFrameCapture = useCallback((onFailure: (error: unknown) => void) => {
    const map = mapGlobalRef.current;
    const targetFrameInterval = 1000 / videoExportSettings.fps;
    let lastCaptureTime = 0;
    const captureAtFrameRate = () => {
      const now = performance.now();
      if (now - lastCaptureTime < targetFrameInterval) return;
      try {
        captureFrame();
        void encodeWebCodecsFrame();
        lastCaptureTime = now;
      } catch (error) {
        onFailure(error);
      }
    };

    if (!map) {
      const captureLoop = () => {
        if (!isRecordingRef.current) return;
        captureAtFrameRate();
        frameRequestRef.current = requestAnimationFrame(captureLoop);
      };
      frameRequestRef.current = requestAnimationFrame(captureLoop);
      return;
    }

    const onRender = () => {
      if (!isRecordingRef.current) return;
      // A still cover must be submitted even if the map has no render event.
      if (coverFrameStartTimeRef.current === null) captureAtFrameRate();
    };

    map.on('render', onRender);
    frameCleanupRef.current = () => map.off('render', onRender);

    const keepRendering = () => {
      if (!isRecordingRef.current) return;
      if (coverFrameStartTimeRef.current !== null) captureAtFrameRate();
      map.triggerRepaint();
      frameRequestRef.current = requestAnimationFrame(keepRendering);
    };
    frameRequestRef.current = requestAnimationFrame(keepRendering);
  }, [captureFrame, encodeWebCodecsFrame, videoExportSettings.fps]);

  const waitForMapFrame = useCallback(async () => {
    const profileStartedAt = isExportProfilingEnabled() ? performance.now() : 0;
    try {
      // Let React commit the new replay state, then wait for MapLibre to draw it.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const map = mapGlobalRef.current;
      if (!map) return;
      assertMapContextAvailable(map.getCanvas());

      await new Promise<void>((resolve) => {
        let resolved = false;
        const finish = () => {
          if (resolved) return;
          resolved = true;
          resolve();
        };
        map.once('render', finish);
        map.triggerRepaint();
        // A render event is normally immediate. Keep export cancellable if a map
        // implementation declines to render while its style is changing.
        requestAnimationFrame(() => requestAnimationFrame(finish));
      });
    } finally {
      if (profileStartedAt > 0) {
        markExportProfileStage('mapFrameWait', performance.now() - profileStartedAt);
      }
    }
  }, []);

  // Advances the map by exactly one rendered frame. The paired rAF fallback
  // keeps a studio export cancellable if a style refuses to render.
  const renderMapOnce = useCallback(async () => {
    const map = mapGlobalRef.current;
    if (!map) return;
    assertMapContextAvailable(map.getCanvas());
    await new Promise<void>((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        map.off('render', finish);
        resolve();
      };
      map.once('render', finish);
      map.triggerRepaint();
      requestAnimationFrame(() => requestAnimationFrame(finish));
    });
  }, []);

  /**
   * Studio pacing: hold each frame until every tile for its pose has loaded.
   *
   * Standard export's `waitForMapFrame` only proves the map drew something.
   * Measured on a 60s satellite replay, 80% of frames were drawn against the
   * coarse z12 fallback pyramid because their detail tiles were still in
   * flight. This trades wall clock (roughly 6x) for a video in which no frame
   * shows the fallback basemap.
   */
  const waitForMapSettled = useCallback(async (
    allowMoving = false,
    timeoutMs = STUDIO_FRAME_SETTLE_TIMEOUT_MS,
    requireBuildings = true,
    failOnBuildingTimeout = requireBuildings,
  ) => {
    const map = mapGlobalRef.current;
    if (!map) {
      await waitForMapFrame();
      return;
    }

    const result = await waitForSettledFrame(map, {
      isCancelled: () => recordingCancelledRef.current || !isRecordingRef.current,
      nextTask: () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
      now: () => performance.now(),
      renderOnce: renderMapOnce,
      timeoutMs,
      allowMoving,
      additionalReady: useAppStore.getState().settings.show3DBuildings && useAppStore.getState().settings.paint3DBuildings !== false
        ? () => {
          const settings = useAppStore.getState().settings;
          const textured = settings.mapStyle === 'satellite' || settings.mapStyle === 'esri-clarity'
            || (settings.mapStyle === 'wayback' && !!settings.waybackItemURL);
          return prepareBuildingFrame(map, textured);
        }
        : undefined,
    });

    if (result.timedOut && failOnBuildingTimeout && useAppStore.getState().settings.show3DBuildings) {
      throw new Error('Could not load the 3D buildings and their imagery in time. Check your connection and try exporting again.');
    }

    if (requireBuildings) {
      const stats = studioStatsRef.current;
      stats.frames += 1;
      stats.waitedMs += result.waitedMs;
      if (result.timedOut) stats.timedOutFrames += 1;
    }
    // A slow or unavailable tile must not abort the whole export. Capture the
    // best frame MapLibre currently has and report the count in the completed
    // Studio status, so a timeout is visible without losing the finished video.
  }, [renderMapOnce, waitForMapFrame]);

  /**
   * Frame pacing for the route playback loop.
   *
   * Route frames use a stationary `jumpTo` pose. Intro/outro frames use the
   * same barrier through `captureDeterministicPhase`, with MapLibre's clock
   * frozen so their moving pose cannot advance while tiles load.
   */
  const waitForExportFrame = useCallback(async () => {
    if (studioQualityRef.current || useAppStore.getState().settings.show3DBuildings) {
      await waitForMapSettled();
      return;
    }
    await waitForMapFrame();
  }, [waitForMapFrame, waitForMapSettled]);

  const setStudioMapTime = useCallback((timestampMs: number) => {
    if (!studioQualityRef.current && !useAppStore.getState().settings.show3DBuildings) return;
    studioMapClockRef.current.setOutputTime(timestampMs);
  }, []);

  const restoreStudioMapTime = useCallback(() => {
    studioMapClockRef.current.restore();
  }, []);

  /**
   * Raster tiles crossfade in over ~300ms, so a tile can be fully loaded and
   * still be captured mid-fade — which reads as exactly the softness studio
   * mode exists to remove. Disable the transition while recording.
   */
  const applyStudioMapSettings = useCallback((tileZoomPoses?: { poses: ReplayCameraPose[]; routeZooms: number[] }) => {
    const map = mapGlobalRef.current;
    if (!map) return;

    studioMapPresentationRestoreRef.current?.();
    const state = useAppStore.getState();
    const tileDetail = state.videoExportSettings.studioTileDetail ?? currentStudioTileDetail();
    const tileZoomConfig = state.videoExportSettings.tileZoomConfig ?? null;
    const routeDurationMs = state.playback.totalDuration || 60_000;
    studioMapPresentationRestoreRef.current = applyStudioMapPresentation(map, {
      highDetail: state.videoExportSettings.qualityMode === 'studio',
      tileDetail,
      tileZoomConfig,
      // Count, without downloading anything, the tiles every planned pose
      // would cover at the export canvas size, and choose one level for all.
      planTileZoom: tileZoomPoses && tileZoomPoses.poses.length > 0 ? (budgeted: TileZoomCalculator) => {
        const sourceId = BASEMAP_PRESENTATIONS[state.settings.mapStyle]?.sourceId;
        const source = sourceId ? map.getSource(sourceId) as { tileSize?: number; maxzoom?: number } | undefined : undefined;
        const tileSize = source?.tileSize ?? 256;
        const terrain = (map as unknown as { terrain?: unknown }).terrain;
        const maxTilesFor = (calculateTileZoom: TileZoomCalculator) => tileZoomPoses.poses.reduce((most, pose) => {
          map.jumpTo(pose);
          const options = { tileSize, minzoom: 0, maxzoom: source?.maxzoom ?? 22, calculateTileZoom, terrain } as CoveringTilesOptions;
          return Math.max(most, map.coveringTiles(options).length);
        }, 0);
        const maxTilesPerZoomFor = (calculateTileZoom: TileZoomCalculator) => tileZoomPoses.poses.reduce((most, pose) => {
          map.jumpTo(pose);
          const options = { tileSize, minzoom: 0, maxzoom: source?.maxzoom ?? 22, calculateTileZoom, terrain } as CoveringTilesOptions;
          const counts = new Map<number, number>();
          let poseMax = 0;
          for (const id of map.coveringTiles(options)) {
            const z = (id as unknown as { canonical?: { z?: number } }).canonical?.z ?? 0;
            const next = (counts.get(z) ?? 0) + 1;
            counts.set(z, next);
            if (next > poseMax) poseMax = next;
          }
          return Math.max(most, poseMax);
        }, 0);
        const isCloudGpu = isHeadlessRenderMode();
        const isFastFlyover = isFastReplayFlyover(totalDistance, routeDurationMs);
        // Push the tile-zoom seam out toward the horizon whenever the export is
        // in Smooth mode OR flying fast over a long route (>= 2 km/s), and give
        // local Studio exports enough tile budget (1000) + span (4 levels) to
        // hold a uniform zoom level well ahead of the marker so tiles never pop
        // in right in front of the marker.
        const preferHorizonUniformity = tileDetail === 'smooth' || isFastFlyover;
        const zoomOffset = tileDetail === 'smooth' ? -1 : 0;
        return planStudioTileZoom({
          base: budgeted,
          routeZooms: tileZoomPoses.routeZooms,
          maxTilesFor,
          maxTilesPerZoomFor,
          detail: tileDetail,
          budget: isCloudGpu ? CLOUD_STUDIO_TILE_BUDGET : STUDIO_TILE_BUDGET,
          maxRaisedLevels: isCloudGpu || preferHorizonUniformity ? CLOUD_MAX_RAISED_LEVELS : 4,
          preferHorizonUniformity,
          zoomOffset,
          tileSizeZoomOffset: Math.log2(512 / tileSize),
          tileZoomConfig,
        });
      } : undefined,
      onTileZoomPlan: (plan) => { studioTileZoomPlanRef.current = plan; },
      // Keep raster-fade-duration=400ms on the live website, but disable it
      // during deterministic Studio frame-stepping so waitForExportFrame never
      // stalls 400ms waiting for tile fade animations to settle.
      disableRasterFade: state.videoExportSettings.qualityMode === 'studio' || state.settings.show3DBuildings,
      mapStyle: state.settings.mapStyle,
      resolution: getMapResolution(state.videoExportSettings.resolution, state.actionClip),
    });
  }, [totalDistance]);

  const restoreStudioMapSettings = useCallback(() => {
    studioMapPresentationRestoreRef.current?.();
    studioMapPresentationRestoreRef.current = null;

    const wakeLock = wakeLockRef.current;
    wakeLockRef.current = null;
    void wakeLock?.release().catch(() => {
      // Already released by the browser (tab hidden, display slept).
    });
  }, []);

  // A studio export runs for minutes rather than seconds, so the display going
  // to sleep mid-recording is a real risk. Best effort: the export still works
  // without the lock.
  const requestScreenWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (!nav.wakeLock) return;
      wakeLockRef.current = await nav.wakeLock.request('screen');
    } catch {
      // Denied, unsupported, or the document was already hidden.
    }
  }, []);

  const preloadExportOpeningTiles = useCallback(async () => {
    const map = mapGlobalRef.current;
    if (!map || cameraSettings.mode === 'overview' || cameraPathCoordinates.length === 0) return;

    // Allow the map's preparation effect to register before looking it up.
    // The plan is bounded by the same timeout as interactive playback.
    if (replayCameraMode === 'aerial-follow') await waitForMapFrame();
    const aerialPlan = replayCameraMode === 'aerial-follow' ? await waitForAerialTerrainPlan(cameraPathCoordinates) : null;
    if (recordingCancelledRef.current) return;
    if (aerialPlan) await waitForMapFrame();

    const routeDurationMs = useAppStore.getState().playback.totalDuration || 60_000;
    const introPose = getReplayWarmupPose({
      cameraMode: replayCameraMode,
      cinematicKeyframes,
      aerialTerrainPlan: aerialPlan,
      cameraStability: cameraSettings.cameraStability,
      totalDurationMs: routeDurationMs,
      coordinates: cameraPathCoordinates,
      elevationData,
      followBehindZoomLevel: cameraSettings.followBehindZoomLevel,
      followBehindPitch: cameraSettings.followBehindPitch,
      cinematicZoomOffset: cameraSettings.cinematicZoomOffset,
      cinematicPitchOffset: cameraSettings.cinematicPitchOffset,
      progress: 0,
    });
    if (!introPose) return;
    const introStartPose = locationChapterIntroCameraRef.current ?? getDeterministicIntroStartPose({
      coordinates: cameraPathCoordinates,
      introTo: introPose,
      introStartZoom: cameraSettings.introStartZoom,
    });
    if (!introStartPose) return;
    const stages = locationChapterIntroStagesRef.current.length ? [...locationChapterIntroStagesRef.current, introPose] : [introStartPose, introPose];
    const poses = deduplicateCameraPoses([
      ...stages.slice(1).flatMap((pose, index) => sampleCameraTransition(stages[index], pose)),
      ...getOpeningPreloadProgresses(
        routeDurationMs,
        EXPORT_OPENING_WINDOW_MS,
        EXPORT_OPENING_SAMPLE_COUNT,
      ).map((progress) => {
        const pose = getReplayWarmupPose({
        cameraMode: replayCameraMode,
        cinematicKeyframes,
        aerialTerrainPlan: aerialPlan,
        cameraStability: cameraSettings.cameraStability,
        totalDurationMs: routeDurationMs,
        coordinates: cameraPathCoordinates,
        elevationData,
        followBehindZoomLevel: cameraSettings.followBehindZoomLevel,
        followBehindPitch: cameraSettings.followBehindPitch,
        cinematicZoomOffset: cameraSettings.cinematicZoomOffset,
        cinematicPitchOffset: cameraSettings.cinematicPitchOffset,
        progress,
      });
        return pose;
      }),
    ].filter((pose): pose is ReplayCameraPose => pose !== null));
    // studioQualityRef is only set once the encoder exists, after this preload,
    // so read the requested mode: a studio export without WebCodecs stops there.
    if (useAppStore.getState().videoExportSettings.qualityMode === 'studio') {
      // Plan the export's single imagery level from the whole route, not just
      // its opening, so the level holds for every frame.
      const routePoses = Array.from({ length: STUDIO_TILE_PLAN_SAMPLES + 1 }, (_, index) => getReplayWarmupPose({
        cameraMode: replayCameraMode,
        cinematicKeyframes,
        aerialTerrainPlan: aerialPlan,
        cameraStability: cameraSettings.cameraStability,
        totalDurationMs: routeDurationMs,
        coordinates: cameraPathCoordinates,
        elevationData,
        followBehindZoomLevel: cameraSettings.followBehindZoomLevel,
        followBehindPitch: cameraSettings.followBehindPitch,
        cinematicZoomOffset: cameraSettings.cinematicZoomOffset,
        cinematicPitchOffset: cameraSettings.cinematicPitchOffset,
        progress: index / STUDIO_TILE_PLAN_SAMPLES,
      })).filter((pose): pose is ReplayCameraPose => pose !== null);
      // Plan only against route poses (not zoomed-out intro overview poses,
      // which cover the whole island at z8 and would blow up the route budget).
      applyStudioMapSettings({
        poses: routePoses,
        routeZooms: routePoses.map((pose) => pose.zoom),
      });
      if (isExportProfilingEnabled()) console.info('[export] studio tile zoom plan', studioTileZoomPlanRef.current);
    }

    const deadline = Date.now() + EXPORT_TILE_PRELOAD_TIMEOUT_MS;

    for (const pose of poses) {
      if (recordingCancelledRef.current || Date.now() >= deadline) break;
      map.jumpTo(pose);
      await new Promise<void>((resolve) => {
        let complete = false;
        const finish = () => {
          if (complete) return;
          complete = true;
          map.off('idle', finish);
          resolve();
        };
        map.once('idle', finish);
        window.setTimeout(finish, Math.max(0, Math.min(EXPORT_TILE_POSE_TIMEOUT_MS, deadline - Date.now())));
      });
    }

    map.jumpTo(introStartPose);
    await waitForMapFrame();
  }, [applyStudioMapSettings, cameraPathCoordinates, cameraSettings.followBehindZoomLevel, cameraSettings.followBehindPitch, cameraSettings.cinematicZoomOffset, cameraSettings.cinematicPitchOffset, cameraSettings.cameraStability, cameraSettings.introStartZoom, cameraSettings.mode, cinematicKeyframes, replayCameraMode, elevationData, waitForMapFrame]);

  const captureDeterministicPhase = useCallback(async (
    durationMs: number,
    timestampOffsetMs: number,
    includeStartFrame: boolean,
    relaxedTransition = false,
  ) => {
    const phaseStartTime = performance.now();
    const frames = getDeterministicPhaseFrames(
      durationMs,
      timestampOffsetMs,
      videoExportSettings.fps,
      includeStartFrame,
    );

    for (const [frameIndex, frame] of frames.entries()) {
      if (!isRecordingRef.current || recordingCancelledRef.current) break;
      if (studioQualityRef.current || useAppStore.getState().settings.show3DBuildings) {
        // Advancing the MapLibre clock to the encoded timestamp produces the
        // exact transition pose for this output frame. The clock stays frozen
        // here for however long its tiles need to become ready.
        setStudioMapTime(frame.timestampMs);
        if (relaxedTransition && !studioQualityRef.current && useAppStore.getState().settings.show3DBuildings) {
          if (frameIndex % TRANSITION_SETTLE_INTERVAL_FRAMES === 0) {
            await waitForMapSettled(true, TRANSITION_SETTLE_TIMEOUT_MS, false);
          } else {
            await waitForMapFrame();
          }
        } else if (relaxedTransition) {
          // The opening zoom-in streams a new imagery level for every zoom it
          // crosses. Wait for it, but a slow building there must not abort an
          // export whose route frames would settle normally.
          await waitForMapSettled(true, STUDIO_FRAME_SETTLE_TIMEOUT_MS, true, false);
        } else {
          await waitForMapSettled(true);
        }
      } else {
        await waitForMapFrame();
      }
      if (!isRecordingRef.current || recordingCancelledRef.current) break;
      await prepareActionClip(frame.timestampMs);
      captureFrame(frame.timestampMs);
      await encodeWebCodecsFrame(frame.timestampMs * 1000);
      if (!studioQualityRef.current && !useAppStore.getState().settings.show3DBuildings && frameIndex < frames.length - 1) {
        // Map rendering already consumes part of this frame's budget. Waiting a
        // full additional frame interval made the intro/outro take roughly twice
        // as long to export, while the encoded timestamps and pixels stayed the
        // same. Only wait for the remainder needed to preserve their timeline.
        const nextFrameDueAt = phaseStartTime + frames[frameIndex + 1].elapsedMs;
        const remainingDelayMs = Math.max(0, nextFrameDueAt - performance.now());
        if (remainingDelayMs > 0) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, remainingDelayMs));
        }
      }
    }
  }, [captureFrame, encodeWebCodecsFrame, prepareActionClip, setStudioMapTime, videoExportSettings.fps, waitForMapFrame, waitForMapSettled]);

  // Holds on a picture popup for `durationMs`, forcing a fresh DOM-overlay
  // capture every single encoded frame instead of the ~12fps throttle
  // `captureFrame` otherwise applies (see `getOverlayRefreshIntervalMs`) —
  // that throttle is fine for slow-moving stats/elevation overlays, but made
  // the popup's zoom/opacity transition look stepped and laggy since it was
  // only being re-rasterized a handful of times over its whole animation.
  // The route position/camera stay frozen throughout (only
  // `exportPictureHoldElapsedMs` advances), so there's no need for the map
  // to actually repaint each frame the way `captureDeterministicPhase` waits
  // for — that lets this run faster too.
  const capturePictureHold = useCallback(async (
    durationMs: number,
    timestampOffsetMs: number,
  ) => {
    const frames = getDeterministicHoldFrames(
      durationMs,
      timestampOffsetMs,
      videoExportSettings.fps,
    );
    const { width: recordW, height: recordH } = mapSettings.resolution;
    const phaseStartTime = performance.now();

    for (const [frameIndex, frame] of frames.entries()) {
      if (!isRecordingRef.current || recordingCancelledRef.current) break;
      useAppStore.getState().setExportPictureHoldElapsedMs(frame.visualElapsedMs);
      // Let React commit the new elapsed value (and the popup's CSS
      // transition tick forward in the DOM) before rasterizing it.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (!isRecordingRef.current || recordingCancelledRef.current) break;
      // Popup snapshot every N frames only (see getHoldOverlayEvery).
      if (frameIndex % getHoldOverlayEvery() === 0 || frameIndex === frames.length - 1) {
        await updateOverlayAsync(recordW, recordH);
      }
      captureFrame(frame.timestampMs);
      await encodeWebCodecsFrame(frame.timestampMs * 1000);
      if (frameIndex < frames.length - 1) {
        const nextFrameDueAt = phaseStartTime + frame.elapsedMs;
        const remainingDelayMs = Math.max(0, nextFrameDueAt - performance.now());
        if (remainingDelayMs > 0) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, remainingDelayMs));
        }
      }
    }

    const heldMs = frames.at(-1)?.elapsedMs ?? 0;
    actionClipHeldMsRef.current += heldMs;
    return heldMs;
  }, [captureFrame, encodeWebCodecsFrame, updateOverlayAsync, videoExportSettings.fps, mapSettings.resolution]);

  /** Blocks until the popup's clip has actually decoded the frame asked for. */
  const waitForVideoSeek = useCallback(async (targetSeconds: number, toleranceSeconds: number) => {
    const deadline = performance.now() + 2000;
    for (;;) {
      const element = document.querySelector('.tr-video-popup video') as HTMLVideoElement | null;
      if (!element) return;
      const settled = !element.seeking
        && element.readyState >= 2
        && Math.abs(element.currentTime - targetSeconds) <= toleranceSeconds;
      if (settled || performance.now() > deadline) return;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }, []);

  // Holds on a clip for its own length, one encoded frame at a time.
  //
  // The clip is never *played* during an export. Frame capture and encoding
  // take far longer than real time, so a playing clip would have run most of
  // the way through by the time a handful of frames had been written, and the
  // exported result would be a few stuttering stills. Instead the popup seeks
  // to the exact point the timeline is at, and this waits for that seek to land
  // before rasterizing — the same reason `capturePictureHold` drives the photo
  // animation from the encoded frame index rather than from wall-clock time.
  const captureVideoHold = useCallback(async (
    clipDurationSeconds: number,
    timestampOffsetMs: number,
  ) => {
    const frameDurationMs = 1000 / videoExportSettings.fps;
    const durationMs = Math.max(frameDurationMs, clipDurationSeconds * 1000);
    const frames = getDeterministicHoldFrames(
      durationMs,
      timestampOffsetMs,
      videoExportSettings.fps,
    );
    const { width: recordW, height: recordH } = mapSettings.resolution;
    // A seek lands on a decoded frame, which for a variable-frame-rate phone
    // clip need not be the exact instant asked for.
    const seekTolerance = Math.max(0.1, (frameDurationMs / 1000) * 2);

    for (const [frameIndex, frame] of frames.entries()) {
      if (!isRecordingRef.current || recordingCancelledRef.current) break;
      const targetSeconds = Math.min(clipDurationSeconds, frame.visualElapsedMs / 1000);
      useAppStore.getState().setExportVideoHoldTimeSeconds(targetSeconds);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await waitForVideoSeek(targetSeconds, seekTolerance);
      if (!isRecordingRef.current || recordingCancelledRef.current) break;
      // The clip itself is drawn every frame; its chrome is not.
      if (frameIndex % getHoldOverlayEvery() === 0) {
        await updateOverlayAsync(recordW, recordH);
      }
      captureFrame(frame.timestampMs);
      await encodeWebCodecsFrame(frame.timestampMs * 1000);
    }

    const heldMs = frames.at(-1)?.elapsedMs ?? 0;
    actionClipHeldMsRef.current += heldMs;
    return heldMs;
  }, [captureFrame, encodeWebCodecsFrame, updateOverlayAsync, videoExportSettings.fps, mapSettings.resolution, waitForVideoSeek]);

  /**
   * Waits for the popup the store just asked for to exist and to have decoded
   * something, and reports the length the element itself gives — the import may
   * not have been able to read one.
   */
  const waitForVideoPopup = useCallback(async (): Promise<number | null> => {
    const deadline = performance.now() + 5000;
    for (;;) {
      const element = document.querySelector('.tr-video-popup video') as HTMLVideoElement | null;
      const duration = element?.duration;
      if (element && element.readyState >= 2) {
        return Number.isFinite(duration) && (duration ?? 0) > 0 ? duration! : null;
      }
      if (performance.now() > deadline) return null;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }, []);

  const jumpToRouteProgress = useCallback((progress: number) => {
    const map = mapGlobalRef.current;
    if (!map || cameraPathCoordinates.length < 2) return;
    const state = useAppStore.getState();
    const pose = getReplayWarmupPose({
      cameraMode: replayCameraMode,
      cinematicKeyframes,
      aerialTerrainPlan: null,
      cameraStability: cameraSettings.cameraStability,
      totalDurationMs: state.playback.totalDuration,
      coordinates: cameraPathCoordinates,
      elevationData,
      followBehindZoomLevel: cameraSettings.followBehindZoomLevel,
      followBehindPitch: cameraSettings.followBehindPitch,
      cinematicZoomOffset: cameraSettings.cinematicZoomOffset,
      cinematicPitchOffset: cameraSettings.cinematicPitchOffset,
      progress: Math.max(0, Math.min(1, progress)),
    });
    if (pose) map.jumpTo(pose);
  }, [
    cameraPathCoordinates,
    cameraSettings.cameraStability,
    cameraSettings.cinematicPitchOffset,
    cameraSettings.cinematicZoomOffset,
    cameraSettings.followBehindPitch,
    cameraSettings.followBehindZoomLevel,
    cinematicKeyframes,
    elevationData,
    replayCameraMode,
  ]);

  return {
    t, language, studioDelivery, videoExportSettings, mapStyle, show3DTerrain, tracks,
    visibleStats, pictures, videos, journeySegments, cameraSettings, playback, animationPhase,
    isExporting, exportProgress, exportStage, setIsExporting, setIsDeterministicExport, setExportProgress, setExportStage,
    resetPlayback, setSpeed, play, setCinematicPlayed, exportedBlob, setExportedBlob, studioDeliveryStatus,
    setStudioDeliveryStatus, studioDeliveryError, setStudioDeliveryError, studioSupported, mp4Supported, actualFormat, estimatedSize, estimatedDurationMs,
    includeStats, includeElevation, loadHtml2Canvas, resetOverlayCapture, updateOverlayAsync, recordingCanvasRef, recordingContextRef,
    mediaRecorderRef, recordedChunksRef, recordingStartTimeRef, isRecordingRef, recordingCancelledRef, mp4EncoderRef, useWebCodecsRef, setUseWebCodecs,
    frameRequestRef, frameCleanupRef, cachedLogoRef, studioQualityRef, studioStatsRef, wakeLockRef, hiddenSinceRef,
    hiddenMsRef, studioDeliveryJobRef, captureFrame, encodeWebCodecsFrame, startFrameCapture, waitForMapFrame, waitForExportFrame,
    loadCoverImage, prepareAnimatedMarkerFrames, drawVideoCoverFrame, coverFrameStartTimeRef,
    applyStudioMapSettings, restoreStudioMapSettings, setStudioMapTime, restoreStudioMapTime, requestScreenWakeLock, preloadExportOpeningTiles, jumpToRouteProgress, captureDeterministicPhase, capturePictureHold, captureVideoHold,
    waitForVideoPopup, prepareActionClip, actionClipHeldMsRef, mapSettings,
  };
}
