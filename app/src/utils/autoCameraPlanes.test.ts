import { describe, expect, it } from 'vitest';
import { extractAutoCameraPlanes } from './autoCameraPlanes';

describe('extractAutoCameraPlanes', () => {
  it('extracts start, flat, climb, summit, and finish planes on a mountain route', () => {
    const coordinates = Array.from({ length: 101 }, (_, i) => [i * 0.001, 0]);
    const elevationData = coordinates.map((_, i) => {
      if (i < 25) return { progress: i / 100, elevation: 150 };
      if (i <= 55) return { progress: i / 100, elevation: 150 + ((i - 25) / 30) * 350 };
      if (i <= 80) return { progress: i / 100, elevation: 500 - ((i - 55) / 25) * 350 };
      return { progress: i / 100, elevation: 150 };
    });

    const planes = extractAutoCameraPlanes({ coordinates, elevationData });
    const kinds = planes.map((p) => p.kind);

    expect(kinds[0]).toBe('start');
    expect(kinds[kinds.length - 1]).toBe('finish');
    expect(kinds).toContain('summit');
    expect(kinds).toContain('climb');
    expect(kinds).toContain('flat');
    expect(planes.length).toBeLessThanOrEqual(10);

    // Strictly ordered in progress
    for (let i = 1; i < planes.length; i++) {
      expect(planes[i].progress).toBeGreaterThan(planes[i - 1].progress);
    }
  });

  it('returns empty array for invalid routes', () => {
    expect(extractAutoCameraPlanes({ coordinates: [[0, 0]], elevationData: [] })).toEqual([]);
  });
});
