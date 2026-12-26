import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { usePlaybackMediaPopups } from './usePlaybackMediaPopups';

const initial = useAppStore.getState();
afterEach(() => {
  cleanup();
  useAppStore.setState(initial, true);
});

it('ignores ticks without media and starts watching at the current position when a photo is added', () => {
  initial.setPlayback({ isPlaying: true });
  const { result } = renderHook(usePlaybackMediaPopups);
  const empty = result.current;
  const tick = (progress: number) => act(() => initial.setPlayback({ progress, isPlaying: true }));
  tick(0.1);
  tick(0.4);
  expect(result.current).toBe(empty);

  act(() => useAppStore.setState(state => {
    state.animationPhase = 'playing';
    state.pictures = [0.2, 0.6].map(progress => ({
      id: String(progress), file: null, url: '', isPlaceholder: true, progress, position: progress, displayDuration: 1000,
    }));
  }));
  tick(0.5);
  expect(result.current.activePicture).toBeUndefined();
  tick(0.6);
  expect(result.current.activePicture?.id).toBe('0.6');
  expect(useAppStore.getState().playback.isPlaying).toBe(false);
  act(() => result.current.closeActivePicture());
  expect(useAppStore.getState().playback.isPlaying).toBe(true);
});

it('still triggers a video when it is the only media on a route', () => {
  useAppStore.setState(state => {
    state.animationPhase = 'playing';
    state.playback.isPlaying = true;
    state.videos = [{
      id: 'clip', file: null, url: '', isPlaceholder: true, progress: 0.2, durationSeconds: 1,
    }];
  });
  const { result } = renderHook(usePlaybackMediaPopups);
  act(() => initial.setPlayback({ progress: 0.21 }));
  expect(result.current.activeVideo?.id).toBe('clip');
  expect(useAppStore.getState().playback.isPlaying).toBe(false);
});
