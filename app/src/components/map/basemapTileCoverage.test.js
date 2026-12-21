import { describe, expect, it } from 'vitest';
// Exercise the installed renderer's tile cover, not a mock tile-count formula.
// These engine internals are used only by this regression test.
import { createCameraContext } from '../../../node_modules/maplibre-gl/src/camera/camera_context.ts';
import { projectCamera } from '../../../node_modules/maplibre-gl/src/camera/project_camera.ts';
import { resize, setBearing, setCenter, setPitch, setZoom } from '../../../node_modules/maplibre-gl/src/camera/camera_updates.ts';
import { createCameraViewState } from '../../../node_modules/maplibre-gl/src/store/camera_view_state.ts';
import { LngLat } from '../../../node_modules/maplibre-gl/src/geo/lng_lat.ts';
import { coveringTiles, createCalculateTileZoomFunction } from '../../../node_modules/maplibre-gl/src/geo/projection/covering_tiles.ts';
import { applyConsistentBasemapTileLod } from './basemapTileLod';
import { planStudioTileZoom, withStudioForegroundDetail, withStudioTileZoomPlan, STUDIO_TILE_BUDGET } from '../sidebar/export/studioTileDetail';

function createProjectedMercatorCamera({ width, height, center, zoom, pitch, bearing }) {
  const context = createCameraContext({ projection: 'mercator' });
  let view = createCameraViewState({
    minZoom: 0, maxZoom: 22, minPitch: 0, maxPitch: 85, renderWorldCopies: true,
  });
  view = resize(view, context, width, height);
  view = setCenter(view, context, center);
  view = setZoom(view, context, zoom);
  view = setPitch(view, pitch);
  view = setBearing(view, bearing);
  return { projectedCamera: projectCamera(view, context), worldCoordinateHelper: context.worldCoordinateHelper };
}

describe('cinematic imagery tile coverage', () => {
  it.each([75, 85])('bounds tile demand and retains foreground detail at %s degrees', (pitch) => {
    const { projectedCamera, worldCoordinateHelper } = createProjectedMercatorCamera({
      width: 1920, height: 1080, center: new LngLat(1.83, 41.58), zoom: 15.3, pitch, bearing: 320.84,
    });
    const source = {};
    const map = {
      getSource: (id) => id === 'satellite' ? source : undefined,
      setSourceTileLodParams: (levels, ratio) => {
        source.calculateTileZoom = createCalculateTileZoomFunction(levels, ratio);
      },
    };
    applyConsistentBasemapTileLod(map, 'satellite');
    const cover = (calculateTileZoom) => coveringTiles(projectedCamera, worldCoordinateHelper, {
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
    const { projectedCamera, worldCoordinateHelper } = createProjectedMercatorCamera({
      width: 1080, height: 1920, center: new LngLat(-16.6, 28.27), zoom: 14, pitch: 85, bearing: 320,
    });
    const terrain = { getMinMaxElevation: () => ({ minElevation: 0, maxElevation: 2500 }) };
    const cover = (calculateTileZoom) => coveringTiles(projectedCamera, worldCoordinateHelper, {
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
    const { projectedCamera, worldCoordinateHelper } = createProjectedMercatorCamera({
      width: 1080, height: 1920, center: new LngLat(-13.5, 29.19), zoom: 12.6, pitch: 78, bearing: 20,
    });
    const terrain = { getMinMaxElevation: () => ({ minElevation: 0, maxElevation: 600 }) };
    const cover = (calculateTileZoom) => coveringTiles(projectedCamera, worldCoordinateHelper, {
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
