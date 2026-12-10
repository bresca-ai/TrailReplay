import { BASEMAP_PRESENTATIONS } from '@/components/map/mapStyle';
import type { Map as MapLibreMap } from 'maplibre-gl';

// Keep visible basemap tiles at a single uniform zoom level across the frame
// so pitched 3D views never mix multiple satellite imagery zoom levels or pop
// between far and near tiles. MapLibre's tileCountRatio below caps total tile
// count and reduces zoom uniformly at extreme pitch, preventing memory spikes.
export const BASEMAP_MAX_TILE_ZOOM_LEVELS = 1;
// Strict tile-count ceiling at high pitch: if a uniform zoom would exceed 2x
// the flat-view tile count, MapLibre steps down uniformly instead of flooding GPU memory.
export const BASEMAP_TILE_COUNT_RATIO = 2;

/** Apply the same bounded imagery detail policy in preview and tile warmup. */
export function applyConsistentBasemapTileLod(
  map: MapLibreMap,
  mapStyle: string,
): string[] {
  const presentation = BASEMAP_PRESENTATIONS[mapStyle] ?? BASEMAP_PRESENTATIONS.satellite;
  const appliedSourceIds: string[] = [];

  for (const sourceId of [presentation.sourceId, presentation.fallbackSourceId]) {
    if (!map.getSource(sourceId)) continue;
    try {
      map.setSourceTileLodParams(
        sourceId === 'sentinel-winter' ? 1 : BASEMAP_MAX_TILE_ZOOM_LEVELS,
        sourceId === 'sentinel-winter' ? 3 : BASEMAP_TILE_COUNT_RATIO,
        sourceId,
      );
      appliedSourceIds.push(sourceId);
    } catch {
      // Custom sources may not support MapLibre's tile LOD controls.
    }
  }

  return appliedSourceIds;
}
