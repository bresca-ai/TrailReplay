import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapUnavailableScreen } from '../MapUnavailableScreen';
import { useMapInitialization } from './useMapInitialization';

const { MapConstructor, reportBrowserFailure } = vi.hoisted(() => ({
  MapConstructor: vi.fn(function () {
    throw new Error('WebGL2 is required to display this map.');
  }),
  reportBrowserFailure: vi.fn(),
}));
vi.mock('maplibre-gl', () => ({ Map: MapConstructor, addProtocol: vi.fn(), setWorkerUrl: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }));
vi.mock('@/components/map/terrainProtocols', () => ({ registerAspectProtocol: vi.fn(), registerSlopeProtocol: vi.fn() }));
vi.mock('@/utils/browserMonitoring', () => ({ reportBrowserFailure }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useMapInitialization without WebGL2', () => {
  it('reports the map as unavailable instead of throwing', () => {
    const container = document.createElement('div');
    container.appendChild(document.createElement('canvas'));
    const mapRef = { current: null };
    const onMapUnavailable = vi.fn();
    const onSetMapLoaded = vi.fn();

    expect(() => renderHook(() => useMapInitialization({
      mapContainer: { current: container },
      mapRef,
      onSetMapLoaded,
      onMapUnavailable,
    }))).not.toThrow();

    expect(MapConstructor).toHaveBeenCalledTimes(1);
    expect(onMapUnavailable).toHaveBeenCalledTimes(1);
    expect(reportBrowserFailure).toHaveBeenCalledWith('webgl_unavailable');
    expect(mapRef.current).toBeNull();
    expect(container.childElementCount).toBe(0);
  });

  it('explains how to recover', () => {
    render(<MapUnavailableScreen />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: "Your browser can't show the map right now" })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('link', { name: /Check WebGL2/ }).getAttribute('href')).toBe('https://get.webgl.org/webgl2/');
  });
});
