import { getFrameAdornmentScale } from '@/utils/crop';
import { useEffect, useMemo, useRef } from 'react';
import type { Feature, LineString } from 'geojson';
import * as maplibregl from 'maplibre-gl';
import { OUTRO_DURATION } from '@/components/playback/PlaybackProvider';
import { applyLocationChapterCamera, defaultIntroEasing, getIntroDuration, LOCATION_INTRO_FINAL_FLY_START, locationChapterIntroProgressRef, locationIntroEasing, type LocationChapterCameraCue } from '@/utils/locationChapterCamera';
import { transitionCameraPose, transitionSettings, type TransitionCameraPose } from '@/utils/cameraTransition';
import { TRANSPORT_MARKERS } from '@/utils/journeyUtils';
import { getActivityIconMarkerHtml, is3DActivityIcon, resolvePlaybackMarkerColor, markerIconContrastFilter } from '@/utils/activityIcons';
import { getHeartRateColor } from '@/utils/gpxParser';
import { buildSegmentLineFeatures } from '@/utils/trailColorFeatures';
import { buildColorZoneLineFeatures } from '@/utils/trailColorFeatures';
import type { LocationChapterSettings, OverlayFont, TrailColorZone } from '@/types';
import { getExportFrameFitPadding, getMapFitPadding } from '@/utils/crop';
import type { CropPreviewMetrics } from '@/utils/crop';
import { overlayFontFamily } from '@/utils/typography';
import { withPaintedTrailTip, type CompletedTrailData } from '@/utils/paintedTrailTip';
import { bindPaintedTrailMarker, PaintedTrailMarker } from '@/utils/paintedTrailMarker';
import {
  cameraCenterChaseDurationFromStability,
  cameraReactivityFromStability,
  cameraZoomSmoothingInput,
  cinematicAnchorSmoothingHalfWindow,
  cinematicHeadingBaselineHalfWidth,
  frameTimeMultiplierFromDeltaMs,
  limitRateOfChange,
  MAX_CENTER_ELEVATION_RATE_M_PER_S,
  TERRAIN_SAMPLE_INDEX_OFFSETS,
  smoothBearing,
  smoothAerialBearing,
  smoothAerialScalar,
  smoothCoordinate,
  smoothPitch,
  smoothZoom,
  smoothZoomTarget,
  shouldBypassProceduralCameraSmoothing,
} from '@/components/map/cameraUtils';
import {
  getInterpolatedRouteCoordinate,
  getIntroCameraPose,
  getPlaybackCameraPose,
  getRouteBearingAtProgress,
} from '@/utils/replayCameraPlan';
import { getLocalShotHeading } from '@/utils/localShotHeading';
import { getCinematicCenterElevation, settleCinematicElevation } from '@/utils/cinematicCameraElevation';
import { terrainPlanBearing, terrainPlanPitch } from '@/utils/aerialTerrainPlan';
import { applyLocalCinematicShots, getCinematicCameraPose, getLocalShotTimings, localShotInfluence } from '@/utils/cinematicCameraPlan';
import { getDeterministicIntroStartPose } from '@/utils/replayCameraWarmupPlan';
import type { PreparedCinematicKeyframe } from '@/utils/cinematicCameraPlan';
import {
  compressionZoomLimit,
  getSmoothedCameraAnchor,
  getSmoothedRouteHeadingDeg,
  smoothRoutePosition,
  visibleWidthMetersAtZoom,
} from '@/utils/cinematicCameraAnchor';

/** Keep aerial framing in sync with height without interrupting a camera fly-in. */
export function bindAerialHeadroom(map: maplibregl.Map) {
  const previous = map.getPadding();
  let pending = false;
  const apply = (deferWhileMoving: boolean) => {
    const target = (previous.top ?? 0) + map.getCanvas().clientHeight * 0.16;
    if (Math.abs((map.getPadding().top ?? 0) - target) < 0.01) return;
    if (deferWhileMoving && map.isMoving()) {
      if (!pending) { pending = true; map.once('moveend', onMoveEnd); }
      return;
    }
    map.setPadding({ ...previous, top: target });
  };
  const onMoveEnd = () => { pending = false; apply(true); };
  const onResize = () => apply(true);
  apply(false);
  map.on('resize', onResize);
  return () => {
    map.off('resize', onResize);
    if (pending) map.off('moveend', onMoveEnd);
    map.setPadding(previous);
  };
}

interface UseTrailPlaybackCameraParams {
  introStartOverride?: TransitionCameraPose;
  introRegionOverride?: TransitionCameraPose;
  introStageOverrides?: TransitionCameraPose[];
  locationChapters?: LocationChapterSettings;
  locationChapterCameraCue?: React.RefObject<LocationChapterCameraCue | null>;
  activeTrack: { color: string; points: Array<{ heartRate: number | null }> } | null | undefined;
  activeTextAnnotationId: string | null;
  allCoordinates: number[][];
  cameraCoordinates: number[][];
  aerialTerrainPlan?: number[] | null;
  animationPhase: 'idle' | 'preloading' | 'intro' | 'playing' | 'outro' | 'ended';
  cameraMode: 'overview' | 'follow' | 'follow-behind' | 'aerial-follow' | 'cinematic';
  /** 0 = maximally stable/smooth camera, 1 = maximally reactive/tight tracking. */
  cameraStability: number;
  /**
   * Cinematic mode keyframes, already sorted and progress-derived (see
   * `prepareCinematicKeyframeTrack`). Not reachable from the app's camera
   * mode setting yet — CINEMATIC_CAMERA_PLAN.md Phase 1 wires this in for a
   * test fixture to drive, ahead of any authoring UI.
   */
  cinematicKeyframes?: PreparedCinematicKeyframe[];
  currentTimeMs: number;
  markerTransitionAnchor?: [number, number] | null;
  completedCoordinates: number[][];
  computedJourney: { coordinates: Array<{ heartRate: number | null }> } | null;
  currentIcon: string;
  currentPosition: { lat: number; lon: number; elevation: number } | null;
  recordedElevationEnabled?: boolean;
  currentSegment?: {
    segment: {
      segmentIndex?: number;
      startCoordIndex: number;
      endCoordIndex: number;
      transportMode?: string;
      progressStartRatio?: number;
      progressEndRatio?: number;
      cameraZoomOut?: number;
      cameraTransitionZoom?: number;
      cameraTransitionPitch?: number;
    };
    localProgress?: number;
  } | null;
  currentTrackColor: string | null;
  currentTrackName: string | null;
  elevationData: Array<{ elevation: number; progress?: number }>;
  exportFrame?: CropPreviewMetrics | null;
  followBehindZoomLevel: number;
  followBehindPitch?: number | null;
  cinematicZoomOffset?: number;
  cinematicPitchOffset?: number;
  introEnabled?: boolean;
  introStartZoom?: number;
  introDurationSeconds?: number;
  isInTransport: boolean;
  transportModelsEnabled?: boolean;
  isMapLoaded: boolean;
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  markerRef: React.MutableRefObject<PaintedTrailMarker | null>;
  playbackProgress: number;
  segmentTimings: Array<{
    segmentIndex: number;
    type: 'track' | 'transport';
    startCoordIndex: number;
    endCoordIndex: number;
    color?: string;
    transportMode?: string;
  }>;
  setCameraPosition: (position: {
    lat: number;
    lon: number;
    zoom: number;
    pitch: number;
    bearing: number;
  }) => void;
  /** Clip length. Cinematic anchor smoothing is measured in seconds of video, so it needs to know how long the video is. */
  totalDurationMs: number;
  smoothBearingRef: React.MutableRefObject<number>;
  targetBearingRef: React.MutableRefObject<number>;
  isExporting: boolean;
  isPlaying: boolean;
  sharedComparisonColors?: string[];
  trailStyle: {
    colorMode: 'fixed' | 'heartRate' | 'zones';
    colorZones: readonly TrailColorZone[];
    currentIcon: string;
    markerColor: string;
    markerSize: number;
    markerType: 'icon' | 'dot';
    overlayFont: OverlayFont;
    showCircle: boolean;
    showMarker: boolean;
    showTrackLabels: boolean;
    trailColor: string;
  };
}

