import { getFollowBehindCameraTarget } from '@/utils/followBehindCamera';
import {
  calculateTerrainAwareAdjustments,
  TERRAIN_CAMERA_SETTINGS,
} from '@/components/map/cameraUtils';
import {
  AERIAL_BASE_DISTANCE_M,
  AERIAL_CLIMB_PITCH_BOOST,
  AERIAL_CLIMB_ZOOM_BOOST,
  AERIAL_FLAT_PITCH_BOOST,
  AERIAL_FLAT_ZOOM_BOOST,
  AERIAL_SUMMIT_PITCH_DOWN,
  automaticFlightZoomAtProgress,
  getFlatTerrainBlend,
  getSignedClimbBlend,
  getSummitRevealBlend,
  speedAdaptiveAerialDistanceMeters,
} from '@/utils/aerialChoreography';

export {
  getFlatTerrainBlend,
  getSignedClimbBlend,
  getSummitRevealBlend,
  speedAdaptiveAerialDistanceMeters,
} from '@/utils/aerialChoreography';

export type ReplayCameraMode = 'overview' | 'follow' | 'follow-behind' | 'aerial-follow';

/** Cinematic uses the automatic flight until the user adds authored shots. */
export function resolveReplayCameraMode(mode: ReplayCameraMode | 'cinematic', authoredShotCount: number): ReplayCameraMode | 'cinematic' {
  if (mode === 'cinematic' || mode === 'aerial-follow') return authoredShotCount > 0 ? 'cinematic' : 'aerial-follow';
  return mode;
}

export interface ReplayCameraPose {
  bearing: number;
  center: [number, number];
  pitch: number;
  zoom: number;
}

interface CameraPlanOptions {
  cameraMode: ReplayCameraMode;
  coordinates: number[][];
  elevationData: Array<{ elevation: number; progress?: number }>;
  followBehindZoomLevel: number;
  followBehindPitch?: number | null;
  progress: number;
  /**
   * Closest zoom the automatic flight may use, from `compressionZoomLimit`.
   * Long routes in short videos widen the shot so the camera stays smooth;
   * omitted, the flight keeps its usual framing.
   */
  maxAutomaticZoom?: number;
  /** Total replay duration in seconds, used to adapt default zoom to marker ground speed. */
  durationSeconds?: number;
  /** User offset for overall automatic cinematic zoom (-1.5 .. +1.5). */
  cinematicZoomOffset?: number;
  /** User offset for overall automatic cinematic pitch/tilt in degrees (-20 .. +10). */
  cinematicPitchOffset?: number;
}

const FOLLOW_CAMERA_ZOOM = 14;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Position at a fractional point between two route samples.
 *
 * The camera path is resampled to a fixed number of points, but playback
 * progress is continuous, so rounding progress to the nearest sample makes
 * every value derived from it a staircase. Measured on a 60s clip at 60fps
 * there are 601 samples against 3600 frames: the index advances once every six
 * frames, so anything read this way holds still for six frames and then jumps —
 * a ten-per-second train of impulses that the pose smoothing answers with a
 * little lurch each time. That reads as the camera trembling. Interpolating
 * between the two neighbouring samples makes the reading continuous, and there
 * is nothing left to lurch at.
 */
export function getInterpolatedRouteCoordinate(
  coordinates: number[][],
  fractionalIndex: number,
): [number, number] | null {
  const last = coordinates.length - 1;
  if (last < 0) return null;

  const clamped = clamp(fractionalIndex, 0, last);
  const lowerIndex = Math.floor(clamped);
  const upperIndex = Math.min(last, lowerIndex + 1);
  const lower = coordinates[lowerIndex];
  const upper = coordinates[upperIndex];
  if (!lower || !upper) return null;

  const fraction = clamped - lowerIndex;
  return [
    lower[0] + (upper[0] - lower[0]) * fraction,
    lower[1] + (upper[1] - lower[1]) * fraction,
  ];
}

export function getRouteCoordinateAtProgress(
  coordinates: number[][],
  progress: number,
): [number, number] | null {
  if (coordinates.length === 0) return null;

  return getInterpolatedRouteCoordinate(
    coordinates,
    clamp(progress, 0, 1) * (coordinates.length - 1),
  );
}

