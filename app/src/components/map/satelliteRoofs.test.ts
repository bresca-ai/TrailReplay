import { describe, expect, it } from 'vitest';
import { areRoofBatchesReady } from './satelliteRoofs';

describe('satellite roof readiness', () => {
  const batches = [{ x: 1, y: 2, zoom: 15 }, { x: 2, y: 2, zoom: 15 }];

  it('waits while any visible roof tile is still loading', () => {
    expect(areRoofBatchesReady(batches, new Map([['15/1/2', {}]]))).toBe(false);
  });

  it('treats a tile whose imagery failed as resolved so export frames can settle', () => {
    expect(areRoofBatchesReady(batches, new Map<string, unknown>([['15/1/2', {}], ['15/2/2', null]]))).toBe(true);
  });

  it('is ready when there are no buildings in view', () => {
    expect(areRoofBatchesReady([], new Map())).toBe(true);
  });
});
