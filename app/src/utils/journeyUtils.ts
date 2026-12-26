/**
 * Journey utilities for multi-track animations
 * Handles coordinate flattening, segment timing, and transport interpolation
 */

import type { GPXTrack, GPXPoint, JourneySegment, RouteTimingMode, TrackSegment, TransportSegment } from '@/types';

// Transport mode speeds (km/h) for estimating transport duration
const TRANSPORT_SPEEDS: Record<string, number> = {
  car: 50,
  bus: 30,
  train: 80,
  plane: 500,
  bike: 15,
  walk: 4,
  ferry: 25,
  'ski-lift': 12,
  'snowboard-lift': 12,
};

// Transport mode icons
export const TRANSPORT_ICONS: Record<string, string> = {
  car: '🚗',
  bus: '🚌',
  train: '🚆',
  plane: '✈️',
  bike: '🚲',
  walk: '🚶',
  ferry: '⛴️',
  'ski-lift': '🚠',
  'snowboard-lift': '🚠',
};

// Moving map markers can use 3D models; text overlays still use emoji.
export const TRANSPORT_MARKERS: Record<string, string> = {
  ...TRANSPORT_ICONS,
  car: '3d-race-car',
  bike: '3d-road-bike',
  walk: '3d-hiker',
  bus: '3d-bus',
  train: '3d-train',
  plane: '3d-plane',
  ferry: '3d-sailboat',
  'ski-lift': '3d-ski-lift',
  'snowboard-lift': '3d-snowboard-lift',
};

// Ignore small elevation reversals caused by bumps or noisy GPX data. The
// direction changes at the turning point once the new trend gains 10 metres.
const SNOW_DIRECTION_CHANGE_METRES = 10;
type SnowDirection = { start: number; uphill: boolean };
const snowDirections = new WeakMap<GPXPoint[], SnowDirection[]>();

function getSnowDirections(points: GPXPoint[]): SnowDirection[] {
  const cached = snowDirections.get(points);
  if (cached) return cached;
  const valid = points.filter(p => Number.isFinite(p.distance) && Number.isFinite(p.elevation));
  const directions: SnowDirection[] = [];
  if (valid.length < 2) return directions;

  let low = valid[0], high = valid[0];
  let uphill: boolean | null = null;
  for (const point of valid.slice(1)) {
    if (uphill === null) {
      if (point.elevation < low.elevation) low = point;
      if (point.elevation > high.elevation) high = point;
      if (point.elevation - low.elevation >= SNOW_DIRECTION_CHANGE_METRES) {
        uphill = true;
        high = point;
        directions.push({ start: valid[0].distance, uphill: true });
      } else if (high.elevation - point.elevation >= SNOW_DIRECTION_CHANGE_METRES) {
        uphill = false;
        low = point;
        directions.push({ start: valid[0].distance, uphill: false });
      }
    } else if (uphill) {
      if (point.elevation > high.elevation) high = point;
      if (high.elevation - point.elevation >= SNOW_DIRECTION_CHANGE_METRES) {
        directions.push({ start: high.distance, uphill: false });
        uphill = false;
        low = point;
      }
    } else {
      if (point.elevation < low.elevation) low = point;
      if (point.elevation - low.elevation >= SNOW_DIRECTION_CHANGE_METRES) {
        directions.push({ start: low.distance, uphill: true });
        uphill = true;
        high = point;
      }
    }
  }
  snowDirections.set(points, directions);
  return directions;
}

/** Choose the snow marker from significant elevation trends, including when seeking. */
export function resolveSnowMarker(icon: string, track: GPXTrack | undefined, point: GPXPoint | null): string {
  const match = /^(3d-(?:skimo|split|alpine|free))-(up|down)$/.exec(icon);
  if ((!match && icon !== '3d-ski' && icon !== '3d-snowboard') || !track || !point || !Number.isFinite(point.distance)) return icon;
  const directions = getSnowDirections(track.points);
  if (!directions.length) return icon;
  let low = 0, high = directions.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (directions[middle].start <= point.distance) low = middle; else high = middle - 1;
  }
  const uphill = directions[low].uphill;
  if (icon === '3d-ski' || icon === '3d-snowboard') return uphill ? `${icon}-lift` : icon;
  return `${match![1]}-${uphill ? 'up' : 'down'}`;
}

/**
 * Represents a point in the flattened journey coordinate array
 */
export interface JourneyPoint extends GPXPoint {
  segmentIndex: number;
  segmentType: 'track' | 'transport';
  trackId?: string;
  transportMode?: string;
  /** Position within this segment's recorded clock, normalized to 0-1. */
  recordedProgress?: number;
}

/**
 * Segment timing information for animation
 */
export interface SegmentTiming {
  segmentId: string;
  segmentIndex: number;
  type: 'track' | 'transport';
  duration: number; // in ms
  startTime: number; // in ms
  endTime: number; // in ms
  startDistance: number; // in meters
  endDistance: number; // in meters
  startCoordIndex: number;
  endCoordIndex: number;
  progressStartRatio: number; // 0-1
  progressEndRatio: number; // 0-1
  distanceStartRatio: number; // 0-1
  distanceEndRatio: number; // 0-1
  trackId?: string;
  transportMode?: string;
  cameraZoomOut?: number;
  cameraTransitionZoom?: number;
  cameraTransitionPitch?: number;
  color?: string;
  elevationMode?: 'terrain' | 'recorded';
}

