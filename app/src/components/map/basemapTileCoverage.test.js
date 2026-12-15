import { describe, expect, it } from 'vitest';
// Exercise the installed renderer's tile cover, not a mock tile-count formula.
// These engine internals are used only by this regression test.
import { createMercatorTransform } from '../../../node_modules/maplibre-gl/src/geo/projection/mercator_transform.ts';
import { LngLat } from '../../../node_modules/maplibre-gl/src/geo/lng_lat.ts';
import { coveringTiles, createCalculateTileZoomFunction } from '../../../node_modules/maplibre-gl/src/geo/projection/covering_tiles.ts';
import { applyConsistentBasemapTileLod } from './basemapTileLod';
import { planStudioTileZoom, withStudioForegroundDetail, withStudioTileZoomPlan, STUDIO_TILE_BUDGET } from '../sidebar/export/studioTileDetail';

describe('cinematic imagery tile coverage', () => {
  it.each([75, 85])('bounds tile demand and retains foreground detail at %s degrees', (pitch) => {
    const transform = createMercatorTransform({
      minZoom: 0, maxZoom: 22, minPitch: 0, maxPitch: 85, renderWorldCopies: true,
    });
    transform.resize(1920, 1080);
    transform.setCenter(new LngLat(1.83, 41.58));
    transform.setZoom(15.3);
    transform.setPitch(pitch);
    transform.setBearing(320.84);
    const source = {};
    const map = {
      getSource: (id) => id === 'satellite' ? source : undefined,
      setSourceTileLodParams: (levels, ratio) => {
        source.calculateTileZoom = createCalculateTileZoomFunction(levels, ratio);
      },
    };
    applyConsistentBasemapTileLod(map, 'satellite');
    const cover = (calculateTileZoom) => coveringTiles(transform, {
      tileSize: 256, minzoom: 0, maxzoom: 19, calculateTileZoom,
    });
    const unbounded = cover((zoom) => Math.floor(zoom));
    const bounded = cover(source.calculateTileZoom);
    const studio = cover(withStudioForegroundDetail(source.calculateTileZoom));
    // Detail is concentrated near the camera; the horizon keeps the original
    // budget instead of becoming an unbounded full-resolution tile cover.
    expect(studio.length).toBeGreaterThan(bounded.length);
    expect(studio.length).toBeLessThan(unbounded.length / 2);
    expect(Math.max(...studio.map(tile => tile.canonical.z))).toBeGreaterThan(Math.max(...bounded.map(tile => tile.canonical.z)));
    expect(bounded.length).toBeLessThan(200);
    expect(bounded.length).toBeLessThan(unbounded.length / 3);
    expect(Math.max(...bounded.map((tile) => tile.canonical.z))).toBeGreaterThanOrEqual(15);
  });

  // Studio tile budgets on a steep 4K shot over 3D terrain, where MapLibre
  // varies tile zoom at every pitch. These ceilings catch a tweak that
  // quietly multiplies the imagery an export downloads.
  it.each([
    ['standard', 650],
    ['high', 1100],
  ])('keeps %s Studio detail within %i tiles on a steep 4K terrain shot', (detail, ceiling) => {
    const transform = createMercatorTransform({
      minZoom: 0, maxZoom: 22, minPitch: 0, maxPitch: 85, renderWorldCopies: true,
    });
    transform.resize(1080, 1920);
    transform.setCenter(new LngLat(-16.6, 28.27));
    transform.setZoom(14);
    transform.setPitch(85);
    transform.setBearing(320);
    const terrain = { getMinMaxElevation: () => ({ minElevation: 0, maxElevation: 2500 }) };
    const cover = (calculateTileZoom) => coveringTiles(transform, {
      tileSize: 256, minzoom: 0, maxzoom: 19, calculateTileZoom, terrain,
    }).length;
    const budgeted = createCalculateTileZoomFunction(4, 2);
    const tiles = cover(withStudioForegroundDetail(budgeted, detail));
    expect(tiles).toBeLessThan(ceiling);
    if (detail !== 'standard') {
      expect(tiles).toBeGreaterThan(cover(withStudioForegroundDetail(budgeted, 'standard')));
    }
  });

  // The single-level Studio plan on a cinematic 1080×1920 coastal shot: one imagery
  // level across nearly the whole frame, within the tile budget.
  it('plans one imagery level for a steep vertical terrain shot within the budget', () => {
    const transform = createMercatorTransform({
      minZoom: 0, maxZoom: 22, minPitch: 0, maxPitch: 85, renderWorldCopies: true,
    });
    transform.resize(1080, 1920);
    transform.setCenter(new LngLat(-13.5, 29.19));
    transform.setZoom(12.6);
    transform.setPitch(78);
    transform.setBearing(20);
    const terrain = { getMinMaxElevation: () => ({ minElevation: 0, maxElevation: 600 }) };
    const cover = (calculateTileZoom) => coveringTiles(transform, {
      tileSize: 256, minzoom: 0, maxzoom: 19, calculateTileZoom, terrain,
    });
    const budgeted = createCalculateTileZoomFunction(4, 2);
    const plan = planStudioTileZoom({ base: budgeted, routeZooms: [12.6], maxTilesFor: (calculate) => cover(calculate).length });
    expect(plan).not.toBeNull();
    expect(plan.zoom).toBe(13);
    expect(plan.maxTiles).toBeLessThanOrEqual(STUDIO_TILE_BUDGET);
    const tiles = cover(withStudioTileZoomPlan(budgeted, plan));
    const atPlan = tiles.filter((tile) => tile.canonical.z === plan.zoom).length;
    // Distance-based levels spread this frame over several zooms.
    const levels = new Set(cover(budgeted).map((tile) => tile.canonical.z)).size;
    expect(levels).toBeGreaterThan(2);
    expect(atPlan / tiles.length).toBeGreaterThan(0.9);
  });
});
