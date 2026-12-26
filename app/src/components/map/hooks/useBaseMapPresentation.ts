import { useEffect, useEffectEvent } from 'react';
import * as maplibregl from 'maplibre-gl';
import { useAppStore } from '@/store/useAppStore';
import type { AppSettings, TrailStyleSettings } from '@/types';
import { DEFAULT_MAP_SKY, ENHANCED_TERRAIN_SKY } from '@/components/map/mapSky';
import { satelliteRoofs } from '@/components/map/satelliteRoofs';
import { applyBasemapFilter } from '@/components/map/mapFilters';
import { applyBasemapVisibility } from '@/components/map/basemapVisibility';
import { applyConsistentBasemapTileLod } from '@/components/map/basemapTileLod';
import { useStudioTileDetail } from '@/components/sidebar/export/studioTileDetailPreference';
import { effectiveTerrainExaggeration } from '@/utils/terrainExaggeration';
import { showCartoLabels } from '@/utils/cartoLabels';
import {
  BASEMAP_FALLBACK_MAX_ZOOM,
  WINTER_IMAGERY_MIN_ZOOM,
  WINTER_LOWRES_MAX_ZOOM,
  winterLowResTileUrl,
} from '@/components/map/mapStyle';

interface UseBaseMapPresentationOptions {
  animationPhase?: 'idle' | 'preloading' | 'intro' | 'playing' | 'outro' | 'ended';
  currentTrackColor: string | null;
  isMapLoaded: boolean;
  mapRef: React.RefObject<maplibregl.Map | null>;
  settings: AppSettings;
  trailStyle: TrailStyleSettings;
}

