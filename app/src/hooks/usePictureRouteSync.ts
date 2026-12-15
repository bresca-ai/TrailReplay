import { useEffect } from 'react';
import { useAppStore } from '@/store/useAppStore';
import {
  buildComputedJourney,
  progressForRouteDistance,
  routeDistanceForSegmentAnchor,
  segmentAnchorForRouteDistance,
} from '@/utils/journeyUtils';
import { routeSectionStart } from '@/utils/routeSectionAnnotations';
import { projectCoordinateToJourney } from '@/utils/routeProjection';

/**
 * Keeps route-anchored media and actions in step with the timing mode.
 *
 * A photo's `progress` is computed once, when it is added, using whichever
 * timing mode is active at that moment. Add the photos first and switch to
 * Constant Pace afterwards and a photo keeps its old, point-counted value: it
 * then appears well behind the place it was taken.
 *
 * The recalculation uses the anchor the placement already established: a
 * stable journey segment ID plus the distance from that segment's start. It
 * never looks the photo up on the route again, so out-and-back coordinates
 * remain unambiguous and reordering segments does not move the photo to a
 * different track. Older projects fall back to their journey-wide distance.
 *
 * The effect deliberately does not depend on the picture list it writes to,
 * only on route and timing mode, so one change means exactly one pass.
 */
const TOLERANCE = 1e-6;

