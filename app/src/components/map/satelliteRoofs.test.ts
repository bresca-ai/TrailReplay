import { describe, expect, it } from 'vitest';
import { areRoofBatchesReady, groundDistanceMeters, roofRadiiMeters } from './satelliteRoofs';

describe('satellite roof readiness', () => {
  const near = [{ x: 1, y: 2, zoom: 15, near: true }, { x: 2, y: 2, zoom: 15, near: true }];

  it('waits while a roof near the camera is still loading', () => {
    expect(areRoofBatchesReady(near, new Map([['15/1/2', {}]]))).toBe(false);
  });

  it('treats a tile whose imagery failed as resolved so export frames can settle', () => {
    expect(areRoofBatchesReady(near, new Map<string, unknown>([['15/1/2', {}], ['15/2/2', null]]))).toBe(true);
  });

  it('does not hold a frame for distant roofs', () => {
    const batches = [...near, { x: 9, y: 9, zoom: 15, near: false }];
    expect(areRoofBatchesReady(batches, new Map([['15/1/2', {}], ['15/2/2', {}]]))).toBe(true);
  });

  it('is ready when there are no buildings in view', () => {
    expect(areRoofBatchesReady([], new Map())).toBe(true);
  });
});

describe('satellite roof radius', () => {
  it('keeps the same screen coverage through the zoom-in', () => {
    const wide = roofRadiiMeters(13, 41.4, 1080);
    const close = roofRadiiMeters(16, 41.4, 1080);
    expect(wide.drawMeters / close.drawMeters).toBeCloseTo(8);
    expect(close.readyMeters).toBeLessThan(close.drawMeters);
    // Export waits only for roofs within roughly 300 m of the camera target at
    // zoom 16 in Barcelona; farther roofs fill in without holding a frame.
    expect(close.readyMeters).toBeGreaterThan(200);
    expect(close.readyMeters).toBeLessThan(400);
  });

  it('measures ground distance in metres', () => {
    expect(groundDistanceMeters([2.17, 41.39], [2.17, 41.38])).toBeCloseTo(1105, -1);
    expect(groundDistanceMeters([2.18, 41.38], [2.17, 41.38])).toBeCloseTo(835, -1);
  });
});