/**
 * Complete journey data with flattened coordinates and timing
 */
export interface ComputedJourney {
  coordinates: JourneyPoint[];
  segmentTimings: SegmentTiming[];
  totalDuration: number; // in ms
  totalDistance: number; // in meters (from gpxParser Haversine)
  trackDuration: number; // in ms
  transportDuration: number; // in ms
}

export interface JourneyDistanceProfile {
  coordinates: JourneyPoint[];
  cumulativeDistances: number[];
  totalDistance: number;
}

/**
 * Build a monotonic, normalized clock for a track's points.
 *
 * A real-pace replay can only use timestamps when they cover the complete
 * route. Missing timestamps between two valid samples are filled by point
 * position inside that interval. If either endpoint has no usable timestamp,
 * or the clock has no positive duration, retaining the legacy point-index
 * timing is safer than inventing time before or after the recorded window.
 */
function recordedProgressForPoints(points: GPXPoint[]): number[] {
  const pointSpan = Math.max(points.length - 1, 1);
  const fallback = points.map((_, index) => index / pointSpan);
  if (points.length < 2 || !points[0].time || !points[points.length - 1].time) return fallback;

  const timed: Array<{ index: number; time: number }> = [];
  points.forEach((point, index) => {
    const time = point.time?.getTime();
    if (time === undefined || !Number.isFinite(time)) return;
    if (timed.length > 0 && time < timed[timed.length - 1].time) return;
    timed.push({ index, time });
  });

  const first = timed[0];
  const last = timed[timed.length - 1];
  if (first?.index !== 0 || last?.index !== points.length - 1 || last.time <= first.time) return fallback;

  const result = [...fallback];
  for (let entryIndex = 1; entryIndex < timed.length; entryIndex += 1) {
    const lower = timed[entryIndex - 1];
    const upper = timed[entryIndex];
    const indexSpan = upper.index - lower.index;
    if (indexSpan <= 0) continue;

    const lowerProgress = (lower.time - first.time) / (last.time - first.time);
    const upperProgress = (upper.time - first.time) / (last.time - first.time);
    for (let index = lower.index; index <= upper.index; index += 1) {
      const ratio = (index - lower.index) / indexSpan;
      result[index] = lowerProgress + (upperProgress - lowerProgress) * ratio;
    }
  }

  return result;
}

/**
 * Calculate distance between two points using Haversine formula
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Interpolate points between two coordinates for smooth transport animation
 */
export function interpolateTransportRoute(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  numPoints: number = 50
): Array<{ lat: number; lon: number; elevation: number }> {
  const points: Array<{ lat: number; lon: number; elevation: number }> = [];

  for (let i = 0; i <= numPoints; i++) {
    const t = i / numPoints;
    points.push({
      lat: from.lat + (to.lat - from.lat) * t,
      lon: from.lon + (to.lon - from.lon) * t,
      elevation: 0, // Transport segments have no elevation data
    });
  }

  return points;
}

/**
 * Get the last point of a track
 */
export function getTrackEndPoint(track: GPXTrack): { lat: number; lon: number } {
  const lastPoint = track.points[track.points.length - 1];
  return { lat: lastPoint.lat, lon: lastPoint.lon };
}

/**
 * Get the first point of a track
 */
export function getTrackStartPoint(track: GPXTrack): { lat: number; lon: number } {
  const firstPoint = track.points[0];
  return { lat: firstPoint.lat, lon: firstPoint.lon };
}

/**
 * Build computed journey from segments and tracks
 * This flattens all coordinates and calculates timing
 */
