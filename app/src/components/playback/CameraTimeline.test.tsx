import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraTimeline } from './CameraTimeline';
import { useAppStore } from '@/store/useAppStore';

const seekToProgress = vi.fn();
const addCinematicCameraKeyframe = vi.fn();
const updateCinematicCameraKeyframe = vi.fn();
const removeCinematicCameraKeyframe = vi.fn();
const clearCinematicCameraKeyframes = vi.fn();
const setCameraSettings = vi.fn();

const trackPoints = Array.from({ length: 101 }, (_, i) => ({
  lat: 0,
  lon: i * 0.001,
  elevation: i < 25 ? 150 : i <= 55 ? 150 + ((i - 25) / 30) * 350 : i <= 80 ? 500 - ((i - 55) / 25) * 350 : 150,
  distance: i * 100,
}));

describe('CameraTimeline', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true });
    useAppStore.setState({
      tracks: [
        {
          id: 'track-1',
          name: 'Test Route',
          color: '#C1652F',
          visible: true,
          points: trackPoints,
          totalDistance: 10_000,
          elevationGain: 350,
          elevationLoss: 350,
          minElevation: 150,
          maxElevation: 500,
        } as never,
      ],
      journeySegments: [{ id: 'seg-1', type: 'track', trackId: 'track-1', durationMs: 60_000 } as never],
      playback: {
        ...useAppStore.getState().playback,
        progress: 0.25,
        totalDuration: 60_000,
        isPlaying: false,
      },
      cinematicCameraKeyframes: [
        {
          id: 'kf-1',
          anchor: { routeSegmentId: 'seg-1', routeSegmentDistance: 3000 },
          bearingDeg: 0,
          pitchDeg: 72,
          zoom: 15.5,
          frame: 'route',
          easing: 'smooth',
          scope: 'local',
          holdDurationMs: 2500,
          zoomMode: 'custom',
        },
      ],
      seekToProgress,
      addCinematicCameraKeyframe,
      updateCinematicCameraKeyframe,
      removeCinematicCameraKeyframe,
      clearCinematicCameraKeyframes,
      setCameraSettings,
    });
  });

  it('renders unified line with meaningful custom shot labels, auto planes, and continuous camera curve', () => {
    render(<CameraTimeline />);
    expect(screen.getByLabelText('Camera timeline')).toBeInTheDocument();
    expect(screen.getByText(/Custom \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/Auto \(/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Summit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Shot 1 · 72°/i })).toBeInTheDocument();
  });

  it('toggles automatic planes and supports starting from scratch', () => {
    render(<CameraTimeline />);
    fireEvent.click(screen.getByRole('button', { name: /Start from scratch/i }));
    expect(clearCinematicCameraKeyframes).toHaveBeenCalledOnce();
    expect(setCameraSettings).toHaveBeenCalledWith({ cinematicZoomOffset: 0, cinematicPitchOffset: 0 });
    expect(screen.getByText('Auto (0)')).toBeInTheDocument();
  });

  it('opens inline auto plane inspector on click and promotes it to a custom shot', () => {
    render(<CameraTimeline />);
    fireEvent.click(screen.getByRole('button', { name: 'Summit' }));
    expect(screen.getByRole('region', { name: 'Automatic plane inspector' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Customize this shot/i }));
    expect(addCinematicCameraKeyframe).toHaveBeenCalledOnce();
  });

  it('opens inline custom shot inspector for timing, transition, and delete without duplicating aim sliders', () => {
    render(<CameraTimeline />);
    const shotPill = screen.getByRole('button', { name: /Shot 1 · 72°/i });
    fireEvent.keyDown(shotPill, { key: 'Enter' });
    expect(screen.getByRole('region', { name: 'Custom shot inspector' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Shot tilt')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Shot hold duration'), { target: { value: '4' } });
    expect(updateCinematicCameraKeyframe).toHaveBeenCalledWith('kf-1', { holdDurationMs: 4000 });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(removeCinematicCameraKeyframe).toHaveBeenCalledWith('kf-1');
  });

  it('auto-zooms long runs and disables zooming out past the readable floor', () => {
    useAppStore.setState({
      playback: {
        ...useAppStore.getState().playback,
        totalDuration: 300_000,
      },
    });
    render(<CameraTimeline />);
    const zoomOutBtn = screen.getByRole('button', { name: 'Zoom out timeline' });
    expect(zoomOutBtn).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in timeline' }));
    expect(zoomOutBtn).not.toBeDisabled();
  });
});