export { resolvePlaybackMarkerColor } from '@/utils/activityIcons';

/** Transport models replace the route dot only during their own segment. */
export function shouldUseDotForPlaybackMarker(markerType: 'dot' | 'icon', isTransport: boolean, icon: string): boolean {
  return markerType === 'dot' && !(isTransport && is3DActivityIcon(icon));
}

export function shouldRenderPlaybackAdornment({
  activeTextAnnotationId,
  animationPhase,
  playbackProgress,
  showMarker,
  showTrackLabels,
}: {
  activeTextAnnotationId: string | null;
  animationPhase: UseTrailPlaybackCameraParams['animationPhase'];
  playbackProgress: number;
  showMarker: boolean;
  showTrackLabels: boolean;
}): boolean {
  // The moving marker is a DOM overlay, while annotation cards live in the
  // WebGL canvas. DOM markers always paint over canvas layers regardless of
  // MapLibre layer order, so remove the adornment for the annotation hold.
  // Behind an opaque annotation card it would not be visible anyway, and this
  // keeps live playback and the manually composited export frame identical.
  if (activeTextAnnotationId) return false;

  // During intro, the map displays the full route and a screen-sized start
  // beacon instead of the moving 3D/activity marker; the moving marker appears
  // once playback movement begins (or when scrubbing/paused past the start).
  return (showMarker || showTrackLabels)
    && (animationPhase === 'playing'
      || (animationPhase === 'idle' && playbackProgress > 0));
}

const markerAppearanceCache = new WeakMap<HTMLElement, { html: string; label: string }>();

export function updatePlaybackMarkerElement(
  element: HTMLElement,
  markerHtml: string,
  label: { color: string; fontFamily: string; text: string } | null,
) {
  const labelSignature = JSON.stringify(label);
  const previous = markerAppearanceCache.get(element);
  if (previous?.html === markerHtml && previous.label === labelSignature) return;
  markerAppearanceCache.set(element, { html: markerHtml, label: labelSignature });
  element.innerHTML = markerHtml;
  if (!label) return;

  const labelElement = document.createElement('div');
  labelElement.className = 'tr-marker-label';
  labelElement.textContent = label.text;
  Object.assign(labelElement.style, {
    bottom: 'calc(100% + 8px)',
    color: label.color,
    fontFamily: label.fontFamily,
    fontSize: '12px',
    fontWeight: '700',
    left: '50%',
    lineHeight: '1.2',
    pointerEvents: 'none',
    position: 'absolute',
    textShadow: '-1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff, 1px 1px 0 #fff',
    transform: 'translateX(-50%)',
    whiteSpace: 'nowrap',
  });
  element.appendChild(labelElement);
}