/** How far ahead the camera looks to decide which way the route is going. */
const BEARING_LOOK_AHEAD_SAMPLES = 16;

/**
 * Samples either side of each end of the look-ahead chord that get averaged
 * together. Zero would reproduce the old single-point behaviour.
 */
const BEARING_SMOOTHING_HALF_WINDOW = 4;

function bearingBetween(from: number[], to: number[]): number {
  const lat1 = (from[1] * Math.PI) / 180;
  const lat2 = (to[1] * Math.PI) / 180;
  const lon1 = (from[0] * Math.PI) / 180;
  const lon2 = (to[0] * Math.PI) / 180;
  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);

  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Mean position of the samples around a whole-numbered `centre`. */
function centroidAtSample(coordinates: number[][], centre: number, halfWindow: number): number[] {
  const last = coordinates.length - 1;
  const middle = Math.max(0, Math.min(last, centre));
  let lon = 0;
  let lat = 0;
  let count = 0;

  for (let index = Math.max(0, middle - halfWindow); index <= Math.min(last, middle + halfWindow); index++) {
    const coordinate = coordinates[index];
    if (!coordinate) continue;
    lon += coordinate[0];
    lat += coordinate[1];
    count++;
  }

  return count > 0 ? [lon / count, lat / count] : coordinates[middle];
}

/**
 * Mean position around a fractional point on the route.
 *
 * Blends the windows either side of it rather than snapping to one, for the
 * same reason `getInterpolatedRouteCoordinate` exists: a window that jumps a
 * whole sample at a time hands the camera a step to react to six frames apart.
 * A centroid is linear in its samples, so interpolating between the two
 * neighbouring centroids is the same as sliding the window continuously.
 */
function localCentroid(coordinates: number[][], centre: number, halfWindow: number): number[] {
  const last = coordinates.length - 1;
  const clamped = Math.max(0, Math.min(last, centre));
  const lowerIndex = Math.floor(clamped);
  const fraction = clamped - lowerIndex;

  const lower = centroidAtSample(coordinates, lowerIndex, halfWindow);
  if (fraction === 0) return lower;

  const upper = centroidAtSample(coordinates, Math.min(last, lowerIndex + 1), halfWindow);
  return [
    lower[0] + (upper[0] - lower[0]) * fraction,
    lower[1] + (upper[1] - lower[1]) * fraction,
  ];
}

/**
 * Which way the route is heading — the direction the camera turns to face.
 *
 * Measured between the *average* position around the marker and the average
 * position a little further along, rather than between two single points. A
 * two-point chord inherits the wobble of both of its endpoints, so the heading
 * it reports swings even while the route's actual direction is unchanged, and
 * the camera answers every one of those swings by rotating. Measured on real
 * routes, that chord changed direction 80 times on an 11 km route and 137 times
 * on a 206 km one, with single frames jumping as much as 36 degrees.
 *
 * Averaging both ends cancels the wobble while leaving the real turn: the same
 * routes report 28 and 29 direction changes, and the camera that follows them
 * reverses roughly half as often (32 -> 15 and 30 -> 19 at maximum stability).
 * The practical effect is the one that matters — when the marker shuffles
 * sideways but the path ahead still runs the same way, the camera now holds
 * still and lets the marker do the moving.
 */
export function getRouteBearingAtProgress(
  coordinates: number[][],
  progress: number,
): number {
  if (coordinates.length < 2) return 0;

  const last = coordinates.length - 1;
  // Fractional, not rounded: see getInterpolatedRouteCoordinate for why.
  const index = clamp(progress, 0, 1) * last;
  const aheadIndex = Math.min(index + BEARING_LOOK_AHEAD_SAMPLES, last);

  const from = localCentroid(coordinates, index, BEARING_SMOOTHING_HALF_WINDOW);
  const to = localCentroid(coordinates, aheadIndex, BEARING_SMOOTHING_HALF_WINDOW);
  if (!from || !to) return 0;

  // Near the end of the route the two windows overlap enough to collapse onto
  // the same point; fall back to the plain chord so the heading stays defined.
  if (from[0] === to[0] && from[1] === to[1]) {
    const current = getInterpolatedRouteCoordinate(coordinates, index);
    const lookAhead = getInterpolatedRouteCoordinate(coordinates, aheadIndex);
    if (!current || !lookAhead) return 0;
    if (current[0] === lookAhead[0] && current[1] === lookAhead[1]) return 0;
    return bearingBetween(current, lookAhead);
  }

  return bearingBetween(from, to);
}

