import { DEFAULT_INTRO_START_ZOOM, INTRO_START_ZOOM_MAX, INTRO_START_ZOOM_MIN } from './locationChapterCamera';
import { applyLocalCinematicShots, getCinematicCameraPose, type PreparedCinematicKeyframe } from '@/utils/cinematicCameraPlan';
import { getLocalShotHeading } from '@/utils/localShotHeading';
import { compressionZoomLimit, getSmoothedCameraAnchor, getSmoothedRouteHeadingDeg } from '@/utils/cinematicCameraAnchor';
import { cinematicAnchorSmoothingHalfWindow, cinematicHeadingBaselineHalfWidth } from '@/components/map/cameraUtils';
import { terrainPlanBearing, terrainPlanPitch } from '@/utils/aerialTerrainPlan';
import {
  getOpeningPreloadProgresses,
  getPlaybackCameraPose,
  getRouteBearingAtProgress,
  getRouteCoordinateAtProgress,
  type ReplayCameraMode,
  type ReplayCameraPose,
} from '@/utils/replayCameraPlan';

export type WarmupCameraMode = ReplayCameraMode | 'cinematic';

interface ReplayPoseOptions {
  cameraMode: WarmupCameraMode;
  cinematicKeyframes?: PreparedCinematicKeyframe[];
  aerialTerrainPlan?: number[] | null;
  cameraStability?: number;
  totalDurationMs?: number;
  coordinates: number[][];
  elevationData: Array<{ elevation: number; progress?: number }>;
  followBehindZoomLevel: number;
  followBehindPitch?: number | null;
  cinematicZoomOffset?: number;
  cinematicPitchOffset?: number;
  progress: number;
}

const DEFAULT_MAX_TRANSITION_SAMPLES = 24;
const MAX_ZOOM_DELTA_PER_SAMPLE = 0.75;
const MAX_BEARING_DELTA_PER_SAMPLE = 30;
const MAX_TILE_DISTANCE_PER_SAMPLE = 0.75;
const INTRO_MIN_ZOOM_DELTA = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return (((toDeg - fromDeg) % 360) + 540) % 360 - 180;
}

function longitudeDelta(fromDeg: number, toDeg: number): number {
  return shortestAngleDelta(fromDeg, toDeg);
}

function mercatorY(latitude: number): number {
  const radians = clamp(latitude, -85.051129, 85.051129) * Math.PI / 180;
  return (1 - Math.log(Math.tan(radians) + (1 / Math.cos(radians))) / Math.PI) / 2;
}

function inverseMercatorY(y: number): number {
  return Math.atan(Math.sinh(Math.PI * (1 - (2 * y)))) * 180 / Math.PI;
}

function normalizedLongitude(longitude: number): number {
  return ((longitude + 180) % 360 + 360) % 360 - 180;
}

