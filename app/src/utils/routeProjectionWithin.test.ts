import { describe, expect, it } from 'vitest';
import type { GPXTrack } from '@/types';
import { projectCoordinateToTrack, projectCoordinateToTrackWithin } from './routeProjection';

function wigglyTrack(count: number): GPXTrack {
  let distance = 0;
  const points = Array.from({ length: count }, (_, index) => {
    const lat = 41.5 + index * 0.0004 + Math.sin(index / 40) * 0.01;
    const lon = 1.8 + Math.cos(index / 25) * 0.02 + index * 0.0001;
    return { lat, lon, elevation: 0, time: null, distance: 0 };
  });
  points.forEach((point, index) => {
    if (index > 0) {
      const previous = points[index - 1];
      distance += Math.hypot((point.lat - previous.lat) * 111_320, (point.lon - previous.lon) * 83_000);
    }
    point.distance = distance;
  });
  return { id: 't', name: 't', points, totalDistance: distance } as unknown as GPXTrack;
}

describe('projectCoordinateToTrackWithin', () => {
  const track = wigglyTrack(3000);

  it('gives exactly the full scan result for places within the radius', () => {
    let compared = 0;
    for (let i = 0; i < 400; i += 1) {
      const base = track.points[(i * 37) % track.points.length];
      const lat = base.lat + Math.sin(i) * 0.012;
      const lon = base.lon + Math.cos(i * 1.7) * 0.016;
      const full = projectCoordinateToTrack(track, lat, lon, 0)!;
      const within = projectCoordinateToTrackWithin(track, lat, lon, 1_500);
      if (full.distanceMeters <= 1_500) {
        expect(within).toEqual(full);
        compared += 1;
      } else {
        expect(within).toBeNull();
      }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it('returns null for a place far from the route', () => {
    expect(projectCoordinateToTrackWithin(track, 45, 5, 1_500)).toBeNull();
  });
});
