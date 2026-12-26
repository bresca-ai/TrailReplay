import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useComputedJourney } from './useComputedJourney';
import { useAppStore } from '@/store/useAppStore';
import type { GPXTrack } from '@/types';

function track(): GPXTrack {
  return {
    id: 'large-track',
    name: 'Large track',
    activityIcon: 'running',
    points: [
      { lat: 42, lon: 1, elevation: 100, time: null, heartRate: null, cadence: null, power: null, temperature: null, distance: 0, speed: 0 },
      { lat: 42.01, lon: 1.01, elevation: 120, time: null, heartRate: null, cadence: null, power: null, temperature: null, distance: 1_000, speed: 0 },
    ],
    totalDistance: 1_000,
    totalTime: 0,
    movingTime: 0,
    elevationGain: 20,
    elevationLoss: 0,
    maxElevation: 120,
    minElevation: 100,
    maxSpeed: 0,
    avgSpeed: 0,
    avgMovingSpeed: 0,
    bounds: { minLat: 42, maxLat: 42.01, minLon: 1, maxLon: 1.01 },
    color: '#C1652F',
    visible: true,
  };
}

describe('useComputedJourney', () => {
  beforeEach(() => {
    useAppStore.getState().reset();
  });

  it('reuses route geometry when only a segment duration changes', () => {
    useAppStore.getState().addTrack(track());
    const { result } = renderHook(() => useComputedJourney());
    const initialCoordinates = result.current.computedJourney?.coordinates;
    const segmentId = useAppStore.getState().journeySegments[0].id;

    act(() => {
      useAppStore.getState().updateJourneySegmentDuration(segmentId, 30_000);
    });

    expect(result.current.computedJourney?.coordinates).toBe(initialCoordinates);
    expect(result.current.totalDuration).toBe(30_000);
  });
  it.each([['car', '3d-race-car'], ['bike', '3d-road-bike'], ['walk', '3d-hiker'], ['bus', '3d-bus'], ['plane', '3d-plane'], ['train', '3d-train'], ['ferry', '3d-sailboat'], ['ski-lift', '3d-ski-lift'], ['snowboard-lift', '3d-snowboard-lift']] as const)(
    'selects the default %s marker during transport', (mode, icon) => {
      useAppStore.getState().addTransportSegment({ lat: 42, lon: 1 }, { lat: 42.1, lon: 1.1 }, mode);
      useAppStore.getState().setPlayback({ progress: 0.5 });
      const { result } = renderHook(() => useComputedJourney());
      expect(result.current.isInTransport).toBe(true);
      expect(result.current.currentIcon).toBe(icon);
    },
  );

  it('automatically selects the chairlift on an uphill alpine ski track', () => {
    useAppStore.getState().addTrack({ ...track(), activityIcon: '3d-ski' });
    useAppStore.getState().setPlayback({ progress: 0.5 });
    const { result } = renderHook(() => useComputedJourney());
    expect(result.current.currentIcon).toBe('3d-ski-lift');
  });

  it('applies scheduled skier and chairlift marker changes while scrubbing', () => {
    const skiTrack = { ...track(), activityIcon: '3d-ski', points: track().points.map((point, index) => ({ ...point, elevation: 120 - index * 20 })) };
    useAppStore.getState().addTrack(skiTrack);
    useAppStore.getState().addIconChange({ id: 'lift', progress: 0.3, icon: '3d-ski-lift' });
    useAppStore.getState().addIconChange({ id: 'ski', progress: 0.7, icon: '3d-ski' });
    const { result } = renderHook(() => useComputedJourney());
    expect(result.current.currentIcon).toBe('3d-ski');
    act(() => useAppStore.getState().setPlayback({ progress: 0.5 }));
    expect(result.current.currentIcon).toBe('3d-ski-lift');
    act(() => useAppStore.getState().setPlayback({ progress: 0.8 }));
    expect(result.current.currentIcon).toBe('3d-ski');
    act(() => useAppStore.getState().setPlayback({ progress: 0.1 }));
    expect(result.current.currentIcon).toBe('3d-ski');
  });

  it('honours a seven-second transport between one-minute routes in uniform mode', () => {
    const first = track();
    const second = { ...track(), id: 'second', points: track().points.map(point => ({ ...point, lon: point.lon + 0.011 })) };
    useAppStore.setState(state => {
      state.tracks = [first, second];
      state.activeTrackId = first.id;
      state.journeySegments = [
        { id: 'first', type: 'track', trackId: first.id, duration: 60000 },
        { id: 'bus', type: 'transport', mode: 'bus', from: { lat: 42.01, lon: 1.01 }, to: { lat: 42, lon: 1.011 }, duration: 7000, distance: 0 },
        { id: 'second', type: 'track', trackId: second.id, duration: 60000 },
      ];
      state.playback.routeTimingMode = 'uniform';
      state.playback.progress = 63.5 / 127;
    });
    const { result } = renderHook(() => useComputedJourney());
    const overlay = renderHook(() => useComputedJourney());
    expect(overlay.result.current.cameraPathCoordinates).toBe(result.current.cameraPathCoordinates);
    expect(overlay.result.current.completedCoordinates).toBe(result.current.completedCoordinates);
    expect(result.current.currentSegment?.segment.segmentId).toBe('bus');
    expect(result.current.currentSegment?.localProgress).toBeCloseTo(0.5);
    expect(result.current.currentPosition?.segmentType).toBe('transport');
    expect(result.current.currentIcon).toBe('3d-bus');
    expect(result.current.currentPosition?.lat).toBeCloseTo(42.005, 3);
  });

});

describe('the completed line for each frame', () => {
  beforeEach(() => useAppStore.getState().reset());

  it.each(['recorded', 'uniform'] as const)('shares one immutable snapshot across %s consumers through reverse seeks', (routeTimingMode) => {
    useAppStore.getState().addTrack(track());
    useAppStore.getState().setPlayback({ routeTimingMode, progress: 0.75 });
    const { result } = renderHook(() => [useComputedJourney(), useComputedJourney()]);
    const original = result.current[0].completedCoordinates;
    expect(result.current[1].completedCoordinates).toBe(original);
    expect(original[0]).toBe(result.current[0].allCoordinates[0]);
    expect(original.at(-1)).toEqual([1.0075, 42.0075]);
    act(() => useAppStore.getState().setPlayback({ progress: 0.25 }));
    expect(result.current[0].completedCoordinates).toBe(result.current[1].completedCoordinates);
    expect(result.current[0].completedCoordinates.at(-1)).toEqual([1.0025, 42.0025]);
    expect(original.at(-1)).toEqual([1.0075, 42.0075]);
  });

  it('updates the displayed line when timing mode changes at the same progress', () => {
    const route = track();
    const [start, end] = route.points;
    route.points = [start, { ...start, distance: 100, lon: 1.001, lat: 42.001 }, end];
    useAppStore.getState().addTrack(route);
    useAppStore.getState().setPlayback({ routeTimingMode: 'recorded', progress: 0.5 });
    const { result } = renderHook(() => useComputedJourney());
    expect(result.current.completedCoordinates.at(-1)?.[0]).toBeCloseTo(1.001);
    act(() => useAppStore.getState().setPlayback({ routeTimingMode: 'uniform' }));
    expect(result.current.completedCoordinates.at(-1)?.[0]).toBeCloseTo(1.005);
  });
});
