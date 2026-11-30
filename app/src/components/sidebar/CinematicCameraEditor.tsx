import {
  cloneElement,
  type Dispatch,
  type PropsWithChildren,
  type ReactElement,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { useAppStore } from '@/store/useAppStore';
import type { AppState } from '@/store/storeTypes';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { usePreparedCinematicCameraKeyframes } from '@/hooks/useCinematicCameraKeyframes';
import { useI18n } from '@/i18n/useI18n';
import { createId } from '@/utils/id';
import { mapGlobalRef } from '@/utils/mapRef';
import { formatDuration } from '@/utils/units';
import { trackEvent } from '@/utils/analytics';
import { getPlaybackCameraPose, getRouteBearingAtProgress } from '@/utils/replayCameraPlan';
import { getLocalShotHeading } from '@/utils/localShotHeading';
import { compressionZoomLimit } from '@/utils/cinematicCameraAnchor';
import { cinematicAnchorSmoothingHalfWindow } from '@/components/map/cameraUtils';
import { getReadyAerialTerrainPlan, terrainPlanBearing, terrainPlanPitch } from '@/utils/aerialTerrainPlan';
import {
  CINEMATIC_BEARING_MAX,
  CINEMATIC_BEARING_MIN,
  CINEMATIC_PITCH_MAX,
  CINEMATIC_PITCH_MIN,
  CINEMATIC_ZOOM_MAX,
  CINEMATIC_ZOOM_MIN,
  type CinematicKeyframeEasing,
  type CinematicKeyframeFrame,
  deriveCinematicKeyframeProgress,
  getLocalShotTimings,
  LOCAL_SHOT_MAX_HOLD_MS,
  applyLocalCinematicShots,
  getCinematicCameraPose,
} from '@/utils/cinematicCameraPlan';
import { isFocusedViaPointer } from '@/utils/focusModality';
import { isTypingTarget, shouldHandleEnterAsPrimaryAction } from '@/utils/keyboardShortcuts';
import { CinematicOrbitBall } from './CinematicOrbitBall';
import {
  ArrowDownSquare,
  ArrowUpSquare,
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Navigation2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2
} from 'lucide-react';

const FRAME_OPTIONS: CinematicKeyframeFrame[] = ['world', 'route'];
const EASING_OPTIONS: CinematicKeyframeEasing[] = ['smooth', 'linear', 'hold'];
const ZOOM_STEP = 0.5;
const MAX_PITCH = 85;
const BEARING_KEY_STEP = 5;
const PITCH_KEY_STEP = 5;

/** Two keyframes closer than this (as a fraction of the whole replay) are treated as "the same moment" when capturing, so nudging the ball updates the existing keyframe instead of adding a near-duplicate. */
const RECAPTURE_PROGRESS_TOLERANCE = 0.002;

/**
 * Whether the replay is currently driving the camera, in which case this
 * panel must not touch it.
 *
 * Deliberately does not test `animationPhase === 'idle'`. Pausing does not
 * restore that phase — nothing resets it until a replay starts again — so a
 * paused replay still reads as 'playing', and asking for 'idle' leaves the
 * ball unable to move the camera at all, which is exactly how it felt.
 */
function isReplayDrivingNow(state: Pick<AppState, 'playback' | 'isExporting' | 'animationPhase'>): boolean {
  return state.playback.isPlaying
    || state.isExporting
    || state.animationPhase === 'preloading'
    || state.animationPhase === 'intro'
    || state.animationPhase === 'outro';
}

function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return (((toDeg - fromDeg) % 360) + 540) % 360 - 180;
}

type DraftPose = { bearingDeg: number, pitchDeg: number, zoom: number };
type ElementWithClassName = ReactElement<{ className?: string }>;

function styleSliderIcon(icon: ElementWithClassName): ReactElement {
  return cloneElement(icon, {
    className: Array.from(new Set([...(icon.props.className ?? '').split(' '), 'w-3.5', 'h-3.5']))
      .filter(Boolean)
      .join(' '),
  });
}

