import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import {
  useTrailPlaybackCamera,
  shouldUseDotForPlaybackMarker,
  bindAerialHeadroom,
  resolvePlaybackMarkerColor,
  shouldRenderPlaybackAdornment,
  updatePlaybackMarkerElement,
} from './useTrailPlaybackCamera';

it('preserves the opening camera move when the sidebar resizes the map', () => {
  let height = 700;
  let moving = true;
  let padding = { top: 0, bottom: 0, left: 0, right: 0 };
  const callbacks: Record<string, () => void> = {};
  const map = {
    getPadding: () => padding,
    getCanvas: () => ({ clientHeight: height }),
    isMoving: () => moving,
    setPadding: vi.fn((next) => { padding = next; }),
    on: vi.fn((type, callback) => { callbacks[type] = callback; }),
    once: vi.fn((type, callback) => { callbacks[type] = callback; }),
    off: vi.fn(),
  };
  const unbind = bindAerialHeadroom(map as unknown as import('maplibre-gl').Map);
  expect(map.setPadding).toHaveBeenCalledTimes(1);
  callbacks.resize(); // A width-only resize must not stop the fly-in.
  expect(map.setPadding).toHaveBeenCalledTimes(1);
  height = 600;
  callbacks.resize();
  callbacks.resize();
  expect(map.setPadding).toHaveBeenCalledTimes(1);
  expect(map.once).toHaveBeenCalledTimes(1);
  moving = false;
  callbacks.moveend();
  expect(map.setPadding).toHaveBeenLastCalledWith({ top: 96, bottom: 0, left: 0, right: 0 });
  unbind();
});

