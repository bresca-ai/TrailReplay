import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Camera, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import { formatDuration } from '@/utils/units';
import { trackEvent } from '@/utils/analytics';
import { createId } from '@/utils/id';
import { mapGlobalRef } from '@/utils/mapRef';
import {
  CINEMATIC_PITCH_MAX,
  CINEMATIC_PITCH_MIN,
  CINEMATIC_ZOOM_MAX,
  CINEMATIC_ZOOM_MIN,
  deriveCinematicKeyframeProgress,
  getLocalShotTimings,
  LOCAL_SHOT_MAX_HOLD_MS,
  type CinematicCameraKeyframe,
  type CinematicKeyframeFrame,
} from '@/utils/cinematicCameraPlan';
import { extractAutoCameraPlanes, type AutoCameraPlane } from '@/utils/autoCameraPlanes';
import { getReadyAerialTerrainPlan } from '@/utils/aerialTerrainPlan';
import { getRouteBearingAtProgress } from '@/utils/replayCameraPlan';
import { compressionZoomLimit } from '@/utils/cinematicCameraAnchor';
import { cinematicAnchorSmoothingHalfWindow } from '@/components/map/cameraUtils';
import { getCachedComputedJourney } from '@/hooks/useComputedJourney';
import { getJourneyElevationData, segmentAnchorForRouteDistance } from '@/utils/journeyUtils';
import {
  buildAutoCameraCurvePath,
  buildElevationSvgPath,
  chooseTickStepSeconds,
  normalizeAngle,
  PLANE_KIND_KEYS,
  shortestAngleDelta,
  type DragGesture,
  type DragMode,
  type InspectedItem,
} from './cameraTimelineUtils';
import { AutoPlaneInspector, CustomShotInspector } from './CameraTimelineInspector';

