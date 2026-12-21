import type { Feature, LineString } from 'geojson';
import type { TrailColorZone } from '@/types';

export const TRANSPORT_SEGMENT_COLOR = '#888888';

/**
 * Maximum vertices emitted per rendered line segment. Tracks shorter than this
 * pass through untouched; very long tracks (e.g. ultras, multi-day bikepacking)
 * are simplified with Douglas-Peucker ONLY for map/video rendering so MapLibre
 * stays fast without ever altering raw track points or stats calculations.
 */
export const MAX_RENDER_SEGMENT_POINTS = 2500;

function perpendicularDistSq(point: number[], start: number[], end: number[]): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const px = point[0] - start[0];
    const py = point[1] - start[1];
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lenSq));
  const projX = start[0] + t * dx;
  const projY = start[1] + t * dy;
  const px = point[0] - projX;
  const py = point[1] - projY;
  return px * px + py * py;
}

function douglasPeucker(coords: number[][], toleranceSq: number): number[][] {
  const n = coords.length;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxDistSq = 0;
    let maxIdx = -1;
    for (let i = first + 1; i < last; i++) {
      const distSq = perpendicularDistSq(coords[i], coords[first], coords[last]);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIdx = i;
      }
    }
    if (maxIdx !== -1 && maxDistSq > toleranceSq) {
      keep[maxIdx] = 1;
      if (maxIdx - first > 1) stack.push([first, maxIdx]);
      if (last - maxIdx > 1) stack.push([maxIdx, last]);
    }
  }

  const result: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) result.push(coords[i]);
  }
  return result;
}

/**
 * Render-only coordinate simplification for very long tracks.
 * Preserves exact start, end, and sharpest bends while bounding vertex count.
 */