describe('playback marker presentation', () => {
  it('preserves the icon, pulse, and label nodes during unchanged playback updates', () => {
    const element = document.createElement('div');
    const html = '<span class="pulse">runner</span>';
    const label = { color: '#123456', fontFamily: 'Inter', text: 'Race' };
    updatePlaybackMarkerElement(element, html, label);
    const iconNode = element.firstChild;
    const labelNode = element.lastChild;
    updatePlaybackMarkerElement(element, html, { ...label });
    expect(element.firstChild).toBe(iconNode);
    expect(element.lastChild).toBe(labelNode);
    updatePlaybackMarkerElement(element, html, { ...label, text: 'Second leg' });
    expect(element.querySelector('.tr-marker-label')?.textContent).toBe('Second leg');
  });
  it('uses each journey track color while the marker color remains linked to the active track', () => {
    expect(resolvePlaybackMarkerColor('#C1652F', '#c1652f', '#3B82F6')).toBe('#3B82F6');
    expect(resolvePlaybackMarkerColor('#111111', '#C1652F', '#3B82F6')).toBe('#111111');
  });

  it('keeps the label in the marker element and treats imported names as text', () => {
    const element = document.createElement('div');
    updatePlaybackMarkerElement(
      element,
      '<span data-testid="marker-center"></span>',
      { color: '#3B82F6', fontFamily: "'Inter', sans-serif", text: '<img src=x onerror=alert(1)>' },
    );

    expect(element.querySelector('[data-testid="marker-center"]')).not.toBeNull();
    expect(element.querySelector('.tr-marker-label')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect((element.querySelector('.tr-marker-label') as HTMLElement).style.fontFamily).toContain('Inter');
    expect(element.querySelector('.tr-marker-label img')).toBeNull();
  });

  it('never renders the moving marker or label over an active track annotation', () => {
    expect(shouldRenderPlaybackAdornment({
      activeTextAnnotationId: 'annotation-1',
      animationPhase: 'playing',
      playbackProgress: 0.5,
      showMarker: true,
      showTrackLabels: true,
    })).toBe(false);

    expect(shouldRenderPlaybackAdornment({
      activeTextAnnotationId: null,
      animationPhase: 'playing',
      playbackProgress: 0.5,
      showMarker: true,
      showTrackLabels: true,
    })).toBe(true);
  });

  it('hides the moving playback marker during preloading and intro and shows it once playing starts', () => {
    const options = {
      activeTextAnnotationId: null,
      playbackProgress: 0,
      showMarker: true,
      showTrackLabels: false,
    };

    expect(shouldRenderPlaybackAdornment({ ...options, animationPhase: 'preloading' })).toBe(false);
    expect(shouldRenderPlaybackAdornment({ ...options, animationPhase: 'intro' })).toBe(false);
    expect(shouldRenderPlaybackAdornment({ ...options, animationPhase: 'playing' })).toBe(true);
  });
});


describe('camera transition handoff', () => {
  it('starts at the live camera pose and retains its smoothing state on arrival', () => {
    let pose = { center: [2, 41] as [number, number], zoom: 14, pitch: 25, bearing: 30 };
    const map = {
      getCenter: () => ({ lng: pose.center[0], lat: pose.center[1] }),
      getZoom: () => pose.zoom, getPitch: () => pose.pitch, getBearing: () => pose.bearing,
      getMinZoom: () => 0, getMaxZoom: () => 22,
      getSource: () => undefined, queryTerrainElevation: () => null,
      getCenterClampedToGround: () => true, setCenterClampedToGround: vi.fn(),
      jumpTo: (next: typeof pose) => { pose = { ...pose, ...next }; },
    };
    const transition = { segmentIndex: 1, startCoordIndex: 1, endCoordIndex: 2, transportMode: 'camera', progressStartRatio: 0.4, progressEndRatio: 0.6, cameraTransitionZoom: 8, cameraTransitionPitch: 35 };
    const props = {
      activeTrack: null, activeTextAnnotationId: null, allCoordinates: [[1, 41], [2, 41], [5, 42], [6, 42]],
      cameraCoordinates: [[1, 41], [2, 41], [5, 42], [6, 42]], animationPhase: 'playing', cameraMode: 'follow', cameraStability: 0.5,
      currentTimeMs: 4000, completedCoordinates: [], computedJourney: null, currentIcon: '', currentPosition: { lat: 41, lon: 2, elevation: 0 },
      recordedElevationEnabled: true, currentSegment: { segment: transition, localProgress: 0 }, currentTrackColor: null, currentTrackName: null,
      elevationData: [], followBehindZoomLevel: 1, isInTransport: true, isMapLoaded: true,
      mapRef: { current: map }, markerRef: { current: null }, playbackProgress: 0.4,
      segmentTimings: [{ ...transition, type: 'transport' }], setCameraPosition: vi.fn(), totalDurationMs: 10000,
      smoothBearingRef: { current: 30 }, targetBearingRef: { current: 30 }, isExporting: false, isPlaying: true,
      trailStyle: { colorMode: 'fixed', colorZones: [], currentIcon: '', markerColor: '#000', markerSize: 1, markerType: 'icon', overlayFont: 'inter', showCircle: false, showMarker: false, showTrackLabels: false, trailColor: '#000' },
    } as unknown as Parameters<typeof useTrailPlaybackCamera>[0];
    const { rerender } = renderHook((input) => useTrailPlaybackCamera(input), { initialProps: props });
    expect(pose).toEqual({ center: [2, 41], zoom: 14, pitch: 25, bearing: 30 });
    rerender({ ...props, currentTimeMs: 5000, playbackProgress: 0.5, currentSegment: { segment: transition, localProgress: 0.5 } });
    // halfway the flight is at the zoom and tilt set for this transition
    expect(pose.zoom).toBeCloseTo(8, 2);
    expect(pose.pitch).toBeCloseTo(35, 0);
    rerender({ ...props, currentTimeMs: 6000, playbackProgress: 0.6, currentPosition: { lat: 42, lon: 5, elevation: 0 }, currentSegment: { segment: transition, localProgress: 1 } });
    const arrival = { ...pose, center: [...pose.center] };
    expect(arrival.center).toEqual([5, 42]);
    rerender({ ...props, currentTimeMs: 6010, playbackProgress: 0.601, currentPosition: { lat: 42, lon: 5.001, elevation: 0 }, currentSegment: { segment: { segmentIndex: 2, startCoordIndex: 3, endCoordIndex: 3 }, localProgress: 0.001 }, isInTransport: false });
    expect(Math.abs(pose.zoom - arrival.zoom)).toBeLessThan(0.1);
    expect(Math.abs(pose.center[0] - arrival.center[0])).toBeLessThan(0.1);
    expect(Math.abs(pose.pitch - arrival.pitch)).toBeLessThan(0.1);
  });
});
it('uses one camera update per frame and returns to the same follow camera after a region reveal', () => {
  function makeMap() {
    let pose = { center: [2, 41] as [number, number], zoom: 14, pitch: 30, bearing: 0 };
    const jumpTo = vi.fn((next: typeof pose) => { pose = { ...pose, ...next }; });
    return { getCenter: () => ({ lng: pose.center[0], lat: pose.center[1] }), getZoom: () => pose.zoom, getPitch: () => pose.pitch,
      getBearing: () => pose.bearing, getSource: () => undefined, queryTerrainElevation: () => null,
      getCenterClampedToGround: () => true, setCenterClampedToGround: vi.fn(), on: vi.fn(), off: vi.fn(), jumpTo, readPose: () => pose };
  }
  const map = makeMap(), control = makeMap();
  const cue = { current: null as null | { target: { center: [number, number]; zoom: number; pitch: number; bearing: number }; startTime: number; duration: number } };
  const common = { activeTrack: null, activeTextAnnotationId: null, allCoordinates: [[2, 41], [2.1, 41.1]], cameraCoordinates: [[2, 41], [2.1, 41.1]],
    animationPhase: 'playing', cameraMode: 'follow-behind', cameraStability: 0.5, currentTimeMs: 0, completedCoordinates: [], computedJourney: null,
    currentIcon: '', currentPosition: { lat: 41, lon: 2, elevation: 0 }, currentSegment: null, currentTrackColor: null, currentTrackName: null,
    elevationData: [], followBehindZoomLevel: 1, isInTransport: false, isMapLoaded: true, markerRef: { current: null }, playbackProgress: 0,
    segmentTimings: [], setCameraPosition: vi.fn(), totalDurationMs: 10000, isExporting: false, isPlaying: true,
    trailStyle: { colorMode: 'fixed', colorZones: [], currentIcon: '', markerColor: '#000', markerSize: 1, markerType: 'dot', overlayFont: 'inter', showCircle: false, showMarker: false, showTrackLabels: false, trailColor: '#000' } };
  type Props = Parameters<typeof useTrailPlaybackCamera>[0];
  const input = (time: number, target: ReturnType<typeof makeMap>, cameraCue: typeof cue | undefined) => ({ ...common, currentTimeMs: time, playbackProgress: time / 10000,
    currentPosition: { lat: 41 + time / 1000000, lon: 2 + time / 1000000, elevation: 0 }, mapRef: { current: target }, locationChapterCameraCue: cameraCue,
    smoothBearingRef: { current: 0 }, targetBearingRef: { current: 0 } } as unknown as Props);
  const refs = { smoothBearingRef: { current: 0 }, targetBearingRef: { current: 0 } };
  const controlRefs = { smoothBearingRef: { current: 0 }, targetBearingRef: { current: 0 } };
  const p = (time: number) => ({ ...input(time, map, cue), ...refs });
  const q = (time: number) => ({ ...input(time, control, undefined), ...controlRefs });
  const a = renderHook((value) => useTrailPlaybackCamera(value), { initialProps: p(0) });
  const b = renderHook((value) => useTrailPlaybackCamera(value), { initialProps: q(0) });
  cue.current = { target: { center: [2.05, 41.05], zoom: 6, pitch: 0, bearing: 0 }, startTime: 100, duration: 4000 };
  let previousZoom = map.readPose().zoom;
  for (let time = 100; time <= 4100; time += 100) {
    const before = map.jumpTo.mock.calls.length;
    a.rerender(p(time)); b.rerender(q(time));
    expect(map.jumpTo.mock.calls.length - before).toBe(1);
    expect(Math.abs(map.readPose().zoom - previousZoom)).toBeLessThan(1.2);
    previousZoom = map.readPose().zoom;
  }
  cue.current = null;
  a.rerender(p(4200)); b.rerender(q(4200));
  expect(map.readPose().zoom).toBeCloseTo(control.readPose().zoom, 6);
  expect(map.readPose().pitch).toBeCloseTo(control.readPose().pitch, 6);
  cue.current = { target: { center: [2.05, 41.05], zoom: 6, pitch: 0, bearing: 0 }, startTime: 4200, duration: 4000 };
  a.rerender(p(4300)); a.rerender(p(5500));
  const beforeSwitch = { ...map.readPose(), center: [...map.readPose().center] };
  cue.current = { target: { center: [2.09, 41.09], zoom: 8, pitch: 0, bearing: 0 }, startTime: 5501, duration: 4000 };
  a.rerender(p(5501));
  expect(map.readPose().zoom).toBeCloseTo(beforeSwitch.zoom, 6);
  expect(map.readPose().center[0]).toBeCloseTo(beforeSwitch.center[0], 6);
});
it('starts the intro at the selected place before flying to the route', () => {
  const jumpTo = vi.fn(), flyTo = vi.fn(), easeTo = vi.fn(), once = vi.fn();
  const map = { getCenter: () => ({ lng: 2, lat: 41 }), getZoom: () => 12, getPitch: () => 0, getBearing: () => 0,
    getSource: () => undefined, on: vi.fn(), off: vi.fn(), stop: vi.fn(), jumpTo, flyTo, easeTo, once };
  const introStartOverride = { center: [2, 41] as [number, number], zoom: 6, pitch: 0, bearing: 0 };
  const props = { activeTrack: null, activeTextAnnotationId: null, allCoordinates: [[2, 41], [3, 42]], cameraCoordinates: [[2, 41], [3, 42]],
    introStartOverride, animationPhase: 'intro', cameraMode: 'follow', cameraStability: 0.5, currentTimeMs: 0,
    completedCoordinates: [], computedJourney: null, currentIcon: '', currentPosition: null, currentSegment: null,
    currentTrackColor: null, currentTrackName: null, elevationData: [], followBehindZoomLevel: 33, isInTransport: false,
    isMapLoaded: true, mapRef: { current: map }, markerRef: { current: null }, playbackProgress: 0, segmentTimings: [],
    setCameraPosition: vi.fn(), totalDurationMs: 60000, smoothBearingRef: { current: 0 }, targetBearingRef: { current: 0 },
    isExporting: false, isPlaying: true, trailStyle: { colorMode: 'fixed', colorZones: [], currentIcon: '', markerColor: '#000', markerSize: 1,
      markerType: 'dot', overlayFont: 'inter', showCircle: false, showMarker: false, showTrackLabels: false, trailColor: '#000' },
  } as unknown as Parameters<typeof useTrailPlaybackCamera>[0];
  const { rerender } = renderHook((input) => useTrailPlaybackCamera(input), { initialProps: props });
  expect(jumpTo).toHaveBeenCalledWith(introStartOverride);
  expect(flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [2, 41], zoom: 14 }));
  const introRegionOverride = { center: [2.5, 41.5] as [number, number], zoom: 8, pitch: 0, bearing: 0 };
  rerender({ ...props, introRegionOverride, locationChapters: { level: 'region', introCountryFirst: true, introDurationSeconds: 10 } as NonNullable<typeof props.locationChapters> });
  expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ ...introRegionOverride, duration: 4000 }));
  expect(once).toHaveBeenCalledWith('moveend', expect.any(Function));
  once.mock.calls[0][1]();
  expect(flyTo).toHaveBeenLastCalledWith(expect.objectContaining({ center: [2, 41], duration: 6000 }));
});