export function buildComputedJourney(
  journeySegments: JourneySegment[],
  tracks: GPXTrack[]
): ComputedJourney | null {
  if (journeySegments.length === 0) {
    return null;
  }

  const coordinates: JourneyPoint[] = [];
  const segmentTimings: SegmentTiming[] = [];

  let totalDuration = 0;
  let totalDistance = 0;
  let trackDuration = 0;
  let transportDuration = 0;
  let currentCoordIndex = 0;
  let accumulatedTime = 0;
  let accumulatedDistance = 0;

  // First pass: calculate totals for progress ratios
  const totalJourneyDuration = journeySegments.reduce((sum, seg) => sum + (seg.duration || 0), 0);
  const totalJourneyDistance = journeySegments.reduce((sum, segment) => {
    if (segment.type === 'track') {
      const track = tracks.find((t) => t.id === segment.trackId);
      return sum + (track?.totalDistance || 0);
    }

    if (segment.mode === 'camera') return sum;
    return sum + calculateDistance(
      segment.from.lat,
      segment.from.lon,
      segment.to.lat,
      segment.to.lon
    ) * 1000;
  }, 0);

  journeySegments.forEach((segment, segmentIndex) => {
    const startCoordIndex = currentCoordIndex;
    const startTime = accumulatedTime;
    const startDistance = accumulatedDistance;
    let segmentDistance = 0;

    if (segment.type === 'track') {
      const trackSeg = segment as TrackSegment;
      const track = tracks.find((t) => t.id === trackSeg.trackId);

      if (track) {
        const recordedProgress = recordedProgressForPoints(track.points);
        // Add all track points to the flattened array
        track.points.forEach((point, pointIndex) => {
          coordinates.push({
            ...point,
            segmentIndex,
            segmentType: 'track',
            trackId: track.id,
            recordedProgress: recordedProgress[pointIndex],
          });
          currentCoordIndex++;
        });

        segmentDistance = track.totalDistance;
        totalDistance += segmentDistance;
        trackDuration += segment.duration || 0;
      }
    } else {
      const transportSeg = segment as TransportSegment;

      // Interpolate points for transport animation
      const transportPoints = interpolateTransportRoute(
        transportSeg.from,
        transportSeg.to,
        50 // Number of interpolated points
      );

      const transportDistance = transportSeg.mode === 'camera' ? 0 : calculateDistance(
        transportSeg.from.lat,
        transportSeg.from.lon,
        transportSeg.to.lat,
        transportSeg.to.lon
      ) * 1000;

      let accDistance = 0;
      transportPoints.forEach((point, i) => {
        if (i > 0) {
          accDistance += calculateDistance(
            transportPoints[i - 1].lat,
            transportPoints[i - 1].lon,
            point.lat,
            point.lon
          ) * 1000;
        }

        coordinates.push({
          lat: point.lat,
          lon: point.lon,
          elevation: point.elevation,
          time: null,
          heartRate: null,
          cadence: null,
          power: null,
          temperature: null,
          distance: transportSeg.mode === 'camera' ? 0 : accDistance,
          speed: transportSeg.mode === 'camera' ? 0 : TRANSPORT_SPEEDS[transportSeg.mode] || 30,
          segmentIndex,
          segmentType: 'transport',
          transportMode: transportSeg.mode,
          recordedProgress: transportPoints.length > 1 ? i / (transportPoints.length - 1) : 0,
        });
        currentCoordIndex++;
      });

      segmentDistance = transportDistance;
      totalDistance += segmentDistance;
      transportDuration += segment.duration || 0;
    }

    const endCoordIndex = currentCoordIndex - 1;
    const endTime = startTime + (segment.duration || 0);
    const endDistance = startDistance + segmentDistance;
    accumulatedTime = endTime;
    accumulatedDistance = endDistance;
    totalDuration += segment.duration || 0;

    // Calculate progress ratios for this segment
    const progressStartRatio = totalJourneyDuration > 0 ? startTime / totalJourneyDuration : 0;
    const progressEndRatio = totalJourneyDuration > 0 ? endTime / totalJourneyDuration : 1;
    const distanceStartRatio = totalJourneyDistance > 0 ? startDistance / totalJourneyDistance : 0;
    const distanceEndRatio = totalJourneyDistance > 0 ? endDistance / totalJourneyDistance : 1;

    // Get track color and elevation mode if available
    let color: string | undefined;
    let elevationMode: 'terrain' | 'recorded' | undefined;
    if (segment.type === 'track') {
      const track = tracks.find((t) => t.id === (segment as TrackSegment).trackId);
      color = track?.color;
      elevationMode = track?.elevationMode;
    }

    segmentTimings.push({
      segmentId: segment.id,
      segmentIndex,
      type: segment.type,
      duration: segment.duration || 0,
      startTime,
      endTime,
      startDistance,
      endDistance,
      startCoordIndex,
      endCoordIndex,
      progressStartRatio,
      progressEndRatio,
      distanceStartRatio,
      distanceEndRatio,
      trackId: segment.type === 'track' ? (segment as TrackSegment).trackId : undefined,
      transportMode: segment.type === 'transport' ? (segment as TransportSegment).mode : undefined,
      cameraZoomOut: segment.type === 'transport' ? segment.cameraZoomOut : undefined,
      cameraTransitionZoom: segment.type === 'transport' ? segment.cameraTransitionZoom : undefined,
      cameraTransitionPitch: segment.type === 'transport' ? segment.cameraTransitionPitch : undefined,
      color,
      elevationMode,
    });
  });

  return {
    coordinates,
    segmentTimings,
    totalDuration,
    totalDistance,
    trackDuration,
    transportDuration,
  };
}

function clampDistance(distance: number, totalDistance: number) {
  return Math.max(0, Math.min(distance, totalDistance));
}

/**
 * Convert a position given in metres along the route into replay progress.
 *
 * Anything anchored to the route - a photo, an annotation - is best stored as
 * a distance: that value is independent of the timing mode and, unlike a pair
 * of coordinates, unambiguous where the route doubles back on itself. This is
 * the one place that turns such an anchor into the progress value the replay
 * uses, for either timing mode.
 */