export function useTrailPlaybackCamera({
  activeTrack,
  introStartOverride,
  introRegionOverride,
  introStageOverrides,
  locationChapters,
  locationChapterCameraCue,
  activeTextAnnotationId,
  allCoordinates,
  cameraCoordinates,
  aerialTerrainPlan,
  animationPhase,
  cameraMode,
  cameraStability,
  cinematicKeyframes,
  completedCoordinates,
  computedJourney,
  currentIcon,
  currentTimeMs,
  markerTransitionAnchor,
  currentPosition,
  recordedElevationEnabled,
  currentSegment,
  currentTrackColor,
  currentTrackName,
  elevationData,
  exportFrame,
  followBehindZoomLevel,
  followBehindPitch,
  cinematicZoomOffset,
  cinematicPitchOffset,
  introEnabled,
  introStartZoom,
  introDurationSeconds,
  isExporting,
  isPlaying,
  sharedComparisonColors,
  isInTransport,
  transportModelsEnabled = true,
  isMapLoaded,
  mapRef,
  markerRef,
  playbackProgress,
  segmentTimings,
  setCameraPosition,
  smoothBearingRef,
  targetBearingRef,
  totalDurationMs,
  trailStyle,
}: UseTrailPlaybackCameraParams) {
  const lastCameraFrameTimeRef = useRef<number | null>(null);
  const smoothedCenterRef = useRef<[number, number] | null>(null);
  const smoothedElevationRef = useRef<number | null>(null);
  const smoothedZoomTargetRef = useRef<number | null>(null);
  const smoothedZoomRef = useRef<number | null>(null);
  const smoothedPitchRef = useRef<number | null>(null);
  const trailRevisionRef = useRef(0);
  const transitionStartRef = useRef<{ segmentIndex: number | undefined; pose: TransitionCameraPose; elevation: number | null } | null>(null);
  const chapterBasePoseRef = useRef<TransitionCameraPose | null>(null);
  const chapterRenderedPoseRef = useRef<TransitionCameraPose | null>(null);
  const chapterRenderedTimeRef = useRef<number | null>(null);
  const lastChapterStartRef = useRef<number | null>(null);
  const chapterHandoffRef = useRef<{ from: TransitionCameraPose; start: number } | null>(null);

  const localShotTimings = useMemo(
    () => getLocalShotTimings(cinematicKeyframes ?? [], totalDurationMs),
    [cinematicKeyframes, totalDurationMs],
  );

  // The height filter samples this planned anchor path, not raw switchbacks.
  // Prepare it only when authoring inputs change, never on the playback clock.
  const cinematicElevationPath = useMemo(() => {
    if (cameraMode !== 'cinematic') return [];
    const halfWindow = cinematicAnchorSmoothingHalfWindow(cameraStability, totalDurationMs / 1000);
    return cameraCoordinates.map((coordinate, index) => {
      const progress = index / Math.max(1, cameraCoordinates.length - 1);
      const pose = getCinematicCameraPose({
        keyframes: (cinematicKeyframes ?? []).filter((frame) => frame.scope !== 'local'), coordinates: cameraCoordinates,
        progress, routeHeadingDeg: null,
      }) ?? getPlaybackCameraPose({
        cameraMode: 'follow-behind', coordinates: cameraCoordinates, elevationData,
        followBehindZoomLevel, followBehindPitch, progress,
      });
      const position: [number, number] = [coordinate[0], coordinate[1]];
      return getSmoothedCameraAnchor({
        coordinates: cameraCoordinates, progress, smoothingHalfWindow: halfWindow,
        markerPosition: position, zoom: pose?.zoom ?? 14,
      });
    });
  }, [cameraMode, cameraCoordinates, cameraStability, totalDurationMs, cinematicKeyframes, elevationData, followBehindZoomLevel, followBehindPitch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;
    const unbind = recordedElevationEnabled ? () => {} : bindPaintedTrailMarker(map, () => markerRef.current);
    return () => {
      unbind();
      markerRef.current?.remove();
      markerRef.current = null;
    };
  }, [isMapLoaded, mapRef, markerRef, recordedElevationEnabled]);

  const ownsCinematicElevation = (cameraMode === 'cinematic' || cameraMode === 'aerial-follow' || recordedElevationEnabled)
    && animationPhase === 'playing' && (isPlaying || isExporting);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !ownsCinematicElevation) return;
    const wasClamped = map.getCenterClampedToGround();
    // MapLibre's render loop otherwise replaces our explicit elevation with
    // raw DEM height AFTER jumpTo, undoing the spatial filter every frame.
    // This only disables look-at clamping; native camera collision stays on.
    map.setCenterClampedToGround(false);
    return () => { map.setCenterClampedToGround(wasClamped); };
  }, [isMapLoaded, mapRef, ownsCinematicElevation]);

  // Aerial follow reserves headroom so the route sits below the horizon, as it
  // would in a filmed shot. Restore the previous padding for every other mode.
  const aerialHeadroomActive = cameraMode === 'aerial-follow'
    && (animationPhase === 'intro' || animationPhase === 'playing');
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !aerialHeadroomActive) return;
    return bindAerialHeadroom(map);
  }, [mapRef, isMapLoaded, aerialHeadroomActive]);

  // Explicit distance/mode changes should take effect immediately instead of
  // being mistaken for terrain noise by the cinematic target filter.
  useEffect(() => {
    smoothedZoomTargetRef.current = null;
    smoothedZoomRef.current = null;
    smoothedPitchRef.current = null;
  }, [cameraMode, followBehindZoomLevel]);

  useEffect(() => {
    if (!mapRef.current || !isMapLoaded || !currentPosition) return;

    const composeChapterPose = <T extends TransitionCameraPose>(base: T, cue: LocationChapterCameraCue | null): T => {
      if (chapterRenderedTimeRef.current !== null && currentTimeMs < chapterRenderedTimeRef.current) {
        chapterHandoffRef.current = null;
        lastChapterStartRef.current = null;
      }
      chapterRenderedTimeRef.current = currentTimeMs;
      const cueStart = cue?.startTime ?? null;
      if (cueStart !== lastChapterStartRef.current && lastChapterStartRef.current !== null && chapterRenderedPoseRef.current) {
        chapterHandoffRef.current = { from: chapterRenderedPoseRef.current, start: currentTimeMs };
      }
      lastChapterStartRef.current = cueStart;
      let result = applyLocationChapterCamera(base, cue, currentTimeMs);
      const handoff = chapterHandoffRef.current;
      if (handoff) {
        const x = Math.max(0, Math.min(1, (currentTimeMs - handoff.start) / 350));
        const weight = x * x * (3 - 2 * x);
        const deltaLng = ((result.center[0] - handoff.from.center[0] + 540) % 360) - 180;
        result = { ...result, center: [handoff.from.center[0] + deltaLng * weight, handoff.from.center[1] + (result.center[1] - handoff.from.center[1]) * weight],
          zoom: handoff.from.zoom + (result.zoom - handoff.from.zoom) * weight, pitch: handoff.from.pitch + (result.pitch - handoff.from.pitch) * weight };
        if (x >= 1) chapterHandoffRef.current = null;
      }
      chapterRenderedPoseRef.current = result;
      return result;
    };

    const isCameraTransition = currentSegment?.segment.transportMode === 'camera';
    const shouldShowPlaybackAdornment = !isCameraTransition && shouldRenderPlaybackAdornment({
      activeTextAnnotationId,
      animationPhase,
      playbackProgress,
      showMarker: trailStyle.showMarker,
      showTrackLabels: trailStyle.showTrackLabels,
    });
    const currentColor = currentTrackColor || trailStyle.trailColor;
    const icon = isInTransport
      ? TRANSPORT_MARKERS[currentSegment?.segment.transportMode || 'car'] || '🚗'
      : currentIcon || trailStyle.currentIcon;

    if (!shouldShowPlaybackAdornment) {
      markerRef.current?.remove();
      markerRef.current = null;
    } else {
      const markerColor = resolvePlaybackMarkerColor(
        trailStyle.markerColor,
        activeTrack?.color,
        currentTrackColor,
      );
      let markerHtml = '';
      const markerScale = getFrameAdornmentScale(exportFrame?.frameWidth ?? mapRef.current.getCanvas().clientWidth);

      if (trailStyle.showMarker && shouldUseDotForPlaybackMarker(trailStyle.markerType, isInTransport && transportModelsEnabled, icon)) {
        const dotSize = Math.round(14 * trailStyle.markerSize * markerScale);
        const dotColors = [markerColor, ...(sharedComparisonColors ?? [])];
        const dotFill = dotColors.length === 1 ? markerColor : `conic-gradient(${dotColors.map((color, index) =>
          `${color} ${index * 100 / dotColors.length}% ${(index + 1) * 100 / dotColors.length}%`).join(', ')})`;
        markerHtml = `<div data-marker-dot data-marker-colors="${encodeURIComponent(JSON.stringify(dotColors))}" style="
          width: ${dotSize}px;
          height: ${dotSize}px;
          background: ${dotFill};
          border-radius: 50%;
          border: 2.5px solid white;
          box-shadow: 0 2px 8px rgba(0,0,0,0.35);
          flex-shrink: 0;
        "></div>`;
      } else if (trailStyle.showMarker) {
        const fontSize = 28 * trailStyle.markerSize * markerScale;
        const iconColor = markerColor;
        const iconHtml = getActivityIconMarkerHtml(icon, fontSize, iconColor);
        // Keep showCircle as the saved setting for recipe/project compatibility.
        // Contrast follows the icon silhouette, without a disc or pulse animation.
        markerHtml = `<div data-marker-icon style="filter:${trailStyle.showCircle ? markerIconContrastFilter() : 'none'};">${iconHtml}</div>`;
      }

      if (!markerRef.current) {
        const element = document.createElement('div');
        element.className = 'tr-marker';
        element.style.alignItems = 'center';
        element.style.display = 'flex';
        element.style.justifyContent = 'center';
        element.style.zIndex = '100';
        updatePlaybackMarkerElement(
          element,
          markerHtml,
          trailStyle.showTrackLabels && currentTrackName
            ? {
                color: currentColor,
                fontFamily: overlayFontFamily(trailStyle.overlayFont),
                text: currentTrackName,
              }
            : null,
        );
        markerRef.current = new PaintedTrailMarker(
          element, mapRef.current.getCanvasContainer(), trailRevisionRef.current + 1,
        );
      } else {
        updatePlaybackMarkerElement(
          markerRef.current.getElement(),
          markerHtml,
          trailStyle.showTrackLabels && currentTrackName
            ? {
                color: currentColor,
                fontFamily: overlayFontFamily(trailStyle.overlayFont),
                text: currentTrackName,
              }
            : null,
        );
      }
    }

    const completedTrailSource = mapRef.current.getSource('trail-completed') as maplibregl.GeoJSONSource | undefined;
    if (completedCoordinates.length > 0 && completedTrailSource) {
      const paintCompletedTrail = (data: CompletedTrailData) => {
        // Native source updates coalesce worker work. The rendered tip, rather
        // than completion of a worker promise or an unrelated render, tells us
        // which frame's endpoint is actually visible.
        const revision = ++trailRevisionRef.current;
        const start = completedCoordinates.at(-1);
        void completedTrailSource.setData(withPaintedTrailTip(
          data, revision, markerTransitionAnchor ?? (start ? [start[0], start[1]] : null),
        ));
      };

      if (trailStyle.colorMode === 'heartRate') {
        const features: Array<Feature<LineString, { color: string }>> = [];
        const heartRatePoints = activeTrack && !computedJourney
          ? activeTrack.points
          : computedJourney?.coordinates ?? [];

        for (let index = 0; index < completedCoordinates.length - 1; index++) {
          if (segmentTimings.length && !segmentTimings.some((segment) => segment.transportMode !== 'camera' && index >= segment.startCoordIndex && index + 1 <= segment.endCoordIndex)) continue;
          const heartRate = heartRatePoints[index]?.heartRate;
          features.push({
            type: 'Feature',
            properties: { color: heartRate ? getHeartRateColor(heartRate, 180) : trailStyle.trailColor },
            geometry: {
              type: 'LineString',
              coordinates: [completedCoordinates[index], completedCoordinates[index + 1]],
            },
          });
        }

        paintCompletedTrail({
          type: 'FeatureCollection',
          features,
        });
      } else if (trailStyle.colorMode === 'zones') {
        // Keep the completed line to the marker's exact fractional coordinate.
        // `completedCoordinates` includes the next whole point followed by the
        // interpolated marker position, so deriving an index from its length
        // would draw the line ahead of the marker between GPS samples.
        const activeSegment = currentSegment?.segment;
        const localProgress = currentSegment?.localProgress;
        const completedBaseIndex = activeSegment && localProgress !== undefined
          ? activeSegment.startCoordIndex + (
              Math.max(0, Math.min(1, localProgress))
              * (activeSegment.endCoordIndex - activeSegment.startCoordIndex)
            )
          : playbackProgress * Math.max(0, allCoordinates.length - 1);
        const zoneFeatures = buildColorZoneLineFeatures({
          coordinates: allCoordinates,
          colorZones: trailStyle.colorZones,
          segmentTimings,
          fallbackColor: trailStyle.trailColor,
          maxCoordIndex: completedBaseIndex,
          partialEndpoint: !isCameraTransition && currentPosition ? [currentPosition.lon, currentPosition.lat] : null,
        });

        paintCompletedTrail({
          type: 'FeatureCollection',
          features: zoneFeatures,
        });
      } else {
        const completedBaseIndex = Math.max(0, Math.min(allCoordinates.length - 1, completedCoordinates.length - 2));
        const coloredFeatures = buildSegmentLineFeatures({
          coordinates: allCoordinates,
          segmentTimings,
          fallbackColor: trailStyle.trailColor,
          maxCoordIndex: completedBaseIndex,
          partialEndpoint: !isCameraTransition && currentPosition ? [currentPosition.lon, currentPosition.lat] : null,
          partialSegmentIndex: currentSegment?.segment.segmentIndex ?? null,
        });

        paintCompletedTrail(
          coloredFeatures.length > 0 || segmentTimings.length > 0
            ? {
                type: 'FeatureCollection',
                features: coloredFeatures,
              }
            : {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: completedCoordinates },
              }
        );
      }
    }

    if (isCameraTransition && currentSegment && (animationPhase === 'playing' || animationPhase === 'idle')) {
        const segment = currentSegment.segment;
      const to = allCoordinates[segment.endCoordIndex] as [number, number] | undefined;
      if (to) {
        if (!transitionStartRef.current || transitionStartRef.current.segmentIndex !== segment.segmentIndex) {
          const center = mapRef.current.getCenter();
          const startPose = chapterBasePoseRef.current ?? { center: [center.lng, center.lat], zoom: mapRef.current.getZoom(), pitch: mapRef.current.getPitch(), bearing: mapRef.current.getBearing() };
          const queriedStartElev = mapRef.current.queryTerrainElevation?.(startPose.center);
          transitionStartRef.current = {
            segmentIndex: segment.segmentIndex,
            pose: startPose,
            elevation: smoothedElevationRef.current ?? (typeof queriedStartElev === 'number' && Number.isFinite(queriedStartElev) ? queriedStartElev : null),
          };
        }
        const start = transitionStartRef.current.pose;
        const endProgress = segment.progressEndRatio ?? 1;
        const followMode = cameraMode === 'overview' ? 'follow' : cameraMode === 'cinematic' ? 'follow-behind' : cameraMode;
        const anchorWindow = cinematicAnchorSmoothingHalfWindow(cameraStability, totalDurationMs / 1000);
        const fallback = getPlaybackCameraPose({
          cameraMode: followMode,
          coordinates: cameraCoordinates,
          elevationData,
          followBehindZoomLevel,
          followBehindPitch,
          progress: endProgress,
          maxAutomaticZoom: compressionZoomLimit(cameraCoordinates, anchorWindow),
          durationSeconds: totalDurationMs / 1000,
          cinematicZoomOffset,
          cinematicPitchOffset,
        });
        const heading = cameraMode === 'cinematic' ? getSmoothedRouteHeadingDeg({ coordinates: cameraCoordinates, progress: endProgress, smoothingHalfWindow: anchorWindow, baselineHalfWidth: cinematicHeadingBaselineHalfWidth(anchorWindow) }) ?? getRouteBearingAtProgress(cameraCoordinates, endProgress) : 0;
        const cinematic = cameraMode === 'cinematic' ? getCinematicCameraPose({ keyframes: (cinematicKeyframes ?? []).filter((frame) => frame.scope !== 'local'), coordinates: cameraCoordinates, progress: endProgress, routeHeadingDeg: heading }) : null;
        const baseTarget = cinematic ?? (fallback && cameraMode === 'cinematic' ? { ...fallback, bearing: heading } : fallback);
        const target = baseTarget && cameraMode === 'aerial-follow' && aerialTerrainPlan?.length
          ? {
              ...baseTarget,
              bearing: terrainPlanBearing(aerialTerrainPlan, endProgress),
              pitch: terrainPlanPitch(aerialTerrainPlan, endProgress, baseTarget.pitch),
            }
          : baseTarget;
        const endZoom = target?.zoom ?? start.zoom;
        const endCenter = (cameraMode === 'cinematic' || cameraMode === 'aerial-follow') && target
          ? getSmoothedCameraAnchor({ coordinates: cameraCoordinates, progress: endProgress, smoothingHalfWindow: anchorWindow, markerPosition: to, zoom: target.zoom })
          : to;
        const endPose: TransitionCameraPose = { center: endCenter, zoom: endZoom, pitch: target?.pitch ?? start.pitch, bearing: target?.bearing ?? start.bearing };
        // The same fly path as the opening fly-in: how high it climbs depends on how far it goes, unless the user set it.
        const { zoom, pitch } = transitionSettings(segment);
        const peakZoom = zoom === undefined ? undefined : Math.max(mapRef.current.getMinZoom(), Math.min(mapRef.current.getMaxZoom(), zoom));
        const container = mapRef.current.getContainer?.();
        const viewportPx = Math.max(container?.clientWidth ?? 0, container?.clientHeight ?? 0) || 1000;
        const localP = Math.max(0, Math.min(1, currentSegment.localProgress ?? 0));
        const pose = transitionCameraPose(start, endPose, localP, { viewportPx, peakZoom, pitch });
        const cue = animationPhase === 'playing' ? locationChapterCameraCue?.current ?? null : null;
        const shotPose = cameraMode === 'aerial-follow' || cameraMode === 'cinematic'
          ? applyLocalCinematicShots({ basePose: pose, keyframes: cinematicKeyframes ?? [], coordinates: cameraCoordinates,
              progress: playbackProgress, routeHeadingDeg: getLocalShotHeading(cameraCoordinates, playbackProgress, cameraStability, totalDurationMs), totalDurationMs })
          : pose;
        const queriedEndElev = mapRef.current.queryTerrainElevation?.(to);
        const startElev = transitionStartRef.current.elevation;
        const endElev = typeof queriedEndElev === 'number' && Number.isFinite(queriedEndElev) ? queriedEndElev : null;
        const smoothP = localP * localP * (3 - 2 * localP);
        const transitionElev = startElev !== null && endElev !== null
          ? startElev + (endElev - startElev) * smoothP
          : endElev ?? startElev;
        mapRef.current.jumpTo({
          ...composeChapterPose(shotPose, cue),
          ...(transitionElev !== null ? { elevation: transitionElev } : {}),
        });
        chapterBasePoseRef.current = cue || chapterHandoffRef.current || shotPose !== pose ? pose : null;
        smoothedCenterRef.current = pose.center;
        smoothBearingRef.current = pose.bearing;
        targetBearingRef.current = pose.bearing;
        lastCameraFrameTimeRef.current = currentTimeMs;
        smoothedZoomTargetRef.current = pose.zoom;
        smoothedZoomRef.current = pose.zoom;
        smoothedPitchRef.current = pose.pitch;
        smoothedElevationRef.current = transitionElev;
      }
    } else if (
      animationPhase === 'playing'
      && cameraMode !== 'overview'
      && (isPlaying || isExporting || (cameraMode !== 'cinematic' && cameraMode !== 'aerial-follow'))
    ) {
      transitionStartRef.current = null;
      // The one dial cinematic mode has, in fractions of the whole replay.
      const anchorSmoothingHalfWindow = cinematicAnchorSmoothingHalfWindow(
        cameraStability,
        totalDurationMs / 1000,
      );

      // A cinematic shot follows the line the route takes over several
      // seconds of video, not the tangent at this instant — otherwise it
      // turns with every switchback, which is the shake this mode exists to
      // remove. Measured on a 206 km route as a 60 s clip, this reduces total
      // camera turning from 1780 degrees to 286, with no direction reversals
      // at all, against follow-behind's smoothed 921 degrees and 19.
      const cinematicHeadingDeg = cameraMode === 'cinematic'
        ? getSmoothedRouteHeadingDeg({
            coordinates: cameraCoordinates,
            progress: playbackProgress,
            smoothingHalfWindow: anchorSmoothingHalfWindow,
            baselineHalfWidth: cinematicHeadingBaselineHalfWidth(anchorSmoothingHalfWindow),
          }) ?? getRouteBearingAtProgress(cameraCoordinates, playbackProgress)
        : 0;

      // Cinematic mode has no procedural input to derive a pose from: it
      // splines through authored keyframes instead (CINEMATIC_CAMERA_PLAN.md
      // section 1). With no keyframes yet it falls back to follow-behind's
      // framing (section 7) so switching modes never produces a broken
      // camera — but it takes its *heading* from the long-baseline reading
      // above rather than follow-behind's.
      //
      // That distinction was a real bug: the whole smoothing chain is
      // bypassed in this mode (`usesRawPose`, on the grounds that an authored
      // spline needs no filtering), so borrowing follow-behind's pose whole
      // meant borrowing its raw per-frame heading with the smoothing that
      // makes it usable switched off. Cinematic-with-no-keyframes was
      // therefore *shakier* than follow-behind, which is the opposite of what
      // the mode is for.
      const cinematicFallbackPose = () => {
        const followBehindPose = getPlaybackCameraPose({
          cameraMode: 'follow-behind',
          coordinates: cameraCoordinates,
          elevationData,
          followBehindZoomLevel,
          followBehindPitch,
          progress: playbackProgress,
        });
        return followBehindPose && { ...followBehindPose, bearing: cinematicHeadingDeg };
      };

      const targetPose = cameraMode === 'cinematic'
        ? getCinematicCameraPose({
            keyframes: (cinematicKeyframes ?? []).filter((frame) => frame.scope !== 'local'),
            coordinates: cameraCoordinates,
            progress: playbackProgress,
            routeHeadingDeg: cinematicHeadingDeg,
          }) ?? cinematicFallbackPose()
        : getPlaybackCameraPose({
            cameraMode,
            coordinates: cameraCoordinates,
            elevationData,
            followBehindZoomLevel,
            followBehindPitch,
            progress: playbackProgress,
            // Long routes in short videos widen the automatic flight; see compressionZoomLimit.
            maxAutomaticZoom: compressionZoomLimit(cameraCoordinates, anchorSmoothingHalfWindow),
            durationSeconds: totalDurationMs / 1000,
            cinematicZoomOffset,
            cinematicPitchOffset,
          });
      if (!targetPose) return;
      if (cameraMode === 'aerial-follow' && aerialTerrainPlan?.length) {
        targetPose.bearing = terrainPlanBearing(aerialTerrainPlan, playbackProgress);
        targetPose.pitch = terrainPlanPitch(aerialTerrainPlan, playbackProgress, targetPose.pitch);
      }

      // Cinematic mode's pose is already smooth by construction (it comes
      // from a spline through authored keyframes, not a noisy input) — the
      // smoothing/deadband/rate-limiting machinery below exists to reject
      // noise this mode doesn't have, and would turn an authored move into a
      // stepped or laggy one. Bypass it the same way 'follow' already does.
      // CINEMATIC_CAMERA_PLAN.md section 5.
      const usesRawPose = shouldBypassProceduralCameraSmoothing(
        cameraMode,
        cinematicKeyframes?.filter((frame) => frame.scope !== 'local').length ?? 0,
      );

      // Follow the replay plan's evenly sampled forward heading. Raw GPX
      // bearings can jump at uneven samples and make tight turns feel abrupt.
      const reactivity = cameraReactivityFromStability(cameraStability);

      // The smoothing calls below cap how far the camera may move *per call*,
      // not per second — so calling them more often (a higher live frame rate,
      // or a higher export fps) previously made the camera move faster and
      // travel further over the same clip. Scale by the elapsed *simulated*
      // playback time since the last call (not wall-clock time) so the
      // camera's speed relative to the route stays constant. Wall-clock time
      // would be wrong here: deterministic export advances `currentTimeMs` by
      // a fixed step per encoded frame regardless of how long each frame
      // actually takes to render and encode, so the real elapsed time between
      // calls doesn't reflect the export fps at all.
      const deltaMs = lastCameraFrameTimeRef.current !== null
        ? currentTimeMs - lastCameraFrameTimeRef.current
        : null;
      lastCameraFrameTimeRef.current = currentTimeMs;
      // This effect also re-runs without the replay clock moving: anything
      // that re-renders the map (a photo hold re-renders the app on every
      // frame while the route is paused, live and in export) hands it fresh
      // props at the same `currentTimeMs`. No simulated time has passed, so
      // the smoothing must not advance. It used to step as if a whole 60fps
      // frame had elapsed on every re-render, so a hold of ~100 re-renders
      // carried zoom and pitch all the way to their targets behind the photo,
      // and playback then eased them back: the map pumped in and out at every
      // photo. `settleCinematicElevation` already holds still the same way.
      const isRepeatedFrame = deltaMs === 0;
      const frameTimeMultiplier = isRepeatedFrame ? 0 : deltaMs !== null ? frameTimeMultiplierFromDeltaMs(deltaMs) : 1;

      targetBearingRef.current = targetPose.bearing;
      smoothBearingRef.current = cameraMode === 'aerial-follow' && deltaMs !== null
        ? (isRepeatedFrame ? smoothBearingRef.current : smoothAerialBearing(smoothBearingRef.current, targetPose.bearing, deltaMs, cameraStability))
        : smoothBearing(
            smoothBearingRef.current,
            targetPose.bearing,
            undefined,
            undefined,
            reactivity,
            frameTimeMultiplier,
          );

      const cue = locationChapterCameraCue?.current ?? null;
      // An angle-only local shot does not own zoom. Use MapLibre's actual
      // rendered zoom, including terrain collision adjustments, just as the
      // automatic camera does outside the shot. Only a chapter or an
      // explicitly authored distance needs an independent uncomposed zoom.
      const hasAuthoredDistance = (cameraMode === 'aerial-follow' || cameraMode === 'cinematic')
        && (cinematicKeyframes?.some((frame) => frame.scope === 'local' && frame.zoomMode === 'custom') ?? false);
      const preserveUncomposedZoom = Boolean(cue || chapterHandoffRef.current || lastChapterStartRef.current !== null || hasAuthoredDistance);
      const currentZoom = cameraMode === 'aerial-follow' && smoothedZoomRef.current !== null
        ? smoothedZoomRef.current
        : cameraZoomSmoothingInput(mapRef.current.getZoom(), chapterBasePoseRef.current?.zoom ?? null, preserveUncomposedZoom);
      let newZoom: number;
      if (cameraMode === 'aerial-follow') {
        smoothedZoomTargetRef.current = targetPose.zoom;
        newZoom = isRepeatedFrame
          ? currentZoom
          : smoothAerialScalar(currentZoom, targetPose.zoom, deltaMs ?? 0, 140);
      } else {
        const stabilizedZoomTarget = smoothedZoomTargetRef.current === null || deltaMs === null
          ? targetPose.zoom
          : isRepeatedFrame ? smoothedZoomTargetRef.current : smoothZoomTarget(
              smoothedZoomTargetRef.current,
              targetPose.zoom,
              deltaMs,
              cameraStability,
            );
        smoothedZoomTargetRef.current = stabilizedZoomTarget;
        newZoom = smoothZoom(
          currentZoom,
          stabilizedZoomTarget,
          undefined,
          undefined,
          reactivity,
          frameTimeMultiplier,
        );
      }
      smoothedZoomRef.current = newZoom;

      const targetCappedPitch = cameraMode === 'aerial-follow' && aerialTerrainPlan?.length
        ? terrainPlanPitch(aerialTerrainPlan, playbackProgress, targetPose.pitch)
        : targetPose.pitch;
      const currentPitch = cameraMode === 'aerial-follow' && smoothedPitchRef.current !== null
        ? smoothedPitchRef.current
        : (chapterBasePoseRef.current?.pitch ?? mapRef.current.getPitch());
      const newPitch = cameraMode === 'aerial-follow'
        ? (isRepeatedFrame ? currentPitch : smoothAerialScalar(currentPitch, targetCappedPitch, deltaMs ?? 0, 140))
        : smoothPitch(currentPitch, targetCappedPitch, undefined, undefined, reactivity, frameTimeMultiplier);
      smoothedPitchRef.current = newPitch;

      // Chase the marker's exact position the same way live playback used to
      // get "for free" from re-triggering `map.easeTo({ center, duration: 100 })`
      // every animation frame (see smoothCoordinate's doc comment for why that
      // can't be used directly during export). Compute it by hand here so both
      // paths land on the same rendered position.
      const targetCenter: [number, number] = [currentPosition.lon, currentPosition.lat];
      const centerChaseDuration = cameraMode === 'aerial-follow' ? 900 : cameraCenterChaseDurationFromStability(cameraStability);
      const aerialAim = cameraMode === 'aerial-follow'
        ? smoothRoutePosition(cameraCoordinates, playbackProgress, 0.3 / Math.max(1, totalDurationMs / 1000)) ?? targetCenter
        : targetCenter;
      const chasedCenter = smoothedCenterRef.current === null || deltaMs === null
        ? aerialAim
        : isRepeatedFrame ? smoothedCenterRef.current : smoothCoordinate(smoothedCenterRef.current, aerialAim, deltaMs, centerChaseDuration);
      // Cinematic mode does not chase the marker at all. A chase is a lag
      // filter, and a lagged centre falls out of step with a pose that jumps
      // straight to its spline value — that mismatch is what made the marker
      // appear to slide off the track. It also cannot help with the real
      // problem: welded to the marker or trailing behind it, the camera still
      // reproduces every switchback, because the path it is following is the
      // one with the switchbacks in it.
      //
      // Smooth the *path* instead, symmetrically, using route that is still
      // to come as well as route already travelled — which a live camera
      // could never do, and which costs no lag precisely because it is
      // symmetric. The marker stays exactly on its trace and weaves inside
      // the frame; the frame itself glides. See cinematicCameraAnchor.ts.
      const rawSmoothedCenter = cameraMode === 'cinematic' || cameraMode === 'aerial-follow'
        ? getSmoothedCameraAnchor({
            coordinates: cameraCoordinates,
            progress: playbackProgress,
            smoothingHalfWindow: anchorSmoothingHalfWindow,
            markerPosition: targetCenter,
            zoom: newZoom,
          })
        : chasedCenter;
      // In automatic aerial-follow, a light 120 ms glide absorbs any residual
      // frame-to-frame micro-wobble from the outer marker-framing guard without
      // introducing noticeable lag.
      const smoothedCenter = cameraMode === 'aerial-follow' && smoothedCenterRef.current && deltaMs !== null
        ? (isRepeatedFrame ? smoothedCenterRef.current : smoothCoordinate(smoothedCenterRef.current, rawSmoothedCenter, deltaMs, 120))
        : rawSmoothedCenter;
      smoothedCenterRef.current = smoothedCenter;

      // With 3D terrain the marker is drawn on the terrain surface, while the
      // camera aims at the centre point's elevation. Apply the height together
      // with the complete pose below. setCenterElevation itself calls jumpTo:
      // using it first applies the new height at the OLD centre/zoom/pitch,
      // invokes terrain collision correction, and publishes a second camera
      // move every playback frame. `queryTerrainElevation` already
      // includes the terrain exaggeration and returns null when terrain is
      // off, in which case we leave the elevation alone.
      //
      // Read that height as an average over a span of route rather than from
      // the single point under the marker: at this compression one frame covers
      // tens of metres of ground, so sampling one point tracked every hummock
      // in the terrain mesh and the view bobbed constantly. Averaging
      // symmetrically leaves constant gradient untouched, so this costs no
      // accuracy on a climb — see cameraUtils' TERRAIN_SAMPLE_INDEX_OFFSETS for
      // why a time-based lag is the wrong tool here.
      // Fractional base index, and interpolated sample positions with it: this
      // window is read every frame but the route only has a sample every sixth
      // one, so rounding here would slide it a whole sample at a time and step
      // the averaged height ten times a second.
      const sampleBaseIndex = Math.max(0, Math.min(1, playbackProgress))
        * Math.max(0, cameraCoordinates.length - 1);
      let elevationSum = 0;
      let elevationSamples = 0;

      // Cinematic and automatic aerial-follow height both follow a symmetric
      // spatial average along the route, followed by a gentle settle filter so
      // DEM tile edges never cause vertical "tickeling" / micro-jitter.
      const shotInfluence = cameraMode === 'aerial-follow'
        ? localShotInfluence(localShotTimings, playbackProgress * totalDurationMs) : 0;
      if (cameraMode === 'cinematic' || cameraMode === 'aerial-follow') {
        const baseHalfWindowSeconds = cameraMode === 'aerial-follow'
          ? 0.8 + 0.75 * (1 - Math.max(0, Math.min(1, cameraStability)))
          : 0.15 + 0.75 * (1 - Math.max(0, Math.min(1, cameraStability)));
        // Blend into a wider spatial average during local shots in ONE single pass
        // instead of querying the terrain mesh twice per frame.
        const halfWindowSeconds = baseHalfWindowSeconds + (4.5 - baseHalfWindowSeconds) * shotInfluence;
        const sampled = getCinematicCenterElevation({
          coordinates: cameraMode === 'cinematic' ? cinematicElevationPath : cameraCoordinates,
          // Sample center height on the route itself in aerial-follow so
          // smoothedCenter cutting across jagged off-road mountain walls
          // never pulls the camera elevation up and down.
          center: cameraMode === 'aerial-follow' ? targetCenter : smoothedCenter,
          progress: playbackProgress,
          halfWindow: halfWindowSeconds / Math.max(1, totalDurationMs / 1000),
          maxDeviationMeters: visibleWidthMetersAtZoom(newZoom, smoothedCenter[1]) * (cameraMode === 'aerial-follow' ? 0.25 : 0.08),
          readElevation: (position) => mapRef.current!.queryTerrainElevation(position),
        });
        if (sampled !== null) {
          elevationSum = sampled;
          elevationSamples = 1;
        }
      } else if (usesRawPose) {
        // Unfiltered follow mode aims directly at its current center.
        const sampled = mapRef.current.queryTerrainElevation([smoothedCenter[0], smoothedCenter[1]]);
        if (typeof sampled === 'number' && Number.isFinite(sampled)) {
          elevationSum = sampled;
          elevationSamples = 1;
        }
      } else {
        for (const offset of TERRAIN_SAMPLE_INDEX_OFFSETS) {
          const coordinate = getInterpolatedRouteCoordinate(cameraCoordinates, sampleBaseIndex + offset);
          if (!coordinate) continue;

          const sampled = mapRef.current.queryTerrainElevation([coordinate[0], coordinate[1]]);
          if (typeof sampled === 'number' && Number.isFinite(sampled)) {
            elevationSum += sampled;
            elevationSamples++;
          }
        }
      }

      let centerElevation: { elevation?: number } = {};

      if (cameraMode === 'cinematic' || cameraMode === 'aerial-follow') {
        const rawTargetElevation = elevationSamples > 0 ? elevationSum / elevationSamples : null;
        // In aerial-follow, add a gentle exponential low-pass (220 ms) before
        // rate-limiting so small DEM tile/mesh ripples never cause vertical bobbing.
        const filteredElevation = cameraMode === 'aerial-follow'
          && rawTargetElevation !== null
          && smoothedElevationRef.current !== null
          && deltaMs !== null
          && deltaMs > 0
          ? smoothedElevationRef.current + (rawTargetElevation - smoothedElevationRef.current) * (1 - Math.exp(-deltaMs / 220))
          : rawTargetElevation;
        const settled = settleCinematicElevation(
          smoothedElevationRef.current,
          filteredElevation,
          deltaMs,
          Boolean(mapRef.current.getTerrain()),
        );
        smoothedElevationRef.current = settled;
        if (settled !== null) centerElevation = { elevation: settled };
      } else if (elevationSamples > 0) {
        const averaged = elevationSum / elevationSamples;
        const previousElevation = smoothedElevationRef.current;
        const settled = usesRawPose || previousElevation === null || deltaMs === null
          ? averaged
          : limitRateOfChange(previousElevation, averaged, deltaMs, MAX_CENTER_ELEVATION_RATE_M_PER_S);

        smoothedElevationRef.current = settled;
        centerElevation = { elevation: settled };
      } else {
        smoothedElevationRef.current = null;
      }

      if (recordedElevationEnabled && currentPosition && Number.isFinite(currentPosition.elevation)) {
        const terrain = mapRef.current.queryTerrainElevation([currentPosition.lon, currentPosition.lat]);
        centerElevation = { elevation: terrain == null ? currentPosition.elevation : Math.max(currentPosition.elevation, terrain + 1) };
      }

      // Apply the already-smoothed pose with `jumpTo` rather than `easeTo` in
      // both live playback and export. `easeTo` used to be how live playback
      // got its center-panning smoothing, but that made it diverge from
      // export (which must render a fully-settled pose per encoded frame, so
      // it always used `jumpTo`) — the live preview looked stable while the
      // export was visibly twitchier, since it was missing that lag. Now that
      // `smoothedCenter` reproduces the same lag deterministically, both
      // paths apply identical values the same way.
      const cappedPitch = cameraMode === 'aerial-follow' && aerialTerrainPlan?.length
        ? terrainPlanPitch(aerialTerrainPlan, playbackProgress, newPitch)
        : newPitch;
      const playbackPose = {
        ...targetPose,
        ...centerElevation,
        center: smoothedCenter,
        zoom: (usesRawPose ? targetPose.zoom : newZoom),
        pitch: usesRawPose ? targetPose.pitch : cappedPitch,
        bearing: usesRawPose || (cameraMode === 'aerial-follow' && Boolean(aerialTerrainPlan?.length))
          ? targetPose.bearing
          : smoothBearingRef.current,
      };
      // Pure readings of the automatic bearing and the route heading at any
      // progress, so a shot transition can keep turning one way (see
      // continuousBearingDelta). Both match what this frame applies: the
      // aerial bearing is the planned one, and a legacy authored track is
      // applied raw.
      const routeHeadingAt = (progress: number) => getLocalShotHeading(cameraCoordinates, progress, cameraStability, totalDurationMs);
      const authoredKeyframes = (cinematicKeyframes ?? []).filter((frame) => frame.scope !== 'local');
      const baseBearingAt = cameraMode === 'aerial-follow' && aerialTerrainPlan?.length
        ? (progress: number) => terrainPlanBearing(aerialTerrainPlan, progress)
        : cameraMode === 'cinematic' && usesRawPose
          ? (progress: number) => getCinematicCameraPose({ keyframes: authoredKeyframes, coordinates: cameraCoordinates,
              progress, routeHeadingDeg: routeHeadingAt(progress) })?.bearing ?? null
          : undefined;
      const shotPose = cameraMode === 'aerial-follow' || cameraMode === 'cinematic'
        ? applyLocalCinematicShots({ basePose: playbackPose, keyframes: cinematicKeyframes ?? [],
            coordinates: cameraCoordinates, progress: playbackProgress,
            routeHeadingDeg: routeHeadingAt(playbackProgress), totalDurationMs,
            baseBearingAt, routeHeadingAt: baseBearingAt ? routeHeadingAt : undefined })
        : playbackPose;
      mapRef.current.jumpTo(composeChapterPose(shotPose, cue));
      // Keep the unmodified automatic pose as the input to the next frame's
      // smoothing while a local shot is active, so the overlay cannot feed back.
      chapterBasePoseRef.current = cue || chapterHandoffRef.current || shotPose !== playbackPose ? playbackPose : null;
    } else {
      if (!isCameraTransition) transitionStartRef.current = null;
      // Playback is paused/idle or a new export is starting: don't let a gap
      // since the last frame (e.g. time spent paused) be read as an elapsed
      // delta once playback resumes.
      lastCameraFrameTimeRef.current = null;
      smoothedZoomTargetRef.current = null;
      smoothedZoomRef.current = null;
      smoothedPitchRef.current = null;
      chapterBasePoseRef.current = null;
      chapterRenderedPoseRef.current = null;
      chapterRenderedTimeRef.current = null;
      lastChapterStartRef.current = null;
      chapterHandoffRef.current = null;
    }

    setCameraPosition({
      lat: mapRef.current.getCenter().lat,
      lon: mapRef.current.getCenter().lng,
      zoom: mapRef.current.getZoom(),
      pitch: mapRef.current.getPitch(),
      bearing: mapRef.current.getBearing(),
    });
  }, [
    activeTrack,
    activeTextAnnotationId,
    allCoordinates,
    animationPhase,
    cameraMode,
    cameraStability,
    cameraCoordinates,
    aerialTerrainPlan,
    cinematicKeyframes,
    cinematicElevationPath,
    localShotTimings,
    completedCoordinates,
    computedJourney,
    currentIcon,
    currentPosition,
    recordedElevationEnabled,
    currentSegment,
    currentTimeMs,
    currentTrackColor,
    currentTrackName,
    elevationData,
    exportFrame,
    followBehindZoomLevel,
    followBehindPitch,
    cinematicZoomOffset,
    cinematicPitchOffset,
    isExporting,
    isPlaying,
    isInTransport,
    transportModelsEnabled,
    isMapLoaded,
    locationChapterCameraCue,
    mapRef,
    markerRef,
    markerTransitionAnchor,
    playbackProgress,
    segmentTimings,
    setCameraPosition,
    sharedComparisonColors,
    smoothBearingRef,
    targetBearingRef,
    totalDurationMs,
    trailStyle,
  ]);

  useEffect(() => {
    if (!mapRef.current || !isMapLoaded) return;

    if (cameraMode === 'overview' && allCoordinates.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      allCoordinates.forEach((coordinate) => bounds.extend(coordinate as [number, number]));
      mapRef.current.fitBounds(bounds, { padding: getMapFitPadding(mapRef.current, 100), duration: 500 });
    }
  }, [allCoordinates, cameraMode, isMapLoaded, mapRef]);

  useEffect(() => {
    if (!mapRef.current || !isMapLoaded) return;

    // The fly-in must finish on the same pose used by the first playback
    // frame (see getIntroCameraPose's own comment on this), so cinematic
    // mode targets its first keyframe's pose here rather than the
    // follow-behind intro target.
    let introPose = cameraMode === 'cinematic'
      ? getCinematicCameraPose({
          keyframes: (cinematicKeyframes ?? []).filter((frame) => frame.scope !== 'local'),
          coordinates: cameraCoordinates,
          progress: 0,
          routeHeadingDeg: getRouteBearingAtProgress(cameraCoordinates, 0),
        }) ?? getIntroCameraPose({
          cameraMode: 'follow-behind',
          coordinates: cameraCoordinates,
          elevationData,
          followBehindZoomLevel,
          followBehindPitch,
          progress: 0,
        })
      : getIntroCameraPose({
          cameraMode,
          coordinates: cameraCoordinates,
          elevationData,
          followBehindZoomLevel,
          followBehindPitch,
          progress: 0,
          // Land the fly-in on the same widened framing playback starts with.
          maxAutomaticZoom: compressionZoomLimit(cameraCoordinates, cinematicAnchorSmoothingHalfWindow(cameraStability, totalDurationMs / 1000)),
          durationSeconds: totalDurationMs / 1000,
          cinematicZoomOffset,
          cinematicPitchOffset,
        });

    if (introPose && cameraMode === 'aerial-follow' && aerialTerrainPlan?.length) {
      introPose.bearing = terrainPlanBearing(aerialTerrainPlan, 0);
      introPose.pitch = terrainPlanPitch(aerialTerrainPlan, 0, introPose.pitch);
    }

    if (introPose && (cameraMode === 'aerial-follow' || cameraMode === 'cinematic')) {
      introPose = applyLocalCinematicShots({ basePose: introPose, keyframes: cinematicKeyframes ?? [], coordinates: cameraCoordinates,
        progress: 0, routeHeadingDeg: getLocalShotHeading(cameraCoordinates, 0, cameraStability, totalDurationMs), totalDurationMs });
    }

    if (animationPhase === 'intro' && introPose) {
      locationChapterIntroProgressRef.current = 0;
      const duration = getIntroDuration(locationChapters, { introEnabled, introDurationSeconds });
      const map = mapRef.current;
      map.stop();
      if (duration <= 0) {
        map.jumpTo(introPose);
        smoothBearingRef.current = introPose.bearing;
        targetBearingRef.current = introPose.bearing;
        return;
      }
      const introStartPose = introStartOverride ?? getDeterministicIntroStartPose({
        coordinates: allCoordinates,
        introTo: introPose,
        introStartZoom,
      });
      if (introStartPose) map.jumpTo(introStartPose);
      const stages = introStageOverrides?.length ? introStageOverrides : introRegionOverride && introStartPose ? [introStartPose, introRegionOverride] : [];
      let cancelled = false;
      let pending: (() => void) | undefined;
      const smooth = (value: number) => { const x = Math.max(0, Math.min(1, value)); return x * x * (3 - 2 * x); };
      const playStage = (index: number) => {
        if (cancelled) return;
        const count = Math.max(1, stages.length);
        const flyStart = LOCATION_INTRO_FINAL_FLY_START;
        const slot = flyStart / count;
        const start = index * slot;
        if (index < stages.length - 1) {
          pending = () => { pending = undefined; playStage(index + 1); };
          map.once('moveend', pending);
          map.easeTo({ ...stages[index + 1], duration: duration * slot, easing: (value) => {
            locationChapterIntroProgressRef.current = start + value * slot;
            return smooth((value - .5) / .5);
          } });
        } else {
          const length = 1 - start;
          map.flyTo({ ...introPose, duration: duration * length, easing: (value) => {
            const progress = start + value * length;
            locationChapterIntroProgressRef.current = progress;
            return stages.length ? smooth((progress - flyStart) / (1 - flyStart))
              : locationChapters?.level && locationChapters.level !== 'off' ? locationIntroEasing(value, false) : defaultIntroEasing(value);
          } });
        }
      };
      playStage(0);

      smoothBearingRef.current = introPose.bearing;
      targetBearingRef.current = introPose.bearing;
      return () => { cancelled = true; if (pending) map.off('moveend', pending); };
    } else if (animationPhase === 'outro' && cameraMode !== 'overview' && allCoordinates.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      allCoordinates.forEach((coordinate) => bounds.extend(coordinate as [number, number]));
      mapRef.current.fitBounds(bounds, {
        padding: exportFrame ? getExportFrameFitPadding(exportFrame) : getMapFitPadding(mapRef.current, 100),
        pitch: 45,
        bearing: 0,
        duration: OUTRO_DURATION,
        easing: (value) => 1 - Math.pow(1 - value, 2),
      } as maplibregl.FitBoundsOptions);
    } else if (animationPhase === 'idle' && !isExporting && cameraMode !== 'cinematic' && !(cameraMode === 'aerial-follow' && cinematicKeyframes?.some((frame) => frame.scope === 'local')) && allCoordinates.length > 0) {
      // Cinematic authoring happens while paused: the whole point is to pose
      // a precise shot and capture it. Snapping back to the full-route
      // overview every time this effect re-runs (e.g. a keyframe is added,
      // changing `cinematicKeyframes`) would yank away the framing the user
      // just composed.
      const bounds = new maplibregl.LngLatBounds();
      allCoordinates.forEach((coordinate) => bounds.extend(coordinate as [number, number]));
      mapRef.current.fitBounds(bounds, { padding: getMapFitPadding(mapRef.current, 100), duration: 1000 });
    }
  }, [
    allCoordinates,
    animationPhase,
    cameraMode,
    introStartOverride,
    introRegionOverride,
    introStageOverrides,
    locationChapters,
    cameraCoordinates,
    aerialTerrainPlan,
    cinematicKeyframes,
    totalDurationMs,
    cameraStability,
    elevationData,
    exportFrame,
    followBehindZoomLevel,
    followBehindPitch,
    cinematicZoomOffset,
    cinematicPitchOffset,
    introEnabled,
    introStartZoom,
    introDurationSeconds,
    isExporting,
    isMapLoaded,
    mapRef,
    smoothBearingRef,
    targetBearingRef,
  ]);
}
