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
  it.each([['3d-ski', '3d-ski-lift'], ['3d-snowboard', '3d-snowboard-lift']])('uses the chairlift uphill and %s downhill', (icon, lift) => {
    const uphill = points([0, 10, 20]);
    const downhill = points([20, 10, 0]);
    expect(resolveSnowMarker(icon, { points: uphill } as GPXTrack, uphill[1])).toBe(lift);
    expect(resolveSnowMarker(icon, { points: downhill } as GPXTrack, downhill[1])).toBe(icon);
    expect(resolveSnowMarker(icon, { points: points([10, 10, 10]) } as GPXTrack, uphill[1])).toBe(icon);
    expect(resolveSnowMarker(icon, undefined, null)).toBe(icon);
  });
  it.each([['3d-ski', '3d-ski-lift'], ['3d-snowboard', '3d-snowboard-lift'], ['3d-skimo-down', '3d-skimo-up'], ['3d-split-down', '3d-split-up'], ['3d-alpine-down', '3d-alpine-up'], ['3d-free-down', '3d-free-up']])(
    'ignores small uphill bumps for %s but switches for a real climb', (icon, uphillIcon) => {
      const route = points([120, 110, 100, 105, 99, 90, 100, 110, 100, 90]);
      const track = { points: route } as GPXTrack;
      expect(resolveSnowMarker(icon, track, route[3])).toBe(icon);
      expect(resolveSnowMarker(icon, track, route[6])).toBe(uphillIcon);
      expect(resolveSnowMarker(icon, track, route[9])).toBe(icon);
      // Seeking backwards must produce the same result.
      expect(resolveSnowMarker(icon, track, route[3])).toBe(icon);
    },
  );
  it('keeps the selection for flat or missing elevation and maps both lift modes', () => {
    const flat = points([10, 10, 10]);
    expect(resolveSnowMarker('3d-skimo-up', { points: flat } as GPXTrack, flat[1])).toBe('3d-skimo-up');
    expect(resolveSnowMarker('3d-skimo-up', undefined, null)).toBe('3d-skimo-up');
    expect(TRANSPORT_MARKERS['ski-lift']).toBe('3d-ski-lift');
    expect(TRANSPORT_MARKERS['snowboard-lift']).toBe('3d-snowboard-lift');
  });
});
