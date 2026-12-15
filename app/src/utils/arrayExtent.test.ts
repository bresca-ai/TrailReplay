import { describe, expect, it } from 'vitest';
import { arrayMax, arrayMin } from './arrayExtent';

describe('arrayMin / arrayMax', () => {
  it('match Math.min / Math.max', () => {
    for (const values of [[], [3], [2, -1, 5], [1, NaN, 0]]) {
      expect(arrayMin(values)).toBe(Math.min(...values));
      expect(arrayMax(values)).toBe(Math.max(...values));
    }
  });

  it('handle route-sized arrays that a spread cannot', () => {
    const values = Array.from({ length: 500_000 }, (_, index) => Math.sin(index) * 1000);
    expect(() => Math.min(...values)).toThrow(RangeError);
    expect(arrayMin(values)).toBeCloseTo(-1000, 0);
    expect(arrayMax(values)).toBeCloseTo(1000, 0);
  });
});
