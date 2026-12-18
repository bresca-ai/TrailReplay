import { describe, expect, it } from 'vitest';
import type { TextAnnotation } from '@/types';
import { annotationExtraTime, annotationPlaybackRate, sidePanelVisible } from './annotationTiming';
import { getActivePlaybackAnnotationId } from './playbackAnnotations';

const note = (id: string, progress: number, extra: Partial<TextAnnotation> = {}): TextAnnotation => ({
  id, progress, lat: 0, lon: 0, title: id, color: '#fff', displayDuration: 5000, presentation: 'side-panel', ...extra,
});

const TOTAL = 50_000;

/** Playback milliseconds each note is the active one, sampled at 25 ms of playback. */
function onScreenMs(annotations: TextAnnotation[]) {
  const shown: Record<string, number> = {};
  let routeTime = 0;
  const step = 25;
  while (routeTime < TOTAL) {
    const id = getActivePlaybackAnnotationId({ annotations, currentTime: routeTime, totalDuration: TOTAL, phase: 'playing' });
    if (id) shown[id] = (shown[id] ?? 0) + step;
    routeTime += step / annotationPlaybackRate(routeTime, TOTAL, annotations);
  }
  return shown;
}

describe('annotation pacing', () => {
  it('a moving note adds no time and stays visible for its display duration', () => {
    const moving = note('how', 0.1, { pace: 'moving', holdDuration: 9000, displayDuration: 6000 });
    expect(annotationExtraTime(TOTAL, TOTAL, [moving])).toBe(0);
    expect(annotationPlaybackRate(5000, TOTAL, [moving])).toBe(1);
    expect(sidePanelVisible(moving, 5000 + 5900, TOTAL)).toBe(true);
    expect(sidePanelVisible(moving, 5000 + 6100, TOTAL)).toBe(false);
    expect(onScreenMs([moving]).how).toBeGreaterThan(5900);
  });

  it('two stops close together each get about their own hold on screen', () => {
    // A checkpoint ~0.1 s of route time before the next leg's card: before the
    // fix the first kept the screen through nearly both holds.
    const checkpoint = note('cp', 0.19726, { holdDuration: 4000 });
    const legCard = note('leg', 0.19923, { presentation: 'map-card', holdDuration: 4000 });
    const shown = onScreenMs([checkpoint, legCard]);
    expect(shown.cp).toBeGreaterThan(2200);
    expect(shown.leg).toBeGreaterThan(shown.cp);
  });

  it('two stops at the exact same point give the second stop a longer readable window', () => {
    const first = note('end-leg-1', 0.2, { holdDuration: 4000 });
    const second = note('start-leg-2', 0.2, { presentation: 'map-card', holdDuration: 4000 });
    const shown = onScreenMs([first, second]);
    expect(shown['end-leg-1']).toBeGreaterThan(2000);
    expect(shown['start-leg-2']).toBeGreaterThan(shown['end-leg-1']);
  });

  it('a stop takes the screen from a moving note, which comes back afterwards', () => {
    const moving = note('how', 0.0, { pace: 'moving', displayDuration: 20_000 });
    const stop = note('cp', 0.2, { holdDuration: 3000 });
    const at = (t: number) => getActivePlaybackAnnotationId({ annotations: [moving, stop], currentTime: t, totalDuration: TOTAL, phase: 'playing' });
    expect(at(5000)).toBe('how');
    expect(at(10_000)).toBe('cp');
    expect(at(12_000)).toBe('how');
  });
});
