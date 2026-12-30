import { describe, expect, it } from 'vitest';
import { applyLocationChapterCamera, defaultIntroEasing, getIntroDuration, getIntroLevels, getZoomDurationSeconds, introStage, locationIntroEasing } from './locationChapterCamera';
import { createDefaultSettings } from '@/store/defaults';

describe('location introduction timing', () => {
  const settings = createDefaultSettings().locationChapters;

  it('uses the default opening duration and keeps separate timing for location chapters', () => {
    expect(getIntroDuration(settings)).toBe(4500);
    expect(getIntroDuration(settings, { introEnabled: false })).toBe(0);
    expect(getIntroDuration(settings, { introEnabled: true, introDurationSeconds: 6 })).toBe(6000);
    expect(getIntroDuration({ ...settings, level: 'country' })).toBe(3500);
    expect(getIntroDuration({ ...settings, level: 'region', introCountryFirst: true })).toBe(5500);
    expect(getIntroDuration({ ...settings, level: 'country', introDurationSeconds: 2.5 })).toBe(2500);
    expect(getIntroDuration({ ...settings, level: 'country', introDurationSeconds: 12 })).toBe(12000);
    expect(defaultIntroEasing(0)).toBe(0);
    expect(defaultIntroEasing(0.24)).toBe(0);
    expect(defaultIntroEasing(0.625)).toBeCloseTo(0.5, 4);
    expect(defaultIntroEasing(1)).toBe(1);
  });

  it('holds the country and region views before moving into the route', () => {
    expect(locationIntroEasing(.2, true)).toBe(0);
    expect(locationIntroEasing(.6, true)).toBe(.5);
    expect(locationIntroEasing(1, true)).toBe(1);
    expect(locationIntroEasing(.2, false)).toBe(0);
  });

  it('keeps legacy settings and orders an explicit selection from broad to local', () => {
    expect(getIntroLevels({ ...settings, level: 'region', introCountryFirst: true })).toEqual(['country', 'region']);
    expect(getIntroLevels({ ...settings, level: 'adm3', introLevels: ['adm3', 'country', 'adm2'] })).toEqual(['country', 'adm2', 'adm3']);
    expect(getIntroLevels({ ...settings, level: 'adm3', introLevels: [] })).toEqual([]);
    expect(getIntroDuration({ ...settings, level: 'adm3', introLevels: [] })).toBe(4500);
    expect(introStage(.05, 3).index).toBe(0);
    expect(introStage(.2, 3).index).toBe(1);
    expect(introStage(.35, 3).index).toBe(2);
    expect(introStage(.5, 3)).toEqual({ index: 2, local: 1 });
  });

  it('supports an opening without travel reveals while preserving older off settings', () => {
    const saved = { ...settings, level: 'off' as const, introLevels: ['country' as const, 'region' as const] };
    expect(getIntroLevels(saved)).toEqual([]);
    expect(getIntroDuration(saved)).toBe(4500);
    expect(getIntroLevels({ ...saved, introWhenPlaybackOff: true })).toEqual(['country', 'region']);
    expect(getIntroDuration({ ...saved, introWhenPlaybackOff: true })).toBe(5500);
  });
});

it('uses slower country camera moves and allows a custom duration', () => {
  const settings = createDefaultSettings().locationChapters;
  expect(getZoomDurationSeconds({ ...settings, level: 'country' })).toBe(10);
  expect(getZoomDurationSeconds({ ...settings, level: 'region' })).toBe(7);
  expect(getZoomDurationSeconds({ ...settings, level: 'adm3' })).toBe(5);
  expect(getZoomDurationSeconds({ ...settings, level: 'country', zoomDurationSeconds: 14 })).toBe(14);
});

it('blends a place overview into the playback pose and returns to it smoothly', () => {
  const pose = { center: [179, 41] as [number, number], zoom: 14, pitch: 50, bearing: 30 };
  const cue = { target: { center: [-179, 42] as [number, number], zoom: 6, pitch: 0, bearing: 0 }, startTime: 1000, duration: 4000 };
  expect(applyLocationChapterCamera(pose, cue, 1000)).toEqual(pose);
  const middle = applyLocationChapterCamera(pose, cue, 3000);
  expect(middle.zoom).toBe(6);
  expect(middle.center[0]).toBe(181);
  expect(middle.pitch).toBe(0);
  expect(applyLocationChapterCamera(pose, cue, 5000)).toEqual(pose);
  expect(applyLocationChapterCamera(pose, null, 3000)).toEqual(pose);
});
