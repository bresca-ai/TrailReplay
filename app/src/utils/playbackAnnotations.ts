import type { TextAnnotation } from '@/types';
import { annotationSlowdownWeight, isMovingNote, sidePanelVisible } from './annotationTiming';

export function getActivePlaybackAnnotationId(params: {
  annotations: TextAnnotation[];
  currentTime: number;
  totalDuration: number;
  phase?: 'idle' | 'preloading' | 'intro' | 'playing' | 'outro' | 'ended';
}) {
  const { annotations, currentTime, totalDuration, phase } = params;

  const cameraTransitionHidesAnnotations = phase === 'preloading'
    || phase === 'intro'
    || phase === 'outro'
    || phase === 'ended'
    || (phase === 'idle' && currentTime <= 0);

  if (totalDuration <= 0 || annotations.length === 0 || cameraTransitionHidesAnnotations) {
    return null;
  }

  const visible = annotations.filter((annotation) => sidePanelVisible(annotation, currentTime, totalDuration));
  if (visible.length === 0) return null;

  // A stop owns the screen while its own slowdown dominates. Taking the first
  // visible note in route order instead let a card sitting just before another
  // keep the screen through most of the next one's hold, so the second note
  // flashed by while the replay crawled under the first.
  const stops = visible.filter((annotation) => !isMovingNote(annotation));
  if (stops.length > 0) {
    if (stops.length >= 2) {
      const ordered = [...stops].sort((a, b) => a.progress - b.progress);
      const firstArrival = ordered[0].progress * totalDuration;
      const lastArrival = ordered[ordered.length - 1].progress * totalDuration;
      // When two stops sit right on top of each other (e.g. a checkpoint at the
      // end of leg 1 and the leg-2 title card at 0 km), weight-based tie-breaking
      // starves the second stop. Give the first 40% of the shared window and the
      // second 60% so the follow-up card stays clearly readable.
      if (lastArrival - firstArrival <= 400) {
        const spanStart = Math.max(0, firstArrival - 500);
        const spanEnd = Math.min(totalDuration, lastArrival + 500);
        const fraction = spanEnd > spanStart ? (currentTime - spanStart) / (spanEnd - spanStart) : 0;
        if (ordered.length === 2) {
          return (fraction < 0.44 ? ordered[0] : ordered[1]).id;
        }
        const index = Math.min(ordered.length - 1, Math.max(0, Math.floor(fraction * ordered.length)));
        return ordered[index].id;
      }
    }
    const ranked = stops.map((annotation) => ({
      annotation,
      weight: annotationSlowdownWeight(annotation, currentTime, totalDuration),
      distance: Math.abs(annotation.progress * totalDuration - currentTime),
    }));
    ranked.sort((a, b) => (b.weight - a.weight) || (a.distance - b.distance) || (a.annotation.progress - b.annotation.progress));
    return ranked[0].annotation.id;
  }

  // Between stops, the most recently reached moving note is the one on screen.
  return [...visible].sort((a, b) => b.progress - a.progress)[0].id;
}

/** Pins appear ahead of the text and remain through the annotation slowdown. */
export function getUpcomingAnnotationIndexes(annotations: TextAnnotation[], currentTime: number, totalDuration: number, defaultLeadDuration: number, phase?: string): number[] {
  if (totalDuration <= 0 || phase === 'preloading' || phase === 'intro' || phase === 'outro' || phase === 'ended') return [];
  return annotations.flatMap((annotation, index) => {
    const arrival = annotation.progress * totalDuration;
    const lead = Math.max(500, annotation.pinLeadDuration ?? defaultLeadDuration);
    return currentTime >= Math.max(0, arrival - lead) && currentTime <= Math.min(totalDuration, arrival + 500) ? [index] : [];
  });
}