export function deduplicateCameraPoses(poses: Array<ReplayCameraPose | null>): ReplayCameraPose[] {
  const seen = new Set<string>();
  return poses.filter((pose): pose is ReplayCameraPose => {
    if (!pose) return false;
    const key = [
      pose.center[0].toFixed(5),
      pose.center[1].toFixed(5),
      pose.zoom.toFixed(2),
      pose.pitch.toFixed(1),
      pose.bearing.toFixed(1),
    ].join(':');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Builds the wide shot that every intro starts from.
 *
 * This must not read the map's live camera: the editor camera may have been
 * panned, zoomed, or restored from a project, and inheriting it makes the same
 * replay produce a different opening move. A route-bounds overview also makes
 * the opening depend on route length: a short loop starts close while a long
 * route can begin half a continent away from its own start. Instead, begin at
 * the first route coordinate at a stable wide, north-up zoom. The
 * start marker then gives viewers a geographic anchor before the camera moves
 * into the playback framing.
 */
export function getDeterministicIntroStartPose({
  coordinates,
  introTo,
  introStartZoom,
}: {
  coordinates: number[][];
  introTo: ReplayCameraPose;
  introStartZoom?: number;
}): ReplayCameraPose | null {
  if (coordinates.length === 0) return null;
  const start = coordinates[0];
  const requestedZoom = typeof introStartZoom === 'number' && Number.isFinite(introStartZoom)
    ? clamp(introStartZoom, INTRO_START_ZOOM_MIN, INTRO_START_ZOOM_MAX)
    : DEFAULT_INTRO_START_ZOOM;

  return {
    center: [start[0], start[1]],
    zoom: Math.max(0, Math.min(requestedZoom, introTo.zoom - INTRO_MIN_ZOOM_DELTA)),
    pitch: 0,
    bearing: 0,
  };
}

/** The same unsmoothed target pose the replay camera uses for a given mode. */
export function getReplayWarmupPose(options: ReplayPoseOptions): ReplayCameraPose | null {
  if (options.cameraMode === 'cinematic') {
    const halfWindow = cinematicAnchorSmoothingHalfWindow(options.cameraStability ?? 0.5, (options.totalDurationMs ?? 60000) / 1000);
    const heading = getSmoothedRouteHeadingDeg({ coordinates: options.coordinates, progress: options.progress, smoothingHalfWindow: halfWindow, baselineHalfWidth: cinematicHeadingBaselineHalfWidth(halfWindow) })
      ?? getRouteBearingAtProgress(options.coordinates, options.progress);
    const authoredPose = getCinematicCameraPose({
      keyframes: (options.cinematicKeyframes ?? []).filter((frame) => frame.scope !== 'local'),
      coordinates: options.coordinates,
      progress: options.progress,
      routeHeadingDeg: heading,
    });
    const fallback = authoredPose ? null : getPlaybackCameraPose({
      cameraMode: 'follow-behind',
      coordinates: options.coordinates,
      elevationData: options.elevationData,
      followBehindZoomLevel: options.followBehindZoomLevel,
      followBehindPitch: options.followBehindPitch,
      progress: options.progress,
    });
    const pose = authoredPose ?? (fallback && { ...fallback, bearing: heading });
    const marker = getRouteCoordinateAtProgress(options.coordinates, options.progress);
    if (pose && marker) {
      pose.center = getSmoothedCameraAnchor({ coordinates: options.coordinates, progress: options.progress, smoothingHalfWindow: halfWindow, markerPosition: marker, zoom: pose.zoom });
    }
    return pose ? applyLocalCinematicShots({ basePose: pose, keyframes: options.cinematicKeyframes ?? [],
      coordinates: options.coordinates, progress: options.progress,
      routeHeadingDeg: getLocalShotHeading(options.coordinates, options.progress, options.cameraStability ?? 0.5, options.totalDurationMs ?? 60000), totalDurationMs: options.totalDurationMs ?? 60000 }) : null;
  }

  const anchorWindow = cinematicAnchorSmoothingHalfWindow(options.cameraStability ?? 0.5, (options.totalDurationMs ?? 60000) / 1000);
  const pose = getPlaybackCameraPose({
    cameraMode: options.cameraMode,
    coordinates: options.coordinates,
    elevationData: options.elevationData,
    followBehindZoomLevel: options.followBehindZoomLevel,
    followBehindPitch: options.followBehindPitch,
    durationSeconds: options.totalDurationMs ? options.totalDurationMs / 1000 : undefined,
    cinematicZoomOffset: options.cinematicZoomOffset,
    cinematicPitchOffset: options.cinematicPitchOffset,
    progress: options.progress,
    maxAutomaticZoom: compressionZoomLimit(options.coordinates, anchorWindow),
  });
  if (pose && options.cameraMode === 'aerial-follow') {
    pose.center = getSmoothedCameraAnchor({
      coordinates: options.coordinates,
      progress: options.progress,
      smoothingHalfWindow: anchorWindow,
      markerPosition: pose.center,
      zoom: pose.zoom,
    });
    if (options.aerialTerrainPlan?.length) {
      pose.bearing = terrainPlanBearing(options.aerialTerrainPlan, options.progress);
      pose.pitch = terrainPlanPitch(options.aerialTerrainPlan, options.progress, pose.pitch);
    }
  }
  return pose && options.cameraMode === 'aerial-follow'
    ? applyLocalCinematicShots({ basePose: pose, keyframes: options.cinematicKeyframes ?? [], coordinates: options.coordinates,
        progress: options.progress, routeHeadingDeg: getLocalShotHeading(options.coordinates, options.progress, options.cameraStability ?? 0.5, options.totalDurationMs ?? 60000), totalDurationMs: options.totalDurationMs ?? 60000 })
    : pose;
}

/**
 * Samples a MapLibre camera transition densely enough to request each band of
 * tiles it crosses. The cap matters: these poses are visited by a real map and
 * therefore consume decoded-tile and GPU cache, not only the HTTP cache.
 */
export function sampleCameraTransition(
  from: ReplayCameraPose,
  to: ReplayCameraPose,
  maxSamples = DEFAULT_MAX_TRANSITION_SAMPLES,
): ReplayCameraPose[] {
  const boundedMax = Math.max(2, Math.floor(maxSamples));
  const zoomSteps = Math.ceil(Math.abs(to.zoom - from.zoom) / MAX_ZOOM_DELTA_PER_SAMPLE);
  const bearingDelta = shortestAngleDelta(from.bearing, to.bearing);
  const bearingSteps = Math.ceil(Math.abs(bearingDelta) / MAX_BEARING_DELTA_PER_SAMPLE);

  // Approximate how many tiles the centre crosses at the widest zoom in the
  // move. This catches long pans even when start/end happen to share a zoom.
  const referenceZoom = Math.min(from.zoom, to.zoom);
  const worldTiles = 2 ** clamp(referenceZoom, 0, 20);
  const xDistance = Math.abs(longitudeDelta(from.center[0], to.center[0])) / 360;
  const yDistance = Math.abs(mercatorY(from.center[1]) - mercatorY(to.center[1]));
  const tileSteps = Math.ceil(
    Math.hypot(xDistance, yDistance) * worldTiles / MAX_TILE_DISTANCE_PER_SAMPLE,
  );
  const segmentCount = clamp(Math.max(1, zoomSteps, bearingSteps, tileSteps), 1, boundedMax - 1);
  const fromY = mercatorY(from.center[1]);
  const toY = mercatorY(to.center[1]);
  const lonDelta = longitudeDelta(from.center[0], to.center[0]);

  return Array.from({ length: segmentCount + 1 }, (_, index) => {
    if (index === 0) return from;
    if (index === segmentCount) return to;
    const progress = index / segmentCount;
    return {
      center: [
        normalizedLongitude(from.center[0] + lonDelta * progress),
        inverseMercatorY(fromY + (toY - fromY) * progress),
      ],
      zoom: from.zoom + (to.zoom - from.zoom) * progress,
      pitch: from.pitch + (to.pitch - from.pitch) * progress,
      bearing: from.bearing + bearingDelta * progress,
    };
  });
}

export function getOpeningReplayWarmupPoses({
  totalDurationMs,
  windowMs,
  sampleCount,
  ...options
}: Omit<ReplayPoseOptions, 'progress'> & {
  totalDurationMs: number;
  windowMs: number;
  sampleCount: number;
}): ReplayCameraPose[] {
  return deduplicateCameraPoses(
    getOpeningPreloadProgresses(totalDurationMs, windowMs, sampleCount)
      .map((progress) => getReplayWarmupPose({ ...options, totalDurationMs, progress })),
  );
}

export function getTransitionWarmupPoses({
  introFrom,
  introTo,
  outroFrom,
  outroTo,
  maxSamplesPerTransition,
}: {
  introFrom: ReplayCameraPose;
  introTo: ReplayCameraPose | null;
  outroFrom: ReplayCameraPose | null;
  outroTo: ReplayCameraPose | null;
  maxSamplesPerTransition?: number;
}): { intro: ReplayCameraPose[]; outro: ReplayCameraPose[] } {
  return {
    intro: introTo
      ? deduplicateCameraPoses(sampleCameraTransition(introFrom, introTo, maxSamplesPerTransition))
      : [],
    outro: outroFrom && outroTo
      ? deduplicateCameraPoses(sampleCameraTransition(outroFrom, outroTo, maxSamplesPerTransition))
      : [],
  };
}
