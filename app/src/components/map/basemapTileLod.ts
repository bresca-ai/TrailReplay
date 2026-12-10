import { BASEMAP_PRESENTATIONS } from '@/components/map/mapStyle';
import type { Map as MapLibreMap } from 'maplibre-gl';

// Retain detail near the camera while letting distant imagery stay within
// 2 adjacent zoom levels. Wider zoom spans (e.g. 4 levels) at low zoom + high
// tilt mix multiple satellite imagery passes and cause visible tile popping as
// the camera flies forward.
export const BASEMAP_MAX_TILE_ZOOM_LEVELS = 2;
// Keep tile LOD bands wider so pitched views don't constantly switch tiles
// between zoom levels right across the middle of the frame.
export const BASEMAP_TILE_COUNT_RATIO = 3;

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
