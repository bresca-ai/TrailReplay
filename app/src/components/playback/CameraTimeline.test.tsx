import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { deriveCinematicKeyframeProgress, prepareCinematicKeyframeTrack } from '@/utils/cinematicCameraPlan';
import { registerAerialTerrainPlan, unregisterAerialTerrainPlan } from '@/utils/aerialTerrainPlan';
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
      journeySegments: [{ id: 'seg-1', type: 'track', trackId: 'track-1', duration: 60_000 } as never],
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

  it('promotes an automatic shot at the displayed time even after a long recording gap', () => {
    const points = trackPoints.map((point, index) => ({
      ...point, time: new Date(index === 0 ? 0 : (400 + index) * 1000),
    }));
    useAppStore.setState(state => {
      state.tracks[0].points = points as never;
      state.playback.routeTimingMode = 'recorded';
    });
    const { result } = renderHook(() => useComputedJourney());
    const journey = result.current.computedJourney!;
    render(<CameraTimeline />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(screen.getByRole('button', { name: /Customize this shot/i }));
    const anchor = addCinematicCameraKeyframe.mock.calls[0][0].anchor;
    expect(deriveCinematicKeyframeProgress(anchor, journey.segmentTimings, journey.coordinates, 'recorded'))
      .toBeCloseTo(seekToProgress.mock.lastCall![0], 6);
  });

  it('uses the same late camera plan as the map and drops it when the plan expires', async () => {
    const { result } = renderHook(() => useComputedJourney());
    const path = result.current.cameraPathCoordinates;
    const plan = Promise.resolve(Object.assign([125, 125], { pitchCaps: [47, 47] }));
    render(<CameraTimeline />);
    const start = () => screen.getByRole('button', { name: 'Start' });
    const original = start().title;
    try {
      await act(async () => { registerAerialTerrainPlan(path, plan); await plan; });
      expect(start().title).toContain('47°');
      fireEvent.click(start());
      fireEvent.click(screen.getByRole('button', { name: /Customize this shot/i }));
      expect(addCinematicCameraKeyframe.mock.calls[0][0].bearingDeg).toBeCloseTo(35);
    } finally {
      act(() => unregisterAerialTerrainPlan(path, plan));
    }
    expect(start().title).toBe(original);
  });

  it('preserves the compass heading when an automatic shot sits on a bend', async () => {
    useAppStore.setState(state => {
      state.tracks[0].points = trackPoints.map((point, index) => ({
        ...point, lat: index < 3 ? 0 : (index - 2) * 0.002,
      })) as never;
    });
    const { result } = renderHook(() => useComputedJourney());
    const path = result.current.cameraPathCoordinates;
    const plan = Promise.resolve([125, 125]);
    registerAerialTerrainPlan(path, plan);
    await plan;
    try {
      render(<CameraTimeline />);
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      fireEvent.click(screen.getByRole('button', { name: /Customize this shot/i }));
      const keyframe = addCinematicCameraKeyframe.mock.calls[0][0];
      const progress = seekToProgress.mock.lastCall![0];
      const [prepared] = prepareCinematicKeyframeTrack([{ keyframe, progress }], path);
      expect(prepared.worldBearingDeg).toBeCloseTo(125);
    } finally {
      act(() => unregisterAerialTerrainPlan(path, plan));
    }
  });

  it('keeps collapsed mobile controls named and hides the reset action until expanded', () => {
    Object.defineProperty(window, 'innerWidth', { value: 320, writable: true });
    render(<CameraTimeline />);
    expect(screen.queryByRole('button', { name: /Start from scratch/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand', expanded: false }));
    expect(screen.getByRole('button', { name: 'Collapse', expanded: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('makes shot duration and position editable without dragging', () => {
    render(<CameraTimeline />);
    const end = screen.getByRole('slider', { name: 'Resize shot end' });
    expect(end).toHaveAttribute('tabindex', '0');
    expect(end).toHaveAttribute('aria-valuenow', '2.5');
    fireEvent.keyDown(end, { key: 'ArrowRight' });
    expect(updateCinematicCameraKeyframe).toHaveBeenLastCalledWith('kf-1', { holdDurationMs: 2750 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Resize shot start' }), { key: 'ArrowRight' });
    expect(updateCinematicCameraKeyframe).toHaveBeenLastCalledWith('kf-1', { holdDurationMs: 2250 });
    fireEvent.keyDown(end, { key: 'Home' });
    expect(updateCinematicCameraKeyframe).toHaveBeenLastCalledWith('kf-1', { holdDurationMs: 0 });
    fireEvent.keyDown(screen.getByRole('button', { name: /Shot 1 · 72°/i }), { key: 'ArrowRight' });
    expect(seekToProgress).toHaveBeenLastCalledWith(0.3 + 1 / 60);
  });

  it('commits the final pointer position even without a move, but never a cancelled drag', () => {
    render(<CameraTimeline />);
    const shot = screen.getByRole('button', { name: /Shot 1 · 72°/i });
    const lane = shot.parentElement!.parentElement!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 64));
    Object.assign(shot, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
    fireEvent.pointerDown(shot, { pointerId: 1, clientX: 300, button: 0 });
    fireEvent.pointerMove(shot, { pointerId: 1, clientX: 400 });
    fireEvent.pointerCancel(shot, { pointerId: 1 });
    fireEvent.pointerUp(shot, { pointerId: 1, clientX: 450 });
    expect(updateCinematicCameraKeyframe).not.toHaveBeenCalled();
    fireEvent.pointerDown(shot, { pointerId: 2, clientX: 300, button: 0 });
    fireEvent.pointerUp(shot, { pointerId: 2, clientX: 500 });
    expect(updateCinematicCameraKeyframe).toHaveBeenCalledWith('kf-1', {
      anchor: { routeSegmentId: 'seg-1', routeSegmentDistance: 5000 },
    });
    expect(seekToProgress).toHaveBeenLastCalledWith(0.5);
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
