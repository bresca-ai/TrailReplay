import {
  getAerialFollowBearing,
  getInterpolatedRouteCoordinate,
  getPlaybackCameraPose,
  getRouteCoordinateAtProgress,
  getSignedClimbBlend,
  getSummitRevealBlend,
} from './replayCameraPlan';
import { compressionZoomLimit, getSmoothedCameraAnchor } from './cinematicCameraAnchor';
import { METERS_PER_PIXEL_AT_ZOOM_0 } from './followBehindCamera';
import { TERRAIN_SAMPLE_INDEX_OFFSETS } from '@/components/map/cameraUtils';

type Point = [number, number];
/** Bearings remain an array for existing consumers; pitch limits travel with the same plan. */
type TerrainBearingPlan = number[] & { pitchCaps?: number[] };
type Elevation = (point: Point) => number | null;
type CameraGeometry = {
  elevationData: Array<{ elevation: number; progress?: number }>;
  viewportHeight: number;
  durationSeconds?: number;
  cinematicZoomOffset?: number;
  cinematicPitchOffset?: number;
  cameraStability?: number;
};
const ZOOM = 12;
const SIZE = 256;
const COUNT = 151;
const DIRECTIONS = 36;
const RADIUS = 1450;
const pendingPlans = new WeakMap<number[][], Promise<number[] | null>>();
const readyPlans = new WeakMap<number[][], number[]>();

const planListeners = new WeakMap<number[][], Set<() => void>>();

export function subscribeToAerialTerrainPlan(coordinates: number[][], listener: () => void) {
  const listeners = planListeners.get(coordinates) ?? new Set<() => void>();
  listeners.add(listener);
  planListeners.set(coordinates, listeners);
  return () => { listeners.delete(listener); };
}

function publishPlan(coordinates: number[][], plan: number[] | null) {
  if (getReadyAerialTerrainPlan(coordinates) === plan) return;
  if (plan) readyPlans.set(coordinates, plan);
  else readyPlans.delete(coordinates);
  planListeners.get(coordinates)?.forEach((notify) => notify());
}

/** Share preparation with export so a cold export cannot race the planner. */
export function registerAerialTerrainPlan(coordinates: number[][], plan: Promise<number[] | null>): void {
  pendingPlans.set(coordinates, plan);
  publishPlan(coordinates, null);
  void plan.then(result => {
    if (pendingPlans.get(coordinates) === plan && result) publishPlan(coordinates, result);
  }, () => {});
}

export function unregisterAerialTerrainPlan(coordinates: number[][], plan: Promise<number[] | null>): void {
  if (pendingPlans.get(coordinates) !== plan) return;
  pendingPlans.delete(coordinates);
  publishPlan(coordinates, null);
}

export function getReadyAerialTerrainPlan(coordinates: number[][]): number[] | null {
  return readyPlans.get(coordinates) ?? null;
}

export async function waitForAerialTerrainPlan(coordinates: number[][]): Promise<number[] | null> {
  for (;;) {
    const pending = pendingPlans.get(coordinates);
    if (!pending) return null;
    const plan = await pending;
    if (pendingPlans.get(coordinates) === pending) return plan;
  }
}

function tilePosition([lon, lat]: Point, zoom = ZOOM): Point {
  const y = Math.max(-85, Math.min(85, lat)) * Math.PI / 180;
  const world = 2 ** zoom;
  return [(lon + 180) / 360 * world, (1 - Math.asinh(Math.tan(y)) / Math.PI) / 2 * world];
}
function offset([lon, lat]: Point, east: number, north: number): Point {
  return [lon + east / (111320 * Math.max(0.01, Math.cos(lat * Math.PI / 180))), lat + north / 111320];
}
export function aerialBearingDifference(a: number, b: number): number {
  return (((a - b) % 360 + 540) % 360) - 180;
}

/** MapLibre's default perspective camera distance in metres at a given pose. */
export function aerialCameraDimensions(latitude: number, zoom: number, pitch: number, viewportHeight: number): { radius: number; height: number } {
  const metresPerPixel = METERS_PER_PIXEL_AT_ZOOM_0 * Math.cos(Math.max(-85, Math.min(85, latitude)) * Math.PI / 180) / 2 ** zoom;
  const distance = 1.5 * viewportHeight * metresPerPixel;
  const radians = pitch * Math.PI / 180;
  return { radius: distance * Math.sin(radians), height: distance * Math.cos(radians) };
}

/** A route point a fixed ground distance ahead, including through bends. */
export function aerialLookAheadPoint(coordinates: number[][], progress: number, metres: number): Point | null {
  const current = getRouteCoordinateAtProgress(coordinates, progress);
  if (!current || coordinates.length < 2) return current;
  const index = Math.max(0, Math.min(1, progress)) * (coordinates.length - 1);
  const longitudeScale = 111320 * Math.max(0.01, Math.cos(current[1] * Math.PI / 180));
  let previous: Point = current;
  let remaining = Math.max(0, metres);
  if (remaining === 0) return current;
  for (let i = Math.ceil(index); i < coordinates.length; i++) {
    const point: Point = [coordinates[i][0], coordinates[i][1]];
    const length = Math.hypot((point[0] - previous[0]) * longitudeScale, (point[1] - previous[1]) * 111320);
    if (length >= remaining && length > 0) {
      const fraction = remaining / length;
      return [previous[0] + (point[0] - previous[0]) * fraction, previous[1] + (point[1] - previous[1]) * fraction];
    }
    remaining -= length;
    previous = point;
  }
  return previous;
}