export function progressForRouteDistance(
  coordinates: JourneyPoint[],
  segmentTimings: SegmentTiming[],
  routeDistance: number,
  routeTimingMode: RouteTimingMode = 'recorded'
): number | null {
  if (segmentTimings.length === 0 || !Number.isFinite(routeDistance)) return null;
  const hasTimedTransport = segmentTimings.some((segment) => segment.type === 'transport' && segment.transportMode !== 'camera');
  if (routeTimingMode === 'uniform' && !hasTimedTransport && segmentTimings.some((segment) => segment.transportMode === 'camera')) {
    const totalDuration = segmentTimings.at(-1)?.endTime ?? 0;
    const adjusted = uniformJourneyWithCameraTransitions({ coordinates, segmentTimings, totalDuration, totalDistance: segmentTimings.at(-1)?.endDistance ?? 0, trackDuration: 0, transportDuration: 0 });
    return progressForRouteDistance(adjusted.coordinates, adjusted.segmentTimings, routeDistance, 'recorded');
  }

  const timing = segmentTimings.find(
    (candidate) => routeDistance >= candidate.startDistance && routeDistance <= candidate.endDistance
  ) ?? (routeDistance < segmentTimings[0].startDistance
    ? segmentTimings[0]
    : segmentTimings[segmentTimings.length - 1]);

  const span = timing.endDistance - timing.startDistance;
  // Distance within this segment. Track coordinates carry the distance from
  // their own track's start, so the segment offset has to come off first.
  const localDistance = Math.max(0, Math.min(span, routeDistance - timing.startDistance));

  if (routeTimingMode === 'uniform') {
    const localRatio = span > 0 ? localDistance / span : 0;
    const start = hasTimedTransport ? timing.progressStartRatio : timing.distanceStartRatio;
    const end = hasTimedTransport ? timing.progressEndRatio : timing.distanceEndRatio;
    return clamp01(start + localRatio * (end - start));
  }

  // Find the exact point at this route distance, then use that point's GPX
  // timestamp-derived progress. This keeps route-anchored media and camera
  // keyframes aligned with the real-pace marker.
  const { startCoordIndex, endCoordIndex } = timing;
  if (endCoordIndex <= startCoordIndex) return clamp01(timing.progressStartRatio);

  let exactIndex = endCoordIndex;
  for (let index = startCoordIndex; index < endCoordIndex; index += 1) {
    const current = coordinates[index]?.distance;
    const next = coordinates[index + 1]?.distance;
    if (current === undefined || next === undefined) continue;
    if (localDistance <= next) {
      const step = next - current;
      const fraction = step > 0 ? Math.max(0, Math.min(1, (localDistance - current) / step)) : 0;
      exactIndex = index + fraction;
      break;
    }
  }

  const localRatio = recordedProgressAtCoordinateIndex(coordinates, timing, exactIndex);
  return clamp01(
    timing.progressStartRatio + localRatio * (timing.progressEndRatio - timing.progressStartRatio)
  );
}

/** Resolve a stable segment-local anchor against the journey's current order. */
export function routeDistanceForSegmentAnchor(
  segmentTimings: SegmentTiming[],
  segmentId: string,
  segmentDistance: number,
): number | null {
  if (!Number.isFinite(segmentDistance)) return null;

  const timing = segmentTimings.find((candidate) => candidate.segmentId === segmentId);
  if (!timing) return null;

  const span = Math.max(0, timing.endDistance - timing.startDistance);
  return timing.startDistance + Math.max(0, Math.min(span, segmentDistance));
}

/** Upgrade a journey-wide distance to a stable segment-local anchor. */
export function segmentAnchorForRouteDistance(
  segmentTimings: SegmentTiming[],
  routeDistance: number,
): { segmentId: string; segmentDistance: number } | null {
  if (segmentTimings.length === 0 || !Number.isFinite(routeDistance)) return null;

  const timing = segmentTimings.find(
    (candidate) => routeDistance >= candidate.startDistance && routeDistance <= candidate.endDistance,
  ) ?? (routeDistance < segmentTimings[0].startDistance
    ? segmentTimings[0]
    : segmentTimings[segmentTimings.length - 1]);
  const span = Math.max(0, timing.endDistance - timing.startDistance);

  return {
    segmentId: timing.segmentId,
    segmentDistance: Math.max(0, Math.min(span, routeDistance - timing.startDistance)),
  };
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}

function pointRecordedProgress(
  coordinates: JourneyPoint[],
  segment: SegmentTiming,
  index: number,
) {
  const stored = coordinates[index]?.recordedProgress;
  if (stored !== undefined && Number.isFinite(stored)) return clamp01(stored);
  const span = Math.max(segment.endCoordIndex - segment.startCoordIndex, 1);
  return clamp01((index - segment.startCoordIndex) / span);
}

/** Resolve segment-local replay progress to a fractional coordinate index. */
function exactCoordinateIndexAtProgress(
  coordinates: JourneyPoint[],
  segment: SegmentTiming,
  localProgress: number,
) {
  const target = clamp01(localProgress);
  if (segment.endCoordIndex <= segment.startCoordIndex) return segment.startCoordIndex;

  let low = segment.startCoordIndex;
  let high = segment.endCoordIndex;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (pointRecordedProgress(coordinates, segment, middle) < target) low = middle + 1;
    else high = middle;
  }

  const upperIndex = low;
  const lowerIndex = Math.max(segment.startCoordIndex, upperIndex - 1);
  const lowerProgress = pointRecordedProgress(coordinates, segment, lowerIndex);
  const upperProgress = pointRecordedProgress(coordinates, segment, upperIndex);
  const span = upperProgress - lowerProgress;
  const ratio = span > 0 ? clamp01((target - lowerProgress) / span) : 0;
  return lowerIndex + (upperIndex - lowerIndex) * ratio;
}