export function CameraTimeline() {
  const { t } = useI18n();
  // Subscribe ONLY to non-60fps slices so playback never triggers React re-renders.
  const totalDuration = useAppStore((state) => state.playback.totalDuration);
  const routeTimingMode = useAppStore((state) => state.playback.routeTimingMode);
  const tracks = useAppStore((state) => state.tracks);
  const journeySegments = useAppStore((state) => state.journeySegments);
  const keyframes = useAppStore((state) => state.cinematicCameraKeyframes);
  const cinematicZoomOffset = useAppStore((state) => state.cameraSettings.cinematicZoomOffset);
  const cinematicPitchOffset = useAppStore((state) => state.cameraSettings.cinematicPitchOffset);
  const cameraStability = useAppStore((state) => state.cameraSettings.cameraStability);
  const seekToProgress = useAppStore((state) => state.seekToProgress);
  const addCinematicCameraKeyframe = useAppStore((state) => state.addCinematicCameraKeyframe);
  const updateCinematicCameraKeyframe = useAppStore((state) => state.updateCinematicCameraKeyframe);
  const removeCinematicCameraKeyframe = useAppStore((state) => state.removeCinematicCameraKeyframe);
  const clearCinematicCameraKeyframes = useAppStore((state) => state.clearCinematicCameraKeyframes);
  const setCameraSettings = useAppStore((state) => state.setCameraSettings);

  const [collapsed, setCollapsed] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 1024 : false));
  const [showAutoPlanes, setShowAutoPlanes] = useState(true);
  const [zoomPxPerSec, setZoomPxPerSec] = useState<number | null>(null);
  const [viewportWidth, setViewportWidth] = useState(720);
  const [selectedProgress, setSelectedProgress] = useState(() => useAppStore.getState().playback.progress);
  const [dragPreview, setDragPreview] = useState<{ keyframeId: string; progress: number; holdDurationMs: number } | null>(null);
  const [inspectedItem, setInspectedItem] = useState<InspectedItem | null>(null);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const timeTextRef = useRef<HTMLSpanElement>(null);
  const gestureRef = useRef<DragGesture | null>(null);

  const totalMs = Math.max(1000, totalDuration);
  const totalSeconds = totalMs / 1000;

  // Imperatively update playhead & time readout at 60fps with ZERO React re-renders.
  useEffect(() => {
    const syncDom = (progress: number, isPlaying: boolean) => {
      if (playheadRef.current) playheadRef.current.style.left = `${progress * 100}%`;
      if (timeTextRef.current) {
        timeTextRef.current.textContent = `${formatDuration(progress * totalSeconds)} / ${formatDuration(totalSeconds)}`;
      }
      const scroller = scrollerRef.current;
      const lane = laneRef.current;
      if (scroller && lane && lane.clientWidth > scroller.clientWidth + 4) {
        const playheadX = progress * lane.clientWidth;
        const margin = scroller.clientWidth * 0.15;
        if (playheadX < scroller.scrollLeft + margin || playheadX > scroller.scrollLeft + scroller.clientWidth - margin) {
          scroller.scrollLeft = Math.max(0, playheadX - scroller.clientWidth * 0.35);
        }
      }
      if (!isPlaying) {
        setSelectedProgress((prev) => (Math.abs(prev - progress) > 0.002 ? progress : prev));
      }
    };
    const initial = useAppStore.getState().playback;
    syncDom(initial.progress, initial.isPlaying);
    return useAppStore.subscribe((state, prev) => {
      if (state.playback.progress !== prev.playback.progress || state.playback.isPlaying !== prev.playback.isPlaying) {
        syncDom(state.playback.progress, state.playback.isPlaying);
      }
    });
  }, [totalSeconds, collapsed]);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const update = () => setViewportWidth(Math.max(320, node.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [collapsed]);

  useEffect(() => {
    if (!inspectedItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInspectedItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedItem]);

  // Compute downsampled route geometry ONLY when tracks/segments change.
  const routeData = useMemo(() => {
    const journey = getCachedComputedJourney(journeySegments, tracks);
    if (!journey || journey.coordinates.length < 2) {
      return { journey: null, coordinates: [] as number[][], elevationData: [] as Array<{ elevation: number; progress?: number }> };
    }
    const sampleCount = Math.min(201, Math.max(61, journey.coordinates.length));
    const coordinates: number[][] = [];
    for (let i = 0; i < sampleCount; i++) {
      const idx = Math.round((i / (sampleCount - 1)) * (journey.coordinates.length - 1));
      const coord = journey.coordinates[idx];
      if (coord) coordinates.push([coord.lon, coord.lat]);
    }
    const rawElevation = getJourneyElevationData(journey.coordinates, journey.segmentTimings, routeTimingMode);
    const elevationData: Array<{ elevation: number; progress?: number }> = [];
    if (rawElevation.length > 0) {
      const elevSampleCount = Math.min(sampleCount, rawElevation.length);
      for (let i = 0; i < elevSampleCount; i++) {
        const idx = Math.round((i / Math.max(1, elevSampleCount - 1)) * (rawElevation.length - 1));
        const sample = rawElevation[idx];
        if (sample) elevationData.push({ elevation: sample.elevation, progress: sample.progress });
      }
    }
    return { journey, coordinates, elevationData };
  }, [tracks, journeySegments, totalDuration, routeTimingMode]);

  const customRows = useMemo(() => (routeData.journey
    ? keyframes
      .map((keyframe) => {
        const progress = deriveCinematicKeyframeProgress(
          keyframe.anchor,
          routeData.journey!.segmentTimings,
          routeData.journey!.coordinates,
          routeTimingMode,
        );
        return progress === null ? null : { keyframe, progress };
      })
      .filter((entry): entry is { keyframe: CinematicCameraKeyframe; progress: number } => entry !== null)
      .sort((a, b) => a.progress - b.progress)
    : []), [routeData.journey, keyframes, routeTimingMode]);

  const effectiveCustomRows = useMemo(() => customRows.map((row) => (
    dragPreview && dragPreview.keyframeId === row.keyframe.id
      ? { keyframe: { ...row.keyframe, holdDurationMs: dragPreview.holdDurationMs }, progress: dragPreview.progress }
      : row
  )), [customRows, dragPreview]);

  const shotTimings = useMemo(() => getLocalShotTimings(
    effectiveCustomRows.map(({ keyframe, progress }) => ({
      id: keyframe.id, progress, scope: keyframe.scope, holdDurationMs: keyframe.holdDurationMs,
    })),
    totalMs,
  ), [effectiveCustomRows, totalMs]);

  const { autoPlanes, cameraCurvePath } = useMemo(() => {
    if (routeData.coordinates.length < 2) return { autoPlanes: [], cameraCurvePath: '' };
    const maxAutomaticZoom = compressionZoomLimit(
      routeData.coordinates,
      cinematicAnchorSmoothingHalfWindow(cameraStability, totalSeconds),
    );
    const plan = getReadyAerialTerrainPlan(routeData.coordinates);
    return {
      autoPlanes: extractAutoCameraPlanes({
        coordinates: routeData.coordinates,
        elevationData: routeData.elevationData,
        aerialTerrainPlan: plan,
        maxAutomaticZoom,
        durationSeconds: totalSeconds,
        cinematicZoomOffset,
        cinematicPitchOffset,
      }),
      cameraCurvePath: buildAutoCameraCurvePath(
        routeData.coordinates,
        routeData.elevationData,
        plan,
        maxAutomaticZoom,
        totalSeconds,
        cinematicZoomOffset,
        cinematicPitchOffset,
      ),
    };
  }, [routeData.coordinates, routeData.elevationData, cameraStability, cinematicZoomOffset, cinematicPitchOffset, totalSeconds]);

  const visiblePillCount = (showAutoPlanes ? autoPlanes.length : 0) + customRows.length;
  const minLaneWidth = Math.max(viewportWidth, totalSeconds > 90 ? Math.ceil(totalSeconds * 8) : 0, visiblePillCount * 76);
  const minZoomPxPerSec = minLaneWidth / Math.max(1, totalSeconds);
  const laneWidth = zoomPxPerSec === null ? minLaneWidth : Math.max(minLaneWidth, Math.ceil(totalSeconds * zoomPxPerSec));
  const isAtMinZoom = laneWidth <= minLaneWidth + 1;

  const elevationPath = useMemo(() => buildElevationSvgPath(routeData.elevationData), [routeData.elevationData]);
  const tickStep = chooseTickStepSeconds(totalSeconds, laneWidth);
  const ticks = useMemo(() => {
    const list: number[] = [];
    for (let s = 0; s <= totalSeconds; s += tickStep) list.push(s);
    return list;
  }, [totalSeconds, tickStep]);

  const inspectedAutoPlane = inspectedItem?.kind === 'auto'
    ? autoPlanes.find((plane) => plane.id === inspectedItem.planeId) ?? null
    : null;
  const inspectedCustomIndex = inspectedItem?.kind === 'custom'
    ? customRows.findIndex((row) => row.keyframe.id === inspectedItem.keyframeId)
    : -1;
  const inspectedCustomRow = inspectedCustomIndex >= 0 ? customRows[inspectedCustomIndex] : null;

  const handleCustomizeAutoPlane = (plane: AutoCameraPlane) => {
    if (!routeData.journey) return;
    const anchor = segmentAnchorForRouteDistance(routeData.journey.segmentTimings, routeData.journey.totalDistance * plane.progress);
    if (!anchor) return;
    const headingHere = getRouteBearingAtProgress(routeData.coordinates, plane.progress);
    const id = createId('keyframe');
    addCinematicCameraKeyframe({
      id,
      anchor: { routeSegmentId: anchor.segmentId, routeSegmentDistance: anchor.segmentDistance },
      bearingDeg: shortestAngleDelta(headingHere, plane.bearing),
      pitchDeg: plane.pitch,
      zoom: plane.zoom,
      frame: 'route',
      easing: 'smooth',
      scope: 'local',
      holdDurationMs: 2500,
      zoomMode: 'custom',
    });
    seekToProgress(plane.progress);
    setInspectedItem({ kind: 'custom', keyframeId: id });
    trackEvent('cinematic_keyframe_saved', { keyframe_action: 'added', capture_source: 'auto_plane', keyframe_count: keyframes.length + 1 });
  };

  const handleUseCurrentMapView = (keyframe: CinematicCameraKeyframe, progress: number) => {
    const map = mapGlobalRef.current;
    if (!map) return;
    const headingHere = routeData.coordinates.length > 1 ? getRouteBearingAtProgress(routeData.coordinates, progress) : 0;
    const absoluteBearing = normalizeAngle(map.getBearing());
    updateCinematicCameraKeyframe(keyframe.id, {
      bearingDeg: keyframe.frame === 'route' ? shortestAngleDelta(headingHere, absoluteBearing) : absoluteBearing,
      pitchDeg: Math.max(CINEMATIC_PITCH_MIN, Math.min(CINEMATIC_PITCH_MAX, map.getPitch())),
      zoom: Math.max(CINEMATIC_ZOOM_MIN, Math.min(CINEMATIC_ZOOM_MAX, map.getZoom())),
      zoomMode: 'custom',
    });
  };

  const handleChangeFrame = (keyframe: CinematicCameraKeyframe, progress: number, nextFrame: CinematicKeyframeFrame) => {
    if (keyframe.frame === nextFrame) return;
    const headingHere = routeData.coordinates.length > 1 ? getRouteBearingAtProgress(routeData.coordinates, progress) : 0;
    const absoluteBearingDeg = keyframe.frame === 'route' ? normalizeAngle(headingHere + keyframe.bearingDeg) : keyframe.bearingDeg;
    updateCinematicCameraKeyframe(keyframe.id, {
      frame: nextFrame,
      bearingDeg: nextFrame === 'route' ? shortestAngleDelta(headingHere, absoluteBearingDeg) : absoluteBearingDeg,
    });
  };

  const handleLaneClick = (event: PointerEvent<HTMLDivElement>) => {
    if (gestureRef.current || !laneRef.current) return;
    const rect = laneRef.current.getBoundingClientRect();
    setInspectedItem(null);
    seekToProgress(Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))));
  };

  const startDrag = (event: PointerEvent<HTMLElement>, keyframe: CinematicCameraKeyframe, progress: number, mode: DragMode) => {
    event.stopPropagation();
    if (!laneRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const initialHoldMs = keyframe.holdDurationMs ?? 2000;
    gestureRef.current = {
      keyframeId: keyframe.id, mode, clientX: event.clientX, initialProgress: progress, initialHoldMs,
      laneWidth: Math.max(1, laneRef.current.getBoundingClientRect().width),
    };
    setDragPreview({ keyframeId: keyframe.id, progress, holdDurationMs: initialHoldMs });
  };

  const onDragMove = (event: PointerEvent<HTMLElement>) => {
    const active = gestureRef.current;
    if (!active) return;
    event.stopPropagation();
    const deltaProgress = (event.clientX - active.clientX) / active.laneWidth;
    if (active.mode === 'move') {
      setDragPreview({ keyframeId: active.keyframeId, progress: Math.max(0, Math.min(1, active.initialProgress + deltaProgress)), holdDurationMs: active.initialHoldMs });
    } else {
      const deltaMs = deltaProgress * totalMs * (active.mode === 'hold-end' ? 2 : -2);
      const nextHold = Math.max(0, Math.min(LOCAL_SHOT_MAX_HOLD_MS, Math.round((active.initialHoldMs + deltaMs) / 250) * 250));
      setDragPreview({ keyframeId: active.keyframeId, progress: active.initialProgress, holdDurationMs: nextHold });
    }
  };

  const onDragEnd = (event: PointerEvent<HTMLElement>) => {
    const active = gestureRef.current;
    if (!active) return;
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const finalPreview = dragPreview;
    gestureRef.current = null;
    setDragPreview(null);
    if (!finalPreview) return;

    if (Math.abs(event.clientX - active.clientX) < 3) {
      seekToProgress(active.initialProgress);
      setInspectedItem((prev) => (prev?.kind === 'custom' && prev.keyframeId === active.keyframeId ? null : { kind: 'custom', keyframeId: active.keyframeId }));
      return;
    }

    if (active.mode === 'move' && routeData.journey) {
      const anchor = segmentAnchorForRouteDistance(routeData.journey.segmentTimings, routeData.journey.totalDistance * finalPreview.progress);
      if (anchor) {
        updateCinematicCameraKeyframe(active.keyframeId, { anchor: { routeSegmentId: anchor.segmentId, routeSegmentDistance: anchor.segmentDistance } });
        seekToProgress(finalPreview.progress);
      }
    } else if (active.mode !== 'move') {
      updateCinematicCameraKeyframe(active.keyframeId, { holdDurationMs: finalPreview.holdDurationMs });
    }
  };

  const handleStartFromScratch = () => {
    clearCinematicCameraKeyframes();
    setCameraSettings({ cinematicZoomOffset: 0, cinematicPitchOffset: 0 });
    setShowAutoPlanes(false);
    setInspectedItem(null);
    trackEvent('cinematic_keyframe_removed', { keyframe_count: 0 });
  };

  const isAutoPlaneCovered = (progress: number) => {
    const timeMs = progress * totalMs;
    return shotTimings.some((timing) => timeMs >= timing.startMs && timeMs <= timing.endMs);
  };

  return (
    <section
      aria-label={t('settings.cinematicCamera.timeline.ariaLabel')}
      className="shrink-0 min-w-0 max-w-full overflow-hidden border-t border-[var(--evergreen)]/20 bg-[var(--canvas)] px-3 py-2 sm:px-4"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--evergreen)]">
          <Camera className="h-3.5 w-3.5 text-[var(--trail-orange)]" />
          {t('settings.cinematicCamera.timeline.title')}
        </span>

        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--trail-orange-15)] px-2 py-0.5 text-[10px] font-semibold text-[var(--trail-orange)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--trail-orange)]" />
          {t('settings.cinematicCamera.timeline.customBadge', { count: customRows.length })}
        </span>

        <button
          type="button"
          onClick={() => setShowAutoPlanes((prev) => !prev)}
          aria-pressed={showAutoPlanes}
          className={`inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10px] font-semibold transition-colors ${
            showAutoPlanes ? 'border-[var(--evergreen)]/50 bg-[var(--evergreen)]/8 text-[var(--evergreen)]' : 'border-[var(--evergreen)]/25 text-[var(--evergreen-60)]'
          }`}
        >
          <Sparkles className="h-2.5 w-2.5" />
          {t('settings.cinematicCamera.timeline.autoBadge', { count: showAutoPlanes ? autoPlanes.length : 0 })}
        </button>

        {!collapsed && (
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              aria-label={t('settings.cinematicCamera.timeline.zoomOut')}
              disabled={isAtMinZoom}
              onClick={() => setZoomPxPerSec((z) => {
                if (z === null) return null;
                const next = z / 1.5;
                return next <= minZoomPxPerSec * 1.05 ? null : Math.max(minZoomPxPerSec, next);
              })}
              className="rounded border border-[var(--evergreen)]/25 px-1.5 py-0.5 text-[11px] font-semibold text-[var(--evergreen)] hover:bg-[var(--evergreen)]/10 disabled:opacity-35 disabled:cursor-not-allowed"
            >
              −
            </button>
            <button
              type="button"
              aria-label={t('settings.cinematicCamera.timeline.zoomIn')}
              onClick={() => setZoomPxPerSec((z) => {
                const base = z === null ? minZoomPxPerSec : Math.max(z, minZoomPxPerSec);
                return Math.min(96, Math.max(base * 1.5, minZoomPxPerSec + 4));
              })}
              className="rounded border border-[var(--evergreen)]/25 px-1.5 py-0.5 text-[11px] font-semibold text-[var(--evergreen)] hover:bg-[var(--evergreen)]/10"
            >
              +
            </button>
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {(customRows.length > 0 || showAutoPlanes || (cinematicZoomOffset ?? 0) !== 0 || (cinematicPitchOffset ?? 0) !== 0) && (
            <button type="button" onClick={handleStartFromScratch} className="text-[11px] underline text-[var(--evergreen-60)] hover:text-red-600">
              {t('settings.cinematicCamera.timeline.startFromScratch')}
            </button>
          )}
          <span ref={timeTextRef} className="hidden text-[11px] tabular-nums text-[var(--evergreen-60)] sm:inline">
            {formatDuration(selectedProgress * totalSeconds)} / {formatDuration(totalSeconds)}
          </span>
          <button
            type="button"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex items-center gap-1 rounded border border-[var(--evergreen)]/20 px-1.5 py-0.5 text-[11px] text-[var(--evergreen)] hover:bg-[var(--evergreen)]/10"
          >
            {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{collapsed ? t('settings.cinematicCamera.timeline.expand') : t('settings.cinematicCamera.timeline.collapse')}</span>
          </button>
        </div>
      </div>

      {!collapsed && inspectedAutoPlane && (
        <AutoPlaneInspector
          plane={inspectedAutoPlane}
          totalSeconds={totalSeconds}
          canCustomize={Boolean(routeData.journey)}
          onCustomize={handleCustomizeAutoPlane}
          onClose={() => setInspectedItem(null)}
        />
      )}

      {!collapsed && inspectedCustomRow && (
        <CustomShotInspector
          keyframe={inspectedCustomRow.keyframe}
          progress={inspectedCustomRow.progress}
          shotIndex={inspectedCustomIndex}
          totalSeconds={totalSeconds}
          onUpdateHoldMs={(holdDurationMs) => updateCinematicCameraKeyframe(inspectedCustomRow.keyframe.id, { holdDurationMs })}
          onChangeFrame={(frame) => handleChangeFrame(inspectedCustomRow.keyframe, inspectedCustomRow.progress, frame)}
          onChangeEasing={(easing) => updateCinematicCameraKeyframe(inspectedCustomRow.keyframe.id, { easing })}
          onUseCurrentMapView={() => handleUseCurrentMapView(inspectedCustomRow.keyframe, inspectedCustomRow.progress)}
          onDelete={() => {
            removeCinematicCameraKeyframe(inspectedCustomRow.keyframe.id);
            setInspectedItem(null);
            trackEvent('cinematic_keyframe_removed', { keyframe_count: Math.max(0, keyframes.length - 1) });
          }}
          onClose={() => setInspectedItem(null)}
        />
      )}

      {!collapsed && (
        <div ref={scrollerRef} className="mt-2 overflow-x-auto pb-1">
          <div style={{ width: `${laneWidth}px` }} className="relative select-none">
            <div className="relative h-4 text-[10px] tabular-nums text-[var(--evergreen-60)]">
              {ticks.map((sec) => (
                <span key={sec} style={{ left: `${(sec / Math.max(1, totalSeconds)) * 100}%` }} className="absolute top-0 border-l border-[var(--evergreen)]/25 pl-1 leading-none">
                  {formatDuration(sec)}
                </span>
              ))}
            </div>

            <div ref={laneRef} onPointerDown={handleLaneClick} className="relative mt-1 h-16 cursor-pointer overflow-hidden rounded-lg border border-[var(--evergreen)]/20 bg-[var(--evergreen)]/5">
              <svg viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
                {elevationPath && <path d={elevationPath} fill="var(--evergreen)" fillOpacity="0.10" />}
                {cameraCurvePath && (
                  <path d={cameraCurvePath} fill="none" stroke="var(--evergreen)" strokeOpacity={showAutoPlanes ? 0.45 : 0.2} strokeWidth="2" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
                )}
              </svg>

              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-0.5 bg-[var(--evergreen)]/15" />

              {showAutoPlanes && autoPlanes.map((plane) => {
                const covered = isAutoPlaneCovered(plane.progress) || effectiveCustomRows.some((row) => Math.abs(row.progress - plane.progress) < 0.035);
                if (covered) return null;
                const isSelected = inspectedAutoPlane?.id === plane.id || Math.abs(selectedProgress - plane.progress) < 0.015;
                const kindLabel = t(PLANE_KIND_KEYS[plane.kind]);
                return (
                  <button
                    key={plane.id}
                    type="button"
                    title={`${t('settings.cinematicCamera.timeline.autoPlaneTag', { kind: kindLabel })} · ${formatDuration(plane.progress * totalSeconds)} · ${Math.round(plane.pitch)}° · z${plane.zoom.toFixed(1)}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      seekToProgress(plane.progress);
                      setInspectedItem((prev) => (prev?.kind === 'auto' && prev.planeId === plane.id ? null : { kind: 'auto', planeId: plane.id }));
                    }}
                    style={{ left: `${Math.max(4, Math.min(96, plane.progress * 100))}%` }}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
                      isSelected ? 'border-[var(--trail-orange)] bg-[var(--canvas)] text-[var(--trail-orange)] ring-1 ring-[var(--trail-orange)]' : 'border-[var(--evergreen)]/50 bg-[var(--canvas)]/95 text-[var(--evergreen)] hover:border-[var(--trail-orange)]'
                    }`}
                  >
                    <Sparkles className="h-2.5 w-2.5 shrink-0" />
                    <span>{kindLabel}</span>
                  </button>
                );
              })}

              {effectiveCustomRows.map(({ keyframe, progress }, index) => {
                const timing = shotTimings.find((item) => item.id === keyframe.id);
                const isSelected = inspectedCustomRow?.keyframe.id === keyframe.id || Math.abs(selectedProgress - progress) < 0.015;
                const blendStartPct = timing ? (timing.startMs / totalMs) * 100 : Math.max(0, progress * 100 - 1.5);
                const blendEndPct = timing ? (timing.endMs / totalMs) * 100 : Math.min(100, progress * 100 + 1.5);
                const holdStartPct = timing ? (timing.holdStartMs / totalMs) * 100 : Math.max(0, progress * 100 - 1);
                const holdEndPct = timing ? (timing.holdEndMs / totalMs) * 100 : Math.min(100, progress * 100 + 1);
                const pitchRounded = Math.round(keyframe.pitchDeg);
                const shotLabel = t('settings.cinematicCamera.timeline.shotPillLabel', { index: index + 1, pitch: pitchRounded });
                const shotAtLabel = t('settings.cinematicCamera.timeline.shotAt', { index: index + 1, pitch: pitchRounded, time: formatDuration(progress * totalSeconds) });

                return (
                  <div key={keyframe.id}>
                    <div aria-hidden="true" style={{ left: `${blendStartPct}%`, width: `${Math.max(0.8, blendEndPct - blendStartPct)}%` }} className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-3 rounded-full bg-[var(--trail-orange)]/25 z-10" />
                    <div style={{ left: `${holdStartPct}%`, width: `${Math.max(0.8, holdEndPct - holdStartPct)}%` }} className="absolute top-1/2 -translate-y-1/2 h-3 rounded-full bg-[var(--trail-orange)]/80 z-10">
                      {keyframe.scope === 'local' && (
                        <>
                          <span role="slider" aria-label={t('settings.cinematicCamera.timeline.resizeStart')} aria-valuenow={Math.round((keyframe.holdDurationMs ?? 0) / 1000)} onPointerDown={(e) => startDrag(e, keyframe, progress, 'hold-start')} onPointerMove={onDragMove} onPointerUp={onDragEnd} className="absolute -inset-y-1.5 -left-1 w-2.5 cursor-ew-resize rounded-full hover:bg-[var(--evergreen)]/30" />
                          <span role="slider" aria-label={t('settings.cinematicCamera.timeline.resizeEnd')} aria-valuenow={Math.round((keyframe.holdDurationMs ?? 0) / 1000)} onPointerDown={(e) => startDrag(e, keyframe, progress, 'hold-end')} onPointerMove={onDragMove} onPointerUp={onDragEnd} className="absolute -inset-y-1.5 -right-1 w-2.5 cursor-ew-resize rounded-full hover:bg-[var(--evergreen)]/30" />
                        </>
                      )}
                    </div>
                    <div
                      role="button"
                      tabIndex={0}
                      title={`${shotAtLabel} · z${keyframe.zoom.toFixed(1)}`}
                      aria-label={shotAtLabel}
                      onPointerDown={(e) => startDrag(e, keyframe, progress, 'move')}
                      onPointerMove={onDragMove}
                      onPointerUp={onDragEnd}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          seekToProgress(progress);
                          setInspectedItem({ kind: 'custom', keyframeId: keyframe.id });
                        }
                      }}
                      style={{ left: `${Math.max(5, Math.min(95, progress * 100))}%` }}
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 inline-flex h-6 cursor-grab items-center justify-center gap-1 rounded-full border-2 px-2 text-[10px] font-semibold text-[var(--canvas)] shadow-sm whitespace-nowrap active:cursor-grabbing ${
                        isSelected ? 'border-[var(--evergreen)] bg-[var(--trail-orange)] ring-2 ring-[var(--trail-orange)]/40' : 'border-[var(--canvas)] bg-[var(--trail-orange)] hover:brightness-105'
                      }`}
                    >
                      <Camera className="h-2.5 w-2.5 shrink-0" />
                      <span>{shotLabel}</span>
                    </div>
                  </div>
                );
              })}

              <div ref={playheadRef} aria-hidden="true" style={{ left: `${selectedProgress * 100}%` }} className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-[var(--trail-orange)]" />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