export function useBaseMapPresentation({
  animationPhase,
  currentTrackColor,
  isMapLoaded,
  mapRef,
  settings,
  trailStyle,
}: UseBaseMapPresentationOptions) {
  const showLabels = showCartoLabels(settings);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    applyBasemapVisibility(map, settings.mapStyle);
    if (map.getLayer('enhanced-hillshade')) map.setLayoutProperty('enhanced-hillshade', 'visibility', 'none');

    if (map.getLayer('terrain-relief')) map.setLayoutProperty('terrain-relief', 'visibility', settings.show3DTerrain && settings.enhancedTerrain ? 'visible' : 'none');
    if (typeof map.setSky === 'function') map.setSky(settings.show3DTerrain && settings.enhancedTerrain ? ENHANCED_TERRAIN_SKY : DEFAULT_MAP_SKY);

    if (map.getLayer('buildings-3d')) {
      map.setLayoutProperty('buildings-3d', 'visibility', settings.show3DBuildings ? 'visible' : 'none');
    }

    if (map.getLayer('ski-pistes')) {
      map.setLayoutProperty('ski-pistes', 'visibility', settings.mapOverlays?.skiPistes ? 'visible' : 'none');
    }

    if (map.getLayer('slope-overlay')) {
      map.setLayoutProperty('slope-overlay', 'visibility', settings.mapOverlays?.slopeOverlay ? 'visible' : 'none');
    }

    if (map.getLayer('aspect-overlay')) {
      map.setLayoutProperty('aspect-overlay', 'visibility', settings.mapOverlays?.aspectOverlay ? 'visible' : 'none');
    }

    if (map.getLayer('carto-labels')) {
      map.setLayoutProperty('carto-labels', 'visibility', showLabels ? 'visible' : 'none');
    }
  }, [
    isMapLoaded,
    mapRef,
    settings.mapOverlays?.aspectOverlay,
    showLabels,
    settings.mapOverlays?.skiPistes,
    settings.mapOverlays?.slopeOverlay,
    settings.mapStyle,
    settings.show3DBuildings,
    settings.show3DTerrain,
    settings.enhancedTerrain,
  ]);

  // The filter changes in place via applyBasemapFilter. Only new imagery needs a new layer.
  const initialRoofFilter = useEffectEvent(() => settings.mapFilter ?? 'none');
  const template = settings.mapStyle === 'satellite'
    ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    : settings.mapStyle === 'esri-clarity'
      ? 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : settings.mapStyle === 'wayback' && settings.waybackItemURL
        ? settings.waybackItemURL.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}')
        : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !settings.show3DBuildings || settings.paint3DBuildings === false || !template) return;
    map.addLayer(satelliteRoofs(map, template, initialRoofFilter()), 'carto-labels');
    return () => { if (map.getLayer('satellite-building-roofs')) map.removeLayer('satellite-building-roofs'); };
  }, [isMapLoaded, mapRef, settings.show3DBuildings, settings.paint3DBuildings, template]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !settings.waybackItemURL) return;

    const tileUrl = settings.waybackItemURL
      .replace('{level}', '{z}')
      .replace('{row}', '{y}')
      .replace('{col}', '{x}');
    const isWaybackActive = settings.mapStyle === 'wayback';

    if (map.getLayer('wayback')) map.removeLayer('wayback');
    if (map.getLayer('fallback-wayback')) map.removeLayer('fallback-wayback');
    if (map.getSource('wayback')) map.removeSource('wayback');
    if (map.getSource('fallback-wayback')) map.removeSource('fallback-wayback');

    map.addSource('fallback-wayback', {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
      maxzoom: BASEMAP_FALLBACK_MAX_ZOOM,
      attribution: '© Esri',
    });
    map.addSource('wayback', {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
      attribution: '© Esri — Source: Esri, Maxar, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community'
    });
    map.addLayer(
      {
        id: 'fallback-wayback',
        type: 'raster',
        source: 'fallback-wayback',
        layout: { visibility: isWaybackActive ? 'visible' : 'none' },
        paint: { 'raster-fade-duration': 0 },
      },
      'buildings-3d',
    );
    map.addLayer(
      {
        id: 'wayback',
        type: 'raster',
        source: 'wayback',
        layout: { visibility: isWaybackActive ? 'visible' : 'none' },
        paint: { 'raster-fade-duration': 0 },
      },
      'buildings-3d'
    );
  }, [isMapLoaded, mapRef, settings.mapStyle, settings.waybackItemURL]);

  // The scene date is route-specific; replace the raster when it changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;
    for (const id of ['sentinel-winter', 'fallback-sentinel-winter']) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    const date = settings.winterImageryDate;
    if (settings.mapStyle !== 'sentinel-winter' || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const api = import.meta.env.DEV ? 'https://trailreplay.com' : '';
    const tiles = [`${api}/api/sentinel?date=${date}&z={z}&x={x}&y={y}&v=2`];
    // Free NASA GIBS imagery covers overview zooms and the distant 3D horizon without touching Sentinel quota.
    map.addSource('fallback-sentinel-winter', {
      type: 'raster',
      tiles: [winterLowResTileUrl(date)],
      tileSize: 256,
      minzoom: 0,
      maxzoom: WINTER_LOWRES_MAX_ZOOM,
      attribution: 'NASA GIBS',
    });
    map.addSource('sentinel-winter', {
      type: 'raster',
      tiles,
      tileSize: 256,
      minzoom: WINTER_IMAGERY_MIN_ZOOM,
      maxzoom: 14,
      attribution: `Contains modified Copernicus Sentinel data ${date.slice(0, 4)} · NASA GIBS`,
    });
    map.addLayer({
      id: 'fallback-sentinel-winter',
      type: 'raster',
      source: 'fallback-sentinel-winter',
      minzoom: 0,
      paint: { 'raster-fade-duration': 0 },
    }, 'buildings-3d');
    const opacity: maplibregl.ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], WINTER_IMAGERY_MIN_ZOOM, 0, WINTER_IMAGERY_MIN_ZOOM + 0.5, 1];
    map.addLayer({
      id: 'sentinel-winter',
      type: 'raster',
      source: 'sentinel-winter',
      minzoom: WINTER_IMAGERY_MIN_ZOOM,
      paint: { 'raster-fade-duration': 0, 'raster-opacity': opacity },
    }, 'buildings-3d');
  }, [isMapLoaded, mapRef, settings.mapStyle, settings.winterImageryDate]);

  // Declared after the wayback effect so it also paints the layers that effect
  // re-creates: swapping the wayback date rebuilds them with default paint.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    applyBasemapFilter(map, settings.mapFilter ?? 'none');
  }, [isMapLoaded, mapRef, settings.mapFilter, settings.mapStyle, settings.waybackItemURL, settings.winterImageryDate]);

  // Keep one imagery zoom across pitched frames in preview, playback, and all
  // export modes. Declared after dynamic Wayback source creation so it covers
  // those sources as soon as their selected capture is installed.
  const tileZoomConfig = useAppStore((state) => state.videoExportSettings.tileZoomConfig);
  const videoExportTileDetail = useAppStore((state) => state.videoExportSettings.studioTileDetail);
  const [deviceTileDetail] = useStudioTileDetail();
  const activeTileDetail = videoExportTileDetail ?? deviceTileDetail;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    applyConsistentBasemapTileLod(map, settings.mapStyle, tileZoomConfig, activeTileDetail);
    map.triggerRepaint?.();
  }, [isMapLoaded, mapRef, settings.mapStyle, settings.waybackItemURL, settings.winterImageryDate, tileZoomConfig, activeTileDetail]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const color = currentTrackColor || trailStyle.trailColor;

    if (map.getLayer('trail-line')) {
      map.setPaintProperty('trail-line', 'line-color', ['coalesce', ['get', 'color'], color]);
    }
    if (map.getLayer('trail-completed')) {
      map.setPaintProperty('trail-completed', 'line-color', ['coalesce', ['get', 'color'], color]);
    }
  }, [currentTrackColor, isMapLoaded, mapRef, trailStyle.colorMode, trailStyle.trailColor]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (map.getLayer('trail-line')) {
      const introOpacity = animationPhase === 'intro' || animationPhase === 'preloading'
        ? Math.max(0.85, trailStyle.ghostTrailOpacity)
        : trailStyle.ghostTrailOpacity;
      map.setPaintProperty('trail-line', 'line-opacity', introOpacity);
    }
  }, [animationPhase, isMapLoaded, mapRef, trailStyle.ghostTrailOpacity]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    // The moving label is rendered inside the marker DOM overlay so it shares
    // the marker's transform and cannot trail a frame behind GeoJSON updates.
    if (map.getLayer('main-track-label')) {
      map.setLayoutProperty('main-track-label', 'visibility', 'none');
    }
  }, [isMapLoaded, mapRef]);

  const exaggeration = effectiveTerrainExaggeration(settings);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (settings.show3DTerrain) {
      if (map.getSource('terrain-dem')) {
        map.setTerrain({
          source: 'terrain-dem',
          exaggeration
        });
      }
      return;
    }

    map.setTerrain(null);
  }, [isMapLoaded, mapRef, settings.show3DTerrain, exaggeration]);
}