/** Resolve a fractional coordinate index back to segment-local recorded time. */
function recordedProgressAtCoordinateIndex(
  coordinates: JourneyPoint[],
  segment: SegmentTiming,
  exactIndex: number,
) {
  const boundedIndex = Math.max(segment.startCoordIndex, Math.min(segment.endCoordIndex, exactIndex));
  const lowerIndex = Math.floor(boundedIndex);
  const upperIndex = Math.min(lowerIndex + 1, segment.endCoordIndex);
  const ratio = boundedIndex - lowerIndex;
  const lower = pointRecordedProgress(coordinates, segment, lowerIndex);
  const upper = pointRecordedProgress(coordinates, segment, upperIndex);
  return lower + (upper - lower) * ratio;
}

function interpolateNullableNumber(
  start: number | null,
  end: number | null,
  ratio: number
): number | null {
  if (start == null && end == null) return null;
  if (start == null) return end;
  if (end == null) return start;
  return start + (end - start) * ratio;
}

export function buildJourneyDistanceProfile(coordinates: JourneyPoint[]): JourneyDistanceProfile | null {
  if (coordinates.length === 0) return null;

  const cumulativeDistances: number[] = [0];

  for (let i = 1; i < coordinates.length; i += 1) {
    const previous = coordinates[i - 1];
    const current = coordinates[i];
    const isSameTrackSegment =
      previous.segmentIndex === current.segmentIndex &&
      previous.segmentType === 'track' &&
      current.segmentType === 'track' &&
      previous.trackId === current.trackId;

    const isCameraGap = previous.transportMode === 'camera' || current.transportMode === 'camera';
    const delta = isCameraGap ? 0 : isSameTrackSegment && current.distance >= previous.distance
      ? current.distance - previous.distance
      : calculateDistance(previous.lat, previous.lon, current.lat, current.lon) * 1000;

    cumulativeDistances.push(cumulativeDistances[i - 1] + Math.max(0, delta));
  }

  return {
    coordinates,
    cumulativeDistances,
    totalDistance: cumulativeDistances[cumulativeDistances.length - 1] ?? 0,
  };
}

function findDistanceIndex(profile: JourneyDistanceProfile, distance: number): number {
  let left = 0;
  let right = profile.cumulativeDistances.length - 1;

  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (profile.cumulativeDistances[middle] < distance) {
      left = middle + 1;
    } else {
      right = middle;
    }
  }

  return left;
}

/**
 * Get the current segment and local progress based on global progress (0-1)
 */
export function getSegmentAtProgress(
  progress: number,
  segmentTimings: SegmentTiming[]
): { segment: SegmentTiming; localProgress: number } | null {
  if (segmentTimings.length === 0) return null;

  // Clamp progress
  const clampedProgress = Math.max(0, Math.min(1, progress));

  // Find which segment contains this progress
  for (const segment of segmentTimings) {
    if (clampedProgress >= segment.progressStartRatio && clampedProgress <= segment.progressEndRatio) {
      const segmentRange = segment.progressEndRatio - segment.progressStartRatio;
      const localProgress = segmentRange > 0
        ? (clampedProgress - segment.progressStartRatio) / segmentRange
        : 0;

      return { segment, localProgress };
    }
  }

  // If we're at the very end, return the last segment
  const lastSegment = segmentTimings[segmentTimings.length - 1];
  return { segment: lastSegment, localProgress: 1 };
}

/**
 * Get interpolated point at a given progress (0-1) through the journey
 */
export function getJourneyPointAtProgress(
  progress: number,
  coordinates: JourneyPoint[],
  segmentTimings: SegmentTiming[]
): JourneyPoint | null {
  if (coordinates.length === 0 || segmentTimings.length === 0) return null;

  const segmentInfo = getSegmentAtProgress(progress, segmentTimings);
  if (!segmentInfo) return null;

  const { segment, localProgress } = segmentInfo;

  const exactIndex = exactCoordinateIndexAtProgress(coordinates, segment, localProgress);

  const lowerIndex = Math.floor(exactIndex);
  const upperIndex = Math.min(lowerIndex + 1, coordinates.length - 1);
  const t = exactIndex - lowerIndex;

  const lower = coordinates[lowerIndex];
  const upper = coordinates[upperIndex];

  if (!lower || !upper) return coordinates[coordinates.length - 1];

  // Interpolate between the two points
  return {
    lat: lower.lat + (upper.lat - lower.lat) * t,
    lon: lower.lon + (upper.lon - lower.lon) * t,
    elevation: lower.elevation + (upper.elevation - lower.elevation) * t,
    time: lower.time && upper.time
      ? new Date(lower.time.getTime() + (upper.time.getTime() - lower.time.getTime()) * t)
      : (t < 1 ? lower.time : upper.time),
    heartRate: interpolateNullableNumber(lower.heartRate, upper.heartRate, t),
    cadence: interpolateNullableNumber(lower.cadence, upper.cadence, t),
    power: interpolateNullableNumber(lower.power, upper.power, t),
    temperature: interpolateNullableNumber(lower.temperature, upper.temperature, t),
    distance: lower.distance + (upper.distance - lower.distance) * t,
    speed: lower.speed + (upper.speed - lower.speed) * t,
    segmentIndex: segment.segmentIndex,
    segmentType: segment.type,
    trackId: segment.trackId,
    transportMode: segment.transportMode,
  };
}

