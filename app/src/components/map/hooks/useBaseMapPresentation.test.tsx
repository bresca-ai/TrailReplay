import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Map } from 'maplibre-gl';
import { createDefaultSettings } from '@/store/defaults';
import { useBaseMapPresentation } from './useBaseMapPresentation';

describe('terrain presentation', () => {
  it('updates exaggeration and restores it after recorded elevation or terrain is disabled', () => {
    const setTerrain = vi.fn();
    const map = { getLayer: () => null, getSource: (id: string) => id === 'terrain-dem' ? {} : null, setTerrain } as unknown as Map;
    const settings = createDefaultSettings();
    const { rerender } = renderHook(({ value }) => useBaseMapPresentation({
      currentTrackColor: null, isMapLoaded: true, mapRef: { current: map }, settings: value, trailStyle: value.trailStyle,
    }), { initialProps: { value: settings } });
    expect(setTerrain).toHaveBeenLastCalledWith({ source: 'terrain-dem', exaggeration: 1 });
    rerender({ value: { ...settings, terrainExaggeration: 2.4 } });
    expect(setTerrain).toHaveBeenLastCalledWith({ source: 'terrain-dem', exaggeration: 2.4 });
    rerender({ value: { ...settings, terrainExaggeration: 2.4, recordedElevationPrototype: true } });
    expect(setTerrain).toHaveBeenLastCalledWith({ source: 'terrain-dem', exaggeration: 1 });
    rerender({ value: { ...settings, terrainExaggeration: 2.4, show3DTerrain: false } });
    expect(setTerrain).toHaveBeenLastCalledWith(null);
    rerender({ value: { ...settings, terrainExaggeration: 2.4 } });
    expect(setTerrain).toHaveBeenLastCalledWith({ source: 'terrain-dem', exaggeration: 2.4 });
  });
  it('only shows enhanced relief when both terrain and the optional setting are enabled', () => {
    const visibility = vi.fn();
    const map = { getLayer: (id: string) => id === 'terrain-relief' ? {} : null, getSource: (id: string) => id === 'terrain-dem' ? {} : null, setTerrain: vi.fn(), setLayoutProperty: visibility } as unknown as Map;
    const settings = createDefaultSettings();
    const { rerender } = renderHook(({ value }) => useBaseMapPresentation({ currentTrackColor: null, isMapLoaded: true, mapRef: { current: map }, settings: value, trailStyle: value.trailStyle }), { initialProps: { value: settings } });
    expect(visibility).toHaveBeenLastCalledWith('terrain-relief', 'visibility', 'none');
    rerender({ value: { ...settings, enhancedTerrain: true } });
    expect(visibility).toHaveBeenLastCalledWith('terrain-relief', 'visibility', 'visible');
    rerender({ value: { ...settings, enhancedTerrain: true, show3DTerrain: false } });
    expect(visibility).toHaveBeenLastCalledWith('terrain-relief', 'visibility', 'none');
  });

});