it.each([false, true])('keeps automatic cinematic terrain height stable during export=%s', (isExporting) => {
  const setCenterClampedToGround = vi.fn();
  const map = { getCenterClampedToGround: () => true, setCenterClampedToGround, on: vi.fn(), off: vi.fn(),
    getPadding: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), setPadding: vi.fn(),
    getCanvas: () => ({ clientHeight: 720 }) };
  const props = { mapRef: { current: map }, markerRef: { current: null }, isMapLoaded: true,
    cameraMode: 'aerial-follow', animationPhase: 'playing', isPlaying: !isExporting, isExporting,
    currentPosition: null, cameraCoordinates: [], allCoordinates: [], elevationData: [],
    cameraStability: 0.5, totalDurationMs: 60000, recordedElevationEnabled: false,
  } as unknown as Parameters<typeof useTrailPlaybackCamera>[0];
  // With a normal ground-following route (not the recorded-elevation mode),
  // automatic cinematic flight must still own its target elevation.
  const { unmount } = renderHook(() => useTrailPlaybackCamera(props));
  expect(setCenterClampedToGround).toHaveBeenCalledWith(false);
  unmount();
  expect(setCenterClampedToGround).toHaveBeenLastCalledWith(true);
});

it('uses the default transport model while preserving route dots', () => {
  expect(shouldUseDotForPlaybackMarker('dot', false, '3d-runner')).toBe(true);
  expect(shouldUseDotForPlaybackMarker('dot', true, '3d-plane')).toBe(false);
  expect(shouldUseDotForPlaybackMarker('dot', true, '3d-train')).toBe(false);
  expect(shouldUseDotForPlaybackMarker('dot', true, '3d-sailboat')).toBe(false);
  expect(shouldUseDotForPlaybackMarker('dot', true, '3d-bus')).toBe(false);
  expect(shouldUseDotForPlaybackMarker('dot', true, '🚗')).toBe(true);
});