function CameraParameter(props: {
  draftPoseProperty: keyof DraftPose,
  min: number,
  max: number,
  step: number,
  draftPoseState: [DraftPose, Dispatch<SetStateAction<DraftPose>>],
  translationKey: string,
  iconDecrease: ElementWithClassName,
  iconIncrease: ElementWithClassName,
  onEdit?: () => void,
}) {
  const { t } = useI18n();

  const [draftPose, setDraftPose] = props.draftPoseState;

  return <div>
    <div className="flex items-baseline justify-between mb-1">
      <p
        className="text-xs text-[var(--evergreen-60)]">{t(`settings.cinematicCamera.${props.translationKey}.value`)}</p>
      <output className="text-[10px] tabular-nums text-[var(--evergreen-60)]">
        {draftPose[props.draftPoseProperty].toFixed(1)}
      </output>
    </div>
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => {
          props.onEdit?.();
          setDraftPose((current: DraftPose): DraftPose => ({
            ...current, [props.draftPoseProperty]: Math.max(props.min, current[props.draftPoseProperty] - props.step),
          }));
        }}
        aria-label={t(`settings.cinematicCamera.${props.translationKey}.decrease`)}
        className="p-1.5 rounded border border-[var(--evergreen)]/30 text-[var(--evergreen)] hover:border-[var(--trail-orange)] hover:text-[var(--trail-orange)]"
      >
        {styleSliderIcon(props.iconDecrease)}
      </button>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={1}
        value={draftPose[props.draftPoseProperty]}
        onChange={(e) => {
          props.onEdit?.();
          setDraftPose((current) => ({ ...current, [props.draftPoseProperty]: Number(e.target.value) }));
        }}
        className="flex-1 accent-[var(--trail-orange)]"
      />
      <button
        type="button"
        onClick={() => {
          props.onEdit?.();
          setDraftPose((current) => ({ ...current, [props.draftPoseProperty]: Math.min(props.max, current[props.draftPoseProperty] + props.step) }));
        }}
        aria-label={t(`settings.cinematicCamera.${props.translationKey}.increase`)}
        className="p-1.5 rounded border border-[var(--evergreen)]/30 text-[var(--evergreen)] hover:border-[var(--trail-orange)] hover:text-[var(--trail-orange)]"
      >
        {styleSliderIcon(props.iconIncrease)}
      </button>
    </div>
  </div>;
}

