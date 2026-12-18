import { REPLAY_CAMERA_MAX_PITCH } from '@/utils/cameraLimits';
import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { useAppStore } from '@/store/useAppStore';
import {
  BASEMAP_FALLBACK_MAX_ZOOM,
  BASEMAP_PRESENTATIONS,
  MAP_STYLE,
  STATIC_BASEMAP_LAYER_IDS,
  STATIC_FALLBACK_LAYER_IDS,
} from '@/components/map/mapStyle';
import { applyConsistentBasemapTileLod } from '@/components/map/basemapTileLod';
import { useStudioTileDetail } from '@/components/sidebar/export/studioTileDetailPreference';
import {
  getOpeningPreloadProgresses,
  getPredictivePlaybackPoses,
  getRouteCoordinateAtProgress,
  type ReplayCameraMode,
  type ReplayCameraPose,
} from '@/utils/replayCameraPlan';
import type { PreparedCinematicKeyframe } from '@/utils/cinematicCameraPlan';
import {
  deduplicateCameraPoses,
  getReplayWarmupPose,
  sampleCameraTransition,
} from '@/utils/replayCameraWarmupPlan';
import { getMapLibreTileKey, type TilePreloadObserver } from '@/utils/tilePreloadObserver';
import {
  getTilePriority,
  getTileRequestUrl,
  preloadTileImage,
  TileRequestScheduler,
} from '@/utils/tileRequestScheduler';
import { containsPosition, type LocationFeature } from '@/utils/locationBoundaries';
import { cameraForPlace } from './useLocationChapters';
import { routeTileCorridor } from '@/utils/routeTileCorridor';
import { beginRouteTilePreload, hasRetainedTile, markRouteTile, resetRouteTileCacheStats, retainRouteTile, routeTileCacheStats, routeTileCacheVersion } from '@/utils/routeTileCache';
import { VisibleRasterWarmup } from '@/utils/visibleRasterWarmup';

const WARMUP_VIEWPORT = { width: 1920, height: 1080 };
// Terrain can expose additional imagery after the first render as DEM data
// arrives. Give each view a short bounded discovery window without waiting for
// every image to finish; the independent scheduler completes the requests.
const DISCOVERY_RENDER_WINDOW_MS = 200;
const LIVE_DISCOVERY_RENDER_WINDOW_MS = 90;
const LIVE_VISIBLE_WARMUP_SECONDS = 14;
const LIVE_LOOKAHEAD_MIN_MS = 1000;
const RESCHEDULE_INTERVAL_MS = 1500;
const CRITICAL_OPENING_SECONDS = 3;
const NORMAL_HORIZON_MS = 20000;
const CLOSE_3D_HORIZON_MS = 24000;
const NORMAL_SAMPLE_COUNT = 12;
const CLOSE_3D_SAMPLE_COUNT = 20;
const DISCOVERY_TILE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';

/** Discovery needs tile IDs, while the scheduler fetches the real imagery. */
export function discoveryTileRequest(url: string, resourceType?: string): { url: string } {
  if (resourceType !== 'Tile') return { url };
  const knownImagery = /^https:\/\/(?:server\.arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/|clarity\.maptiles\.arcgis\.com\/arcgis\/rest\/services\/World_Imagery\/MapServer\/tile\/|tile\.openstreetmap\.org\/|a\.tile\.opentopomap\.org\/|api\.mapbox\.com\/styles\/v1\/mapbox\/streets-v12\/tiles\/512\/)/i.test(url);
  return { url: knownImagery ? DISCOVERY_TILE : url };
}

/** Lower values prioritize imagery near the route's position in the frame. */
export function viewportTilePriority(
  key: string,
  project: (point: [number, number]) => { x: number; y: number },
  width: number,
  height: number,
): number {
  const [z, x, y] = key.split('/').map(Number);
  if (![z, x, y, width, height].every(Number.isFinite) || z < 0 || z > 24 || width <= 0 || height <= 0) return 0;
  const world = 2 ** z;
  const longitude = ((x + 0.5) / world) * 360 - 180;
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / world))) * 180 / Math.PI;
  try {
    const point = project([longitude, latitude]);
    const distance = Math.hypot((point.x - width / 2) / width, (point.y - height * 0.58) / height);
    return Number.isFinite(distance) ? Math.min(3, distance) * 3 : 0;
  } catch {
    return 0;
  }
}

/** Seconds until a route progress is reached at the current playback speed. */
export function replayViewOffsetSeconds(progress: number, currentProgress: number, durationMs: number, speed: number): number {
  return Math.max(0, progress - currentProgress) * Math.max(0, durationMs) / 1000 / Math.max(0.25, speed);
}

/** Spread the full sampling budget across the route that remains. */
export function replayWarmupHorizonMs(requestedMs: number, progress: number, durationMs: number): number {
  return Math.min(Math.max(0, requestedMs), Math.max(0, 1 - Math.max(0, Math.min(1, progress))) * Math.max(1, durationMs));
}

/** Refresh a moving scan after roughly one second of route progress. */
export function shouldRefreshReplayWarmup(startProgress: number, progress: number, durationMs: number, speed: number): boolean {
  const threshold = Math.max(0.01, Math.max(0.25, speed) * 1000 / Math.max(1, durationMs));
  return Math.abs(progress - startProgress) >= threshold;
}

