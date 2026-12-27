import {
  CINEMATIC_PITCH_MAX,
  CINEMATIC_PITCH_MIN,
  CINEMATIC_ZOOM_MAX,
  CINEMATIC_ZOOM_MIN,
  LOCAL_SHOT_MAX_HOLD_MS,
  type CinematicCameraKeyframe,
  type KeyframeAnchor,
} from '@/utils/cinematicCameraPlan';
import { RecipeError, type RecipeCameraShot, type RecipeCameraView } from './types';

/** The camera's heading relative to the route's, as captured shots store it. */
const VIEW_BEARING: Record<RecipeCameraView, number> = {
  behind: 0,
  // Standing on the left of the route means looking to its right.
  left: 90,
  ahead: 180,
  right: 270,
};

/** Same as a shot saved in the editor. */
const DEFAULT_HOLD_MS = 2_000;
const DEFAULT_PITCH = 60;

function inRange(value: unknown, min: number, max: number, field: string, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RecipeError(`${label}: "${field}" must be a number from ${min} to ${max}`);
  }
  return value;
}

/** Turn an authored shot into the keyframe the editor would have saved. */
export function cameraShotFrom(
  spec: RecipeCameraShot,
  anchor: KeyframeAnchor,
  id: string,
  label: string,
): CinematicCameraKeyframe {
  if (spec.view !== undefined && spec.bearing !== undefined) {
    throw new RecipeError(`${label}: use "view" or "bearing", not both`);
  }
  if (spec.view !== undefined && !Object.hasOwn(VIEW_BEARING, spec.view)) {
    throw new RecipeError(`${label}: unknown view "${spec.view}". Use ${Object.keys(VIEW_BEARING).join(', ')}`);
  }

  return {
    id,
    anchor,
    ...(spec.bearing !== undefined
      ? { frame: 'world' as const, bearingDeg: inRange(spec.bearing, 0, 360, 'bearing', label) }
      : { frame: 'route' as const, bearingDeg: VIEW_BEARING[spec.view ?? 'behind'] }),
    pitchDeg: spec.pitch === undefined
      ? DEFAULT_PITCH
      : inRange(spec.pitch, CINEMATIC_PITCH_MIN, CINEMATIC_PITCH_MAX, 'pitch', label),
    // An automatic zoom ignores the stored value, but the format requires one.
    zoom: spec.zoom === undefined ? 14 : inRange(spec.zoom, CINEMATIC_ZOOM_MIN, CINEMATIC_ZOOM_MAX, 'zoom', label),
    zoomMode: spec.zoom === undefined ? 'automatic' : 'custom',
    holdDurationMs: spec.holdDuration === undefined
      ? DEFAULT_HOLD_MS
      : inRange(spec.holdDuration, 0, LOCAL_SHOT_MAX_HOLD_MS, 'holdDuration', label),
    easing: 'smooth',
    scope: 'local',
  };
}
