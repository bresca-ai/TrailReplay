import { describe, expect, it, vi } from 'vitest';
import { applyStudioMapPresentation } from './studioMapPresentation';
import {
  isFastReplayFlyover,
  STUDIO_DETAIL_FADE_END_RATIO,
  STUDIO_DETAIL_FULL_RATIO,
  planStudioTileZoom,
  withCustomTileZoom,
  withStudioForegroundDetail,
  withStudioTileZoomPlan,
  type TileZoomCalculator,
} from './studioTileDetail';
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

  it('adds one level everywhere for High, horizon included', () => {
    const high = withStudioForegroundDetail(() => 10, 'high');
    expect(high(15, 0, 100, 100, 45)).toBe(11);
    expect(high(15, 1000, 100, 100, 45)).toBe(11);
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

  describe('one imagery level for the whole export', () => {
    // Budgeted zoom falls one level per 100 units of distance: 13 at the camera.
    const base: TileZoomCalculator = (_zoom, distance2d) => 13.5 - distance2d / 100;

    it('draws every tile from the planned level down to fromZoom at that level, the far band as before', () => {
      const zoom = withStudioTileZoomPlan(base, { zoom: 13, fromZoom: 11 });
      expect(zoom(12, 0, 0, 1, 45)).toBe(13);
      expect(zoom(12, 200, 0, 1, 45)).toBe(13);
      expect(zoom(12, 300, 0, 1, 45)).toBe(10.5);
    });

    it('plans the native level for the route zoom and widens it until the budget is reached', () => {
      // Tiles grow 4x per extra raised level.
      const maxTilesFor = (calculate: TileZoomCalculator) => {
        const raised = [0, 100, 200, 300].filter((distance) => calculate(12, distance, 0, 1, 45) === 13).length;
        return 100 * 4 ** raised;
      };
      expect(planStudioTileZoom({ base, routeZooms: [12.4, 12.6, 12.7], maxTilesFor, budget: 7000 }))
        .toEqual({ zoom: 13, fromZoom: 11, maxTiles: 6400 });
      expect(planStudioTileZoom({ base, routeZooms: [12.4, 12.6, 12.7], maxTilesFor, budget: 2000 }))
        .toEqual({ zoom: 13, fromZoom: 12, maxTiles: 1600 });
    });

    it('raises the level for High detail and gives up when nothing fits', () => {
      const calls: number[] = [];
      const plan = planStudioTileZoom({
        base, routeZooms: [12.6], detail: 'high', budget: 10,
        maxTilesFor: (calculate) => { calls.push(calculate(12, 0, 0, 1, 45)); return 100; },
      });
      expect(calls[0]).toBe(14);
      expect(plan).toBeNull();
      expect(planStudioTileZoom({ base, routeZooms: [], maxTilesFor: () => 0 })).toBeNull();
    });

    it('steps down one zoom level when preferHorizonUniformity is enabled to avoid close colour seams', () => {
      // Simulate tiles growing 4x per zoom level above 11: native z13 cannot
      // cover to z10 within budget 2000, whereas z12 covers z9..z12 in 800 tiles.
      const maxTilesFor = (calculate: TileZoomCalculator) => {
        const atTarget = calculate(12, 0, 0, 1, 45);
        const atHorizon = calculate(12, 300, 0, 1, 45);
        const uniformToHorizon = atHorizon === atTarget;
        if (atTarget >= 13) return uniformToHorizon ? 6000 : 1200;
        return uniformToHorizon ? 800 : 300;
      };
      expect(
        planStudioTileZoom({
          base,
          routeZooms: [12.5],
          maxTilesFor,
          budget: 2000,
          maxRaisedLevels: 3,
          preferHorizonUniformity: true,
        }),
      ).toEqual({ zoom: 12, fromZoom: 9, maxTiles: 800 });
    });

    it('detects fast flyover replays (>= 2 km/s) so both website and cloud exports skip the closest zoom level', () => {
      expect(isFastReplayFlyover(10_000, 30_000)).toBe(false); // 10 km in 30s = 0.33 km/s
      expect(isFastReplayFlyover(45_000, 30_000)).toBe(false); // 45 km in 30s = 1.5 km/s
      expect(isFastReplayFlyover(60_000, 30_000)).toBe(true);  // 60 km in 30s = 2.0 km/s
      expect(isFastReplayFlyover(558_000, 60_000)).toBe(true); // 558 km in 60s = 9.3 km/s
      expect(isFastReplayFlyover(100_000, 0)).toBe(false);
    });

    it('installs the plan on the basemap source and reports it', () => {
      const { map, source, original } = createMap();
      const reported: unknown[] = [];
      const restore = applyStudioMapPresentation(map, {
        highDetail: true, mapStyle: 'esri-clarity',
        planTileZoom: (budgeted) => { expect(budgeted).toBe(original); return { zoom: 12, fromZoom: 9, maxTiles: 50 }; },
        onTileZoomPlan: (plan) => reported.push(plan),
      });
      expect(reported).toEqual([{ zoom: 12, fromZoom: 9, maxTiles: 50 }]);
      expect((source.calculateTileZoom as TileZoomCalculator)(15, 0, 0, 1, 45)).toBe(12);
      restore();
      expect(source.calculateTileZoom).toBe(original);
    });

    it('never picks a High plan that only raises tiles behind the marker', () => {
      // Suppose z14 at fromZoom=14 (behind marker only) would fit in 300 tiles,
      // while z14 covering the marker (fromZoom<=13) exceeds the 600-tile budget,
      // and z13 covering the marker and ahead fits in 400 tiles.
      const plan = planStudioTileZoom({
        base,
        routeZooms: [12.5],
        detail: 'high',
        budget: 600,
        maxTilesFor: (calculate) => {
          const atMarker = calculate(12, 0, 0, 1, 45);
          const behindMarker = calculate(14, 0, 0, 1, 45);
          if (atMarker === 14) return 1200;
          if (behindMarker === 14) return 300;
          return 400;
        },
      });
      // Must step down to z13 rather than accepting z14 with fromZoom=14.
      expect(plan?.zoom).toBe(13);
    });

    it('steps down one zoom level in High mode when native+1 can only cover 1 level ahead', () => {
      // Simulate a steep pitched shot where z14 with fromZoom=12 (2 levels ahead)
      // exceeds budget 600, z14 with fromZoom=13 (1 level ahead, popping right in
      // front of the marker) fits in 450, and z13 with fromZoom=11 (2 levels ahead)
      // fits in 380. High mode should pick z13 covering 2 levels ahead instead of
      // popping z14 tiles right in front of the marker.
      const plan = planStudioTileZoom({
        base,
        routeZooms: [12.5],
        detail: 'high',
        budget: 600,
        maxRaisedLevels: 4,
        maxTilesFor: (calculate) => {
          const atMarker = calculate(12, 0, 0, 1, 45);
          const midAhead = calculate(12, 100, 0, 1, 45);
          if (atMarker === 14) return midAhead === 14 ? 950 : 450;
          return 380;
        },
      });
      expect(plan).toEqual({ zoom: 13, fromZoom: 9, maxTiles: 380 });
    });

    it('respects custom min/max zoom, locked zoom, and maxTilesPerZoom', () => {
      const clamped = withCustomTileZoom(base, { minZoom: 11, maxZoom: 13 });
      expect(clamped(12, 0, 0, 1, 45)).toBe(13);
      expect(clamped(12, 500, 0, 1, 45)).toBe(11);

      const locked = planStudioTileZoom({
        base,
        routeZooms: [12.5],
        maxTilesFor: () => 42,
        tileZoomConfig: { minZoom: 12, maxZoom: 12 },
      });
      expect(locked).toEqual({ zoom: 12, fromZoom: 0, maxTiles: 42 });

      const capped = planStudioTileZoom({
        base,
        routeZooms: [12.5],
        maxTilesFor: () => 200,
        maxTilesPerZoomFor: (calc) => (calc(12, 0, 0, 1, 45) >= 13 ? 120 : 40),
        tileZoomConfig: { maxTilesPerZoom: 64 },
      });
      expect(capped?.zoom).toBe(12);
    });
  });
});