/** Aim from a point trailing the route, rather than orbiting the marker at a bend. */
export function trailingFlightBearing(coordinates: number[][], progress: number, trailingMeters = RADIUS): number {
  const current = getRouteCoordinateAtProgress(coordinates, progress);
  if (!current || coordinates.length < 2) return 0;
  const longitudeScale = 111320 * Math.max(0.01, Math.cos(current[1] * Math.PI / 180));
  const distance = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * longitudeScale, (a[1] - b[1]) * 111320);
  const index = Math.max(0, Math.min(1, progress)) * (coordinates.length - 1);
  let previous: number[] = current;
  let remaining = trailingMeters;
  let trailing: number[] | null = null;
  for (let i = Math.floor(index); i >= 0; i--) {
    const point = coordinates[i];
    const length = distance(previous, point);
    if (length >= remaining && length > 0) {
      const fraction = remaining / length;
      trailing = [previous[0] + (point[0] - previous[0]) * fraction, previous[1] + (point[1] - previous[1]) * fraction];
      break;
    }
    remaining -= length;
    previous = point;
  }
  if (!trailing) {
    const initial = getAerialFollowBearing(coordinates, 0) * Math.PI / 180;
    trailing = offset([previous[0], previous[1]], -Math.sin(initial) * remaining, -Math.cos(initial) * remaining);
  }
  const east = (current[0] - trailing[0]) * longitudeScale;
  const north = (current[1] - trailing[1]) * 111320;
  return Math.hypot(east, north) < 1 ? getAerialFollowBearing(coordinates, progress) : Math.atan2(east, north) * 180 / Math.PI;
}

/** Maximum terrain protrusion above a camera-to-route sight line, in metres. */
export function aerialSightlineObstruction(target: Point, targetHeight: number, camera: Point, cameraHeight: number, elevation: Elevation, exaggeration: number): number | null {
  let obstruction = 0;
  // At the normal 1.45 km camera radius these samples are roughly 45 m apart,
  // comparable to the DEM's resolution. The old 15%-spaced samples left gaps
  // of more than 200 m and could miss an entire ridge between the camera and
  // the route, even though it was plainly visible in the rendered flyover.
  for (let i = 1; i <= 32; i++) {
    const fraction = i / 32;
    const terrain = elevation([target[0] + (camera[0] - target[0]) * fraction, target[1] + (camera[1] - target[1]) * fraction]);
    if (terrain === null) return null;
    const lineHeight = targetHeight * (1 - fraction) + cameraHeight * fraction;
    // Taper clearance at the route endpoint: the route itself lies on the
    // ground, so requiring 25 m immediately above it falsely blocks flat land.
    const clearance = 25 * Math.min(1, fraction / 0.15);
    obstruction = Math.max(obstruction, terrain * exaggeration + clearance - lineHeight);
  }
  return obstruction;
}

/** Plan turns across the whole route, including the cost of changing turn speed. */
export function planAerialBearingIndices(
  viewCosts: number[][],
  motionCosts?: number[][][],
  motionAcceleration?: (frame: number, before: number, previous: number, current: number) => number,
  stability = 0.5,
): number[] {
  const count = viewCosts.length;
  if (count === 0) return [];
  const directions = viewCosts[0].length;
  if (count === 1) return [viewCosts[0].indexOf(Math.min(...viewCosts[0]))];
  const step = 360 / directions;
  const clampedStability = Math.max(0, Math.min(1, Number.isFinite(stability) ? stability : 0.5));
  const smoothScale = 1.7 - clampedStability * 1.0;
  const turnLin = 10 * smoothScale;
  const turnQuad = 1.2 * smoothScale;
  const accQuad = 2.4 * smoothScale;
  const difference = (a: number, b: number) => aerialBearingDifference(a * step, b * step);
  // State is the last two directions, so the next turn can be compared with
  // the preceding one. Restricting transitions to adjacent directions keeps
  // the search O(COUNT * DIRECTIONS * 9) even at 36 directions / 151 samples.
  let costs = Array.from({ length: directions }, (_, previous) =>
    Array.from({ length: directions }, (_, current) => {
      const turn = Math.abs(difference(current, previous));
      if (turn > step + 1e-6) return Infinity;
      return viewCosts[0][previous] + viewCosts[1][current] + turn * turnLin + turn * turn * turnQuad + (motionCosts?.[1]?.[previous]?.[current] ?? 0);
    }));
  const parents: number[][][] = [];
  for (let i = 2; i < count; i++) {
    const next = Array.from({ length: directions }, () => Array<number>(directions).fill(Infinity));
    const parent = Array.from({ length: directions }, () => Array<number>(directions).fill(0));
    for (let previous = 0; previous < directions; previous++) {
      for (let dCurr = -1; dCurr <= 1; dCurr++) {
        const current = (previous + dCurr + directions) % directions;
        const turn = difference(current, previous);
        const baseStepCost = Math.abs(turn) * turnLin + turn * turn * turnQuad + viewCosts[i][current] + (motionCosts?.[i]?.[previous]?.[current] ?? 0);
        for (let dPrev = -1; dPrev <= 1; dPrev++) {
          const before = (previous - dPrev + directions) % directions;
          const prevCost = costs[before][previous];
          if (!Number.isFinite(prevCost)) continue;
          const priorTurn = difference(previous, before);
          const acceleration = turn - priorTurn;
          const candidate = prevCost + baseStepCost + acceleration * acceleration * accQuad + (motionAcceleration?.(i, before, previous, current) ?? 0);
          if (candidate < next[previous][current]) { next[previous][current] = candidate; parent[previous][current] = before; }
        }
      }
    }
    parents[i] = parent;
    costs = next;
  }
  let previous = 0, current = 0, best = Infinity;
  for (let a = 0; a < directions; a++) for (let b = 0; b < directions; b++) {
    if (costs[a][b] < best) { best = costs[a][b]; previous = a; current = b; }
  }
  const result = Array<number>(count);
  result[count - 1] = current;
  result[count - 2] = previous;
  for (let i = count - 1; i >= 2; i--) {
    const before = parents[i][previous][current];
    result[i - 2] = before;
    current = previous;
    previous = before;
  }
  return result;
}