/** A wide route chord ignores local switchbacks while following the overall direction. */
export function getAerialFollowBearing(coordinates: number[][], progress: number): number {
  if (coordinates.length < 2) return 0;
  const index = clamp(progress, 0, 1) * (coordinates.length - 1);
  const origin = getInterpolatedRouteCoordinate(coordinates, index)!;
  const distance = (a: number[], b: number[]) => Math.hypot(
    (a[0] - b[0]) * 111320 * Math.cos(origin[1] * Math.PI / 180),
    (a[1] - b[1]) * 111320,
  );
  const seek = (direction: number) => {
    let previous: number[] = origin, accumulated = 0;
    for (let i = direction > 0 ? Math.ceil(index) : Math.floor(index); i >= 0 && i < coordinates.length; i += direction) {
      const point = coordinates[i];
      const segment = distance(previous, point);
      if (accumulated + segment >= 500 && segment > 0) {
        const fraction = (500 - accumulated) / segment;
        return [previous[0] + (point[0] - previous[0]) * fraction, previous[1] + (point[1] - previous[1]) * fraction];
      }
      accumulated += segment; previous = point;
    }
    return previous;
  };
  const before = seek(-1), after = seek(1);
  return distance(before, after) < 1 ? getRouteBearingAtProgress(coordinates, progress) : bearingBetween(before, after);
}

// Plan the entire turn sequence once. A symmetric window sees upcoming turns
// as well as previous ones, so playback does not have to chase a moving target.
const aerialPlans = new WeakMap<number[][], WeakMap<CameraPlanOptions['elevationData'], number[]>>();
export function getPlannedAerialBearing(coordinates: number[][], elevations: CameraPlanOptions['elevationData'], progress: number): number {
  let byElevation = aerialPlans.get(coordinates);
  if (!byElevation) { byElevation = new WeakMap(); aerialPlans.set(coordinates, byElevation); }
  let plan = byElevation.get(elevations);
  if (!plan) {
    const count = 201;
    const raw: number[] = [];
    for (let i = 0; i < count; i++) {
      const p = i / (count - 1);
      // Keep the direction of a broad route section through a descent. A
      // grade-triggered half-turn sends the camera orbiting around the marker
      // even when the underlying route continues in the same direction.
      const angle = getAerialFollowBearing(coordinates, p);
      const previous = raw[i - 1];
      raw.push(previous === undefined ? angle : previous + ((((angle - previous) % 360) + 540) % 360) - 180);
    }
    plan = raw.map((_, i) => {
      let sum = 0, weight = 0;
      for (let j = Math.max(0, i - 12); j <= Math.min(count - 1, i + 12); j++) {
        const w = Math.exp(-0.5 * ((j - i) / 5) ** 2);
        sum += raw[j] * w; weight += w;
      }
      return sum / weight;
    });
    byElevation.set(elevations, plan);
  }
  const index = clamp(progress, 0, 1) * (plan.length - 1);
  const lower = Math.floor(index), upper = Math.min(plan.length - 1, lower + 1);
  return plan[lower] + (plan[upper] - plan[lower]) * (index - lower);
}

/**
 * Most the automatic flight widens for a heavily compressed replay. Beyond
 * this the shot reads as a map rather than a flight, and the remaining
 * motion is better left to the framing correction.
 */
const MAX_COMPRESSION_ZOOM_OUT = 2;

export function compressedFlightZoom(automaticZoom: number, maxAutomaticZoom: number | undefined): number {
  if (maxAutomaticZoom === undefined || !Number.isFinite(maxAutomaticZoom)) return automaticZoom;
  return Math.max(automaticZoom - MAX_COMPRESSION_ZOOM_OUT, Math.min(automaticZoom, maxAutomaticZoom));
}

