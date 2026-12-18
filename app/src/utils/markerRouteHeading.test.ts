import { describe, expect, it } from 'vitest';
import { markerRouteHeading } from './markerRouteHeading';

describe('markerRouteHeading', () => {
  it('keeps facing the current segment until the painted tip reaches a right-angle turn', () => {
    const completed = [[0, 0], [1, 0], [1, 1]];
    expect(markerRouteHeading(completed, [0.95, 0])).toBeCloseTo(90, 4);
    expect(markerRouteHeading(completed, [1, 0.05])).toBeCloseTo(0, 4);
  });
  it('uses the latest overlapping segment and skips duplicate points', () => {
    const route = [[0, 0], [1, 0], [1, 1], [1, 0], [0, 0], [0, 0]];
    expect(markerRouteHeading(route, [0.5, 0])).toBeCloseTo(270, 4);
    expect(markerRouteHeading([[0, 0], [0, 0]], [0, 0])).toBeNull();
    expect(markerRouteHeading(route, null)).toBeNull();
  });
  it('with a projector, follows the visible line instead of a sub-pixel zig-zag', () => {
    // Heading east overall, with a tiny north-south wiggle in the last points.
    const trail = [[0, 0], [0.001, 0], [0.002, 0], [0.00201, 0.00001], [0.00202, 0], [0.00203, 0.00001]];
    const position = [0.00203, 0.00001];
    const project = (c: [number, number]) => ({ x: c[0] * 100000, y: -c[1] * 100000 });
    expect(markerRouteHeading(trail, position)).not.toBeCloseTo(90, 0);
    expect(Math.abs((markerRouteHeading(trail, position, project) ?? 0) - 90)).toBeLessThan(2);
  });
  it('interpolates along sparse segments instead of snapping to discrete vertices', () => {
    const project = (c: [number, number]) => ({ x: c[0] * 100000, y: -c[1] * 100000 });
    // Corner at [0.001, 0] turning north, with sparse vertices 100 px apart.
    const trail = [[0, 0], [0.001, 0], [0.001, 0.001]];
    const h1 = markerRouteHeading(trail, [0.001, 0.0001], project, 30)!;
    const h2 = markerRouteHeading(trail, [0.001, 0.0002], project, 30)!;
    const h3 = markerRouteHeading(trail, [0.001, 0.0003], project, 30)!;
    // Heading should swing smoothly from east (~90) toward north (0) as the marker clears the corner.
    expect(h1).toBeGreaterThan(h2);
    expect(h2).toBeGreaterThan(h3);
    expect(h3).toBeCloseTo(0, 1);
  });
  it('falls back to the segment under the marker when the trail behind is short on screen', () => {
    const trail = [[0, 0], [0.00001, 0]];
    const project = (c: [number, number]) => ({ x: c[0] * 100000, y: -c[1] * 100000 });
    expect(markerRouteHeading(trail, [0.00001, 0], project, 22)).toBeCloseTo(90, 4);
  });
});