export function getJourneyDistanceAtProgress(
  progress: number,
  profile: JourneyDistanceProfile,
  segmentTimings: SegmentTiming[]
): number {
  if (profile.coordinates.length === 0 || segmentTimings.length === 0) return 0;

  const segmentInfo = getSegmentAtProgress(progress, segmentTimings);
  if (!segmentInfo) return 0;

  const { segment, localProgress } = segmentInfo;
  const exactIndex = exactCoordinateIndexAtProgress(profile.coordinates, segment, localProgress);
  const lowerIndex = Math.floor(exactIndex);
  const upperIndex = Math.min(lowerIndex + 1, profile.cumulativeDistances.length - 1);
  const ratio = exactIndex - lowerIndex;
  const lowerDistance = profile.cumulativeDistances[lowerIndex] ?? 0;
  const upperDistance = profile.cumulativeDistances[upperIndex] ?? lowerDistance;

  return lowerDistance + (upperDistance - lowerDistance) * ratio;
}

export function getJourneyPointAtDistance(
  profile: JourneyDistanceProfile,
  distance: number
): JourneyPoint | null {
  if (profile.coordinates.length === 0) return null;

  const clampedDistance = clampDistance(distance, profile.totalDistance);
  if (clampedDistance <= 0) return profile.coordinates[0];
  if (clampedDistance >= profile.totalDistance) {
    return profile.coordinates[profile.coordinates.length - 1];
  }

  const pointIndex = Math.max(1, findDistanceIndex(profile, clampedDistance));
  const lowerIndex = pointIndex - 1;
  const upperIndex = pointIndex;
  const lower = profile.coordinates[lowerIndex];
  const upper = profile.coordinates[upperIndex];
  const startDistance = profile.cumulativeDistances[lowerIndex];
  const endDistance = profile.cumulativeDistances[upperIndex];
  const span = endDistance - startDistance;
  const ratio = span > 0 ? (clampedDistance - startDistance) / span : 0;
  const metaPoint = ratio < 1 ? lower : upper;
  const isSameTrackSegment =
    lower.segmentIndex === upper.segmentIndex &&
    lower.segmentType === 'track' &&
    upper.segmentType === 'track' &&
    lower.trackId === upper.trackId;

  return {
    lat: lower.lat + (upper.lat - lower.lat) * ratio,
    lon: lower.lon + (upper.lon - lower.lon) * ratio,
    elevation: lower.elevation + (upper.elevation - lower.elevation) * ratio,
    time: lower.time && upper.time
      ? new Date(lower.time.getTime() + (upper.time.getTime() - lower.time.getTime()) * ratio)
      : metaPoint.time,
    heartRate: interpolateNullableNumber(lower.heartRate, upper.heartRate, ratio),
    cadence: interpolateNullableNumber(lower.cadence, upper.cadence, ratio),
    power: interpolateNullableNumber(lower.power, upper.power, ratio),
    temperature: interpolateNullableNumber(lower.temperature, upper.temperature, ratio),
    distance: isSameTrackSegment
      ? lower.distance + (upper.distance - lower.distance) * ratio
      : metaPoint.distance,
    speed: lower.speed + (upper.speed - lower.speed) * ratio,
    segmentIndex: metaPoint.segmentIndex,
    segmentType: metaPoint.segmentType,
    trackId: metaPoint.trackId,
    transportMode: metaPoint.transportMode,
  };
}

/**
 * Get completed coordinates up to a progress point
 */
export function getCompletedCoordinates(
  progress: number,
  coordinates: JourneyPoint[],
  segmentTimings: SegmentTiming[]
): number[][] {
  if (coordinates.length === 0 || segmentTimings.length === 0) return [];

  const segmentInfo = getSegmentAtProgress(progress, segmentTimings);
  if (!segmentInfo) return [];

  const { segment, localProgress } = segmentInfo;

  const exactIndex = exactCoordinateIndexAtProgress(coordinates, segment, localProgress);
  const endIndex = Math.floor(exactIndex);

  const completedCoords = getAllJourneyCoordinates(coordinates).slice(0, endIndex + 1);

  // Add interpolated current point
  const currentPoint = getJourneyPointAtProgress(progress, coordinates, segmentTimings);
  if (currentPoint && completedCoords.length > 0) {
    completedCoords.push([currentPoint.lon, currentPoint.lat]);
  }

  return completedCoords;
}

