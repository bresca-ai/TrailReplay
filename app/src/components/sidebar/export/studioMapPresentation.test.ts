import { describe, expect, it, vi } from 'vitest';
import { applyStudioMapPresentation } from './studioMapPresentation';
import { STUDIO_DETAIL_FADE_END_RATIO, STUDIO_DETAIL_FULL_RATIO, withStudioForegroundDetail, type TileZoomCalculator } from './studioTileDetail';
import { WINTER_BASEMAP_MAX_TILE_ZOOM_LEVELS, WINTER_BASEMAP_TILE_COUNT_RATIO } from '@/components/map/basemapTileLod';

function createMap() {
  const paint = new Map([['background:raster-fade-duration', 250]]);
  const original = () => 10;
  const source = { calculateTileZoom: original };
  const canvas = { clientWidth: 1000, clientHeight: 800, width: 1000, height: 800 };
  const map = {
    getSource: vi.fn((id: string) => id === 'esri-clarity' ? source : undefined),
    setSourceTileLodParams: vi.fn(() => { source.calculateTileZoom = original; }),
    getCanvas: () => canvas,
    getPixelRatio: () => 1,
    setPixelRatio: vi.fn((ratio: number) => { canvas.width = 1000 * ratio; canvas.height = 800 * ratio; }),
    getStyle: () => ({ layers: [{ id: 'background', type: 'raster' }, { id: 'route', type: 'line' }] }),
    getPaintProperty: vi.fn((id: string, property: string) => paint.get(`${id}:${property}`)),
    setPaintProperty: vi.fn((id: string, property: string, value: number) => { paint.set(`${id}:${property}`, value); }),
  };
  return { map: map as unknown as Parameters<typeof applyStudioMapPresentation>[0], source, original, calls: map };
}

describe('studio map presentation', () => {
  it('improves foreground detail and export canvas resolution, then restores the map', () => {
    const { map, source, original, calls } = createMap();
    const restore = applyStudioMapPresentation(map, { highDetail: true, mapStyle: 'esri-clarity', resolution: { width: 1080, height: 1920 } });
    expect(source.calculateTileZoom).not.toBe(original);
    expect(calls.setPixelRatio).toHaveBeenCalledWith(1920 / 800);
    expect(calls.setPaintProperty).toHaveBeenCalledWith('background', 'raster-fade-duration', 0);
    restore();
    expect(source.calculateTileZoom).toBe(original);
    expect(calls.setPixelRatio).toHaveBeenLastCalledWith(1);
    expect(calls.setPaintProperty).toHaveBeenLastCalledWith('background', 'raster-fade-duration', 250);
  });

  it('does not change tile detail or resolution for ordinary exports', () => {
    const { map, source, original, calls } = createMap();
    applyStudioMapPresentation(map, { mapStyle: 'esri-clarity' });
    expect(source.calculateTileZoom).toBe(original);
    expect(calls.setPixelRatio).not.toHaveBeenCalled();
    expect(calls.setSourceTileLodParams).not.toHaveBeenCalled();
  });

  it('renders Standard exports at the requested size without changing tile detail or fades', () => {
    const { map, source, original, calls } = createMap();
    const restore = applyStudioMapPresentation(map, { highDetail: false, disableRasterFade: false, mapStyle: 'esri-clarity', resolution: { width: 1080, height: 1920 } });
    expect(calls.setPixelRatio).toHaveBeenCalledWith(1920 / 800);
    expect(source.calculateTileZoom).toBe(original);
    expect(calls.setPaintProperty).not.toHaveBeenCalled();
    restore();
    expect(calls.setPixelRatio).toHaveBeenLastCalledWith(1);
  });

  it('adds detail near the camera target but not to distant horizon tiles', () => {
    const zoom = withStudioForegroundDetail(() => 10);
    expect(zoom(15, 0, 100, 100, 45)).toBe(11);
    expect(zoom(15, 1000, 100, 100, 45)).toBe(10);
  });

  it('keeps the full boost through the midground and fades it out by 2.5x the target distance', () => {
    const zoom = withStudioForegroundDetail(() => 10);
    // Distances are camera-to-tile over camera-to-target (100).
    expect(zoom(15, 0, STUDIO_DETAIL_FULL_RATIO * 100, 100, 45)).toBe(11);
    expect(zoom(15, 0, 210, 100, 45)).toBeCloseTo(10.5);
    expect(zoom(15, 0, STUDIO_DETAIL_FADE_END_RATIO * 100, 100, 45)).toBe(10);
    expect(zoom(15, 0, 300, 100, 45)).toBe(10);
    // A zero target distance must not boost the whole frame.
    expect(zoom(15, 0, 100, 0, 45)).toBe(10);
  });

  it('adds one level everywhere for High and never drops below the target zoom for Maximum', () => {
    const high = withStudioForegroundDetail(() => 10, 'high');
    expect(high(15, 1000, 100, 100, 45)).toBe(11);
    const maximum = withStudioForegroundDetail(() => 10, 'maximum');
    expect(maximum(15, 1000, 100, 100, 45)).toBe(15);
    const nearCamera = withStudioForegroundDetail(() => 15, 'maximum');
    expect(nearCamera(15, 0, 100, 100, 45)).toBe(16);
  });

  it('passes the chosen detail to the basemap source and keeps each source budget', () => {
    const { map, source } = createMap();
    applyStudioMapPresentation(map, { highDetail: true, tileDetail: 'high', mapStyle: 'esri-clarity' });
    expect((source.calculateTileZoom as TileZoomCalculator)(15, 1000, 100, 100, 45)).toBe(11);

    const winter = createMap();
    (winter.calls.getSource as ReturnType<typeof vi.fn>).mockImplementation((id: string) => id === 'sentinel-winter' ? winter.source : undefined);
    applyStudioMapPresentation(winter.map, { highDetail: true, mapStyle: 'sentinel-winter' });
    expect(winter.calls.setSourceTileLodParams).toHaveBeenCalledWith(WINTER_BASEMAP_MAX_TILE_ZOOM_LEVELS, WINTER_BASEMAP_TILE_COUNT_RATIO, 'sentinel-winter');
  });
});
