import { describe, expect, it } from 'vitest';
import type { GPXPoint, GPXTrack } from '@/types';
import { resolveSnowMarker, TRANSPORT_MARKERS } from './journeyUtils';

const points = (elevations: number[]) => elevations.map((elevation, i) => ({ distance: i * 30, elevation } as GPXPoint));

describe('snow marker selection', () => {
  it.each(['skimo', 'split', 'alpine', 'free'])('selects the local slope for %s', (sport) => {
    const uphill = points([0, 10, 20]);
    const downhill = points([20, 10, 0]);
    expect(resolveSnowMarker(`3d-${sport}-down`, { points: uphill } as GPXTrack, uphill[1])).toBe(`3d-${sport}-up`);
    expect(resolveSnowMarker(`3d-${sport}-up`, { points: downhill } as GPXTrack, downhill[1])).toBe(`3d-${sport}-down`);
  });
  it('uses the chairlift uphill and the skier downhill for alpine skiing', () => {
    const uphill = points([0, 10, 20]);
    const downhill = points([20, 10, 0]);
    expect(resolveSnowMarker('3d-ski', { points: uphill } as GPXTrack, uphill[1])).toBe('3d-ski-lift');
    expect(resolveSnowMarker('3d-ski', { points: downhill } as GPXTrack, downhill[1])).toBe('3d-ski');
    expect(resolveSnowMarker('3d-ski', { points: points([10, 10, 10]) } as GPXTrack, uphill[1])).toBe('3d-ski');
    expect(resolveSnowMarker('3d-ski', undefined, null)).toBe('3d-ski');
  });
  it('keeps the selection for flat or missing elevation and maps both lift modes', () => {
    const flat = points([10, 10, 10]);
    expect(resolveSnowMarker('3d-skimo-up', { points: flat } as GPXTrack, flat[1])).toBe('3d-skimo-up');
    expect(resolveSnowMarker('3d-skimo-up', undefined, null)).toBe('3d-skimo-up');
    expect(TRANSPORT_MARKERS['ski-lift']).toBe('3d-ski-lift');
    expect(TRANSPORT_MARKERS['snowboard-lift']).toBe('3d-snowboard-lift');
  });
});