export function simplifyRenderCoordinates(
  coordinates: number[][],
  maxPoints = MAX_RENDER_SEGMENT_POINTS,
): number[][] {
  if (coordinates.length <= maxPoints || maxPoints < 2) {
    return coordinates;
  }

  // Estimate bounding diagonal to seed an appropriate initial epsilon in degrees.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < coordinates.length; i++) {
    const [x, y] = coordinates[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.hypot(maxX - minX, maxY - minY);
  let tol = Math.max(1e-6, span * 0.00015);
  let simplified = douglasPeucker(coordinates, tol * tol);

  // Double tolerance until within budget (typically 1-3 passes).
  for (let attempt = 0; attempt < 8 && simplified.length > maxPoints; attempt++) {
    tol *= 2;
    simplified = douglasPeucker(coordinates, tol * tol);
  }

  // Hard cap fallback if a dense spiral still exceeds maxPoints.
  if (simplified.length > maxPoints) {
    const stride = (simplified.length - 1) / (maxPoints - 1);
    const capped: number[][] = [];
    for (let i = 0; i < maxPoints - 1; i++) {
      capped.push(simplified[Math.round(i * stride)]);
    }
    capped.push(simplified[simplified.length - 1]);
    return capped;
  }

  return simplified;
}

type ColoredLineFeature = Feature<LineString, { color: string }>;
export type ColoredSegmentTiming = {
  segmentIndex: number;
  type: 'track' | 'transport';
  startCoordIndex: number;
  endCoordIndex: number;
  color?: string;
  transportMode?: string;
  elevationMode?: 'terrain' | 'recorded';
};

function pointsMatch(a: number[] | undefined, b: number[] | undefined) {
  return !!a && !!b && a[0] === b[0] && a[1] === b[1];
}

function getSegmentColor(segment: Pick<ColoredSegmentTiming, 'type' | 'color'>, fallbackColor: string) {
  if (segment.type === 'transport') {
    return TRANSPORT_SEGMENT_COLOR;
  }

  return segment.color || fallbackColor;
}

export function buildSegmentLineFeatures(params: {
  coordinates: number[][];
  segmentTimings: readonly ColoredSegmentTiming[];
  fallbackColor: string;
  maxCoordIndex?: number;
  partialEndpoint?: [number, number] | null;
  partialSegmentIndex?: number | null;
}): ColoredLineFeature[] {
  const {
    coordinates,
    segmentTimings,
    fallbackColor,
    maxCoordIndex = coordinates.length - 1,
    partialEndpoint = null,
    partialSegmentIndex = null,
  } = params;

  if (coordinates.length < 2 || segmentTimings.length === 0 || maxCoordIndex < 0) {
    return [];
  }

  const features: ColoredLineFeature[] = [];

  segmentTimings.forEach((segment) => {
    if (segment.transportMode === 'camera' || segment.startCoordIndex > maxCoordIndex) {
      return;
    }

    const endCoordIndex = Math.min(segment.endCoordIndex, maxCoordIndex);
    const segmentCoordinates = coordinates.slice(segment.startCoordIndex, endCoordIndex + 1);
    const shouldAppendPartialPoint = partialEndpoint && partialSegmentIndex === segment.segmentIndex;

    if (shouldAppendPartialPoint && !pointsMatch(segmentCoordinates[segmentCoordinates.length - 1], partialEndpoint)) {
      segmentCoordinates.push(partialEndpoint);
    }

    if (segmentCoordinates.length < 2) {
      return;
    }

    features.push({
      type: 'Feature',
      properties: { color: getSegmentColor(segment, fallbackColor) },
      geometry: {
        type: 'LineString',
        coordinates: simplifyRenderCoordinates(segmentCoordinates),
      },
    });
  });

  return features;
}

function interpolateCoord(coordinates: number[][], floatIdx: number): number[] {
  const n = coordinates.length - 1;
  const fi = Math.max(0, Math.min(n, floatIdx));
  const lo = Math.floor(fi);
  const hi = Math.min(n, lo + 1);
  const t = fi - lo;
  if (t === 0 || lo === hi) return [...coordinates[lo]];
  return [
    coordinates[lo][0] + t * (coordinates[hi][0] - coordinates[lo][0]),
    coordinates[lo][1] + t * (coordinates[hi][1] - coordinates[lo][1]),
  ];
}

// Builds coordinates for a sub-segment by interpolating exact start/end points
// and including all whole GPS coords strictly between them.
function buildIntervalCoords(coordinates: number[][], startFloat: number, endFloat: number): number[][] {
  const startPt = interpolateCoord(coordinates, startFloat);
  const endPt = interpolateCoord(coordinates, endFloat);
  const firstInner = Math.floor(startFloat) + 1;
  const lastInner = Math.ceil(endFloat) - 1;
  const inner: number[][] = [];
  for (let i = firstInner; i <= lastInner && i < coordinates.length; i++) {
    inner.push(coordinates[i]);
  }
  return [startPt, ...inner, endPt];
}

export function buildColorZoneLineFeatures(params: {
  coordinates: number[][];
  colorZones: readonly TrailColorZone[];
  fallbackColor: string;
  maxCoordIndex?: number;
  partialEndpoint?: [number, number] | null;
  segmentTimings?: readonly ColoredSegmentTiming[];
}): ColoredLineFeature[] {
  const {
    coordinates,
    colorZones,
    fallbackColor,
    maxCoordIndex = coordinates.length - 1,
    partialEndpoint = null,
    segmentTimings = [],
  } = params;

  if (coordinates.length < 2 || maxCoordIndex < 0) return [];

  const n = coordinates.length - 1;
  const clampedMax = Math.min(maxCoordIndex, n);
  const maxProgress = clampedMax / n;

  const sorted = [...colorZones]
    .filter((z) => z.fromProgress < z.toProgress)
    .sort((a, b) => a.fromProgress - b.fromProgress);

  // Build progress-space intervals, filling gaps with the fallback color
  const intervals: { startP: number; endP: number; color: string }[] = [];
  let cursor = 0;

  for (const zone of sorted) {
    if (zone.fromProgress >= maxProgress) break;
    if (zone.toProgress <= cursor) continue;

    const actualStart = Math.max(cursor, zone.fromProgress);
    const actualEnd = Math.min(zone.toProgress, maxProgress);

    if (actualStart > cursor) {
      intervals.push({ startP: cursor, endP: actualStart, color: fallbackColor });
    }
    intervals.push({ startP: actualStart, endP: actualEnd, color: zone.color });
    cursor = actualEnd;
  }

  if (cursor < maxProgress) {
    intervals.push({ startP: cursor, endP: maxProgress, color: fallbackColor });
  }

  const ranges = segmentTimings.length > 0
    ? segmentTimings.filter((segment) => segment.transportMode !== 'camera').map((segment) => [segment.startCoordIndex, segment.endCoordIndex])
    : [[0, n]];
  const features: ColoredLineFeature[] = intervals.flatMap((interval) => ranges.flatMap(([from, to]) => {
    const start = Math.max(from, interval.startP * n);
    const end = Math.min(to, interval.endP * n);
    return end > start ? [{
      type: 'Feature' as const,
      properties: { color: interval.color },
      geometry: { type: 'LineString' as const, coordinates: simplifyRenderCoordinates(buildIntervalCoords(coordinates, start, end)) },
    }] : [];
  }));

  // Append the interpolated current position to the last feature
  if (partialEndpoint && features.length > 0) {
    const lastFeature = features[features.length - 1];
    const lastCoords = lastFeature.geometry.coordinates;
    const last = lastCoords[lastCoords.length - 1];
    if (!pointsMatch(last, partialEndpoint)) {
      lastCoords.push(partialEndpoint);
    }
  }

  return features;
}
