import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseGPX } from '@/utils/gpxParser';
import type { TextAnnotation } from '@/types';
import { useAppStore } from '@/store/useAppStore';
import { usePictureRouteSync } from './usePictureRouteSync';

const initialState = useAppStore.getState();

function unevenTrack() {
  const latitudes = [42, 42.009, 42.018, 42.072, 42.09];
  const points = latitudes.map((lat) => `<trkpt lat="${lat}" lon="2" />`).join('');
  return parseGPX(
    `<?xml version="1.0"?><gpx version="1.1"><trk><name>Uneven</name><trkseg>${points}</trkseg></trk></gpx>`,
    'uneven.gpx',
  );
}

function legacyAnnotation(track: ReturnType<typeof unevenTrack>): TextAnnotation {
  const point = track.points[2];
  return {
    id: 'legacy-note',
    // Recorded pace advances by point count, so the third of five points is
    // halfway through the replay even though it is only 20% of the distance.
    progress: 0.5,
    lat: point.lat,
    lon: point.lon,
    title: 'Two kilometres',
    color: '#f3b133',
    displayDuration: 4_000,
  };
}

describe('usePictureRouteSync route actions', () => {
  beforeEach(() => {
    useAppStore.setState(initialState, true);
  });

  it('migrates a legacy annotation and retimes it for Constant Pace', async () => {
    const track = unevenTrack();
    useAppStore.setState((state) => {
      state.tracks = [track];
      state.activeTrackId = track.id;
      state.journeySegments = [{
        id: 'route-segment',
        type: 'track',
        trackId: track.id,
        duration: 60_000,
      }];
      state.textAnnotations = [legacyAnnotation(track)];
      state.playback.routeTimingMode = 'recorded';
    });

    renderHook(() => usePictureRouteSync());

    await waitFor(() => {
      expect(useAppStore.getState().textAnnotations[0].routeDistance).toBeCloseTo(2_000, -2);
    });

    act(() => useAppStore.getState().setRouteTimingMode('uniform'));

    await waitFor(() => {
      expect(useAppStore.getState().textAnnotations[0].progress).toBeCloseTo(0.2, 2);
    });
  });
});

describe('usePictureRouteSync connectors', () => {
  beforeEach(() => useAppStore.setState(initialState, true));

  it('keeps a card on its own leg when a ferry is added before it', async () => {
    const first = unevenTrack();
    const second = { ...unevenTrack(), id: 'island-b', points: unevenTrack().points.map((point) => ({ ...point, lat: point.lat + 0.3 })) };
    useAppStore.setState((state) => {
      state.tracks = [first, second];
      state.activeTrackId = first.id;
      state.journeySegments = [
        { id: 'leg-a', type: 'track', trackId: first.id, duration: 10_000 },
        { id: 'leg-b', type: 'track', trackId: second.id, duration: 10_000 },
      ];
      state.textAnnotations = [{
        ...legacyAnnotation(second),
        id: 'day-2',
        routeDistance: first.totalDistance + 2_000,
        progress: 0.6,
      }];
      state.playback.routeTimingMode = 'uniform';
    });

    renderHook(() => usePictureRouteSync());
    await waitFor(() => expect(useAppStore.getState().textAnnotations[0].routeSegmentId).toBe('leg-b'));

    const end = first.points.at(-1)!;
    const start = second.points[0];
    act(() => useAppStore.setState((state) => {
      state.journeySegments.splice(1, 0, {
        id: 'ferry', type: 'transport', mode: 'ferry', duration: 5_000, distance: 0,
        from: { lat: end.lat, lon: end.lon }, to: { lat: start.lat, lon: start.lon },
      });
    }));

    await waitFor(() => {
      const [card] = useAppStore.getState().textAnnotations;
      // 10 s leg + 5 s ferry, then 2 of the 9 km of the second leg.
      expect(card.progress * 25).toBeGreaterThan(15);
      expect(card.routeSegmentId).toBe('leg-b');
      expect(card.routeSegmentDistance).toBeCloseTo(2_000, -1);
    });
  });
});

describe('media timing', () => {
  beforeEach(() => useAppStore.setState(initialState, true));

  it('migrates manually placed photos and videos and keeps them on the route when pace changes', async () => {
    const track = unevenTrack();
    const point = track.points[2];
    useAppStore.setState((state) => {
      state.tracks = [track];
      state.journeySegments = [{ id: 'route-segment', type: 'track', trackId: track.id, duration: 60_000 }];
      state.pictures = [{ id: 'photo', file: null, url: '', isPlaceholder: false, lat: point.lat, lon: point.lon, progress: 0.5, position: 0.5, displayDuration: 3000, placementSource: 'manual' }];
      state.videos = [{ id: 'video', file: null, url: '', isPlaceholder: false, lat: point.lat, lon: point.lon, progress: 0.5, placementSource: 'manual' }];
    });
    renderHook(() => usePictureRouteSync());
    await waitFor(() => expect(useAppStore.getState().pictures[0].routeSegmentId).toBe('route-segment'));
    act(() => useAppStore.getState().setRouteTimingMode('uniform'));
    await waitFor(() => {
      expect(useAppStore.getState().pictures[0].progress).toBeCloseTo(0.2, 2);
      expect(useAppStore.getState().videos[0].progress).toBeCloseTo(0.2, 2);
    });
    act(() => useAppStore.getState().setRouteTimingMode('recorded'));
    await waitFor(() => expect(useAppStore.getState().pictures[0].progress).toBeCloseTo(0.5, 2));
  });
});