/** Pick a globally coherent series of views, balancing visibility and smooth rotation. */
export function buildTerrainCameraPlan(coordinates: number[][], elevation: Elevation, exaggeration: number, halfWindow = 0, geometry?: CameraGeometry): number[] | null {
  if (coordinates.length < 2) return null;
  const stability = Math.max(0, Math.min(1, Number.isFinite(geometry?.cameraStability) ? (geometry!.cameraStability as number) : 0.5));
  const costs: number[][] = [];
  const cameraPositions: Point[][] = [];
  const anchors: Point[] = [];
  const views: Array<{ targets: Array<{ point: Point; height: number }>; radius: number; height: number; targetHeight: number }> = [];
  for (let i = 0; i < COUNT; i++) {
    const progress = i / (COUNT - 1);
    const center = getRouteCoordinateAtProgress(coordinates, progress)!;
    const centerHeight = elevation(center);
    if (centerHeight === null) return null;
    // A clear line to the marker alone can still look straight into a valley
    // wall, hiding the route immediately around it. Score the neighbouring
    // route as well so the shot reveals the section being travelled.
    const routeTargets: Array<{ point: Point; height: number }> = [{ point: center, height: centerHeight }];
    for (const neighbour of [progress - 0.004, progress + 0.004, progress + 0.015]) {
      if (neighbour < 0 || neighbour > 1) continue;
      const point = getRouteCoordinateAtProgress(coordinates, neighbour)!;
      const height = elevation(point);
      if (height === null) return null;
      routeTargets.push({ point, height });
    }
    // Keep the approaching section visible, not just the immediate marker.
    // On steep climbs, keep look-ahead tighter (220 m) so the camera stays low
    // filming the climb from under instead of rising early to see over a distant
    // ridge; once cresting a summit, extend look-ahead to frame the far side.
    const climb = geometry ? getSignedClimbBlend(coordinates, geometry.elevationData, progress) : 0;
    const summit = geometry ? getSummitRevealBlend(coordinates, geometry.elevationData, progress) : 0;
    const lookAheadMeters = summit > 0.25 ? 500 + summit * 350 : 500 - climb * 280;
    const ahead = aerialLookAheadPoint(coordinates, progress, lookAheadMeters);
    if (ahead) {
      const height = elevation(ahead);
      if (height === null) return null;
      routeTargets.push({ point: ahead, height });
    }
    const pose = geometry && getPlaybackCameraPose({
      cameraMode: 'aerial-follow',
      coordinates,
      elevationData: geometry.elevationData,
      followBehindZoomLevel: 1,
      progress,
      maxAutomaticZoom: compressionZoomLimit(coordinates, halfWindow),
      durationSeconds: geometry.durationSeconds,
      cinematicZoomOffset: geometry.cinematicZoomOffset,
      cinematicPitchOffset: geometry.cinematicPitchOffset,
    });
    const anchor = getSmoothedCameraAnchor({ coordinates, progress, smoothingHalfWindow: halfWindow, markerPosition: center, zoom: pose?.zoom ?? 14.8 });
    const anchorHeight = elevation(anchor);
    if (anchorHeight === null) return null;
    let cameraTargetHeight = anchorHeight * exaggeration;
    if (geometry) {
      let sum = 0;
      for (const offset of TERRAIN_SAMPLE_INDEX_OFFSETS) {
        const point = getInterpolatedRouteCoordinate(coordinates, progress * (coordinates.length - 1) + offset);
        if (!point) return null;
        const height = elevation(point);
        if (height === null) return null;
        sum += height;
      }
      cameraTargetHeight = sum / TERRAIN_SAMPLE_INDEX_OFFSETS.length * exaggeration;
    }
    const dimensions = pose && geometry ? aerialCameraDimensions(center[1], pose.zoom, pose.pitch, geometry.viewportHeight) : { radius: RADIUS, height: 380 };
    const base = getAerialFollowBearing(coordinates, progress);
    const rawFlightAim = trailingFlightBearing(coordinates, progress, dimensions.radius);
    // Avoid pulling the camera into a backwards shot after tight 180° hairpins
    // or out-and-back turnarounds where the trailing trail point lies ahead.
    const aimDelta = aerialBearingDifference(rawFlightAim, base);
    const aimBlend = Math.max(0, Math.min(1, 1 - (Math.abs(aimDelta) - 55) / 45));
    const flightAim = base + aimDelta * aimBlend;

    // On climbs and descents, sample the DEM perpendicular left/right to detect
    // an open mountain valley so the camera glides toward the opposite valley
    // side (film uphill slopes in 3D relief, and look forward-downhill on
    // descents instead of flipping backwards in front of the marker).
    let valleyBearing: number | null = null;
    let valleyStrength = 0;
    const slopeIntensity = Math.abs(climb);
    if (slopeIntensity > 0.1 && exaggeration > 0) {
      const leftRad = (base - 90) * Math.PI / 180;
      const rightRad = (base + 90) * Math.PI / 180;
      let leftSum = 0, rightSum = 0, validSamples = 0;
      for (const dist of [400, 800, 1200]) {
        const leftH = elevation(offset(center, Math.sin(leftRad) * dist, Math.cos(leftRad) * dist));
        const rightH = elevation(offset(center, Math.sin(rightRad) * dist, Math.cos(rightRad) * dist));
        if (leftH !== null && rightH !== null) {
          leftSum += leftH;
          rightSum += rightH;
          validSamples++;
        }
      }
      if (validSamples > 0) {
        const meanLeft = leftSum / validSamples;
        const meanRight = rightSum / validSamples;
        const sideDifference = Math.abs(meanLeft - meanRight) * exaggeration;
        // Only swing out sideways for genuine mountain valleys (>= 65 m relief
        // across the valley), not gentle rolling hills where staying behind the
        // runner looks much cleaner and more intentional.
        if (sideDifference >= 65) {
          const valleyIsLeft = meanLeft < meanRight;
          const sideAngle = climb >= 0 ? 75 : 65;
          valleyBearing = base + (valleyIsLeft ? sideAngle : -sideAngle);
          valleyStrength = Math.min(1, (sideDifference - 65) / 85) * slopeIntensity;
        }
      }
    }

    // Check whether the trailing behind-the-marker camera is obstructed by a
    // ridge or mountain turn; if so, allow the DP to anticipate and rotate around it.
    const trailingRad = flightAim * Math.PI / 180;
    const trailingCam = offset(anchor, -Math.sin(trailingRad) * dimensions.radius, -Math.cos(trailingRad) * dimensions.radius);
    let trailingMarkerObstruction = 0;
    let trailingObstruction = 0;
    for (let tIdx = 0; tIdx < routeTargets.length; tIdx++) {
      const target = routeTargets[tIdx];
      const blocked = aerialSightlineObstruction(target.point, target.height * exaggeration, trailingCam, cameraTargetHeight + dimensions.height, elevation, exaggeration);
      if (blocked !== null) {
        trailingObstruction = Math.max(trailingObstruction, blocked);
        if (tIdx === 0) trailingMarkerObstruction = Math.max(trailingMarkerObstruction, blocked);
      }
    }
    const trailingOccluded = trailingMarkerObstruction > 10 || (climb > 0.15 && trailingObstruction > 10);

    const nextCosts: number[] = [];
    const positions: Point[] = [];
    for (let j = 0; j < DIRECTIONS; j++) {
      const angle = j * 360 / DIRECTIONS;
      const rad = angle * Math.PI / 180;
      let markerObstruction = 0;
      let contextObstruction = 0;
      const camera = offset(anchor, -Math.sin(rad) * dimensions.radius, -Math.cos(rad) * dimensions.radius);
      positions.push(camera);
      for (let tIdx = 0; tIdx < routeTargets.length; tIdx++) {
        const target = routeTargets[tIdx];
        const blocked = aerialSightlineObstruction(target.point, target.height * exaggeration, camera, cameraTargetHeight + dimensions.height, elevation, exaggeration);
        if (blocked === null) return null;
        if (tIdx === 0) markerObstruction = Math.max(markerObstruction, blocked);
        else contextObstruction = Math.max(contextObstruction, blocked);
      }
      // Begin behind the track looking forward where we are going, then yield
      // gradually to the route-wide terrain plan. Never start the intro/opening
      // looking from the front backwards at the start.
      const openingT = Math.max(0, Math.min(1, progress / 0.14));
      const openingLock = 1 - Math.min(1, progress / 0.08);
      const baseFollowWeight = 20 + 3 * (1 - openingT * openingT * (3 - 2 * openingT));
      const allowOcclusionRelax = progress >= 0.05 && trailingOccluded;
      const routeDifference = Math.abs(aerialBearingDifference(angle, base));
      // Only relax followWeight for side-of-valley views (<= 110°), not for
      // flipping all the way around in front of the marker.
      const followWeight = baseFollowWeight
        * (1 - 0.85 * valleyStrength * openingT)
        * (allowOcclusionRelax && routeDifference <= 110 ? 0.45 : 1);
      // Strongly prefer behind (0°–45°) and side-valley (45°–105°) views over
      // flying backwards in front of the marker (> 105°). On steep descents at
      // max tilt, looking backwards from the lower valley floor has 0 obstruction
      // while behind has minor slope obstruction — so front-facing must be costly
      // enough (~25k at 180°) that the camera chooses the open valley side or a
      // slight pitch cap instead of flying backwards for the whole descent.
      const frontThreshold = allowOcclusionRelax ? 98 : 85;
      const frontScale = allowOcclusionRelax ? 9 : 11;
      const openingFrontPenalty = openingLock > 0
        ? (progress <= 0.03 && routeDifference > 70 ? 1e6 : Math.max(0, routeDifference - 60) ** 2 * 200 * openingLock)
        : 0;
      const frontPenalty = Math.max(0, routeDifference - frontThreshold) ** 2 * frontScale + openingFrontPenalty;
      // Smoothly escalate cost for real mountain occlusion (> 12 m) so the
      // global DP starts pre-rotating early rather than hiding the marker or
      // relying on steep pitch reductions.
      const markerBlockedCost = markerObstruction > 0
        ? markerObstruction * 70 + Math.max(0, markerObstruction - 12) * 320
        : 0;
      const contextBlockedCost = Math.max(0, contextObstruction) * 20;
      const valleyCost = valleyBearing !== null
        ? Math.abs(aerialBearingDifference(angle, valleyBearing)) * 22 * valleyStrength
        : 0;
      const viewCost = markerBlockedCost + contextBlockedCost + routeDifference * 0.3 + frontPenalty
        + Math.abs(aerialBearingDifference(angle, flightAim)) * followWeight + valleyCost;
      nextCosts.push(viewCost);
    }
    costs.push(nextCosts);
    cameraPositions.push(positions);
    anchors.push(anchor);
    views.push({ targets: routeTargets, radius: dimensions.radius, height: dimensions.height, targetHeight: cameraTargetHeight });
  }
  // A good view at each instant is not enough: rotating around the marker can
  // cancel the camera's forward travel. Score the actual camera displacement
  // between route-wide candidates so it keeps gliding along the flight path.
  const motionCosts: number[][][] = [];
  for (let i = 1; i < COUNT; i++) {
    const lonScale = 111320 * Math.max(0.01, Math.cos(anchors[i][1] * Math.PI / 180));
    const east = (anchors[i][0] - anchors[i - 1][0]) * lonScale;
    const north = (anchors[i][1] - anchors[i - 1][1]) * 111320;
    const distance = Math.hypot(east, north);
    motionCosts[i] = cameraPositions[i - 1].map(previous => cameraPositions[i].map(current => {
      if (distance < 1) return 0;
      const dx = (current[0] - previous[0]) * lonScale;
      const dy = (current[1] - previous[1]) * 111320;
      const forward = (dx * east + dy * north) / distance;
      const lateral = Math.abs(dx * north - dy * east) / distance;
      return Math.max(0, distance * 0.6 - forward) * 0.8 + lateral * 0.3;
    }));
  }
  // Turning at a constant angular rate can still make the physical camera
  // speed up and change direction sharply as the route bends. Penalize changes
  // in its actual ground velocity too, so the chosen path drifts through the
  // curve rather than pivoting around the watched point.
  const motionAcceleration = (frame: number, before: number, previous: number, current: number) => {
    const a = cameraPositions[frame - 2][before];
    const b = cameraPositions[frame - 1][previous];
    const c = cameraPositions[frame][current];
    const lonScale = 111320 * Math.max(0.01, Math.cos(anchors[frame][1] * Math.PI / 180));
    return Math.hypot((c[0] - 2 * b[0] + a[0]) * lonScale, (c[1] - 2 * b[1] + a[1]) * 111320) * 0.45;
  };
  const result = planAerialBearingIndices(costs, motionCosts, motionAcceleration, stability).map(index => index * 360 / DIRECTIONS);
  for (let i = 1; i < result.length; i++) result[i] = result[i - 1] + aerialBearingDifference(result[i], result[i - 1]);

  const dur = Math.max(1, geometry?.durationSeconds ?? 60);
  const secPerSample = dur / (COUNT - 1);
  const sigmaSec = 1.9 - stability * 1.1;
  const sigmaSamples = Math.max(1.8, Math.min(14, sigmaSec / secPerSample));
  const win = Math.ceil(sigmaSamples * 2.5);
  const gaussian = result.map((_, i) => {
    let sum = 0, weight = 0;
    for (let j = Math.max(0, i - win); j <= Math.min(result.length - 1, i + win); j++) {
      const w = Math.exp(-0.5 * ((j - i) / sigmaSamples) ** 2);
      sum += result[j] * w; weight += w;
    }
    return sum / weight;
  });

  // Continuous occlusion-guarded blend: rate-limiting the blend factor alpha[i]
  // avoids discontinuous spikes when transitioning past narrow mountain passes.
  const checkMarker = (i: number, bearing: number) => {
    const v = views[i], anchor = anchors[i], marker = v.targets[0];
    const rad = bearing * Math.PI / 180;
    const cam = offset(anchor, -Math.sin(rad) * v.radius, -Math.cos(rad) * v.radius);
    return aerialSightlineObstruction(marker.point, marker.height * exaggeration, cam, v.targetHeight + v.height, elevation, exaggeration) ?? 0;
  };
  const rawAlphas = gaussian.map((candidate, i) => {
    const candObs = checkMarker(i, candidate);
    if (candObs <= 12) return 1;
    const dpObs = checkMarker(i, result[i]);
    if (dpObs >= candObs - 4) return 1;
    for (let step = 3; step >= 1; step--) {
      const alpha = step / 4;
      if (checkMarker(i, result[i] + (candidate - result[i]) * alpha) <= Math.max(12, dpObs + 4)) return alpha;
    }
    return 0;
  });
  const smoothAlphas = limitGlideWeights(rawAlphas, Math.min(0.35, secPerSample / 1.4));
  const blended = result.map((dpBearing, i) => dpBearing + (gaussian[i] - dpBearing) * smoothAlphas[i]);
  let bearings = blended.map((_, i) => {
    let sum = 0, weight = 0;
    const s2 = Math.max(1.2, 0.6 / secPerSample);
    const w2 = Math.ceil(s2 * 2);
    for (let j = Math.max(0, i - w2); j <= Math.min(blended.length - 1, i + w2); j++) {
      const w = Math.exp(-0.5 * ((j - i) / s2) ** 2);
      sum += blended[j] * w; weight += w;
    }
    return sum / weight;
  });
  const maxRateDeg = (24 + stability * 20) * secPerSample;
  for (let pass = 0; pass < 4; pass++) {
    const next = bearings.slice();
    for (let i = 1; i < COUNT - 1; i++) {
      const slopeL = Math.abs(bearings[i] - bearings[i - 1]);
      const slopeR = Math.abs(bearings[i + 1] - bearings[i]);
      if (slopeL > maxRateDeg || slopeR > maxRateDeg) {
        const candidate = 0.25 * bearings[i - 1] + 0.5 * bearings[i] + 0.25 * bearings[i + 1];
        const curObs = checkMarker(i, bearings[i]);
        if (checkMarker(i, candidate) <= Math.max(12, curObs + 2)) {
          next[i] = candidate;
        }
      }
    }
    bearings = next;
  }
  if (!geometry) return bearings;
  // Recheck the final, smoothed bearings rather than only the discrete search
  // candidates, plus midpoints between samples where narrow ridges can peek
  // through during continuous playback. Plan a pitch ceiling with safety margin
  // before playback, then ease each adjustment smoothly across neighbours.
  const maxAutomaticZoom = compressionZoomLimit(coordinates, halfWindow);
  const rawCaps = bearings.map((sampleBearing, i) => {
    const subProgresses = i < COUNT - 1 ? [i / (COUNT - 1), (i + 0.5) / (COUNT - 1)] : [i / (COUNT - 1)];
    const minPitch = 48;
    let bestCap = 85;
    for (let sIdx = 0; sIdx < subProgresses.length; sIdx++) {
      const progress = subProgresses[sIdx];
      const pose = getPlaybackCameraPose({
        cameraMode: 'aerial-follow',
        coordinates,
        elevationData: geometry.elevationData,
        followBehindZoomLevel: 1,
        progress,
        maxAutomaticZoom,
        durationSeconds: geometry.durationSeconds,
        cinematicZoomOffset: geometry.cinematicZoomOffset,
        cinematicPitchOffset: geometry.cinematicPitchOffset,
      });
      if (!pose) continue;
      let bearing: number;
      let markerPoint: Point | null;
      let markerH: number | null;
      let anchor: Point;
      let effTargetH: number;
      if (sIdx === 0) {
        const view = views[i];
        bearing = sampleBearing;
        markerPoint = view.targets[0].point;
        markerH = view.targets[0].height;
        anchor = anchors[i];
        const anchorH = (elevation(anchor) ?? (view.targetHeight / Math.max(0.01, exaggeration))) * exaggeration;
        effTargetH = Math.min(view.targetHeight, anchorH);
      } else {
        bearing = terrainPlanBearing(bearings, progress);
        markerPoint = getRouteCoordinateAtProgress(coordinates, progress);
        if (!markerPoint) continue;
        markerH = elevation(markerPoint);
        if (markerH === null) continue;
        anchor = getSmoothedCameraAnchor({
          coordinates,
          progress,
          smoothingHalfWindow: halfWindow,
          markerPosition: markerPoint,
          zoom: pose.zoom,
        });
        const anchorH = (elevation(anchor) ?? markerH) * exaggeration;
        effTargetH = anchorH;
      }
      const targetPoint = markerPoint;
      const targetH = markerH;
      const markerObstructionAt = (pitch: number) => {
        const dimensions = aerialCameraDimensions(targetPoint[1], pose.zoom, pitch, geometry.viewportHeight);
        const radians = bearing * Math.PI / 180;
        const camera = offset(anchor, -Math.sin(radians) * dimensions.radius, -Math.cos(radians) * dimensions.radius);
        return aerialSightlineObstruction(targetPoint, targetH * exaggeration, camera, effTargetH + dimensions.height, elevation, exaggeration);
      };
      // Trigger pitch clearance before the 15 m evaluation threshold so narrow
      // ridges and inter-sample terrain crests stay reliably clear (>= 10 m margin).
      const initialObs = markerObstructionAt(pose.pitch);
      if (initialObs !== null && initialObs <= 12) continue;
      let cap = minPitch;
      for (let pitch = Math.max(minPitch, pose.pitch - 2); pitch > minPitch; pitch = Math.max(minPitch, pitch - 2)) {
        const obs = markerObstructionAt(pitch);
        if (obs !== null && obs <= 10) {
          cap = Math.max(minPitch, pitch);
          break;
        }
      }
      bestCap = Math.min(bestCap, cap);
    }
    return bestCap;
  });
  const planned = bearings as TerrainBearingPlan;
  planned.pitchCaps = smoothTerrainPitchCaps(rawCaps, geometry.durationSeconds ?? 60, 12, 0.45);
  return planned;
}