export function getCompletedCoordinatesAtDistance(
  profile: JourneyDistanceProfile,
  distance: number
): number[][] {
  if (profile.coordinates.length === 0) return [];

  const clampedDistance = clampDistance(distance, profile.totalDistance);
  // Include every stationary sample at the boundary, just as a linear scan does.
  let end = findDistanceIndex(profile, clampedDistance);
  while (end < profile.cumulativeDistances.length && profile.cumulativeDistances[end] <= clampedDistance) end++;
  const completed = getAllJourneyCoordinates(profile.coordinates).slice(0, end);

  const currentPoint = getJourneyPointAtDistance(profile, clampedDistance);
  if (
    currentPoint &&
    (completed.length === 0 ||
      completed[completed.length - 1][0] !== currentPoint.lon ||
      completed[completed.length - 1][1] !== currentPoint.lat)
  ) {
    completed.push([currentPoint.lon, currentPoint.lat]);
  }

  return completed;
}

// Full and completed lines share the unchanging coordinate pairs. Never append
// an interpolated tip to this cached array, only to the per-frame slice.
const journeyCoordinatesCache = new WeakMap<JourneyPoint[], number[][]>();

export function getAllJourneyCoordinates(coordinates: JourneyPoint[]): number[][] {
  let line = journeyCoordinatesCache.get(coordinates);
  if (!line) {
    line = coordinates.map((point) => [point.lon, point.lat]);
    journeyCoordinatesCache.set(coordinates, line);
  }
  return line;
}

/**
 * Calculate bearing between two points
 */
export function calculateBearing(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number }
): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const lon1 = (from.lon * Math.PI) / 180;
  const lon2 = (to.lon * Math.PI) / 180;

  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);

  let bearing = (Math.atan2(y, x) * 180) / Math.PI;
  bearing = (bearing + 360) % 360;

  return bearing;
}

/**
 * Get bearing at a progress point
 */
export function getBearingAtProgress(
  progress: number,
  coordinates: JourneyPoint[],
  segmentTimings: SegmentTiming[]
): number {
  if (coordinates.length < 2) return 0;

  const segmentInfo = getSegmentAtProgress(progress, segmentTimings);
  if (!segmentInfo) return 0;

  const { segment, localProgress } = segmentInfo;

  const currentIndex = Math.floor(exactCoordinateIndexAtProgress(coordinates, segment, localProgress));

  // Look ahead for bearing calculation
  const lookAhead = Math.min(10, coordinates.length - currentIndex - 1);
  const nextIndex = Math.min(currentIndex + lookAhead, coordinates.length - 1);

  const current = coordinates[currentIndex];
  const next = coordinates[nextIndex];

  if (!current || !next) return 0;

  return calculateBearing(
    { lat: current.lat, lon: current.lon },
    { lat: next.lat, lon: next.lon }
  );
}

export function getBearingAtDistance(profile: JourneyDistanceProfile, distance: number): number {
  if (profile.coordinates.length < 2) return 0;

  const clampedDistance = clampDistance(distance, profile.totalDistance);
  const currentPoint = getJourneyPointAtDistance(profile, clampedDistance);
  const lookAheadDistance = Math.max(profile.totalDistance * 0.01, 10);
  const nextPoint = getJourneyPointAtDistance(
    profile,
    Math.min(clampedDistance + lookAheadDistance, profile.totalDistance)
  );

  if (!currentPoint || !nextPoint) return 0;

  return calculateBearing(
    { lat: currentPoint.lat, lon: currentPoint.lon },
    { lat: nextPoint.lat, lon: nextPoint.lon }
  );
}

export function getSegmentAtDistance(
  profile: JourneyDistanceProfile,
  distance: number,
  segmentTimings: SegmentTiming[]
): { segment: SegmentTiming; localProgress: number } | null {
  const point = getJourneyPointAtDistance(profile, distance);
  if (!point) return null;

  const segment = segmentTimings.find((timing) => timing.segmentIndex === point.segmentIndex);
  if (!segment) return null;

  const clampedDistance = clampDistance(distance, profile.totalDistance);
  const segmentSpan = segment.endDistance - segment.startDistance;
  const localProgress = segmentSpan > 0
    ? (clampedDistance - segment.startDistance) / segmentSpan
    : 0;

  return {
    segment,
    localProgress: Math.max(0, Math.min(localProgress, 1)),
  };
}

/**
 * Get elevation data for the journey (for elevation profile)
 */