function aerialFollowPose(options: CameraPlanOptions, center: [number, number]): ReplayCameraPose {
  const elevationIndex = Math.round(clamp(options.progress, 0, 1) * Math.max(0, options.elevationData.length - 1));
  const elevation = options.elevationData[elevationIndex]?.elevation ?? 0;
  const correction = calculateTerrainAwareAdjustments(elevation, options.elevationData, options.progress);
  // Start slightly elevated for the fly-in, then tilt closer to the horizon
  // (54° → 75°, up to 80° on flats) within the first ~2.5s so short and long
  // videos alike settle cleanly into low ground-skimming flight.
  const openingSpan = options.durationSeconds && Number.isFinite(options.durationSeconds) && options.durationSeconds > 0
    ? clamp(2.5 / options.durationSeconds, 0.03, 0.10)
    : 0.10;
  const opening = clamp(options.progress / openingSpan, 0, 1);
  const easedOpening = opening * opening * (3 - 2 * opening);
  const flat = getFlatTerrainBlend(options.coordinates, options.elevationData, options.progress) * easedOpening;
  const climb = getSignedClimbBlend(options.coordinates, options.elevationData, options.progress) * easedOpening;
  const summit = getSummitRevealBlend(options.coordinates, options.elevationData, options.progress) * easedOpening;
  const baseZoom = automaticFlightZoomAtProgress(options.coordinates, options.elevationData, options.progress);
  // Adjust default zoom smoothly for replay ground speed (relative to AERIAL_BASE_DISTANCE_M).
  const speedDistanceM = speedAdaptiveAerialDistanceMeters(options.coordinates, options.durationSeconds);
  const speedZoomDelta = Math.log2(AERIAL_BASE_DISTANCE_M / speedDistanceM);
  const speedAdjustedZoom = Math.max(TERRAIN_CAMERA_SETTINGS.MIN_ZOOM, baseZoom + speedZoomDelta);
  const effectiveMaxZoom = options.maxAutomaticZoom === undefined
    ? undefined
    : options.maxAutomaticZoom + 0.35 + flat * AERIAL_FLAT_ZOOM_BOOST + climb * (1 - summit) * AERIAL_CLIMB_ZOOM_BOOST;
  const zoomOffset = clamp(options.cinematicZoomOffset ?? 0, -1.5, 1.5);
  const pitchOffset = clamp(options.cinematicPitchOffset ?? 0, -20, 15);
  const plannedZoom = compressedFlightZoom(speedAdjustedZoom, effectiveMaxZoom);
  // On climbs, stay low ("from under" the slope) until reaching the crest;
  // then rise up and pitch down (-12°) to fly over the mountain and reveal the far side.
  const climbLowPitch = climb * (1 - summit) * AERIAL_CLIMB_PITCH_BOOST;
  const plannedPitch = 54 + 21 * easedOpening - correction.pitchAdjust * 0.08 + flat * AERIAL_FLAT_PITCH_BOOST + climbLowPitch - summit * AERIAL_SUMMIT_PITCH_DOWN;
  return {
    center,
    bearing: getPlannedAerialBearing(options.coordinates, options.elevationData, options.progress),
    zoom: clamp(plannedZoom + zoomOffset, TERRAIN_CAMERA_SETTINGS.MIN_ZOOM, 19),
    pitch: clamp(plannedPitch + pitchOffset, TERRAIN_CAMERA_SETTINGS.MIN_PITCH, 84),
  };
}


export function getIntroCameraPose(options: CameraPlanOptions): ReplayCameraPose | null {
  const center = getRouteCoordinateAtProgress(options.coordinates, options.progress);
  if (!center || options.cameraMode === 'overview') return null;

  if (options.cameraMode === 'follow') {
    return { center, zoom: FOLLOW_CAMERA_ZOOM, pitch: 0, bearing: 0 };
  }
  if (options.cameraMode === 'aerial-follow') return aerialFollowPose(options, center);

  // The fly-in must finish on the same pose used by the first playback frame.
  // A separate, more distant intro target created a visible second zoom after
  // the fly-in before the marker could begin moving along the route.
  const preset = getFollowBehindCameraTarget(options.followBehindZoomLevel, 'playback');
  const elevationIndex = Math.round(clamp(options.progress, 0, 1) * Math.max(0, options.elevationData.length - 1));
  const elevation = options.elevationData[elevationIndex]?.elevation ?? 0;
  const { zoomAdjust, pitchAdjust } = calculateTerrainAwareAdjustments(
    elevation,
    options.elevationData,
    options.progress,
  );

  return {
    center,
    zoom: Math.max(TERRAIN_CAMERA_SETTINGS.MIN_ZOOM, preset.zoom - zoomAdjust),
    pitch: Math.max(TERRAIN_CAMERA_SETTINGS.MIN_PITCH, clamp(options.followBehindPitch ?? preset.pitch, 15, 80) - pitchAdjust),
    bearing: getRouteBearingAtProgress(options.coordinates, options.progress),
  };
}