/** Anticipate obstructions and recover smoothly without lingering top-down. */
export function smoothTerrainPitchCaps(
  caps: number[],
  durationSeconds: number,
  maxDegPerSecond = 12,
  horizonSeconds = 0.45,
): number[] {
  if (!caps.length) return [];
  const secondsPerSample = Math.max(1, durationSeconds) / Math.max(1, caps.length - 1);
  const horizon = Math.max(1, Math.ceil(horizonSeconds / secondsPerSample));
  const conservative = caps.map((_, i) => Math.min(...caps.slice(Math.max(0, i - horizon), Math.min(caps.length, i + horizon + 1))));
  const limited = limitGlideWeights(conservative, maxDegPerSecond * secondsPerSample);
  // A symmetric moving average removes sharp corners. Shift down just enough
  // to keep the curve below all sampled safety ceilings.
  const radius = Math.max(1, Math.ceil(0.45 / secondsPerSample));
  const smooth = limited.map((_, i) => {
    let sum = 0, weight = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(limited.length - 1, i + radius); j++) {
      const w = radius + 1 - Math.abs(j - i); sum += limited[j] * w; weight += w;
    }
    return sum / weight;
  });
  // Clamp locally against the rate-limited safety curve instead of shifting the
  // entire route down by a single worst-case overshoot.
  return smooth.map((value, i) => Math.max(0, Math.min(value, limited[i])));
}