export function getJourneyElevationData(
  coordinates: JourneyPoint[],
  segmentTimings: SegmentTiming[],
  routeTimingMode: RouteTimingMode = 'recorded'
): Array<{
  distance: number;
  elevation: number;
  progress: number;
  segmentIndex: number;
  segmentType: 'track' | 'transport';
}> {
  if (coordinates.length === 0) return [];

  const data: Array<{
    distance: number;
    elevation: number;
    progress: number;
    segmentIndex: number;
    segmentType: 'track' | 'transport';
  }> = [];

  const timingBySegment = new Map(segmentTimings.map((timing) => [timing.segmentIndex, timing]));

  coordinates.forEach((point, i) => {
    const timing = timingBySegment.get(point.segmentIndex);
    const segmentPointCount = timing
      ? timing.endCoordIndex - timing.startCoordIndex + 1
      : 1;
    const segmentPointOffset = timing ? i - timing.startCoordIndex : 0;
    const indexProgress = segmentPointCount > 1
      ? Math.max(0, Math.min(1, segmentPointOffset / (segmentPointCount - 1)))
      : 0;

    // Bei Constant Pace laeuft der Ruecklauf nach Kilometern. Wird die Lage im
    // Abschnitt trotzdem nach Messpunkt-Nummer bestimmt, wandert ein Gipfel im
    // Profil nach hinten, weil bergauf mehr Punkte je Kilometer entstehen -
    // genau der Versatz zwischen Marker, Hoehenprofil und Fotos.
    const spanStartDistance = timing ? coordinates[timing.startCoordIndex]?.distance : undefined;
    const spanEndDistance = timing ? coordinates[timing.endCoordIndex]?.distance : undefined;
    const distanceSpan = spanStartDistance !== undefined && spanEndDistance !== undefined
      ? spanEndDistance - spanStartDistance
      : 0;
    const distanceProgress = routeTimingMode === 'uniform' && distanceSpan > 0 && spanStartDistance !== undefined
      ? Math.max(0, Math.min(1, (point.distance - spanStartDistance) / distanceSpan))
      : null;

    const recordedProgress = timing
      ? pointRecordedProgress(coordinates, timing, i)
      : indexProgress;
    const segmentProgress = distanceProgress ?? recordedProgress;
    const progressStart = routeTimingMode === 'uniform'
      ? timing?.distanceStartRatio ?? 0
      : timing?.progressStartRatio ?? 0;
    const progressEnd = routeTimingMode === 'uniform'
      ? timing?.distanceEndRatio ?? 1
      : timing?.progressEndRatio ?? 1;
    const distanceStart = timing?.startDistance ?? 0;
    const distanceEnd = timing?.endDistance ?? distanceStart;

    data.push({
      // Never use raw coordinate count here: separate GPX files commonly have
      // very different sampling rates. The elevation chart must share the
      // same horizontal scale as replay progress.
      distance: distanceStart + (distanceEnd - distanceStart) * segmentProgress,
      elevation: point.elevation,
      progress: progressStart + (progressEnd - progressStart) * segmentProgress,
      segmentIndex: point.segmentIndex,
      segmentType: point.segmentType,
    });
  });

  return data;
}

/** Allocate explicit time to camera transitions while keeping route motion distance-based. */
export function uniformJourneyWithCameraTransitions(journey: ComputedJourney): ComputedJourney {
  if (!journey.segmentTimings.some((segment) => segment.transportMode === 'camera')) return journey;
  const totalTime = journey.totalDuration || 1;
  const cameraTime = journey.segmentTimings.reduce((sum, segment) => sum + (segment.transportMode === 'camera' ? segment.duration : 0), 0);
  const remaining = Math.max(0, totalTime - cameraTime);
  const totalDistance = journey.segmentTimings.reduce((sum, segment) => sum + Math.max(0, segment.endDistance - segment.startDistance), 0);
  let elapsed = 0;
  const coordinates = journey.coordinates.map((point) => ({ ...point }));
  const segmentTimings = journey.segmentTimings.map((segment) => {
    const span = segment.endDistance - segment.startDistance;
    const duration = segment.transportMode === 'camera' ? segment.duration : totalDistance > 0 ? remaining * span / totalDistance : 0;
    const startTime = elapsed;
    elapsed += duration;
    for (let i = segment.startCoordIndex; i <= segment.endCoordIndex; i++) {
      const point = coordinates[i];
      if (!point || segment.transportMode === 'camera') continue;
      const first = coordinates[segment.startCoordIndex];
      const last = coordinates[segment.endCoordIndex];
      const distanceSpan = last.distance - first.distance;
      point.recordedProgress = distanceSpan > 0 ? (point.distance - first.distance) / distanceSpan : 0;
    }
    return { ...segment, duration, startTime, endTime: elapsed, progressStartRatio: startTime / totalTime, progressEndRatio: elapsed / totalTime };
  });
  return { ...journey, coordinates, segmentTimings };
}

/** Keep each timeline segment's duration while moving at a uniform pace within it. */
export function uniformJourneyWithTransportDurations(journey: ComputedJourney): ComputedJourney {
  const coordinates = journey.coordinates.map((point) => ({ ...point }));
  for (const segment of journey.segmentTimings) {
    if (segment.transportMode === 'camera') continue;
    const first = coordinates[segment.startCoordIndex];
    const last = coordinates[segment.endCoordIndex];
    if (!first || !last) continue;
    const span = last.distance - first.distance;
    for (let index = segment.startCoordIndex; index <= segment.endCoordIndex; index++) {
      const point = coordinates[index];
      if (point) point.recordedProgress = span > 0 ? Math.max(0, Math.min(1, (point.distance - first.distance) / span)) : 0;
    }
  }
  return { ...journey, coordinates };
}
