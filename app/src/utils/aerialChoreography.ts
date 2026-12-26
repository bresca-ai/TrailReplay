import { TERRAIN_CAMERA_SETTINGS } from '@/components/map/cameraUtils';
import { METERS_PER_PIXEL_AT_ZOOM_0 } from '@/utils/followBehindCamera';

export type ElevationSamples = Array<{ elevation: number; progress?: number }>;

const routeLengths = new WeakMap<number[][], number>();
const flatTerrainPlans = new WeakMap<number[][], WeakMap<ElevationSamples, number[]>>();
const signedClimbPlans = new WeakMap<number[][], WeakMap<ElevationSamples, number[]>>();
const summitRevealPlans = new WeakMap<number[][], WeakMap<ElevationSamples, number[]>>();
const aerialZoomPlans = new WeakMap<number[][], WeakMap<ElevationSamples, number[]>>();

export const AERIAL_BASE_DISTANCE_M = 1020;
export const AERIAL_FLAT_ZOOM_BOOST = 0.15;
export const AERIAL_CLIMB_ZOOM_BOOST = 0.15;
export const AERIAL_CLIMB_PITCH_BOOST = 5;
export const AERIAL_SUMMIT_ZOOM_PULLBACK = 0.12;
export const AERIAL_FLAT_PITCH_BOOST = 5;
export const AERIAL_SUMMIT_PITCH_DOWN = 10;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function interpolateCoordAtProgress(coordinates: number[][], progress: number): [number, number] | null {
  if (coordinates.length === 0) return null;
  if (coordinates.length === 1) return [coordinates[0][0], coordinates[0][1]];
  const index = clamp(progress, 0, 1) * (coordinates.length - 1);
  const lo = Math.floor(index);
  const hi = Math.min(coordinates.length - 1, lo + 1);
  const t = index - lo;
  const a = coordinates[lo];
  const b = coordinates[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function routeLengthMeters(coordinates: number[][]): number {
  // The map and warmup sample the same immutable camera path. A duration
  // edit changes speed but leaves the distance along that path unchanged.
  const length = routeLengths.get(coordinates);
  if (length !== undefined) return length;
  let total = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const a = coordinates[i - 1], b = coordinates[i];
    const cosLat = Math.cos(((a[1] + b[1]) * 0.5) * Math.PI / 180);
    total += Math.hypot((b[0] - a[0]) * 111320 * cosLat, (b[1] - a[1]) * 111320);
  }
  routeLengths.set(coordinates, total);
  return total;
}

/**
 * Adapt default aerial slant distance to how fast the marker travels on screen
 * (metres per replay second): slow/short routes fly closer; long/fast routes
 * widen slightly so the landscape glides past at a cinematic pace.
 */
export function speedAdaptiveAerialDistanceMeters(coordinates: number[][], durationSeconds?: number): number {
  if (!durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return AERIAL_BASE_DISTANCE_M;
  }
  const speedMps = routeLengthMeters(coordinates) / durationSeconds;
  return clamp(640 + speedMps * 0.34, 700, 1450);
}

function sampleElevationAtProgress(elevations: ElevationSamples, progress: number): number | null {
  if (elevations.length < 2) return null;
  const target = clamp(progress, 0, 1);
  const position = (i: number) => elevations[i].progress ?? i / (elevations.length - 1);
  let lo = 0, hi = elevations.length - 1;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (position(mid) < target) lo = mid; else hi = mid;
  }
  const a = elevations[lo]?.elevation, b = elevations[hi]?.elevation;
  const span = position(hi) - position(lo);
  const fraction = span > 0 ? clamp((target - position(lo)) / span, 0, 1) : 0;
  return Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * fraction : null;
}

function gaussianSmoothSeries(values: number[], radius: number, sigma: number): number[] {
  return values.map((_, i) => {
    let sum = 0, weight = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(values.length - 1, i + radius); j++) {
      const w = Math.exp(-0.5 * ((j - i) / sigma) ** 2);
      sum += values[j] * w;
      weight += w;
    }
    return weight > 0 ? sum / weight : values[i];
  });
}