export function canReuseStartupWarmup(values: unknown[], previous: { values: unknown[]; at: number } | null, now: number, hasFailures: boolean): boolean {
  return Boolean(previous && now - previous.at < 300000 && !hasFailures
    && previous.values.length === values.length && previous.values.every((value, index) => value === values[index]));
}

interface UseReplayTileWarmupParams {
  allCoordinates: number[][];
  routeCoordinates?: number[][];
  animationPhase: 'preloading' | 'intro' | 'playing' | 'idle' | 'outro' | 'ended';
  cameraMode: ReplayCameraMode | 'cinematic';
  cinematicKeyframes?: PreparedCinematicKeyframe[];
  cameraStability?: number;
  aerialTerrainPlan?: number[] | null;
  aerialTerrainLoading?: boolean;
  elevationData: Array<{ elevation: number; progress?: number }>;
  enabled: boolean;
  followBehindZoomLevel: number;
  followBehindPitch?: number | null;
  cinematicZoomOffset?: number;
  cinematicPitchOffset?: number;
  isMapLoaded: boolean;
  isPlaying: boolean;
  visibleMapRef: React.MutableRefObject<maplibregl.Map | null>;
  mapStyle: string;
  waybackItemURL?: string | null;
  playbackProgress: number;
  playbackSpeed: number;
  totalDurationMs: number;
  terrainExaggeration?: number;
  diagnostics: TilePreloadObserver;
  locationFeatures?: LocationFeature[];
  zoomToPlace?: boolean;
  onStartupReadyChange?: (ready: boolean, canStartImmediately?: boolean) => void;
}

/**
 * Uses an offscreen MapLibre instance to keep the browser's tile cache ahead of
 * the visible replay. It never mutates the customer-facing camera. High-pitch,
 * close follow-behind shots receive a wider horizon and more samples at turns.
 */
