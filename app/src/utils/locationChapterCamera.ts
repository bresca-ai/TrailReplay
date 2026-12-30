import type { ReplayCameraPose } from './replayCameraPlan';
import type { LocationChapterSettings } from '@/types';
import { LOCATION_LEVELS, type LocationLevel } from './locationBoundaries';

export interface LocationChapterCameraCue {
  target: ReplayCameraPose;
  startTime: number;
  duration: number;
}

/** Blend against the unmodified playback pose, never against last frame's blend. */
export function applyLocationChapterCamera<T extends ReplayCameraPose>(pose: T, cue: LocationChapterCameraCue | null, time: number): T {
  if (!cue || time <= cue.startTime || time >= cue.startTime + cue.duration) return pose;
  const age = time - cue.startTime;
  const smooth = (value: number) => { const x = Math.max(0, Math.min(1, value)); return x * x * (3 - 2 * x); };
  // Give each camera move more time than the central hold, especially when
  // travelling from a street-scale view to an entire country.
  const weight = Math.min(smooth(age / (cue.duration * .36)), smooth((cue.duration - age) / (cue.duration * .36)));
  const deltaLng = ((cue.target.center[0] - pose.center[0] + 540) % 360) - 180;
  return { ...pose, center: [pose.center[0] + deltaLng * weight, pose.center[1] + (cue.target.center[1] - pose.center[1]) * weight],
    zoom: pose.zoom + (Math.min(pose.zoom, cue.target.zoom) - pose.zoom) * weight,
    pitch: pose.pitch + (cue.target.pitch - pose.pitch) * weight };
}

export function getIntroLevels(settings?: LocationChapterSettings): LocationLevel[] {
  if (!settings || (settings.level === 'off' && !settings.introWhenPlaybackOff)) return [];
  const selected = settings.introLevels ?? (settings.level === 'off' ? [] : settings.level === 'region' && settings.introCountryFirst ? ['country', 'region'] : [settings.level]);
  return LOCATION_LEVELS.filter(level => selected.includes(level));
}

export function getMinimumStaySeconds(settings: LocationChapterSettings): number {
  const value = settings.minimumStaySeconds;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.min(2, value));
  return settings.level === 'country' || settings.level === 'region' ? .5 : 0;
}

export function getZoomDurationSeconds(settings: LocationChapterSettings): number {
  const value = settings.zoomDurationSeconds;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(4, Math.min(20, value));
  return settings.level === 'country' ? 10 : settings.level === 'region' ? 7 : 5;
}

export const DEFAULT_INTRO_DURATION = 4500;
export const DEFAULT_INTRO_START_ZOOM = 3;
export const INTRO_START_ZOOM_MIN = 1.5;
export const INTRO_START_ZOOM_MAX = 10;
export const INTRO_DURATION_MIN_SECONDS = 1;
export const INTRO_DURATION_MAX_SECONDS = 10;
export const DEFAULT_INTRO_HOLD_FRACTION = 0.25;

/** Hold the zoomed-out establishing shot so viewers see where the track is before flying in. */
export function defaultIntroEasing(time: number): number {
  const t = Math.max(0, Math.min(1, (time - DEFAULT_INTRO_HOLD_FRACTION) / (1 - DEFAULT_INTRO_HOLD_FRACTION)));
  return t * t * (3 - 2 * t);
}

export function getIntroDuration(
  settings?: LocationChapterSettings,
  cameraIntro?: { introEnabled?: boolean; introDurationSeconds?: number },
): number {
  if (settings && getIntroLevels(settings).length > 0) {
    const seconds = settings.introDurationSeconds ?? Math.max(3.5, 3.5 + (getIntroLevels(settings).length - 1) * 2);
    return Math.max(2, Math.min(30, seconds)) * 1000;
  }
  if (cameraIntro?.introEnabled === false) return 0;
  if (typeof cameraIntro?.introDurationSeconds === 'number' && Number.isFinite(cameraIntro.introDurationSeconds)) {
    return Math.max(INTRO_DURATION_MIN_SECONDS, Math.min(INTRO_DURATION_MAX_SECONDS, cameraIntro.introDurationSeconds)) * 1000;
  }
  return DEFAULT_INTRO_DURATION;
}

/** Fraction of the location-chapter intro reserved for holding/tracing borders before the final fly-in. */
export const LOCATION_INTRO_FINAL_FLY_START = 0.4;

export function introStage(progress: number, count: number): { index: number; local: number } {
  if (count < 1) return { index: 0, local: 0 };
  if (progress >= LOCATION_INTRO_FINAL_FLY_START) return { index: count - 1, local: 1 };
  const position = Math.max(0, Math.min(.999999, progress / LOCATION_INTRO_FINAL_FLY_START)) * count;
  return { index: Math.floor(position), local: position % 1 };
}

export const locationChapterIntroProgressRef = { current: 0 };

/** Hold the opening view long enough to read, then pause again for the region. */
export function locationIntroEasing(time: number, countryFirst: boolean): number {
  const smooth = (value: number) => { const x = Math.max(0, Math.min(1, value)); return x * x * (3 - 2 * x); };
  if (!countryFirst) return smooth((time - 0.25) / 0.75);
  if (time < 0.28) return 0;
  if (time < 0.52) return 0.5 * smooth((time - 0.28) / 0.24);
  if (time < 0.68) return 0.5;
  return 0.5 + 0.5 * smooth((time - 0.68) / 0.32);
}

/** Session-local opening pose shared by the live map and video tile warm-up. */
export const locationChapterIntroCameraRef: { current: ReplayCameraPose | undefined } = { current: undefined };
export const locationChapterIntroStagesRef: { current: ReplayCameraPose[] } = { current: [] };