export function usePictureRouteSync() {
  const tracks = useAppStore((state) => state.tracks);
  const journeySegments = useAppStore((state) => state.journeySegments);
  const routeTimingMode = useAppStore((state) => state.playback.routeTimingMode);
  const pictureCount = useAppStore((state) => state.pictures.length);
  const videoCount = useAppStore((state) => state.videos.length);
  const annotationCount = useAppStore((state) => state.textAnnotations.length);
  const iconChangeCount = useAppStore((state) => state.iconChanges.length);
  const isExporting = useAppStore((state) => state.isExporting);

  useEffect(() => {
    if (isExporting || (pictureCount === 0 && videoCount === 0 && annotationCount === 0 && iconChangeCount === 0)) {
      return;
    }

    const store = useAppStore.getState();
    const computedJourney = buildComputedJourney(store.journeySegments, store.tracks);
    if (!computedJourney || computedJourney.coordinates.length === 0) {
      return;
    }

    // Clips are anchored the same way as photos and drift the same way when
    // the timing mode changes, so they are re-anchored in the same pass.
    const anchoredMedia: Array<{
      item: {
        id: string;
        progress: number;
        lat?: number;
        lon?: number;
        routeDistance?: number;
        routeSegmentId?: string;
        routeSegmentDistance?: number;
      };
      apply: (
        id: string,
        progress: number,
        anchor: { routeDistance: number; routeSegmentId: string; routeSegmentDistance: number },
      ) => void;
    }> = [
      ...store.pictures.map((picture) => ({ item: picture, apply: store.updatePicturePosition })),
      ...store.videos.map((video) => ({ item: video, apply: store.updateVideoPosition })),
    ];

    for (const { item: picture, apply } of anchoredMedia) {
      let routeSegmentId = picture.routeSegmentId;
      let routeSegmentDistance = picture.routeSegmentDistance;
      const hasStableAnchor = routeSegmentId !== undefined && routeSegmentDistance !== undefined;
      if (!hasStableAnchor && picture.routeDistance === undefined && picture.lat !== undefined && picture.lon !== undefined) {
        const match = projectCoordinateToJourney(computedJourney, picture.lat, picture.lon, picture.progress, routeTimingMode);
        if (match?.routeDistance !== undefined && match.routeSegmentId !== undefined && match.routeSegmentDistance !== undefined) {
          apply(picture.id, match.progress, { routeDistance: match.routeDistance, routeSegmentId: match.routeSegmentId, routeSegmentDistance: match.routeSegmentDistance });
        }
        continue;
      }

      if (!hasStableAnchor && picture.routeDistance !== undefined) {
        const migratedAnchor = segmentAnchorForRouteDistance(
          computedJourney.segmentTimings,
          picture.routeDistance,
        );
        routeSegmentId = migratedAnchor?.segmentId;
        routeSegmentDistance = migratedAnchor?.segmentDistance;
      }
      if (routeSegmentId === undefined || routeSegmentDistance === undefined) {
        continue;
      }

      const anchoredRouteDistance = routeDistanceForSegmentAnchor(
        computedJourney.segmentTimings,
        routeSegmentId,
        routeSegmentDistance,
      );
      if (anchoredRouteDistance === null || anchoredRouteDistance === undefined) {
        continue;
      }

      const progress = progressForRouteDistance(
        computedJourney.coordinates,
        computedJourney.segmentTimings,
        anchoredRouteDistance,
        routeTimingMode,
      );

      if (progress === null) {
        continue;
      }

      const anchorChanged = picture.routeSegmentId !== routeSegmentId ||
        picture.routeSegmentDistance !== routeSegmentDistance ||
        picture.routeDistance === undefined ||
        Math.abs(picture.routeDistance - anchoredRouteDistance) > TOLERANCE;
      if (!anchorChanged && Math.abs(progress - picture.progress) <= TOLERANCE) {
        continue;
      }

      apply(picture.id, progress, {
        routeDistance: anchoredRouteDistance,
        routeSegmentId,
        routeSegmentDistance,
      });
    }

    // Recipe-authored annotations and icon changes are route actions too.
    // They are anchored like photos: a journey segment plus the distance into
    // it. A journey-wide distance alone shifts by the length of any connector
    // inserted before it, which once put an island's day card on the previous
    // ferry crossing.
    const retimeAction = (
      item: { id: string; progress: number; routeDistance?: number; routeSegmentId?: string; routeSegmentDistance?: number },
      apply: (update: { progress: number; routeDistance: number; routeSegmentId?: string; routeSegmentDistance?: number }) => void,
    ) => {
      let anchor = item.routeSegmentId !== undefined && item.routeSegmentDistance !== undefined
        ? { segmentId: item.routeSegmentId, segmentDistance: item.routeSegmentDistance }
        : null;
      let anchoredDistance = anchor
        ? routeDistanceForSegmentAnchor(computedJourney.segmentTimings, anchor.segmentId, anchor.segmentDistance)
        : null;
      if (anchoredDistance === null) {
        // No anchor yet, or its segment was removed: adopt one from the
        // journey-wide distance under the current layout.
        if (item.routeDistance === undefined) return;
        anchor = segmentAnchorForRouteDistance(computedJourney.segmentTimings, item.routeDistance);
        anchoredDistance = item.routeDistance;
      }
      const progress = progressForRouteDistance(
        computedJourney.coordinates,
        computedJourney.segmentTimings,
        anchoredDistance,
        routeTimingMode,
      );
      if (progress === null) return;
      const anchorChanged = item.routeSegmentId !== anchor?.segmentId
        || item.routeSegmentDistance !== anchor?.segmentDistance
        || item.routeDistance === undefined
        || Math.abs(item.routeDistance - anchoredDistance) > TOLERANCE;
      if (!anchorChanged && Math.abs(progress - item.progress) <= TOLERANCE) return;
      apply({
        progress,
        routeDistance: anchoredDistance,
        ...(anchor ? { routeSegmentId: anchor.segmentId, routeSegmentDistance: anchor.segmentDistance } : {}),
      });
    };

    store.textAnnotations.forEach((annotation) => {
      if (annotation.routeSectionSegmentId) {
        const start = routeSectionStart(store.journeySegments, store.tracks, routeTimingMode, annotation.routeSectionSegmentId);
        if (start && (Math.abs(start.progress - annotation.progress) > TOLERANCE || start.routeDistance !== annotation.routeDistance)) {
          store.updateTextAnnotation(annotation.id, start);
        }
        return;
      }
      // Projects saved before route actions had distance anchors still contain
      // the annotation's map coordinate. Resolve it once and persist the
      // missing anchor; otherwise switching to Constant Pace silently leaves
      // the annotation on its old point-counted timeline position.
      if (annotation.routeDistance === undefined && annotation.routeSegmentId === undefined) {
        const match = projectCoordinateToJourney(
          computedJourney,
          annotation.lat,
          annotation.lon,
          annotation.progress,
          routeTimingMode,
        );
        if (match?.routeDistance !== undefined) {
          store.updateTextAnnotation(annotation.id, {
            progress: match.progress,
            routeDistance: match.routeDistance,
            ...(match.routeSegmentId !== undefined && match.routeSegmentDistance !== undefined
              ? { routeSegmentId: match.routeSegmentId, routeSegmentDistance: match.routeSegmentDistance }
              : {}),
          });
        }
        return;
      }

      retimeAction(annotation, (update) => store.updateTextAnnotation(annotation.id, update));
    });
    store.iconChanges.forEach((iconChange) => retimeAction(
      iconChange,
      (update) => store.updateIconChangePosition(iconChange.id, update.progress, update),
    ));
  }, [annotationCount, iconChangeCount, isExporting, journeySegments, pictureCount, routeTimingMode, tracks, videoCount]);
}
