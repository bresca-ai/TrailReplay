import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Map } from 'maplibre-gl';
import { createDefaultSettings } from '@/store/defaults';
import { setBuildingFrameController } from '@/components/map/buildingFrameReadiness';
import { DEFAULT_MAP_SKY } from '@/components/map/mapSky';
import { useBaseMapPresentation } from './useBaseMapPresentation';

describe('terrain presentation', () => {
  it('keeps roof textures when only the filter or an unrelated winter date changes', () => {
    const addLayer = vi.fn(), removeLayer = vi.fn(), setFilter = vi.fn();
    const map = {
      getLayer: (id: string) => id === 'satellite-building-roofs' && addLayer.mock.calls.length ? {} : null,
      getSource: () => null, setTerrain: vi.fn(), addLayer, removeLayer,
    } as unknown as Map;
    const mapRef = { current: map };
    const settings = { ...createDefaultSettings(), mapStyle: 'satellite' as const, show3DBuildings: true, paint3DBuildings: true };
    setBuildingFrameController(map, { prepare: vi.fn(), isReady: () => true, setFilter });
    const { rerender, unmount } = renderHook(({ value }) => useBaseMapPresentation({
      currentTrackColor: null, isMapLoaded: true, mapRef, settings: value, trailStyle: value.trailStyle,
    }), { initialProps: { value: settings } });
    rerender({ value: { ...settings, mapFilter: 'noir', winterImageryDate: '2026-03-08' } });
    expect(setFilter).toHaveBeenLastCalledWith('noir');
    expect(addLayer).toHaveBeenCalledTimes(1);
    expect(removeLayer).not.toHaveBeenCalled();
    unmount();
    expect(removeLayer).toHaveBeenCalledWith('satellite-building-roofs');
  });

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

  it('uses the shared sky with subtle far-horizon haze for enhanced relief', () => {
    const setSky = vi.fn();
    const map = { getLayer: () => null, getSource: () => null, setTerrain: vi.fn(), setSky } as unknown as Map;
    const settings = { ...createDefaultSettings(), show3DTerrain: true, enhancedTerrain: true };
    renderHook(() => useBaseMapPresentation({ currentTrackColor: null, isMapLoaded: true, mapRef: { current: map }, settings, trailStyle: settings.trailStyle }));
    expect(setSky).toHaveBeenLastCalledWith(DEFAULT_MAP_SKY);
    expect(DEFAULT_MAP_SKY['fog-ground-blend']).toBe(0.72);
  });

  it('uses free NASA GIBS low-res winter tiles at distant zooms and fades in high-res Sentinel at close range', () => {
    const addSource = vi.fn(), addLayer = vi.fn();
    const map = { getLayer: () => null, getSource: (id: string) => id === 'terrain-dem' ? {} : null, setTerrain: vi.fn(), addSource, addLayer } as unknown as Map;
    const settings = { ...createDefaultSettings(), mapStyle: 'sentinel-winter' as const, winterImageryDate: '2026-04-14' };
    renderHook(() => useBaseMapPresentation({ currentTrackColor: null, isMapLoaded: true, mapRef: { current: map }, settings, trailStyle: settings.trailStyle }));
    expect(addSource).toHaveBeenCalledWith('sentinel-winter', expect.objectContaining({ minzoom: 12, maxzoom: 14 }));
    expect(addSource).toHaveBeenCalledWith('fallback-sentinel-winter', expect.objectContaining({
      minzoom: 0,
      maxzoom: 9,
      tiles: ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/2026-04-14/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg'],
    }));
    expect(addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'fallback-sentinel-winter', minzoom: 0 }), 'buildings-3d');
    expect(addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'sentinel-winter', minzoom: 12, paint: expect.objectContaining({ 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0, 12.5, 1] }) }), 'buildings-3d');
  });

  it('shows the full track clearly during intro and fades it to ghost opacity when playback begins', () => {
    const setPaintProperty = vi.fn();
    const map = {
      getLayer: (id: string) => id === 'trail-line' ? {} : null,
      getSource: () => null,
      setTerrain: vi.fn(),
      setPaintProperty,
    } as unknown as Map;
    const settings = createDefaultSettings();
    const trailStyle = { ...settings.trailStyle, ghostTrailOpacity: 0.3 };
    const { rerender } = renderHook(
      ({ phase }: { phase: 'intro' | 'playing' }) => useBaseMapPresentation({
        animationPhase: phase,
        currentTrackColor: null,
        isMapLoaded: true,
        mapRef: { current: map },
        settings,
        trailStyle,
      }),
      { initialProps: { phase: 'intro' as 'intro' | 'playing' } },
    );
    expect(setPaintProperty).toHaveBeenCalledWith('trail-line', 'line-opacity', 0.85);
    rerender({ phase: 'playing' });
    expect(setPaintProperty).toHaveBeenCalledWith('trail-line', 'line-opacity', 0.3);
  });

});
