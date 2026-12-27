import { describe, expect, it } from 'vitest';
import { parseGPX } from '@/utils/gpxParser';
import { buildComputedJourney } from '@/utils/journeyUtils';
import {
  applyLocalCinematicShots,
  deriveCinematicKeyframeProgress,
  prepareCinematicKeyframeTrack,
} from '@/utils/cinematicCameraPlan';
import { resolveRecipe } from './resolveRecipe';
import type { Recipe, RecipeCameraShot } from './types';

/** A straight 10 km leg due north. */
function north(name: string, startLat: number) {
  const points = Array.from({ length: 101 }, (_, index) => (
    `<trkpt lat="${(startLat + index * 100 / 111_320).toFixed(6)}" lon="2.0"><ele>1000</ele></trkpt>`
  )).join('');
  return parseGPX(`<?xml version="1.0"?><gpx version="1.1"><trk><name>${name}</name><trkseg>${points}</trkseg></trk></gpx>`, `${name}.gpx`);
}

function resolve(cameraShots: RecipeCameraShot[], extra: Partial<Recipe> = {}, tracks = [north('day-1', 42)]) {
  return resolveRecipe({ cameraShots, ...extra }, tracks, tracks.map((track) => `${track.name}.gpx`));
}

/** The pose the replay shows at a shot's own moment, through the app's own path. */
function poseAtShot(shot: RecipeCameraShot) {
  const resolved = resolve([shot], { routeTimingMode: 'uniform' });
  const journey = buildComputedJourney(resolved.journeySegments, resolved.tracks)!;
  const [keyframe] = resolved.cinematicCameraKeyframes;
  const progress = deriveCinematicKeyframeProgress(keyframe.anchor, journey.segmentTimings, journey.coordinates, 'uniform')!;
  const coordinates = journey.coordinates.map((point) => [point.lon, point.lat]);
  return applyLocalCinematicShots({
    keyframes: prepareCinematicKeyframeTrack([{ keyframe, progress }], coordinates),
    coordinates,
    progress,
    routeHeadingDeg: 0,
    totalDurationMs: 60_000,
    basePose: { center: [2, 42.045], bearing: 20, pitch: 40, zoom: 12.3 },
  });
}

describe('recipe camera shots', () => {
  it.each([
    ['behind', 0], ['left', 90], ['ahead', 180], ['right', 270],
  ] as const)('looks %s of a northbound route towards %d degrees', (view, bearing) => {
    const pose = poseAtShot({ km: 5, view, pitch: 70 });
    expect(Math.abs(((pose.bearing - bearing + 540) % 360) - 180)).toBeLessThan(0.5);
    expect(pose.pitch).toBe(70);
    // No zoom was authored, so the automatic distance stays.
    expect(pose.zoom).toBe(12.3);
  });

  it('keeps an authored compass bearing and zoom', () => {
    const pose = poseAtShot({ km: 5, bearing: 310, zoom: 13.5 });
    expect(pose.bearing).toBeCloseTo(310);
    expect(pose.zoom).toBe(13.5);
  });

  it('anchors a shot to its own leg and reports when it plays', () => {
    const resolved = resolve(
      [{ km: 5, track: 'day-2', title: 'Ridge', holdDuration: 4000 }],
      { totalDuration: 60_000, routeTimingMode: 'uniform' },
      // Day 2 starts where day 1 ended, 10 km further north.
      [north('day-1', 42), north('day-2', 42 + 10_000 / 111_320)],
    );
    const [keyframe] = resolved.cinematicCameraKeyframes;
    expect(keyframe.anchor.routeSegmentId).toBe(resolved.journeySegments[1].id);
    expect(keyframe.anchor.routeSegmentDistance).toBeCloseTo(5000);
    expect(keyframe).toMatchObject({ scope: 'local', holdDurationMs: 4000 });
    expect(resolved.report.cameraShots[0]).toMatchObject({ title: 'Ridge', trackName: 'day-2' });
    expect(resolved.report.cameraShots[0].atSeconds).toBeCloseTo(45, 0);
    expect(resolved.report.warnings).toEqual([]);
  });

  it('warns when the chosen camera ignores shots', () => {
    expect(resolve([{ km: 5 }], { cameraSettings: { mode: 'follow-behind' } }).report.warnings[0])
      .toContain('cameraShots only play');
    expect(resolve([{ km: 5 }], { cameraSettings: { mode: 'aerial-follow' } }).report.warnings).toEqual([]);
  });

  it('leaves out a shot on an alternative route that does not play', () => {
    const resolved = resolve([{ km: 5, track: 1 }], { mode: 'alternatives' }, [north('short', 42), north('long', 43)]);
    expect(resolved.cinematicCameraKeyframes).toEqual([]);
    expect(resolved.report.warnings.join()).toContain('the shot is left out');
  });

  it.each([
    [{ km: 5, view: 'above' }, 'unknown view'],
    [{ km: 5, view: 'left', bearing: 90 }, 'not both'],
    [{ km: 5, pitch: 90 }, '"pitch" must be'],
    [{ km: 5, zoom: '13' }, '"zoom" must be'],
    [{ km: 5, holdDuration: -1 }, '"holdDuration" must be'],
    [{ km: 50 }, 'off this route'],
  ])('rejects %j', (shot, message) => {
    expect(() => resolve([shot as unknown as RecipeCameraShot])).toThrow(message);
  });
});
