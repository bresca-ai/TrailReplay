import type { Map as MapLibreMap } from 'maplibre-gl';
import type { TileZoomConfig } from '@/types';
import { BASEMAP_PRESENTATIONS } from '@/components/map/mapStyle';
import { basemapTileLodParams } from '@/components/map/basemapTileLod';

import {
  withCustomTileZoom,
  withStudioForegroundDetail,
  withStudioTileZoomPlan,
  type StudioTileDetail,
  type StudioTileZoomPlan,
  type TileZoomCalculator,
} from './studioTileDetail';
import { setExportCanvasResolution } from './exportCanvasResolution';

/** Applies reversible, export-only raster quality settings. */
export function applyStudioMapPresentation(
  map: MapLibreMap,
  options: {
    highDetail?: boolean;
    tileDetail?: StudioTileDetail;
    tileZoomConfig?: TileZoomConfig | null;
    disableRasterFade?: boolean;
    mapStyle?: string;
    resolution?: { width: number; height: number };
    /**
     * Plan one imagery level for the whole export from the source's budgeted
     * calculator (see `planStudioTileZoom`). Runs synchronously once the
     * export canvas has its final size. Without a plan, Studio keeps its
     * distance-based foreground detail.
     */
    planTileZoom?: (budgeted: TileZoomCalculator) => StudioTileZoomPlan | null;
    onTileZoomPlan?: (plan: StudioTileZoomPlan | null) => void;
  } = {},
): () => void {
  const restores: Array<() => void> = [];
  const layers = map.getStyle()?.layers ?? [];

  // Apply native pixel dimensions for both Standard and Studio.
  if (options.resolution) restores.push(setExportCanvasResolution(map, options.resolution));
  if (options.highDetail) {
    const sourceId = BASEMAP_PRESENTATIONS[options.mapStyle ?? '']?.sourceId;
    const source = sourceId ? map.getSource(sourceId) as { calculateTileZoom?: TileZoomCalculator } | undefined : undefined;
    if (source && sourceId) {
      try {
        const original = source.calculateTileZoom;
        // The public setter installs this source's own budget and schedules a
        // source update. Wrap its calculator before that update runs.
        map.setSourceTileLodParams(...basemapTileLodParams(sourceId, options.tileZoomConfig), sourceId);
        const budgeted = source.calculateTileZoom;
        if (budgeted) {
          let plan: StudioTileZoomPlan | null = null;
          try { plan = options.planTileZoom?.(budgeted) ?? null; } catch { plan = null; }
          options.onTileZoomPlan?.(plan);
          const planned = plan
            ? withStudioTileZoomPlan(budgeted, plan)
            : withStudioForegroundDetail(budgeted, options.tileDetail);
          source.calculateTileZoom = withCustomTileZoom(planned, options.tileZoomConfig);
        }
        restores.push(() => {
          if (map.getSource(sourceId) !== source) return;
          try {
            // Only the setter marks sources dirty for MapLibre; its scheduled
            // update runs after the original calculator is back in place.
            map.setSourceTileLodParams(...basemapTileLodParams(sourceId, options.tileZoomConfig), sourceId);
            source.calculateTileZoom = original;
          } catch { /* The style may have changed during export. */ }
        });
      } catch { /* A custom source may not support tile LOD. */ }
    }
  }

  layers.forEach((layer) => {
    if (layer.type !== 'raster' || options.disableRasterFade === false) return;
    try {
      const previous = map.getPaintProperty(layer.id, 'raster-fade-duration');
      map.setPaintProperty(layer.id, 'raster-fade-duration', 0);
      restores.push(() => {
        try {
          map.setPaintProperty(layer.id, 'raster-fade-duration', previous ?? undefined);
        } catch {
          // The layer can disappear if the basemap changes during export.
        }
      });
    } catch {
      // A custom raster layer may reject this paint property.
    }
  });

  return () => {
    restores.reverse().forEach((restore) => restore());
  };
}