// A photo hold stops the replay clock but re-renders the app on every frame
// (the popup's own clock), so this effect runs again and again at the same
// `currentTimeMs`. Those re-runs used to advance the zoom/pitch/bearing
// smoothing a full frame each, carrying the camera to its target behind the
// photo, after which playback eased it back: the map pumped at every photo.
it.each(['follow-behind', 'aerial-follow'])('does not move the %s camera while the replay clock stands still', (cameraMode) => {
  function makeMap() {
    // Start well away from the automatic framing, as after the fly-in or a seek.
    let pose = { center: [2, 41] as [number, number], zoom: 10, pitch: 20, bearing: 90 };
    const jumpTo = vi.fn((next: typeof pose) => { pose = { ...pose, ...next }; });
    return { getCenter: () => ({ lng: pose.center[0], lat: pose.center[1] }), getZoom: () => pose.zoom, getPitch: () => pose.pitch,
      getBearing: () => pose.bearing, getSource: () => undefined, queryTerrainElevation: () => null, getTerrain: () => null,
      getCenterClampedToGround: () => true, setCenterClampedToGround: vi.fn(), on: vi.fn(), off: vi.fn(), once: vi.fn(),
      getPadding: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), setPadding: vi.fn(), isMoving: () => false,
      getCanvas: () => ({ clientHeight: 720, clientWidth: 1280 }), jumpTo, readPose: () => ({ ...pose, center: [...pose.center] }) };
  }
  const coordinates = Array.from({ length: 50 }, (_, index) => [2 + index * 0.001, 41 + Math.sin(index / 5) * 0.0005]);
  const props = (map: ReturnType<typeof makeMap>, refs: object, time: number) => ({
    activeTrack: null, activeTextAnnotationId: null, allCoordinates: coordinates, cameraCoordinates: coordinates,
    animationPhase: 'playing', cameraMode, cameraStability: 0.5, currentTimeMs: time, completedCoordinates: [], computedJourney: null,
    currentIcon: '', currentPosition: { lat: 41, lon: 2 + time / 1_000_000, elevation: 0 }, currentSegment: null,
    currentTrackColor: null, currentTrackName: null, elevationData: coordinates.map(() => ({ elevation: 5 })),
    followBehindZoomLevel: 1, isInTransport: false, isMapLoaded: true, markerRef: { current: null }, mapRef: { current: map },
    playbackProgress: time / 60_000, segmentTimings: [], setCameraPosition: vi.fn(), totalDurationMs: 60_000,
    isExporting: true, isPlaying: true, recordedElevationEnabled: false,
    // A fresh object on every render, exactly as TrailMap passes it.
    trailStyle: { colorMode: 'fixed', colorZones: [], currentIcon: '', markerColor: '#000', markerSize: 1, markerType: 'dot',
      overlayFont: 'inter', showCircle: false, showMarker: false, showTrackLabels: false, trailColor: '#000' },
    ...refs,
  } as unknown as Parameters<typeof useTrailPlaybackCamera>[0]);
  const held = makeMap(), control = makeMap();
  const heldRefs = { smoothBearingRef: { current: 90 }, targetBearingRef: { current: 90 } };
  const controlRefs = { smoothBearingRef: { current: 90 }, targetBearingRef: { current: 90 } };
  const a = renderHook((value) => useTrailPlaybackCamera(value), { initialProps: props(held, heldRefs, 1000) });
  const b = renderHook((value) => useTrailPlaybackCamera(value), { initialProps: props(control, controlRefs, 1000) });
  a.rerender(props(held, heldRefs, 1033)); b.rerender(props(control, controlRefs, 1033));
  const atHold = held.readPose();

  // A three-second photo hold at 30fps: ninety renders, no time passes.
  for (let frame = 0; frame < 90; frame++) a.rerender(props(held, heldRefs, 1033));
  expect(held.readPose().zoom).toBeCloseTo(atHold.zoom, 9);
  expect(held.readPose().pitch).toBeCloseTo(atHold.pitch, 9);
  expect(held.readPose().bearing).toBeCloseTo(atHold.bearing, 9);
  expect(held.readPose().center[0]).toBeCloseTo(atHold.center[0], 9);

  // And playback resumes exactly as if the hold had never re-rendered anything.
  a.rerender(props(held, heldRefs, 1066)); b.rerender(props(control, controlRefs, 1066));
  expect(held.readPose().zoom).toBeCloseTo(control.readPose().zoom, 9);
  expect(held.readPose().pitch).toBeCloseTo(control.readPose().pitch, 9);
  expect(held.readPose().bearing).toBeCloseTo(control.readPose().bearing, 9);
});

