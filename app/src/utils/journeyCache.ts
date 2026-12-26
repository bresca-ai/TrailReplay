import type { AppState } from '@/store/storeTypes';
import type { GPXTrack, JourneySegment, RouteTimingMode } from '@/types';
import {
  buildComputedJourney,
  buildJourneyDistanceProfile,
  getJourneyDistanceAtProgress,
  getJourneyPointAtDistance,
  getJourneyPointAtProgress,
  getSegmentAtProgress,
  segmentAnchorForRouteDistance,
  uniformJourneyWithCameraTransitions,
  uniformJourneyWithTransportDurations,
  type ComputedJourney,
  type JourneyDistanceProfile,
} from './journeyUtils';

const computedJourneyCache = new WeakMap<
  JourneySegment[],
  WeakMap<GPXTrack[], ComputedJourney | null>
>();
const journeyGeometryCache = new WeakMap<GPXTrack[], Map<string, ComputedJourney['coordinates']>>();
const distanceProfileCache = new WeakMap<ComputedJourney['coordinates'], JourneyDistanceProfile | null>();
const uniformJourneys = new WeakMap<ComputedJourney, ComputedJourney>();

function getCachedComputedJourney(journeySegments: JourneySegment[], tracks: GPXTrack[]) {
  let tracksCache = computedJourneyCache.get(journeySegments);
  if (!tracksCache) {
    tracksCache = new WeakMap();
    computedJourneyCache.set(journeySegments, tracksCache);
  }
  if (!tracksCache.has(tracks)) {
    let computedJourney = buildComputedJourney(journeySegments, tracks);
    if (computedJourney) {
      const geometryKey = journeySegments.map((segment) => segment.type === 'track'
        ? `track:${segment.id}:${segment.trackId}`
        : [
            'transport', segment.id, segment.mode,
            segment.from.lat, segment.from.lon, segment.to.lat, segment.to.lon,
          ].join(':')).join('|');
      let geometryCache = journeyGeometryCache.get(tracks);
      if (!geometryCache) {
        geometryCache = new Map();
        journeyGeometryCache.set(tracks, geometryCache);
      }
      const cachedCoordinates = geometryCache.get(geometryKey);
      if (cachedCoordinates) {
        computedJourney = { ...computedJourney, coordinates: cachedCoordinates };
      } else {
        geometryCache.set(geometryKey, computedJourney.coordinates);
      }
    }
    tracksCache.set(tracks, computedJourney);
  }
  return tracksCache.get(tracks) ?? null;
}

function getCachedDistanceProfile(computedJourney: ComputedJourney) {
  if (!distanceProfileCache.has(computedJourney.coordinates)) {
    distanceProfileCache.set(
      computedJourney.coordinates,
      buildJourneyDistanceProfile(computedJourney.coordinates),
    );
  }
  return distanceProfileCache.get(computedJourney.coordinates) ?? null;
}

export function selectRouteTimingMode(state: AppState): RouteTimingMode {
  return state.comparisonMode === 'route' && state.comparisonTracks.some((track) => track.visible)
    ? 'uniform'
    : state.playback.routeTimingMode;
}

/** Share the marker's time base with editors, including fixed transport durations. */
export function getTimedJourney(segments: JourneySegment[], tracks: GPXTrack[], mode: RouteTimingMode) {
  let journey = getCachedComputedJourney(segments, tracks);
  let routeTimingMode = mode;
  if (journey && mode === 'uniform' && segments.some((segment) => segment.type === 'transport')) {
    let timed = uniformJourneys.get(journey);
    if (!timed) {
      const hasTransport = segments.some((segment) => segment.type === 'transport' && segment.mode !== 'camera');
      timed = hasTransport ? uniformJourneyWithTransportDurations(journey) : uniformJourneyWithCameraTransitions(journey);
      uniformJourneys.set(journey, timed);
    }
    journey = timed;
    routeTimingMode = 'recorded';
  }
  return { journey, profile: journey ? getCachedDistanceProfile(journey) : null, routeTimingMode };
}

/** A distance anchor is only valid on the route, never inside a camera cut. */
export function journeyPositionAtProgress(
  { journey, profile, routeTimingMode }: ReturnType<typeof getTimedJourney>,
  progress: number,
) {
  if (!journey || !profile || !Number.isFinite(progress)) return null;
  const clamped = Math.max(0, Math.min(1, progress));
  const uniform = routeTimingMode === 'uniform';
  if (!uniform && getSegmentAtProgress(clamped, journey.segmentTimings)?.segment.transportMode === 'camera') return null;
  const distance = uniform
    ? profile.totalDistance * clamped
    : getJourneyDistanceAtProgress(clamped, profile, journey.segmentTimings);
  const point = uniform
    ? getJourneyPointAtDistance(profile, distance)
    : getJourneyPointAtProgress(clamped, journey.coordinates, journey.segmentTimings);
  if (!point || point.transportMode === 'camera') return null;
  const timing = journey.segmentTimings.find((segment) => segment.segmentIndex === point.segmentIndex);
  const anchor = timing ? {
    segmentId: timing.segmentId,
    segmentDistance: Math.max(0, Math.min(timing.endDistance - timing.startDistance, distance - timing.startDistance)),
  } : segmentAnchorForRouteDistance(journey.segmentTimings, distance);
  if (!anchor) return null;
  return {
    lat: point.lat, lon: point.lon, elevation: point.elevation, progress: clamped, routeDistance: distance,
    routeSegmentId: anchor.segmentId, routeSegmentDistance: anchor.segmentDistance,
  };
}