/** Interpolate the preplanned pitch ceiling with continuous angular velocity. */
export function terrainPlanPitch(plan: number[], progress: number, pitch: number): number {
  const caps = (plan as TerrainBearingPlan).pitchCaps;
  return caps?.length ? Math.min(pitch, terrainPlanBearing(caps, progress)) : pitch;
}

/** Ease into restricted sections without exceeding any sampled safety limit. */
export function limitGlideWeights(limits: number[], maxChange = 0.25): number[] {
  const result = limits.slice();
  for (let i = 1; i < result.length; i++) result[i] = Math.min(result[i], result[i - 1] + maxChange);
  for (let i = result.length - 2; i >= 0; i--) result[i] = Math.min(result[i], result[i + 1] + maxChange);
  return result;
}

export function terrainPlanBearing(plan: number[], progress: number): number {
  const index = Math.max(0, Math.min(1, progress)) * (plan.length - 1);
  const lower = Math.floor(index), upper = Math.min(plan.length - 1, lower + 1);
  if (lower === upper) return plan[lower];
  // A monotone Hermite curve preserves the planned range while avoiding a
  // change in angular velocity each time playback passes a sampled pose.
  const tangent = (i: number) => {
    if (i === 0) return plan[1] - plan[0];
    if (i === plan.length - 1) return plan[i] - plan[i - 1];
    const left = plan[i] - plan[i - 1], right = plan[i + 1] - plan[i];
    return left * right <= 0 ? 0 : 2 * left * right / (left + right);
  };
  const t = index - lower, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * plan[lower]
    + (t3 - 2 * t2 + t) * tangent(lower)
    + (-2 * t3 + 3 * t2) * plan[upper]
    + (t3 - t2) * tangent(upper);
}

