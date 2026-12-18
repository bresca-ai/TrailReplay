import { BASEMAP_PRESENTATIONS } from '@/components/map/mapStyle';
import { normalizeTileZoomConfig, withCustomTileZoom, type TileZoomCalculator } from '@/components/sidebar/export/studioTileDetail';
import type { TileZoomConfig } from '@/types';
import type { Map as MapLibreMap } from 'maplibre-gl';

// Retain detail near the camera while letting distant imagery become coarser.
// Forcing the center zoom all the way to the horizon bypasses MapLibre's tile
// budget and can request hundreds of tiles during a single cinematic pan.
// A small zoom range limits imagery seams without disabling that budget.
export const BASEMAP_MAX_TILE_ZOOM_LEVELS = 4;
// A pitched route view can otherwise request hundreds of detail tiles per
// second. Let MapLibre use coarser coverage while the camera is moving.
export const BASEMAP_TILE_COUNT_RATIO = 2;
// Keep full close-up Sentinel winter detail near the camera while dropping horizon zooms onto free NASA GIBS tiles.
export const WINTER_BASEMAP_MAX_TILE_ZOOM_LEVELS = 11;
export const WINTER_BASEMAP_TILE_COUNT_RATIO = 2;

/** The bounded tile LOD parameters MapLibre should use for a basemap source. */
export function basemapTileLodParams(
  sourceId: string,
  tileZoomConfig?: TileZoomConfig | null,
): [maxZoomLevelsOnScreen: number, tileCountMaxMinRatio: number] {
  const custom = normalizeTileZoomConfig(tileZoomConfig);
  const [defaultLevels, defaultRatio] = sourceId === 'sentinel-winter'
    ? [WINTER_BASEMAP_MAX_TILE_ZOOM_LEVELS, WINTER_BASEMAP_TILE_COUNT_RATIO]
    : [BASEMAP_MAX_TILE_ZOOM_LEVELS, BASEMAP_TILE_COUNT_RATIO];
  const levels = custom?.maxZoomLevels ?? defaultLevels;
  return [levels, defaultRatio];
}

/** Apply the same bounded imagery detail policy in preview and tile warmup. */
export function applyConsistentBasemapTileLod(
  map: MapLibreMap,
  mapStyle: string,
  tileZoomConfig?: TileZoomConfig | null,
): string[] {
  const presentation = BASEMAP_PRESENTATIONS[mapStyle] ?? BASEMAP_PRESENTATIONS.satellite;
  const appliedSourceIds: string[] = [];
  const custom = normalizeTileZoomConfig(tileZoomConfig);

  for (const sourceId of [presentation.sourceId, presentation.fallbackSourceId]) {
    const source = map.getSource(sourceId) as { calculateTileZoom?: TileZoomCalculator } | undefined;
    if (!source) continue;
    try {
      map.setSourceTileLodParams(...basemapTileLodParams(sourceId, custom), sourceId);
      if (custom && sourceId === presentation.sourceId && source.calculateTileZoom) {
        source.calculateTileZoom = withCustomTileZoom(source.calculateTileZoom, custom);
      }
      appliedSourceIds.push(sourceId);
    } catch {
      // Custom sources may not support MapLibre's tile LOD controls.
    }
  }

  return appliedSourceIds;
}
