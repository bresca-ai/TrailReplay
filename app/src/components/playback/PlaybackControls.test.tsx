import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { PlaybackControls } from './PlaybackControls';

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const store = useAppStore.getState();
  store.reset();
  store.setSettings({ language: 'en' });
  store.setCameraSettings({ mode: 'overview' });
  store.setPlayback({ totalDuration: 60000, currentTime: 15000, progress: 0.25, speed: 1 });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('names the focusable slider and announces the actual clock at the selected speed', () => {
  render(<PlaybackControls compactMobile />);
  const seek = screen.getByRole('slider', { name: 'Playback position' });
  expect(seek).toHaveAttribute('aria-valuetext', '0:15 / 1:00');
  fireEvent.change(screen.getByRole('combobox', { name: 'Playback speed' }), { target: { value: '2' } });
  expect(useAppStore.getState().playback.speed).toBe(2);
  expect(seek).toHaveAttribute('aria-valuetext', '0:07 / 0:30');
  expect(screen.getByRole('button', { name: '2x' })).toHaveAttribute('aria-pressed', 'true');
});

it('can restart from the mobile controls without resetting the chosen speed', () => {
  render(<PlaybackControls compactMobile />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Playback speed' }), { target: { value: '0.5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
  expect(useAppStore.getState().playback).toMatchObject({ speed: 0.5, progress: 0, currentTime: 0 });
});
