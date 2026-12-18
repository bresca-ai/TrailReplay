import type { TextAnnotation } from '@/types';

/** Slowdown spans one second of route time, centered on the station. The
 * raised-cosine density gives a continuous change of speed at both ends and
 * never makes the marker completely stationary. */
const APPROACH_MS = 500;
/** A moving note fades in this far ahead of its point so it is readable on arrival. */
const MOVING_LEAD_MS = 250;
const DEFAULT_MOVING_DISPLAY_MS = 5000;

/** A moving note is read while the marker keeps its normal speed. */
export function isMovingNote(annotation: Pick<TextAnnotation, 'pace'>): boolean {
  return annotation.pace === 'moving';
}

function holdFor(annotation: TextAnnotation, defaultHoldDuration: number): number {
  if (isMovingNote(annotation)) return 0;
  return Math.max(0, annotation.holdDuration ?? defaultHoldDuration);
}

export function annotationExtraTime(routeTime: number, totalDuration: number, annotations: TextAnnotation[], defaultHoldDuration = 5000): number {
  return annotations.reduce((extra, annotation) => {
    const duration = holdFor(annotation, defaultHoldDuration);
    if (!duration || !totalDuration) return extra;
    const arrival = annotation.progress * totalDuration;
    const start = Math.max(0, arrival - APPROACH_MS);
    const end = Math.min(totalDuration, arrival + APPROACH_MS);
    if (end <= start) return extra;
    // Include the route time already occupied by the visible interval.
    const addedDuration = Math.max(0, duration - (end - start));
    const x = Math.max(0, Math.min(1, (routeTime - start) / (end - start)));
    return extra + addedDuration * (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI));
  }, 0);
}

export function playbackTimeForRoute(routeTime: number, totalDuration: number, annotations: TextAnnotation[], defaultHoldDuration = 5000): number {
  return routeTime + annotationExtraTime(routeTime, totalDuration, annotations, defaultHoldDuration);
}

/**
 * How much one annotation slows the replay at `routeTime`: its share of
 * {@link annotationPlaybackRate} above 1. Zero outside its slowdown and for
 * moving notes. It is what decides which of two nearby stops owns the screen.
 */
export function annotationSlowdownWeight(annotation: TextAnnotation, routeTime: number, totalDuration: number, defaultHoldDuration = 5000): number {
  const duration = holdFor(annotation, defaultHoldDuration);
  if (!duration || !totalDuration) return 0;
  const arrival = annotation.progress * totalDuration;
  const start = Math.max(0, arrival - APPROACH_MS);
  const end = Math.min(totalDuration, arrival + APPROACH_MS);
  if (end <= start || routeTime <= start || routeTime >= end) return 0;
  const x = (routeTime - start) / (end - start);
  const addedDuration = Math.max(0, duration - (end - start));
  return (addedDuration / (end - start)) * (1 - Math.cos(2 * Math.PI * x));
}

/**
 * How many milliseconds of output time one millisecond of route time occupies.
 * It is 1 away from a field note and rises smoothly through its slowdown.
 */
export function annotationPlaybackRate(routeTime: number, totalDuration: number, annotations: TextAnnotation[], defaultHoldDuration = 5000): number {
  return annotations.reduce((rate, annotation) => rate + annotationSlowdownWeight(annotation, routeTime, totalDuration, defaultHoldDuration), 1);
}

/**
 * Slow annotation spans move so little between output frames that rendering
 * every nominal 30/60fps frame only repeats nearly identical map work. A VFR
 * sample may safely cover this many output frames while moving no farther than
 * a normal-speed single frame would have moved.
 */
export function annotationExportFrameStride(
  routeTime: number,
  totalDuration: number,
  annotations: TextAnnotation[],
  maximum = 2,
  defaultHoldDuration = 5000,
): number {
  return Math.max(1, Math.min(maximum, Math.floor(annotationPlaybackRate(routeTime, totalDuration, annotations, defaultHoldDuration))));
}

export function routeTimeForPlayback(elapsed: number, totalDuration: number, annotations: TextAnnotation[], defaultHoldDuration = 5000): number {
  let low = 0;
  let high = totalDuration;
  for (let i = 0; i < 32; i += 1) {
    const middle = (low + high) / 2;
    if (playbackTimeForRoute(middle, totalDuration, annotations, defaultHoldDuration) < elapsed) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/**
 * Whether the note can be on screen at `routeTime`. A stop is visible through
 * its slowdown; a moving note from just before its point for `displayDuration`
 * of route time, which away from stops is the same as on-screen time.
 */
export function sidePanelVisible(annotation: TextAnnotation, routeTime: number, totalDuration: number): boolean {
  const arrival = annotation.progress * totalDuration;
  if (isMovingNote(annotation)) {
    const display = annotation.displayDuration > 0 ? annotation.displayDuration : DEFAULT_MOVING_DISPLAY_MS;
    return routeTime >= Math.max(0, arrival - MOVING_LEAD_MS) && routeTime <= Math.min(totalDuration, arrival + display);
  }
  return routeTime >= Math.max(0, arrival - APPROACH_MS) && routeTime <= Math.min(totalDuration, arrival + APPROACH_MS);
}