it('lands aerial-follow camera transitions on the aerialTerrainPlan bearing, pitch, and zoom offset', () => {
  let pose: { center: [number, number]; zoom: number; pitch: number; bearing: number; elevation?: number } = { center: [2, 41], zoom: 13.5, pitch: 55, bearing: 10 };
  const jumpTo = vi.fn((next: typeof pose) => { pose = { ...pose, ...next }; });
  const map = {
    getCenter: () => ({ lng: pose.center[0], lat: pose.center[1] }),
    getZoom: () => pose.zoom,
    getPitch: () => pose.pitch,
    getBearing: () => pose.bearing,
    getMinZoom: () => 0,
    getMaxZoom: () => 20,
    getContainer: () => ({ clientWidth: 1080, clientHeight: 1920 }),
    getSource: () => undefined,
    queryTerrainElevation: (pos: [number, number]) => (pos[0] > 2.02 ? 450 : 1200),
    getTerrain: () => ({ exaggeration: 1.35 }),
    getCenterClampedToGround: () => true,
    setCenterClampedToGround: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    once: vi.fn(),
    getPadding: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    setPadding: vi.fn(),
    isMoving: () => false,
    getCanvas: () => ({ clientHeight: 1920, clientWidth: 1080 }),
    jumpTo,
  };
  const coordinates = Array.from({ length: 60 }, (_, index) => [2 + index * 0.002, 41 + index * 0.001]);
  const terrainPlan = [10, 145, 145];
  const props = {
    activeTrack: null,
    activeTextAnnotationId: null,
    allCoordinates: coordinates,
    cameraCoordinates: coordinates,
    aerialTerrainPlan: terrainPlan,
    animationPhase: 'playing',
    cameraMode: 'aerial-follow',
    cameraStability: 0.5,
    cinematicZoomOffset: -1,
    cinematicPitchOffset: 0,
    currentTimeMs: 10_000,
    completedCoordinates: [],
    computedJourney: null,
    currentIcon: '',
    currentPosition: { lat: coordinates[30][1], lon: coordinates[30][0], elevation: 0 },
    currentSegment: {
      segment: {
        segmentIndex: 1,
        type: 'transport',
        transportMode: 'camera',
        startCoordIndex: 10,
        endCoordIndex: 30,
        progressStartRatio: 0.2,
        progressEndRatio: 0.5,
      },
      localProgress: 1,
    },
    currentTrackColor: null,
    currentTrackName: null,
    elevationData: coordinates.map(() => ({ elevation: 500 })),
    followBehindZoomLevel: 33,
    isInTransport: true,
    isMapLoaded: true,
    markerRef: { current: null },
    mapRef: { current: map },
    playbackProgress: 0.5,
    segmentTimings: [],
    setCameraPosition: vi.fn(),
    totalDurationMs: 60_000,
    smoothBearingRef: { current: 10 },
    targetBearingRef: { current: 10 },
    isExporting: true,
    isPlaying: true,
    recordedElevationEnabled: false,
    trailStyle: {
      colorMode: 'fixed', colorZones: [], currentIcon: '', markerColor: '#000', markerSize: 1,
      markerType: 'dot', overlayFont: 'inter', showCircle: false, showMarker: false, showTrackLabels: false, trailColor: '#000',
    },
  } as unknown as Parameters<typeof useTrailPlaybackCamera>[0];

  renderHook(() => useTrailPlaybackCamera(props));
  expect(jumpTo).toHaveBeenCalled();
  expect(pose.bearing).toBeCloseTo(145, 1);
  expect(Number.isFinite(pose.pitch)).toBe(true);
  expect(pose.elevation).toBeCloseTo(450, 1);
});