/** Cover the camera's entire search area, lowering DEM resolution if necessary. */
export function terrainTileCoverage(coordinates: number[][], geometry?: CameraGeometry, halfWindow = 0): { zoom: number; keys: Set<string> } | null {
  const areas: Array<{ center: Point; radius: number }> = [];
  for (let i = 0; i < COUNT; i++) {
    const progress = i / (COUNT - 1);
    const center = getRouteCoordinateAtProgress(coordinates, progress);
    if (!center) return null;
    const pose = geometry && getPlaybackCameraPose({
      cameraMode: 'aerial-follow',
      coordinates,
      elevationData: geometry.elevationData,
      followBehindZoomLevel: 1,
      progress,
      maxAutomaticZoom: compressionZoomLimit(coordinates, halfWindow),
      durationSeconds: geometry.durationSeconds,
      cinematicZoomOffset: geometry.cinematicZoomOffset,
      cinematicPitchOffset: geometry.cinematicPitchOffset,
    });
    const radius = pose && geometry ? aerialCameraDimensions(center[1], pose.zoom, pose.pitch, geometry.viewportHeight).radius : RADIUS;
    const anchor = getSmoothedCameraAnchor({ coordinates, progress, smoothingHalfWindow: halfWindow, markerPosition: center, zoom: pose?.zoom ?? 14.8 });
    const lonScale = 111320 * Math.max(0.01, Math.cos(center[1] * Math.PI / 180));
    const distanceFromCenter = (point: Point) => Math.hypot((point[0] - center[0]) * lonScale, (point[1] - center[1]) * 111320);
    // The sight lines start at neighbouring route points and end at a camera
    // offset from the smoothed anchor. Cover both ends and everything between
    // them, including the samples used to calculate camera target elevation.
    let extent = radius + distanceFromCenter(anchor);
    for (const neighbour of [progress - 0.004, progress + 0.004]) {
      if (neighbour < 0 || neighbour > 1) continue;
      const point = getRouteCoordinateAtProgress(coordinates, neighbour);
      if (point) extent = Math.max(extent, distanceFromCenter(point));
    }
    const ahead = aerialLookAheadPoint(coordinates, progress, 500);
    if (ahead) extent = Math.max(extent, distanceFromCenter(ahead));
    if (geometry) for (const sampleOffset of TERRAIN_SAMPLE_INDEX_OFFSETS) {
      const point = getInterpolatedRouteCoordinate(coordinates, progress * (coordinates.length - 1) + sampleOffset);
      if (point) extent = Math.max(extent, distanceFromCenter(point));
    }
    areas.push({ center, radius: Math.max(RADIUS * 2.5, extent + 100) });
  }
  for (let zoom = ZOOM; zoom >= 6; zoom--) {
    const keys = new Set<string>();
    const world = 2 ** zoom;
    for (const { center, radius } of areas) {
      const [left, bottom] = tilePosition(offset(center, -radius, -radius), zoom);
      const [right, top] = tilePosition(offset(center, radius, radius), zoom);
      for (let x = Math.floor(left); x <= Math.floor(right); x++) for (let y = Math.max(0, Math.floor(top)); y <= Math.min(world - 1, Math.floor(bottom)); y++) {
        keys.add(`${((x % world) + world) % world}/${y}`);
      }
      if (keys.size > 128) break;
    }
    if (keys.size <= 128) return { zoom, keys };
  }
  return null;
}