export function useReplayTileWarmup(params: UseReplayTileWarmupParams) {
  const { animationPhase, onStartupReadyChange } = params;
  const tileZoomConfig = useAppStore((s) => s.videoExportSettings.tileZoomConfig);
  const videoExportTileDetail = useAppStore((s) => s.videoExportSettings.studioTileDetail);
  const [deviceTileDetail] = useStudioTileDetail();
  const activeTileDetail = videoExportTileDetail ?? deviceTileDetail;
  const latestParamsRef = useRef(params);
  const [scheduler] = useState(() => new TileRequestScheduler({
    concurrency: 10,
    load: (url, signal, request) => request?.retain || request?.cache ? retainRouteTile(url, signal) : preloadTileImage(url, signal),
    isCompletedAvailable: (request) => !(request.retain || request.cache) || hasRetainedTile(request.url),
    // Keep missed predictions available, but do not let a long backlog from
    // a past view block tiles the camera is about to need after a seek.
    isStale: (request) => !request.retain && (request.neededAt ?? request.priority) < (performance.now() / 1000) - 3,
  }));
  const warmupMapRef = useRef<maplibregl.Map | null>(null);
  const visibleRasterWarmupRef = useRef<VisibleRasterWarmup | null>(null);
  const rasterPredictionsRef = useRef(new Map<string, { id: Parameters<VisibleRasterWarmup['enqueue']>[1]; TileClass: Parameters<VisibleRasterWarmup['enqueue']>[2]; neededAt: number }>());
  const warmupInitializedRef = useRef(false);
  const isWarmupPoseActiveRef = useRef(false);
  const startupDiscoveryRef = useRef(false);
  const discoveryOffsetRef = useRef(0);
  const discoveryScanTimeRef = useRef(0);
  const startupScannedRef = useRef(false);
  const triggerWarmupRef = useRef<(() => void) | null>(null);
  const scannedValuesRef = useRef<unknown[] | null>(null);
  const startupCacheVersionRef = useRef(0);
  const completedStartupRef = useRef<{ values: unknown[]; at: number; cacheVersion: number } | null>(null);
  useEffect(() => {
    if (animationPhase === 'preloading' && onStartupReadyChange) {
      onStartupReadyChange(false);
      resetRouteTileCacheStats();
      if (import.meta.env.DEV) document.documentElement.dataset.tileWarmupMode = 'scan';
    }
  }, [animationPhase, onStartupReadyChange]);
  useEffect(() => {
    if (!import.meta.env.DEV || typeof document === 'undefined') return;
    const publish = () => {
      document.documentElement.dataset.tileWarmupQueue = JSON.stringify(scheduler.snapshot());
      document.documentElement.dataset.routeTileCache = JSON.stringify(routeTileCacheStats());
      document.documentElement.dataset.visibleRasterWarmup = JSON.stringify(visibleRasterWarmupRef.current?.snapshot() ?? null);
    };
    publish();
    const interval = window.setInterval(publish, 500);
    return () => { window.clearInterval(interval); delete document.documentElement.dataset.tileWarmupQueue; delete document.documentElement.dataset.tileWarmupMode; delete document.documentElement.dataset.routeTileCache; delete document.documentElement.dataset.visibleRasterWarmup; };
  }, [scheduler]);
  useEffect(() => {
    latestParamsRef.current = params;
  });
  useEffect(() => {
    scheduler.setOnComplete((request) => {
      latestParamsRef.current.diagnostics.markTileReady(request.sourceId, request.key);
      const prediction = rasterPredictionsRef.current.get(`${request.sourceId}:${request.key}`);
      const phase = latestParamsRef.current.animationPhase;
      if (prediction && (phase === 'idle' || phase === 'preloading' || prediction.neededAt >= performance.now() / 1000 - 2)) {
        visibleRasterWarmupRef.current?.enqueue(request.sourceId, prediction.id, prediction.TileClass, prediction.neededAt);
      }
      rasterPredictionsRef.current.delete(`${request.sourceId}:${request.key}`);
    });
    return () => scheduler.setOnComplete(undefined);
  }, [scheduler]);

  useEffect(() => {
    if (!params.enabled || !params.isMapLoaded) return;
    const predictions = rasterPredictionsRef.current;
    const warmer = new VisibleRasterWarmup(
      () => latestParamsRef.current.visibleMapRef.current,
      /^6\./.test(maplibregl.getVersion()),
    );
    visibleRasterWarmupRef.current = warmer;
    return () => { visibleRasterWarmupRef.current = null; predictions.clear(); warmer.dispose(); };
  }, [params.enabled, params.isMapLoaded]);

  useEffect(() => {
    if (!params.enabled || !params.isMapLoaded || warmupMapRef.current || typeof document === 'undefined') return;

    const container = document.createElement('div');
    container.setAttribute('aria-hidden', 'true');
    Object.assign(container.style, {
      height: `${WARMUP_VIEWPORT.height}px`,
      left: '-10000px',
      pointerEvents: 'none',
      position: 'fixed',
      top: '0',
      width: `${WARMUP_VIEWPORT.width}px`,
    });
    document.body.appendChild(container);

    const visibleContainer = params.visibleMapRef.current?.getContainer();
    if (visibleContainer) {
      container.style.width = `${visibleContainer.clientWidth || WARMUP_VIEWPORT.width}px`;
      container.style.height = `${visibleContainer.clientHeight || WARMUP_VIEWPORT.height}px`;
    }
    // A tilted camera sees a different tile footprint over mountains than it
    // does on a flat plane. Use the same terrain for discovery when active;
    // the pixel ratio and bounded cache below limit the additional GPU load.
    const selected = BASEMAP_PRESENTATIONS[params.mapStyle] ?? BASEMAP_PRESENTATIONS.satellite;
    const waybackTemplate = params.waybackItemURL?.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}');
    const selectedLayers = new Set([selected.layerId, selected.fallbackLayerId]);
    const staticLayers = new Set<string>([...STATIC_BASEMAP_LAYER_IDS, ...STATIC_FALLBACK_LAYER_IDS]);
    const discoveryStyle: maplibregl.StyleSpecification = {
      ...MAP_STYLE as unknown as maplibregl.StyleSpecification,
      sources: { ...MAP_STYLE.sources as unknown as maplibregl.StyleSpecification['sources'],
        ...(params.mapStyle === 'wayback' && waybackTemplate ? {
          wayback: { type: 'raster' as const, tiles: [waybackTemplate], tileSize: 256 },
          'fallback-wayback': { type: 'raster' as const, tiles: [waybackTemplate], tileSize: 256, maxzoom: BASEMAP_FALLBACK_MAX_ZOOM },
        } : {}) },
      layers: [
        ...(MAP_STYLE.layers as unknown as maplibregl.LayerSpecification[]).filter(layer => staticLayers.has(layer.id)).map(layer =>
          ({ ...layer, layout: { ...layer.layout, visibility: selectedLayers.has(layer.id) ? 'visible' as const : 'none' as const } })),
        ...(params.mapStyle === 'wayback' && waybackTemplate ? [
          { id: 'fallback-wayback', type: 'raster' as const, source: 'fallback-wayback', paint: { 'raster-fade-duration': 0 } },
          { id: 'wayback', type: 'raster' as const, source: 'wayback', paint: { 'raster-fade-duration': 0 } },
        ] : []),
      ],
    };
    if ((params.terrainExaggeration ?? 0) > 0) {
      discoveryStyle.terrain = { source: 'terrain-dem', exaggeration: params.terrainExaggeration };
    } else {
      delete discoveryStyle.terrain;
    }
    let warmupMap: maplibregl.Map;
    try {
      warmupMap = new maplibregl.Map({
        attributionControl: false,
        container,
        interactive: false,
        // Match authored shots; the default 60-degree cap missed their horizon.
        maxPitch: REPLAY_CAMERA_MAX_PITCH,
        cancelPendingTileRequestsWhileZooming: false,
        transformRequest: (url, resourceType) => {
          if (resourceType === 'Tile' && waybackTemplate && params.mapStyle === 'wayback') {
            const prefix = waybackTemplate.split(/\{[zxy]\}/)[0];
            if (prefix && url.startsWith(prefix)) return { url: DISCOVERY_TILE };
          }
          return discoveryTileRequest(url, resourceType);
        },
        // The primary map owns decoded replay tiles. Discovery tiles are 1x1
        // placeholders, so 512 entries holds multiple high-pitch frames (~150
        // tiles each) without thrashing or adding GPU memory pressure.
        maxTileCacheSize: 512,
        // Discovery uses CSS viewport coverage, not retina-quality output. The
        // hidden 1920x1080 retina map was competing with playback for the GPU.
        pixelRatio: 1,
        style: discoveryStyle,
      });
    } catch {
      // No WebGL2 (or no spare context): skip warmup, playback still works.
      container.remove();
      return;
    }
    warmupMapRef.current = warmupMap;
    const onInitialLoad = () => { warmupInitializedRef.current = true; };
    warmupMap.once('style.load', onInitialLoad);
    const resizeObserver = visibleContainer ? new ResizeObserver(() => {
      const width = visibleContainer.clientWidth;
      const height = visibleContainer.clientHeight;
      if (width <= 0 || height <= 0) return;
      if (container.style.width === `${width}px` && container.style.height === `${height}px`) return;
      container.style.width = `${width}px`;
      container.style.height = `${height}px`;
      warmupMap.resize();
    }) : null;
    if (visibleContainer) resizeObserver?.observe(visibleContainer);
    const onLoading = (event: unknown) => {
      if (!isWarmupPoseActiveRef.current) return;
      const key = getMapLibreTileKey(event);
      const sourceId = (event as { sourceId?: string }).sourceId;
      if (!key || !sourceId) return;

      const presentation = BASEMAP_PRESENTATIONS[latestParamsRef.current.mapStyle]
        ?? BASEMAP_PRESENTATIONS.satellite;
      const isEssentialSource = sourceId === 'terrain-dem'
        || sourceId === presentation.sourceId
        || sourceId === presentation.fallbackSourceId;
      if (!isEssentialSource) return;

      params.diagnostics.predictTile(sourceId, key);
      const source = MAP_STYLE.sources[sourceId as keyof typeof MAP_STYLE.sources];
      const template = sourceId === 'wayback' || sourceId === 'fallback-wayback' ? waybackTemplate : source && 'tiles' in source ? source.tiles[0] : undefined;
      const url = getTileRequestUrl(sourceId, key, template);
      if (url) {
        const openingCritical = startupDiscoveryRef.current
          && discoveryOffsetRef.current <= CRITICAL_OPENING_SECONDS
          && scheduler.pendingRetained() < 160;
        if (openingCritical) markRouteTile(url);
        const eventTile = (event as { tile?: { tileID?: unknown; constructor?: unknown }; coord?: unknown });
        const id = eventTile.tile?.tileID ?? eventTile.coord;
        const TileClass = eventTile.tile?.constructor;
        if (sourceId === presentation.sourceId && discoveryOffsetRef.current <= LIVE_VISIBLE_WARMUP_SECONDS && id && TileClass) {
          const prediction = { id, TileClass, neededAt: discoveryScanTimeRef.current + discoveryOffsetRef.current } as Parameters<VisibleRasterWarmup['enqueue']> extends [string, infer I, infer C, number] ? { id: I; TileClass: C; neededAt: number } : never;
          const predictionKey = `${sourceId}:${key}`;
          if (hasRetainedTile(url)) {
            visibleRasterWarmupRef.current?.enqueue(sourceId, prediction.id, prediction.TileClass, prediction.neededAt);
            rasterPredictionsRef.current.delete(predictionKey);
          } else {
            rasterPredictionsRef.current.set(predictionKey, prediction);
            if (rasterPredictionsRef.current.size > 1024) {
              const oldest = rasterPredictionsRef.current.keys().next().value;
              if (oldest) rasterPredictionsRef.current.delete(oldest);
            }
          }
        }
        // Pitched 3D views cover ~120–160 tiles per pose; allow enough headroom
        // to queue several poses ahead of the marker without dropping them.
        if (!openingCritical && scheduler.snapshot().queued >= 900) return;
        const canvas = warmupMap.getCanvas();
        const viewportPriority = viewportTilePriority(key, point => warmupMap.project(point), canvas.clientWidth, canvas.clientHeight);
        scheduler.enqueue({
          key,
          // Time-to-use dominates source type: the next DEM tile must beat a
          // base tile that is thirty seconds farther down the route.
          neededAt: discoveryScanTimeRef.current + discoveryOffsetRef.current,
          priority: discoveryScanTimeRef.current + discoveryOffsetRef.current + getTilePriority(sourceId) + viewportPriority - (openingCritical ? 50 : 0),
          sourceId,
          url,
          // Predicted camera views are useful even outside the route corridor.
          // Cache their bytes opportunistically without blocking the first play.
          cache: true,
          retain: openingCritical,
        });
      }
    };
    const onData = (event: unknown) => {
      const key = getMapLibreTileKey(event);
      const sourceId = (event as { sourceId?: string }).sourceId;
      // Raster discovery uses placeholder images; only the scheduler can
      // report when the corresponding real imagery has finished loading.
      if (key && sourceId === 'terrain-dem') params.diagnostics.markTileReady(sourceId, key);
    };
    warmupMap.on('sourcedataloading', onLoading);
    warmupMap.on('sourcedata', onData);

    return () => {
      warmupMap.off('sourcedataloading', onLoading);
      warmupMap.off('sourcedata', onData);
      warmupMap.off('style.load', onInitialLoad);
      resizeObserver?.disconnect();
      warmupMap.remove();
      container.remove();
      warmupMapRef.current = null;
      warmupInitializedRef.current = false;
    };
  }, [params.diagnostics, params.enabled, params.isMapLoaded, params.visibleMapRef, params.terrainExaggeration, params.mapStyle, params.waybackItemURL, scheduler]);

  useEffect(() => {
    if (!params.enabled) return;
    const map = warmupMapRef.current;
    if (!map) return;

    const syncActiveBaseMap = () => {
      const presentation = BASEMAP_PRESENTATIONS[latestParamsRef.current.mapStyle]
        ?? BASEMAP_PRESENTATIONS.satellite;
      const activeLayers = new Set([presentation.layerId, presentation.fallbackLayerId]);
      [...STATIC_BASEMAP_LAYER_IDS, ...STATIC_FALLBACK_LAYER_IDS].forEach((layerId) => {
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, 'visibility', activeLayers.has(layerId) ? 'visible' : 'none');
        }
      });
      applyConsistentBasemapTileLod(
        map,
        latestParamsRef.current.mapStyle,
        tileZoomConfig,
        activeTileDetail,
      );
    };

    if (warmupInitializedRef.current || map.isStyleLoaded()) syncActiveBaseMap();
    else map.once('style.load', syncActiveBaseMap);

    return () => {
      map.off('style.load', syncActiveBaseMap);
    };
  }, [params.diagnostics, params.enabled, params.isMapLoaded, params.mapStyle, params.terrainExaggeration, tileZoomConfig, activeTileDetail]);

  useEffect(() => {
    if (!params.enabled || !params.isMapLoaded) return;

    let cancelled = false;
    let isWarming = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let finishActivePose: (() => void) | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const warmPose = (map: maplibregl.Map, pose: ReplayCameraPose, windowMs = DISCOVERY_RENDER_WINDOW_MS) => new Promise<void>((resolve) => {
      const finish = () => {
        finishActivePose = null;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        resolve();
      };
      finishActivePose = finish;
      timeoutId = setTimeout(finish, windowMs);
      const current = latestParamsRef.current;
      const visiblePadding = current.visibleMapRef.current?.getPadding();
      map.jumpTo({ ...pose, padding: visiblePadding ?? { top: current.cameraMode === 'aerial-follow' ? map.getCanvas().clientHeight * 0.16 : 0, bottom: 0, left: 0, right: 0 } });
    });

    const warmVisibleView = (map: maplibregl.Map, neededAt: number) => {
      const current = latestParamsRef.current;
      const presentation = BASEMAP_PRESENTATIONS[current.mapStyle] ?? BASEMAP_PRESENTATIONS.satellite;
      const style = map.style as unknown as { tileManagers?: Record<string, { getIds?: () => string[]; getTileByID?: (id: string) => { tileID?: unknown; constructor?: unknown } | undefined }> } | undefined;
      const manager = style?.tileManagers?.[presentation.sourceId];
      const source = MAP_STYLE.sources[presentation.sourceId as keyof typeof MAP_STYLE.sources];
      const template = presentation.sourceId === 'wayback' ? current.waybackItemURL?.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}') : source && 'tiles' in source ? source.tiles[0] : undefined;
      if (!manager?.getIds || !manager.getTileByID) return;
      for (const id of manager.getIds()) {
        const tile = manager.getTileByID(id);
        const key = getMapLibreTileKey({ tile });
        const url = key && getTileRequestUrl(presentation.sourceId, key, template);
        if (!tile?.tileID || !tile.constructor || !url || !hasRetainedTile(url)) continue;
        visibleRasterWarmupRef.current?.enqueue(presentation.sourceId,
          tile.tileID as Parameters<VisibleRasterWarmup['enqueue']>[1],
          tile.constructor as Parameters<VisibleRasterWarmup['enqueue']>[2], neededAt);
      }
    };

    const warmFuture = async () => {
      if (isWarming) return;
      const map = warmupMapRef.current;
      const current = latestParamsRef.current;
      if (
        !map
        || !warmupInitializedRef.current
        || (!current.isPlaying && !['idle', 'preloading', 'intro', 'outro'].includes(current.animationPhase))
        || current.cameraMode === 'overview'
        || current.allCoordinates.length < 2
        || (current.animationPhase === 'idle' && current.playbackProgress >= 0.01)
        || (current.cameraMode === 'aerial-follow' && current.aerialTerrainLoading)
      ) return;

      const viewport = current.visibleMapRef.current?.getContainer();
      const hasLegacyAuthoredTrack = Boolean(current.cinematicKeyframes?.some((frame) => frame.scope !== 'local'));
      const startupValues = [current.allCoordinates, current.routeCoordinates, current.elevationData, current.aerialTerrainPlan,
        hasLegacyAuthoredTrack, current.cameraMode, current.cameraStability, current.mapStyle,
        current.followBehindZoomLevel, current.followBehindPitch, current.cinematicZoomOffset, current.cinematicPitchOffset,
        current.totalDurationMs, current.terrainExaggeration, current.locationFeatures, current.zoomToPlace,
        current.waybackItemURL, viewport?.clientWidth, viewport?.clientHeight];
      const previous = completedStartupRef.current;
      const preparing = Boolean(current.onStartupReadyChange)
        && (current.animationPhase === 'preloading' || (current.animationPhase === 'idle' && !current.isPlaying));
      if (preparing && startupScannedRef.current
        && !canReuseStartupWarmup(startupValues, scannedValuesRef.current ? { values: scannedValuesRef.current, at: performance.now() } : null, performance.now(), false)) {
        startupScannedRef.current = false;
        scheduler.cancelPending();
      }
      if (preparing && startupScannedRef.current && previous
        && (previous.cacheVersion !== routeTileCacheVersion()
          || !canReuseStartupWarmup(startupValues, previous, performance.now(), scheduler.hasRetainedFailures()))) {
        startupScannedRef.current = false;
      }
      if (preparing && !startupScannedRef.current
        && previous?.cacheVersion === routeTileCacheVersion()
        && canReuseStartupWarmup(startupValues, previous, performance.now(), scheduler.hasRetainedFailures())) {
        startupScannedRef.current = true;
        scannedValuesRef.current = startupValues;
        if (import.meta.env.DEV) document.documentElement.dataset.tileWarmupMode = 'reuse';
      }

      if (preparing && current.onStartupReadyChange && startupScannedRef.current) {
        if (scheduler.pendingRetained() === 0) {
          if (!scheduler.hasRetainedFailures() && startupCacheVersionRef.current === routeTileCacheVersion()) {
            completedStartupRef.current = { values: startupValues, at: performance.now(), cacheVersion: routeTileCacheVersion() };
          }
          if (current.animationPhase === 'preloading') current.onStartupReadyChange(true, Boolean(completedStartupRef.current));
        }
        return;
      }

      isWarming = true;
      isWarmupPoseActiveRef.current = true;
      // Do not discard the backlog: MapLibre can retain discovery tiles and
      // will not emit sourcedataloading again when a later scan revisits them.
      // A monotonic scan time lets new nearby views compete with older future
      // views while preserving requests that may never be rediscovered.
      discoveryScanTimeRef.current = performance.now() / 1000;

      const isClose3D = current.cameraMode === 'aerial-follow' || (current.cameraMode === 'follow-behind' && current.followBehindZoomLevel >= 66);
      const startupScan = preparing;
      startupDiscoveryRef.current = startupScan;
      if (startupScan) {
        completedStartupRef.current = null;
        scheduler.resetFailures();
        startupCacheVersionRef.current = routeTileCacheVersion();
        beginRouteTilePreload();
        // Camera samples can skip a narrow valley or a fast turn. Request a
        // continuous corridor independently so every route section has local
        // imagery even when the projected viewport changes between samples.
        const presentation = BASEMAP_PRESENTATIONS[current.mapStyle] ?? BASEMAP_PRESENTATIONS.satellite;
        const source = MAP_STYLE.sources[presentation.sourceId as keyof typeof MAP_STYLE.sources];
        const template = presentation.sourceId === 'wayback' ? current.waybackItemURL?.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}') : source && 'tiles' in source ? source.tiles[0] : undefined;
        const route = current.routeCoordinates ?? current.allCoordinates;
        const zooms = new Set<number>();
        const tileSizeZoomOffset = source && 'tileSize' in source && source.tileSize === 256 ? 1 : 0;
        for (let i = 0; i <= 12; i++) {
          const pose = getReplayWarmupPose({ cameraMode: current.cameraMode, cinematicKeyframes: current.cinematicKeyframes, aerialTerrainPlan: current.aerialTerrainPlan, cameraStability: current.cameraStability, totalDurationMs: current.totalDurationMs, coordinates: current.allCoordinates, elevationData: current.elevationData, followBehindZoomLevel: current.followBehindZoomLevel, followBehindPitch: current.followBehindPitch, cinematicZoomOffset: current.cinematicZoomOffset, cinematicPitchOffset: current.cinematicPitchOffset, progress: i / 12 });
          if (pose) { const z = Math.max(0, Math.min(19, Math.floor(pose.zoom) + tileSizeZoomOffset)); zooms.add(z); zooms.add(Math.max(0, z - 1)); }
        }
        // Phase 1: Always warm the low-zoom fallback imagery (z11, radius 2) and
        // coarse terrain DEM (z11, radius 1) FIRST at highest priority. That's only
        // ~20–45 tiny tiles covering the entire route + 30 km 3D horizon, so the
        // map shows real imagery everywhere instead of blank/solid-coloured tiles
        // while high-zoom detail tiles stream in on top.
        const fallbackSource = MAP_STYLE.sources[presentation.fallbackSourceId as keyof typeof MAP_STYLE.sources];
        const fallbackTemplate = presentation.fallbackSourceId === 'fallback-wayback'
          ? current.waybackItemURL?.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}')
          : fallbackSource && 'tiles' in fallbackSource ? fallbackSource.tiles[0] : template;
        for (const key of routeTileCorridor(route, BASEMAP_FALLBACK_MAX_ZOOM, 1, 256)) {
          const url = getTileRequestUrl(presentation.fallbackSourceId, key, fallbackTemplate);
          if (!url) continue;
          markRouteTile(url);
          current.diagnostics.predictTile(presentation.fallbackSourceId, key);
          scheduler.enqueue({
            key,
            sourceId: presentation.fallbackSourceId,
            url,
            retain: true,
            cache: true,
            priority: discoveryScanTimeRef.current - 400,
            neededAt: discoveryScanTimeRef.current,
          });
        }
        if ((current.terrainExaggeration ?? 0) > 0) {
          for (const key of routeTileCorridor(route, BASEMAP_FALLBACK_MAX_ZOOM, 1, 256)) {
            const url = getTileRequestUrl('terrain-dem', key);
            if (!url) continue;
            markRouteTile(url);
            current.diagnostics.predictTile('terrain-dem', key);
            scheduler.enqueue({
              key,
              sourceId: 'terrain-dem',
              url,
              retain: true,
              cache: true,
              priority: discoveryScanTimeRef.current - 350,
              neededAt: discoveryScanTimeRef.current,
            });
          }
        }

        // Phase 2: Warm the high-zoom detail corridor on top of the low-zoom backdrop.
        const predictedZooms = [...zooms].sort((a, b) => b - a).slice(0, 2);
        const sources = [{ id: presentation.sourceId, template, zooms: predictedZooms, maxRingZoom: 19 },
          ...((current.terrainExaggeration ?? 0) > 0 ? [{ id: 'terrain-dem', template: undefined, zooms: [...new Set(predictedZooms.map(z => Math.min(15, z)))], maxRingZoom: 15 }] : [])];
        // Enqueue every tile touched by the track before its surrounding ring.
        // Only the core route corridor (capped so long 200 km routes stay fast)
        // blocks startup; the surrounding ring warms opportunistically in cache.
        let retainedCorridorCount = 0;
        const MAX_RETAINED_CORRIDOR_TILES = 120;
        for (const radius of [0, 1]) {
          for (const source of sources) for (const zoom of source.zooms) {
            if (radius === 1 && zoom > source.maxRingZoom) continue;
            for (const key of routeTileCorridor(route, zoom, radius, 256)) {
              const url = getTileRequestUrl(source.id, key, source.template);
              if (!url) continue;
              const shouldRetain = radius === 0 && retainedCorridorCount < MAX_RETAINED_CORRIDOR_TILES;
              if (!shouldRetain && scheduler.snapshot().queued >= 300) break;
              if (shouldRetain) {
                retainedCorridorCount++;
                markRouteTile(url);
              }
              current.diagnostics.predictTile(source.id, key);
              scheduler.enqueue({ key, sourceId: source.id, url, retain: shouldRetain, cache: true,
                priority: discoveryScanTimeRef.current - (radius === 0 ? 200 : 100), neededAt: discoveryScanTimeRef.current + 120 });
            }
          }
        }
      }
      const horizonMs = replayWarmupHorizonMs(
        startupScan ? current.totalDurationMs :
        (isClose3D ? CLOSE_3D_HORIZON_MS : NORMAL_HORIZON_MS) * Math.max(0.25, current.playbackSpeed),
        current.playbackProgress,
        current.totalDurationMs || 60000,
      );
      const sampleCount = startupScan ? Math.max(32, Math.min(96, Math.ceil(current.totalDurationMs / 1000))) : isClose3D ? CLOSE_3D_SAMPLE_COUNT : NORMAL_SAMPLE_COUNT;
      const viewOffsets = new Map<ReplayCameraPose, number>();
      const durationMs = current.totalDurationMs || 60000;
      // During live playback, start warming slightly ahead of the marker so the
      // preloader stops racing the visible map for tiles the marker is already
      // passing and instead decodes upcoming tiles before the camera arrives.
      const leadProgress = !startupScan && current.isPlaying
        ? Math.min(0.15, (LIVE_LOOKAHEAD_MIN_MS * Math.max(0.25, current.playbackSpeed)) / Math.max(1, durationMs))
        : 0;
      const scanStartProgress = Math.min(1, current.playbackProgress + leadProgress);
      const playbackPoses = current.cameraMode === 'cinematic' || current.cameraMode === 'aerial-follow'
        ? getOpeningPreloadProgresses(durationMs, horizonMs, sampleCount)
            .map((offset) => {
              const progress = Math.min(1, scanStartProgress + offset);
              const pose = getReplayWarmupPose({
              cameraMode: current.cameraMode,
              cinematicKeyframes: current.cinematicKeyframes,
              aerialTerrainPlan: current.aerialTerrainPlan,
              cameraStability: current.cameraStability,
              totalDurationMs: current.totalDurationMs,
              coordinates: current.allCoordinates,
              elevationData: current.elevationData,
              followBehindZoomLevel: current.followBehindZoomLevel,
              followBehindPitch: current.followBehindPitch,
              cinematicZoomOffset: current.cinematicZoomOffset,
              cinematicPitchOffset: current.cinematicPitchOffset,
              progress,
            });
              return pose;
            })
            .filter((pose): pose is ReplayCameraPose => pose !== null)
        : getPredictivePlaybackPoses({
            currentProgress: scanStartProgress,
            horizonMs,
            options: {
              cameraMode: current.cameraMode,
              coordinates: current.allCoordinates,
              elevationData: current.elevationData,
              followBehindZoomLevel: current.followBehindZoomLevel,
              followBehindPitch: current.followBehindPitch,
            },
            sampleCount,
            totalDurationMs: durationMs,
          });

      playbackPoses.forEach((pose, index) => {
        const offset = (horizonMs / Math.max(1, current.totalDurationMs)) * index / Math.max(1, playbackPoses.length - 1);
        viewOffsets.set(pose, replayViewOffsetSeconds(Math.min(1, scanStartProgress + offset), current.playbackProgress, current.totalDurationMs, current.playbackSpeed));
      });

      const reachesOutro = current.animationPhase === 'outro'
        || current.playbackProgress + (horizonMs / Math.max(1, current.totalDurationMs)) >= 1 - 1e-9;
      let outroPoses: ReplayCameraPose[] = [];
      if (reachesOutro && current.allCoordinates.length > 0) {
        const finalPose = getReplayWarmupPose({
          cameraMode: current.cameraMode,
          cinematicKeyframes: current.cinematicKeyframes,
          aerialTerrainPlan: current.aerialTerrainPlan,
          cameraStability: current.cameraStability,
          totalDurationMs: current.totalDurationMs,
          coordinates: current.allCoordinates,
          elevationData: current.elevationData,
          followBehindZoomLevel: current.followBehindZoomLevel,
          followBehindPitch: current.followBehindPitch,
          cinematicZoomOffset: current.cinematicZoomOffset,
          cinematicPitchOffset: current.cinematicPitchOffset,
          progress: 1,
        });
        const bounds = new maplibregl.LngLatBounds();
        current.allCoordinates.forEach((coordinate) => bounds.extend(coordinate as [number, number]));
        const outroCamera = map.cameraForBounds(bounds, { padding: 100, bearing: 0 });
        const outroCenter = outroCamera?.center ? maplibregl.LngLat.convert(outroCamera.center) : null;
        if (finalPose && outroCamera && outroCenter) {
          outroPoses = sampleCameraTransition(finalPose, {
            center: [outroCenter.lng, outroCenter.lat],
            zoom: outroCamera.zoom ?? map.getZoom(),
            pitch: 45,
            bearing: 0,
          });
          outroPoses.forEach(pose => viewOffsets.set(pose, replayViewOffsetSeconds(1, current.playbackProgress, current.totalDurationMs, current.playbackSpeed)));
        }
      }
      // Route-only prediction misses the wide country/region views entirely.
      // Discover the next places and sample the zoom path on the hidden map,
      // keeping the visible camera untouched.
      const placePoses: ReplayCameraPose[] = [];
      if (current.zoomToPlace && current.locationFeatures?.length) {
        const end = Math.min(1, current.playbackProgress + horizonMs / Math.max(1, current.totalDurationMs));
        const seen = new Set<string>();
        for (let i = 0; i <= 48 && seen.size < 3; i++) {
          const progress = current.playbackProgress + (end - current.playbackProgress) * i / 48;
          const point = getRouteCoordinateAtProgress(current.allCoordinates, progress);
          if (!point) continue;
          const feature = current.locationFeatures.find(item => containsPosition(item, point));
          if (!feature || seen.has(feature.properties.id)) continue;
          seen.add(feature.properties.id);
          const target = cameraForPlace(map, feature, point);
          const from = getReplayWarmupPose({ cameraMode: current.cameraMode, cinematicKeyframes: current.cinematicKeyframes, aerialTerrainPlan: current.aerialTerrainPlan, cameraStability: current.cameraStability, totalDurationMs: current.totalDurationMs,
            coordinates: current.allCoordinates, elevationData: current.elevationData, followBehindZoomLevel: current.followBehindZoomLevel, followBehindPitch: current.followBehindPitch, cinematicZoomOffset: current.cinematicZoomOffset, cinematicPitchOffset: current.cinematicPitchOffset, progress });
          if (target && from) {
            const transition = sampleCameraTransition(from, target, 12);
            transition.forEach(pose => viewOffsets.set(pose, replayViewOffsetSeconds(progress, current.playbackProgress, current.totalDurationMs, current.playbackSpeed)));
            placePoses.push(...transition);
          }
        }
      }
      // Overview transitions can contain dozens of samples. Interleave them
      // with the route so they cannot delay every flight viewport until after
      // the marker has already passed it. Start with the immediate route view.
      const upcomingPoses: ReplayCameraPose[] = [];
      for (let i = 0; i < Math.max(playbackPoses.length, placePoses.length); i++) {
        if (playbackPoses[i]) upcomingPoses.push(playbackPoses[i]);
        if (placePoses[i]) upcomingPoses.push(placePoses[i]);
      }
      const poses = deduplicateCameraPoses([...upcomingPoses, ...outroPoses]);

      let refresh = false;
      try {
        for (const pose of poses) {
          if (cancelled) return;
          const latest = latestParamsRef.current;
          if (!startupScan && latest.isPlaying && shouldRefreshReplayWarmup(current.playbackProgress, latest.playbackProgress, current.totalDurationMs, latest.playbackSpeed)) {
            refresh = true;
            break;
          }
          discoveryOffsetRef.current = viewOffsets.get(pose) ?? 0;
          await warmPose(map, pose, startupScan ? DISCOVERY_RENDER_WINDOW_MS : LIVE_DISCOVERY_RENDER_WINDOW_MS);
          if (!cancelled && discoveryOffsetRef.current <= LIVE_VISIBLE_WARMUP_SECONDS) warmVisibleView(map, discoveryScanTimeRef.current + discoveryOffsetRef.current);
        }
        if (startupScan && !cancelled) {
          scannedValuesRef.current = startupValues;
          startupScannedRef.current = true;
        }
      } finally {
        if (!cancelled) startupDiscoveryRef.current = false;
        isWarming = false;
      }
      if (refresh && !cancelled) void warmFuture();
    };

    // Scan the whole horizon quickly; request completion is deliberately owned
    // by the independent queue rather than by the offscreen map's idle state.
    triggerWarmupRef.current = () => { void warmFuture(); };
    void warmFuture();
    intervalId = setInterval(() => { void warmFuture(); }, RESCHEDULE_INTERVAL_MS);

    return () => {
      cancelled = true;
      triggerWarmupRef.current = null;
      finishActivePose?.();
      scheduler.cancelPending();
      isWarmupPoseActiveRef.current = false;
      startupDiscoveryRef.current = false;
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [params.diagnostics, params.enabled, params.isMapLoaded, params.mapStyle, params.waybackItemURL, params.terrainExaggeration,
    params.allCoordinates, params.routeCoordinates, params.elevationData, params.aerialTerrainPlan,
    params.cameraMode, params.cameraStability, params.followBehindZoomLevel,
    params.followBehindPitch, params.cinematicZoomOffset, params.cinematicPitchOffset, params.totalDurationMs, params.locationFeatures, params.zoomToPlace, scheduler]);

  useEffect(() => {
    if (animationPhase === 'preloading') triggerWarmupRef.current?.();
  }, [animationPhase]);
}