/** Steady-state pose that the playback camera converges toward. */
export function getPlaybackCameraPose(options: CameraPlanOptions): ReplayCameraPose | null {
  const center = getRouteCoordinateAtProgress(options.coordinates, options.progress);
  if (!center || options.cameraMode === 'overview') return null;

  if (options.cameraMode === 'follow') {
    return { center, zoom: FOLLOW_CAMERA_ZOOM, pitch: 0, bearing: 0 };
  }
  if (options.cameraMode === 'aerial-follow') return aerialFollowPose(options, center);

  const preset = getFollowBehindCameraTarget(options.followBehindZoomLevel, 'playback');
  const elevationIndex = Math.round(clamp(options.progress, 0, 1) * Math.max(0, options.elevationData.length - 1));
  const elevation = options.elevationData[elevationIndex]?.elevation ?? 0;
  const { zoomAdjust, pitchAdjust } = calculateTerrainAwareAdjustments(
    elevation,
    options.elevationData,
    options.progress,
  );
  return {
    center,
    // The old code applied terrain protection only to the intro fly-in, then
    // restored the close preset for every playback frame. On long climbs that
    // made the marker leave the close, pitched viewport. Keep this correction
    // active for the full replay so the camera opens as elevation increases.
    // Do not cap to the intro's conservative maximums here: at low altitude a
    // user-selected close preset must remain genuinely close. The adjustments
    // only ever widen/flatten the view and cannot overshoot the safe minima.
    zoom: Math.max(TERRAIN_CAMERA_SETTINGS.MIN_ZOOM, preset.zoom - zoomAdjust),
    pitch: Math.max(TERRAIN_CAMERA_SETTINGS.MIN_PITCH, clamp(options.followBehindPitch ?? preset.pitch, 15, 80) - pitchAdjust),
    bearing: getRouteBearingAtProgress(options.coordinates, options.progress),
  };
}

export function getOpeningPreloadProgresses(
  totalDurationMs: number,
  windowMs: number,
  sampleCount: number,
): number[] {
  const duration = Math.max(1, totalDurationMs);
  const endProgress = clamp(windowMs / duration, 0, 1);
  const count = Math.max(1, Math.floor(sampleCount));

  return Array.from({ length: count }, (_, index) => (
    count === 1 ? 0 : (endProgress * index) / (count - 1)
  ));
}

/**
 * Produces a denser set of poses around future turns. Each route sample has an
 * additional forward-bearing pose so a pitched camera turning into a new view
 * warms both the outgoing and incoming edges of its frustum.
 */
export function getPredictivePlaybackPoses({
  currentProgress,
  horizonMs,
  options,
  sampleCount,
  totalDurationMs,
}: {
  currentProgress: number;
  horizonMs: number;
  options: Omit<CameraPlanOptions, 'progress'>;
  sampleCount: number;
  totalDurationMs: number;
}): ReplayCameraPose[] {
  const progresses = getOpeningPreloadProgresses(totalDurationMs, horizonMs, sampleCount)
    .map((offset) => clamp(currentProgress + offset, 0, 1));
  const poses: ReplayCameraPose[] = [];

  for (const [index, progress] of progresses.entries()) {
    const pose = getPlaybackCameraPose({ ...options, progress });
    if (!pose) continue;
    poses.push(pose);

    const nextProgress = progresses[Math.min(index + 1, progresses.length - 1)] ?? progress;
    const incomingBearing = getRouteBearingAtProgress(options.coordinates, nextProgress);
    if (Math.abs((((incomingBearing - pose.bearing) + 540) % 360) - 180) >= 12) {
      poses.push({ ...pose, bearing: incomingBearing });
    }
  }

  return poses;
}