/** Fetch a bounded set of Terrarium DEM tiles surrounding the whole route. */
export async function loadRouteTerrainPlan(coordinates: number[][], exaggeration: number, signal: AbortSignal, halfWindow = 0, geometry?: CameraGeometry): Promise<number[] | null> {
  const coverage = terrainTileCoverage(coordinates, geometry, halfWindow);
  if (!coverage) return null;
  const { zoom, keys } = coverage;
  const tiles = new Map<string, Uint8ClampedArray>();
  const queue = [...keys];
  async function worker() {
    while (queue.length && !signal.aborted) {
      const key = queue.pop()!;
      const response = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${key}.png`, { signal });
      if (!response.ok) throw new Error(`DEM tile HTTP ${response.status}`);
      const bitmap = await createImageBitmap(await response.blob());
      const canvas = document.createElement('canvas'); canvas.width = SIZE; canvas.height = SIZE;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) { bitmap.close(); throw new Error('DEM canvas unavailable'); }
      context.drawImage(bitmap, 0, 0); bitmap.close();
      tiles.set(key, context.getImageData(0, 0, SIZE, SIZE).data);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  if (signal.aborted) return null;
  const elevation: Elevation = point => {
    const [x, y] = tilePosition(point, zoom), tx = Math.floor(x), ty = Math.floor(y);
    const world = 2 ** zoom;
    const data = tiles.get(`${((tx % world) + world) % world}/${ty}`); if (!data) return null;
    const px = Math.min(255, Math.floor((x - tx) * SIZE)), py = Math.min(255, Math.floor((y - ty) * SIZE));
    const index = (py * SIZE + px) * 4;
    return data[index] * 256 + data[index + 1] + data[index + 2] / 256 - 32768;
  };
  return buildTerrainCameraPlan(coordinates, elevation, exaggeration, halfWindow, geometry);
}