function interpolateSeries(plan: number[], progress: number): number {
  const index = clamp(progress, 0, 1) * (plan.length - 1);
  const lo = Math.floor(index), hi = Math.min(plan.length - 1, lo + 1);
  return plan[lo] + (plan[hi] - plan[lo]) * (index - lo);
}

/** Smoothly identify sustained flat sections; missing elevation leaves framing unchanged. */
export function getFlatTerrainBlend(coordinates: number[][], elevations: ElevationSamples, progress: number): number {
  if (coordinates.length < 2 || elevations.length < 2) return 0;
  let byElevation = flatTerrainPlans.get(coordinates);
  if (!byElevation) { byElevation = new WeakMap(); flatTerrainPlans.set(coordinates, byElevation); }
  let plan = byElevation.get(elevations);
  if (!plan) {
    const raw = Array.from({ length: 101 }, (_, i) => {
      const p = i / 100, start = Math.max(0, p - 0.012), end = Math.min(1, p + 0.012);
      const a = interpolateCoordAtProgress(coordinates, start), b = interpolateCoordAtProgress(coordinates, end);
      const low = sampleElevationAtProgress(elevations, start), high = sampleElevationAtProgress(elevations, end);
      if (!a || !b || low === null || high === null) return 0;
      const metres = Math.hypot((b[0] - a[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (b[1] - a[1]) * 111320);
      if (metres < 100) return 0;
      let variation = 0, previous = low;
      for (let sample = 1; sample <= 4; sample++) {
        const height = sample === 4 ? high : sampleElevationAtProgress(elevations, start + (end - start) * sample / 4);
        if (height === null) return 0;
        variation += Math.abs(height - previous);
        previous = height;
      }
      const grade = variation / metres;
      const t = clamp((grade - 0.015) / 0.055, 0, 1);
      return 1 - t * t * (3 - 2 * t);
    });
    plan = gaussianSmoothSeries(raw, 4, 2);
    byElevation.set(elevations, plan);
  }
  return interpolateSeries(plan, progress);
}

/** Smoothly identify sustained uphill climbs (0 on flats and descents, 1 on steep climbs). */
export function getSignedClimbBlend(coordinates: number[][], elevations: ElevationSamples, progress: number): number {
  if (coordinates.length < 2 || elevations.length < 2) return 0;
  let byElevation = signedClimbPlans.get(coordinates);
  if (!byElevation) { byElevation = new WeakMap(); signedClimbPlans.set(coordinates, byElevation); }
  let plan = byElevation.get(elevations);
  if (!plan) {
    const raw = Array.from({ length: 101 }, (_, i) => {
      const p = i / 100, start = Math.max(0, p - 0.012), end = Math.min(1, p + 0.012);
      const a = interpolateCoordAtProgress(coordinates, start), b = interpolateCoordAtProgress(coordinates, end);
      const low = sampleElevationAtProgress(elevations, start), high = sampleElevationAtProgress(elevations, end);
      if (!a || !b || low === null || high === null) return 0;
      const metres = Math.hypot((b[0] - a[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (b[1] - a[1]) * 111320);
      if (metres < 100) return 0;
      const signedGrade = (high - low) / metres;
      const t = clamp((signedGrade - 0.02) / 0.045, 0, 1);
      return t * t * (3 - 2 * t);
    });
    plan = gaussianSmoothSeries(raw, 4, 2);
    byElevation.set(elevations, plan);
  }
  return interpolateSeries(plan, progress);
}

/**
 * Smooth reveal envelope around prominent crests/summits (climb before, descent
 * after) so the camera rises up and pitches slightly down to reveal the far side.
 */
export function getSummitRevealBlend(coordinates: number[][], elevations: ElevationSamples, progress: number): number {
  if (coordinates.length < 2 || elevations.length < 2) return 0;
  let byElevation = summitRevealPlans.get(coordinates);
  if (!byElevation) { byElevation = new WeakMap(); summitRevealPlans.set(coordinates, byElevation); }
  let plan = byElevation.get(elevations);
  if (!plan) {
    const sampled = Array.from({ length: 101 }, (_, i) => sampleElevationAtProgress(elevations, i / 100));
    if (sampled.some((h) => h === null)) {
      plan = Array(101).fill(0);
    } else {
      const heights = gaussianSmoothSeries(sampled as number[], 2, 1.1);
      const peaks: Array<{ progress: number; strength: number }> = [];
      for (let i = 3; i <= 97; i++) {
        if (heights[i] < heights[i - 1] || heights[i] < heights[i + 1]) continue;
        if (heights[i] === heights[i - 1] && heights[i] === heights[i + 1]) continue;
        let minBefore = heights[i];
        for (let j = i - 1; j >= Math.max(0, i - 18); j--) {
          minBefore = Math.min(minBefore, heights[j]);
          if (heights[j] > heights[i] + 5) break;
        }
        let minAfter = heights[i];
        for (let j = i + 1; j <= Math.min(100, i + 18); j++) {
          minAfter = Math.min(minAfter, heights[j]);
          if (heights[j] > heights[i] + 5) break;
        }
        const prominence = Math.min(heights[i] - minBefore, heights[i] - minAfter);
        if (prominence >= 150) {
          peaks.push({
            progress: i / 100,
            strength: clamp(0.55 + ((prominence - 150) / 150) * 0.45, 0.55, 1),
          });
        }
      }
      plan = Array.from({ length: 101 }, (_, i) => {
        const p = i / 100;
        let reveal = 0;
        for (const peak of peaks) {
          const delta = p - (peak.progress + 0.008);
          const sigma = delta < 0 ? 0.008 : 0.015;
          const weight = Math.exp(-0.5 * (delta / sigma) ** 2) * peak.strength;
          if (weight > reveal) reveal = weight;
        }
        return reveal;
      });
    }
    byElevation.set(elevations, plan);
  }
  return interpolateSeries(plan, progress);
}

/** Smooth macro-level automatic flight zoom curve (low on flats/climbs, crest reveal on summits). */
export function automaticFlightZoomAtProgress(
  coordinates: number[][],
  elevationData: ElevationSamples,
  progress: number,
): number {
  let byElevation = aerialZoomPlans.get(coordinates);
  if (!byElevation) { byElevation = new WeakMap(); aerialZoomPlans.set(coordinates, byElevation); }
  let plan = byElevation.get(elevationData);
  if (!plan) {
    const baseRaw = Array.from({ length: 101 }, (_, i) => {
      const p = i / 100;
      const center = interpolateCoordAtProgress(coordinates, p);
      if (!center) return TERRAIN_CAMERA_SETTINGS.MIN_ZOOM;
      const latitude = clamp(center[1], -85, 85) * Math.PI / 180;
      const distanceZoom = Math.log2(
        METERS_PER_PIXEL_AT_ZOOM_0 * Math.cos(latitude) / (AERIAL_BASE_DISTANCE_M / (720 * 1.5)),
      );
      return Math.max(TERRAIN_CAMERA_SETTINGS.MIN_ZOOM, distanceZoom);
    });
    const baseSmooth = gaussianSmoothSeries(baseRaw, 4, 2);
    plan = baseSmooth.map((baseZoom, i) => {
      const p = i / 100;
      const flat = getFlatTerrainBlend(coordinates, elevationData, p);
      const climb = getSignedClimbBlend(coordinates, elevationData, p);
      const summit = getSummitRevealBlend(coordinates, elevationData, p);
      return Math.max(
        TERRAIN_CAMERA_SETTINGS.MIN_ZOOM,
        baseZoom + flat * AERIAL_FLAT_ZOOM_BOOST + climb * (1 - summit) * AERIAL_CLIMB_ZOOM_BOOST - summit * AERIAL_SUMMIT_ZOOM_PULLBACK,
      );
    });
    byElevation.set(elevationData, plan);
  }
  return interpolateSeries(plan, progress);
}