function Foldable(
  props: PropsWithChildren<{
    headerTranslationKey: string,
    showContentInitial?: boolean,
  }>
) {
  const [showContent, setShowContent] = useState(props.showContentInitial ?? false);

  const { t } = useI18n();

  return <>
    <button
      type="button"
      onClick={() => setShowContent((value) => !value)}
      className="w-full flex items-center justify-between text-xs font-medium text-[var(--evergreen)] hover:text-[var(--trail-orange)]"
      aria-expanded={showContent}
    >
      {t(`settings.cinematicCamera.${props.headerTranslationKey}`)}
      {showContent ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
    </button>
    {showContent && props.children}
  </>;
}

/**
 * Cinematic-mode authoring. The primary control is the orbit ball
 * (CINEMATIC_CAMERA_PLAN.md section 8.2): it only ever changes bearing and
 * pitch around the marker, which is always kept as the map's centre, so
 * there is no way to accidentally pan the subject out of frame the way free
 * map dragging could. Zoom is a separate slider, per the plan's own table.
 * The draggable timeline strip (section 8.3) is not built yet; re-timing is
 * still delete-and-recapture.
 */
export function CinematicCameraEditor() {
  const { t } = useI18n();
  const keyframes = useAppStore((state) => state.cinematicCameraKeyframes);
  const playback = useAppStore((state) => state.playback);
  const animationPhase = useAppStore((state) => state.animationPhase);
  const isExporting = useAppStore((state) => state.isExporting);
  const cameraSettings = useAppStore((state) => state.cameraSettings);
  const cameraPosition = useAppStore((state) => state.cameraPosition);
  const addCinematicCameraKeyframe = useAppStore((state) => state.addCinematicCameraKeyframe);
  const updateCinematicCameraKeyframe = useAppStore((state) => state.updateCinematicCameraKeyframe);
  const removeCinematicCameraKeyframe = useAppStore((state) => state.removeCinematicCameraKeyframe);
  const seekToProgress = useAppStore((state) => state.seekToProgress);
  const {
    computedJourney,
    currentPosition,
    currentSegment,
    cameraPathCoordinates,
    elevationData
  } = useComputedJourney();
  const preparedKeyframes = usePreparedCinematicCameraKeyframes(cameraPathCoordinates);

  const draftPoseState = useState({ bearingDeg: 180, pitchDeg: 55, zoom: 14 });
  const [draftPose, setDraftPose] = draftPoseState;
  const wasComposingRef = useRef(false);
  const hasPlayedRef = useRef(false);
  const skipComposePreviewRef = useRef(false);
  const holdPausedViewRef = useRef(false);
  const zoomEditedRef = useRef(false);

  const routeHeadingDeg = cameraPathCoordinates.length > 0
    ? getRouteBearingAtProgress(cameraPathCoordinates, playback.progress)
    : null;

  // Composing and playing are different jobs, and only one of them may drive
  // the camera.
  //
  // While the replay is running, `useTrailPlaybackCamera` owns the camera: it
  // is the thing that applies the keyframe spline and the smoothed anchor.
  // The live preview below must stand down then, or the two write to the map
  // on the same frames and the last one wins — which was this panel, pinning
  // the camera to the marker with the ball's fixed pose and undoing every bit
  // of smoothing.
  //
  const isComposing = !isReplayDrivingNow({ playback, isExporting, animationPhase });

  // A new moment to compose: start the ball from whatever the camera
  // currently shows there (the authored shot if one already covers this
  // progress, otherwise the follow-behind fallback), rather than wherever it
  // was left after editing a different keyframe. Also resyncs when playback
  // stops, so the ball matches the frame the replay left on screen.
  useEffect(() => {
    if (!isComposing) {
      zoomEditedRef.current = false;
      wasComposingRef.current = false;
      hasPlayedRef.current = true;
      return;
    }

    // On pause, keep the actual flight pose instead of replacing it with a
    // different fallback on the first editor render. Seeking while already
    // paused still computes a pose for the newly selected route position.
    const map = mapGlobalRef.current;
    zoomEditedRef.current = false;
    if (!wasComposingRef.current && hasPlayedRef.current && map) {
      wasComposingRef.current = true;
      skipComposePreviewRef.current = true;
      holdPausedViewRef.current = true;
      setDraftPose({ bearingDeg: normalizeAngle(map.getBearing()), pitchDeg: map.getPitch(), zoom: map.getZoom() });
      return;
    }
    wasComposingRef.current = true;
    holdPausedViewRef.current = false;

    const cinematicPose = getCinematicCameraPose({
      keyframes: preparedKeyframes.filter((frame) => frame.scope !== 'local'),
      coordinates: cameraPathCoordinates,
      progress: playback.progress,
      routeHeadingDeg,
    });
    const pose = cinematicPose ?? getPlaybackCameraPose({
      cameraMode: 'aerial-follow',
      coordinates: cameraPathCoordinates,
      elevationData,
      followBehindZoomLevel: cameraSettings.followBehindZoomLevel,
      progress: playback.progress,
      maxAutomaticZoom: compressionZoomLimit(cameraPathCoordinates,
        cinematicAnchorSmoothingHalfWindow(cameraSettings.cameraStability, playback.totalDuration / 1000)),
    });
    if (pose) {
      const automaticPlan = !cinematicPose ? getReadyAerialTerrainPlan(cameraPathCoordinates) : null;
      if (automaticPlan?.length) {
        pose.bearing = terrainPlanBearing(automaticPlan, playback.progress);
        pose.pitch = terrainPlanPitch(automaticPlan, playback.progress, pose.pitch);
      }
      const composed = applyLocalCinematicShots({ basePose: pose, keyframes: preparedKeyframes,
        coordinates: cameraPathCoordinates, progress: playback.progress,
        routeHeadingDeg: getLocalShotHeading(cameraPathCoordinates, playback.progress, cameraSettings.cameraStability, playback.totalDuration),
        totalDurationMs: playback.totalDuration });
      setDraftPose({ bearingDeg: composed.bearing, pitchDeg: composed.pitch, zoom: composed.zoom });
    }
    // Deliberately keyed on progress and on whether we are composing at all:
    // this is "arriving at a new moment", not "the pose at this moment
    // changed" (which happens on every ball drag and would fight the drag by
    // resetting it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.progress, isComposing]);

  // The ball (and zoom slider) are the source of truth for the live preview
  // *while composing*. The centre is always the marker's true position —
  // never the pan position free map dragging could leave it at — so there is
  // nothing here that can decouple what's shown from what gets captured.
  useEffect(() => {
    if (!isComposing) return;
    if (skipComposePreviewRef.current) {
      skipComposePreviewRef.current = false;
      return;
    }

    const map = mapGlobalRef.current;
    if (!map || !currentPosition) return;
    if (holdPausedViewRef.current && Math.abs(map.getBearing() - draftPose.bearingDeg) < 0.001
      && Math.abs(map.getPitch() - draftPose.pitchDeg) < 0.001
      && Math.abs(map.getZoom() - draftPose.zoom) < 0.001) return;
    holdPausedViewRef.current = false;

    map.jumpTo({
      center: [currentPosition.lon, currentPosition.lat],
      bearing: draftPose.bearingDeg,
      pitch: draftPose.pitchDeg,
      zoom: draftPose.zoom,
    });
  }, [draftPose, currentPosition, isComposing]);

  // WASD + R/F rather than arrow keys or +/-: arrow keys already pan the map
  // itself, and only fire this if the ball happens to be focused, which the
  // user has to remember to do. A window-level listener with keys the map
  // doesn't already claim works no matter where focus is on the page —
  // still skipped while actually typing somewhere (a track name, a text
  // annotation), and while any modifier is held (so browser/OS shortcuts on
  // the same letters keep working).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      // Read the live store rather than a rendered value: a keypress that
      // lands in the same tick as playback starting would otherwise be judged
      // against a render that has not happened yet, and would move a camera
      // the replay is already driving.
      if (isReplayDrivingNow(useAppStore.getState())) return;

      // Enter saves the shot, so the whole loop — scrub, aim, save — can be
      // driven without reaching for the mouse. Unlike the letter keys it is a
      // key focused controls act on themselves, so it is only claimed when
      // the focused control did not mean to receive it.
      if (shouldHandleEnterAsPrimaryAction(event, { focusedViaPointer: isFocusedViaPointer() })) {
        event.preventDefault();
        captureRef.current('keyboard');
        return;
      }

      switch (event.key.toLowerCase()) {
        case 'a':
          setDraftPose((current) => ({
            ...current,
            bearingDeg: normalizeAngle(current.bearingDeg - BEARING_KEY_STEP)
          }));
          break;
        case 'd':
          setDraftPose((current) => ({
            ...current,
            bearingDeg: normalizeAngle(current.bearingDeg + BEARING_KEY_STEP)
          }));
          break;
        case 'w':
          setDraftPose((current) => ({ ...current, pitchDeg: Math.max(0, current.pitchDeg - PITCH_KEY_STEP) }));
          break;
        case 's':
          setDraftPose((current) => ({ ...current, pitchDeg: Math.min(MAX_PITCH, current.pitchDeg + PITCH_KEY_STEP) }));
          break;
        case 'r':
          zoomEditedRef.current = true;
          setDraftPose((current) => ({ ...current, zoom: Math.min(CINEMATIC_ZOOM_MAX, current.zoom + ZOOM_STEP) }));
          break;
        case 'f':
          zoomEditedRef.current = true;
          setDraftPose((current) => ({ ...current, zoom: Math.max(CINEMATIC_ZOOM_MIN, current.zoom - ZOOM_STEP) }));
          break;
        default:
          return;
      }
      event.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setDraftPose]);

  const canCapture = !!computedJourney && !!currentPosition && !!currentSegment;

  const handleCapture = (source: 'button' | 'keyboard') => {
    if (!currentPosition || !currentSegment) return;

    const existingId = computedJourney
      ? keyframes.find((entry) => {
        const progress = deriveCinematicKeyframeProgress(
          entry.anchor,
          computedJourney.segmentTimings,
          computedJourney.coordinates,
          playback.routeTimingMode,
        );
        return progress !== null && Math.abs(progress - playback.progress) <= RECAPTURE_PROGRESS_TOLERANCE;
      })?.id
      : undefined;

    if (existingId) {
      const existing = keyframes.find((entry) => entry.id === existingId);
      updateCinematicCameraKeyframe(existingId, {
        bearingDeg: existing?.frame === 'route'
          ? shortestAngleDelta(routeHeadingDeg ?? 0, draftPose.bearingDeg) : draftPose.bearingDeg,
        pitchDeg: draftPose.pitchDeg,
        zoom: draftPose.zoom,
        ...(existing?.scope === 'local' && zoomEditedRef.current ? { zoomMode: 'custom' as const } : {}),
      });
    } else {
      addCinematicCameraKeyframe({
        id: createId('keyframe'),
        anchor: {
          routeSegmentId: currentSegment.segment.segmentId,
          routeSegmentDistance: currentPosition.distance,
        },
        bearingDeg: shortestAngleDelta(routeHeadingDeg ?? 0, draftPose.bearingDeg),
        pitchDeg: draftPose.pitchDeg,
        zoom: draftPose.zoom,
        frame: 'route',
        easing: 'smooth',
        scope: 'local',
        holdDurationMs: 2000,
        zoomMode: zoomEditedRef.current ? 'custom' : 'automatic',
      });
    }
    // A dedicated event rather than the generic `feature_enabled`, because
    // the question this has to answer is "is anyone actually authoring
    // shots", which needs the depth (how many keyframes) and the route in
    // (button or the keyboard-only flow), not just that the feature was
    // touched once.
    trackEvent('cinematic_keyframe_saved', {
      keyframe_action: existingId ? 'updated' : 'added',
      capture_source: source,
      keyframe_count: existingId ? keyframes.length : keyframes.length + 1,
    });
  };

  // The key listener is registered once; this keeps it calling the current
  // capture rather than one closed over a stale marker position. Re-binding
  // the listener instead would mean re-binding it on every frame of playback,
  // since the capture closes over the marker.
  const captureRef = useRef(handleCapture);
  useEffect(() => {
    captureRef.current = handleCapture;
  });

  // Route anchors change with the journey/keyframes, not the playback clock.
  const rows = useMemo(() => computedJourney
    ? keyframes
      .map((keyframe) => {
        const progress = deriveCinematicKeyframeProgress(
          keyframe.anchor,
          computedJourney.segmentTimings,
          computedJourney.coordinates,
          playback.routeTimingMode,
        );
        return progress === null ? null : { keyframe, progress };
      })
      .filter((entry): entry is { keyframe: (typeof keyframes)[number]; progress: number } => entry !== null)
      .sort((a, b) => a.progress - b.progress)
    : [], [computedJourney, keyframes, playback.routeTimingMode]);

  const shotTimings = getLocalShotTimings(rows.map(({ keyframe, progress }) => ({
    id: keyframe.id, progress, scope: keyframe.scope, holdDurationMs: keyframe.holdDurationMs,
  })), playback.totalDuration);

  const changeFrame = (keyframeId: string, progress: number, nextFrame: CinematicKeyframeFrame) => {
    const keyframe = keyframes.find((entry) => entry.id === keyframeId);
    if (!keyframe || keyframe.frame === nextFrame) return;

    // Re-derive bearingDeg so the shot itself doesn't jump when its frame
    // changes — only how the number is interpreted changes.
    const headingHere = getRouteBearingAtProgress(cameraPathCoordinates, progress);
    const absoluteBearingDeg = keyframe.frame === 'route'
      ? normalizeAngle(headingHere + keyframe.bearingDeg)
      : keyframe.bearingDeg;
    const nextBearingDeg = nextFrame === 'route'
      ? shortestAngleDelta(headingHere, absoluteBearingDeg)
      : absoluteBearingDeg;

    updateCinematicCameraKeyframe(keyframeId, { frame: nextFrame, bearingDeg: nextBearingDeg });
  };

  return (
    <div className="mt-3 p-3 bg-[var(--evergreen)]/5 rounded-lg space-y-3">
      <p className="text-xs text-[var(--evergreen-60)]">{t('settings.cinematicCamera.hint')}</p>

      <Foldable headerTranslationKey={'infoTitle'}>
        <ul className="text-[11px] text-[var(--evergreen-60)] leading-relaxed space-y-1.5 list-disc pl-4">
          <li>{t('settings.cinematicCamera.infoKeyboard')}</li>
          <li>{t('settings.cinematicCamera.infoBall')}</li>
          <li>{t('settings.cinematicCamera.infoZoom')}</li>
          <li>{t('settings.cinematicCamera.smoothHelp')} {t('settings.cinematicCamera.linearHelp')}</li>
          <li>{t('settings.cinematicCamera.infoStability')}</li>
        </ul>
      </Foldable>

      <div className="flex justify-center">
        <CinematicOrbitBall
          bearingDeg={!isComposing && cameraPosition ? cameraPosition.bearing : draftPose.bearingDeg}
          pitchDeg={!isComposing && cameraPosition ? cameraPosition.pitch : draftPose.pitchDeg}
          routeHeadingDeg={routeHeadingDeg}
          onChange={(next) => {
            if (isComposing) setDraftPose((current) => ({ ...current, ...next }));
          }}
        />
      </div>

      <div className="rounded-lg border border-[var(--evergreen)]/15 bg-[var(--canvas)] p-2.5">
        <Foldable headerTranslationKey="keyboardTitle">
          <div className="mt-3 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
            {[
              { keys: [t('settings.cinematicCamera.keySpace')], label: t('settings.cinematicCamera.keyboardPause') },
              { keys: ['A', 'D'], label: t('settings.cinematicCamera.keyboardTurn') },
              { keys: ['W', 'S'], label: t('settings.cinematicCamera.keyboardTilt') },
              { keys: ['R', 'F'], label: t('settings.cinematicCamera.keyboardDistance') },
              { keys: ['Enter'], label: t('settings.cinematicCamera.keyboardSave'), accent: true },
            ].map(({ keys, label, accent }) => (
              <div key={label} className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <span className="flex shrink-0 items-center gap-1">
                  {keys.map((key) => <kbd key={key} className={`inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border px-1.5 font-mono text-[10px] font-bold shadow-[0_2px_0_rgba(25,45,34,0.16)] ${accent ? 'border-[var(--trail-orange)]/40 bg-[var(--trail-orange-15)] text-[var(--trail-orange)]' : 'border-[var(--evergreen)]/20 bg-[var(--evergreen)]/5 text-[var(--evergreen)]'}`}>{key}</kbd>)}
                </span>
                <span className="text-[11px] leading-tight text-[var(--evergreen-60)]">{label}</span>
              </div>
            ))}
          </div>
          <p className="mt-2.5 border-t border-[var(--evergreen)]/10 pt-2 text-[10px] leading-relaxed text-[var(--evergreen-60)]">{t('settings.cinematicCamera.keyboardHint')}</p>
        </Foldable>
      </div>

      <div className="rounded-lg border border-[var(--evergreen)]/15 bg-[var(--canvas)] p-2.5">
        <Foldable headerTranslationKey="directionGuide" showContentInitial>
          <div className="mt-3 grid gap-2">
            <div className="flex gap-2.5 rounded-md bg-[var(--evergreen)]/5 p-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--trail-orange-15)] text-[var(--trail-orange)]"><Navigation2 className="h-4 w-4" aria-hidden="true" /></span>
              <div><p className="text-xs font-semibold text-[var(--evergreen)]">{t('settings.cinematicCamera.frameRoute')}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t('settings.cinematicCamera.referenceRouteHelp')}</p></div>
            </div>
            <div className="flex gap-2.5 rounded-md bg-[var(--evergreen)]/5 p-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--evergreen)]/10 text-[var(--evergreen)]"><Compass className="h-4 w-4" aria-hidden="true" /></span>
              <div><p className="text-xs font-semibold text-[var(--evergreen)]">{t('settings.cinematicCamera.frameWorld')}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t('settings.cinematicCamera.referenceWorldHelp')}</p></div>
            </div>
          </div>
        </Foldable>
      </div>

      <Foldable headerTranslationKey={'slidersTitle'} showContentInitial>
        <CameraParameter draftPoseProperty={'bearingDeg'}
                         min={CINEMATIC_BEARING_MIN}
                         max={CINEMATIC_BEARING_MAX}
                         step={1}
                         draftPoseState={draftPoseState}
                         translationKey={'bearing'}
                         iconDecrease={<RotateCcw />}
                         iconIncrease={<RotateCw />}
        />

        <CameraParameter draftPoseProperty={'pitchDeg'}
                         min={CINEMATIC_PITCH_MIN}
                         max={CINEMATIC_PITCH_MAX}
                         step={1}
                         draftPoseState={draftPoseState}
                         translationKey={'pitch'}
                         iconDecrease={<ArrowDownSquare />}
                         iconIncrease={<ArrowUpSquare />}
        />
      </Foldable>

      <CameraParameter draftPoseProperty={'zoom'}
                       min={CINEMATIC_ZOOM_MIN}
                       max={CINEMATIC_ZOOM_MAX}
                       step={0.1}
                       draftPoseState={draftPoseState}
                       translationKey={'zoom'}
                       onEdit={() => { zoomEditedRef.current = true; }}
                       iconDecrease={<Minus />}
                       iconIncrease={<Plus />}
      />

      <button
        type="button"
        onClick={() => handleCapture('button')}
        disabled={!canCapture}
        className="w-full flex items-center justify-center gap-2 p-2.5 rounded-lg border-2 border-[var(--trail-orange)] bg-[var(--trail-orange-15)] text-sm font-medium text-[var(--evergreen)] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--trail-orange)]/20 transition-colors"
      >
        <Camera className="w-4 h-4" />
        {t('settings.cinematicCamera.capture')}
      </button>

      {rows.length === 0 ? (
        <p className="text-xs text-[var(--evergreen-60)]">{t('settings.cinematicCamera.empty')}</p>
      ) : (
        <div className="space-y-2">
          {rows.map(({ keyframe, progress }) => (
            <div key={keyframe.id}
                 className="p-2 rounded-lg border border-[var(--evergreen)]/20 bg-[var(--canvas)] space-y-2">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => seekToProgress(progress)}
                  className="text-xs font-medium text-[var(--evergreen)] underline decoration-dotted hover:text-[var(--trail-orange)]"
                >
                  {t('settings.cinematicCamera.keyframeAt', { time: formatDuration(progress * playback.totalDuration / 1000) })}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    removeCinematicCameraKeyframe(keyframe.id);
                    trackEvent('cinematic_keyframe_removed', {
                      keyframe_count: Math.max(0, keyframes.length - 1),
                    });
                  }}
                  aria-label={t('settings.cinematicCamera.delete')}
                  className="p-1 rounded text-[var(--evergreen-60)] hover:text-red-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] text-[var(--evergreen-60)]">
                  {t('settings.cinematicCamera.referenceLabel')}
                  <select
                    value={keyframe.frame}
                    onChange={(e) => changeFrame(keyframe.id, progress, e.target.value as CinematicKeyframeFrame)}
                    className="mt-0.5 w-full text-xs rounded border border-[var(--evergreen)]/30 bg-[var(--canvas)] text-[var(--evergreen)] px-1.5 py-1"
                  >
                    {FRAME_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {t(`settings.cinematicCamera.frame${option === 'world' ? 'World' : 'Route'}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[10px] text-[var(--evergreen-60)]">
                  {t('settings.cinematicCamera.transitionLabel')}
                  <select
                    value={keyframe.easing}
                    onChange={(e) => updateCinematicCameraKeyframe(keyframe.id, { easing: e.target.value as CinematicKeyframeEasing })}
                    className="mt-0.5 w-full text-xs rounded border border-[var(--evergreen)]/30 bg-[var(--canvas)] text-[var(--evergreen)] px-1.5 py-1"
                  >
                    {EASING_OPTIONS.filter((option) => keyframe.scope !== 'local' || option !== 'hold').map((option) => (
                      <option key={option} value={option}>
                        {t(`settings.cinematicCamera.easing${option.charAt(0).toUpperCase()}${option.slice(1)}`)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {keyframe.scope === 'local' && <div className="space-y-1.5">
                <label className="flex items-center justify-between gap-2 text-xs text-[var(--evergreen)]">
                  <span>{t('settings.cinematicCamera.holdDuration')}</span>
                  <span className="flex items-center gap-1 text-[var(--evergreen-60)]">
                    <input type="number" min={0} max={LOCAL_SHOT_MAX_HOLD_MS / 1000} step={0.5}
                      value={(keyframe.holdDurationMs ?? 0) / 1000}
                      onChange={(event) => {
                        const value = event.currentTarget.valueAsNumber;
                        if (Number.isFinite(value)) updateCinematicCameraKeyframe(keyframe.id, {
                          holdDurationMs: Math.max(0, Math.min(LOCAL_SHOT_MAX_HOLD_MS, value * 1000)),
                        });
                      }}
                      className="w-16 rounded border border-[var(--evergreen)]/30 bg-[var(--canvas)] px-2 py-1 text-right tabular-nums text-[var(--evergreen)]" />
                    {t('settings.cinematicCamera.secondsShort')}
                  </span>
                </label>
                <p className="text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t('settings.cinematicCamera.holdHint')}</p>
                {shotTimings.find((timing) => timing.id === keyframe.id) && <p className="text-[11px] text-[var(--evergreen-60)]">
                  {t('settings.cinematicCamera.localRange', {
                    start: formatDuration(shotTimings.find((timing) => timing.id === keyframe.id)!.startMs / 1000),
                    end: formatDuration(shotTimings.find((timing) => timing.id === keyframe.id)!.endMs / 1000),
                  })}
                </p>}
              </div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
