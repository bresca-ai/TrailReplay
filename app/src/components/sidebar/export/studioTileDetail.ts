import type { TileZoomConfig } from '@/types';

/** MapLibre's tile zoom calculator receives projected camera distances. */
export type TileZoomCalculator = (zoom: number, distance2d: number, distanceZ: number, centerDistance: number, fov: number) => number;

/** How much basemap imagery detail a Studio export requests. */
export type StudioTileDetail = 'smooth' | 'standard' | 'high';
export const STUDIO_TILE_DETAILS: readonly StudioTileDetail[] = ['smooth', 'standard', 'high'];

export const TILE_ZOOM_MIN_BOUND = 6;
export const TILE_ZOOM_MAX_BOUND = 19;
export const TILE_BUDGET_MIN_BOUND = 50;
export const TILE_BUDGET_MAX_BOUND = 2400;
export const TILE_PER_ZOOM_MIN_BOUND = 8;
export const TILE_PER_ZOOM_MAX_BOUND = 600;
export const TILE_ZOOM_LEVELS_MIN_BOUND = 1;
export const TILE_ZOOM_LEVELS_MAX_BOUND = 6;

function clampInt(value: number | null | undefined, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Validate and clamp a user/recipe TileZoomConfig; returns null if all fields are automatic. */
export function normalizeTileZoomConfig(config?: TileZoomConfig | null): TileZoomConfig | null {
  if (!config) return null;
  let minZoom = clampInt(config.minZoom, TILE_ZOOM_MIN_BOUND, TILE_ZOOM_MAX_BOUND);
  let maxZoom = clampInt(config.maxZoom, TILE_ZOOM_MIN_BOUND, TILE_ZOOM_MAX_BOUND);
  if (minZoom !== null && maxZoom !== null && minZoom > maxZoom) {
    [minZoom, maxZoom] = [maxZoom, minZoom];
  }
  const maxTiles = clampInt(config.maxTiles, TILE_BUDGET_MIN_BOUND, TILE_BUDGET_MAX_BOUND);
  const maxTilesPerZoom = clampInt(config.maxTilesPerZoom, TILE_PER_ZOOM_MIN_BOUND, TILE_PER_ZOOM_MAX_BOUND);
  const maxZoomLevels = clampInt(config.maxZoomLevels, TILE_ZOOM_LEVELS_MIN_BOUND, TILE_ZOOM_LEVELS_MAX_BOUND);
  if (
    minZoom === null
    && maxZoom === null
    && maxTiles === null
    && maxTilesPerZoom === null
    && maxZoomLevels === null
  ) {
    return null;
  }
  return { minZoom, maxZoom, maxTiles, maxTilesPerZoom, maxZoomLevels };
}

export function hasCustomTileZoomConfig(config?: TileZoomConfig | null): boolean {
  return normalizeTileZoomConfig(config) !== null;
}

/** Clamp a tile zoom calculator to user-configured min/max zoom bounds. */
export function withCustomTileZoom(base: TileZoomCalculator, config?: TileZoomConfig | null): TileZoomCalculator {
  const normalized = normalizeTileZoomConfig(config);
  if (!normalized || (normalized.minZoom == null && normalized.maxZoom == null)) return base;
  const minZoom = normalized.minZoom;
  const maxZoom = normalized.maxZoom;
  return (zoom, distance2d, distanceZ, centerDistance, fov) => {
    let result = base(zoom, distance2d, distanceZ, centerDistance, fov);
    if (minZoom != null && result < minZoom) result = minZoom;
    if (maxZoom != null && result > maxZoom) result = maxZoom;
    return result;
  };
}

/**
 * Tile distances are measured as a multiple of the camera-to-target distance.
 * Up to this ratio a tile gets the full extra zoom level...
 */
export const STUDIO_DETAIL_FULL_RATIO = 1.7;
/** ...and from this ratio on it gets none. */
export const STUDIO_DETAIL_FADE_END_RATIO = 2.5;

/**
 * Standard Studio detail: one extra zoom level across the foreground and
 * midground, fading out towards the horizon.
 *
 * MapLibre floors the returned zoom, so the fade is not a gradient on screen:
 * it only moves where a tile crosses into the next zoom level. Its job is to
 * push the coarser-imagery seam far enough back that it reads as distance.
 * Measured against 1.0/1.8 and 2.2/3.2 cut-offs: sharpness is the same for
 * all three; 1.7/2.5 removes the midground seam for a few percent more tiles,
 * while 2.2/3.2 costs up to 57% more tiles for no visible change.
 *
 * With 3D terrain MapLibre varies tile zoom at every pitch, and at moderate
 * pitch nearly the whole frame sits inside the fade, so the frame gets one
 * extra level throughout. Without terrain this only matters above ~60° pitch.
 */
function standardDetailWeight(distance2d: number, distanceZ: number, centerDistance: number): number {
  const distance = Math.hypot(distance2d, distanceZ);
  const ratio = centerDistance > 0 ? distance / centerDistance : Infinity;
  const fadeWidth = STUDIO_DETAIL_FADE_END_RATIO - STUDIO_DETAIL_FULL_RATIO;
  return Math.max(0, Math.min(1, (STUDIO_DETAIL_FADE_END_RATIO - ratio) / fadeWidth));
}

/**
 * Wrap a source's budgeted calculator with Studio export detail.
 *
 * - `standard`: the default described above.
 * - `high`: one extra zoom level everywhere, horizon included. Measured on a
 *   steep 4K Tenerife shot: 2.6× the imagery requests and load time of
 *   standard for a near-identical frame (distant tiles already resolve finer
 *   than a screen pixel); the visible gain is mostly far-off coastline.
 *
 * There is deliberately no "full detail to the horizon" level: measured on an
 * Apple M3 Pro at 4K, a steep shot never finished loading in 30 minutes.
 *
 * MapLibre still caps every tile at the source's own maximum zoom.
 */
export function withStudioForegroundDetail(base: TileZoomCalculator, detail: StudioTileDetail = 'standard'): TileZoomCalculator {
  return (zoom, distance2d, distanceZ, centerDistance, fov) => {
    const budgeted = base(zoom, distance2d, distanceZ, centerDistance, fov);
    if (detail === 'smooth') return budgeted;
    if (detail === 'high') {
      // Avoid wasting tile budget on ultra-high-res tiles *behind* the marker
      // (closer to the camera than the target), which pop in after the marker passes.
      const distance = Math.hypot(distance2d, distanceZ);
      const ratio = centerDistance > 0 ? distance / centerDistance : 1;
      if (ratio < 0.8 && centerDistance > 0) {
        const atTarget = base(zoom, centerDistance, 0, centerDistance, fov);
        return Math.min(budgeted + 1, atTarget + 1);
      }
      return budgeted + 1;
    }
    return budgeted + standardDetailWeight(distance2d, distanceZ, centerDistance);
  };
}

/**
 * One imagery zoom level for the whole export.
 *
 * Every tile whose budgeted zoom reaches `fromZoom` is drawn at `zoom`; only
 * the far band below that keeps MapLibre's distance-based levels.
 *
 * Satellite imagery is not one picture at many resolutions: each zoom level
 * can come from a different source. Esri World Imagery draws the sea as a
 * flat navy up to z13 and as a different, patchy photo from z14, and land
 * shifts palette at the same step. With distance-based levels a pitched frame
 * mixes those sources, so squares of a different sea and land colour move
 * through every shot. A single level for the whole route keeps the frame one
 * picture.
 */
export interface StudioTileZoomPlan {
  zoom: number;
  fromZoom: number;
  /** Largest tile count of any planned camera pose, for diagnostics. */
  maxTiles: number;
}

/**
 * Tiles one export frame may cover at the export's own canvas size. At 256 px
 * RGBA a tile is 256 KB of texture, so this is about 150 MB of imagery: what
 * an ordinary laptop GPU holds alongside terrain without losing the context
 * (914 tiles lost it on an M-series Mac in a 45 s 5-island export).
 */
/**
 * Replay ground speed (km per second of video) above which skipping the closest
 * satellite imagery zoom level produces a much cleaner, seam-free result
 * (e.g., >60 km in a 30 s video or >120 km in a 60 s video).
 */
export const FAST_REPLAY_KM_PER_SECOND = 2.0;

export function isFastReplayFlyover(totalDistanceMeters: number, routeDurationMs: number): boolean {
  if (!Number.isFinite(totalDistanceMeters) || !Number.isFinite(routeDurationMs) || routeDurationMs <= 0) {
    return false;
  }
  return totalDistanceMeters / routeDurationMs >= FAST_REPLAY_KM_PER_SECOND;
}

export const STUDIO_TILE_BUDGET = 600;

/**
 * Cloud GPU renderers (e.g., 24 GB NVIDIA L4) can hold far more imagery tiles
 * in VRAM than a laptop GPU, letting the uniform imagery zoom level extend all
 * the way to the distant horizon so satellite zoom-level colour seams stay out
 * of sight.
 */
export const CLOUD_STUDIO_TILE_BUDGET = 2400;

/** How far below the planned level a tile may be raised to it. */
const MAX_RAISED_LEVELS = 3;
export const CLOUD_MAX_RAISED_LEVELS = 5;

export function withStudioTileZoomPlan(base: TileZoomCalculator, plan: Pick<StudioTileZoomPlan, 'zoom' | 'fromZoom'>): TileZoomCalculator {
  return (zoom, distance2d, distanceZ, centerDistance, fov) => {
    const budgeted = base(zoom, distance2d, distanceZ, centerDistance, fov);
    // Only lock to the uniform route zoom when the camera itself is near the
    // route zoom, so zoomed-out intro/outro overviews never try to load route-level tiles.
    // During intro/outro zoom-ins, clamp tiles to at most `plan.zoom` and lift
    // any tile within 1 level of the current camera's target zoom so tiles
    // don't visibly snap in rings across the frame while flying in.
    if (zoom + 2.5 < plan.zoom) {
      const targetZ = Math.min(plan.zoom, Math.floor(zoom + 1));
      return Math.floor(budgeted) >= targetZ - 1 ? targetZ : budgeted;
    }
    return Math.floor(budgeted) >= plan.fromZoom ? plan.zoom : budgeted;
  };
}

/**
 * Pick the export's imagery level before recording.
 *
 * The level is the one that draws imagery at its native resolution at the
 * route camera's typical zoom (one higher for `high` detail). The uniform
 * region then grows towards the horizon for as long as the busiest planned
 * pose stays within `budget` tiles; if even the camera's own surroundings do
 * not fit, the level steps down. `maxTilesFor` returns the busiest pose's
 * tile count for a calculator. Returns null when nothing fits, which keeps
 * the distance-based Studio detail.
 */
export function planStudioTileZoom(options: {
  base: TileZoomCalculator;
  routeZooms: number[];
  maxTilesFor: (calculate: TileZoomCalculator) => number;
  /** Optional check returning the highest tile count at any single zoom level across planned poses. */
  maxTilesPerZoomFor?: (calculate: TileZoomCalculator) => number;
  detail?: StudioTileDetail;
  budget?: number;
  maxRaisedLevels?: number;
  /**
   * When true, prefer stepping down one imagery zoom level (`native - 1`) so
   * the uniform zoom band reaches the distant horizon instead of keeping
   * `native` with a close midground colour seam.
   */
  preferHorizonUniformity?: boolean;
  /** Optional shift applied to the starting zoom level (e.g. -1 to skip the closest zoom). */
  zoomOffset?: number;
  /** Zoom offset from the map's 512 px tile size to the source's 256 px tiles. */
  tileSizeZoomOffset?: number;
  /** Optional user/recipe custom tile zoom bounds and budgets. */
  tileZoomConfig?: TileZoomConfig | null;
}): StudioTileZoomPlan | null {
  const {
    base,
    routeZooms,
    maxTilesFor,
    maxTilesPerZoomFor,
    detail = 'standard',
    budget: defaultBudget = STUDIO_TILE_BUDGET,
    maxRaisedLevels = MAX_RAISED_LEVELS,
    preferHorizonUniformity = false,
    zoomOffset = 0,
    tileSizeZoomOffset = 1,
    tileZoomConfig,
  } = options;
  const custom = normalizeTileZoomConfig(tileZoomConfig);
  const budget = custom?.maxTiles ?? defaultBudget;
  const perZoomCap = custom?.maxTilesPerZoom ?? null;
  const clampedBase = custom ? withCustomTileZoom(base, custom) : base;

  const fits = (calculate: TileZoomCalculator): { ok: boolean; maxTiles: number } => {
    const maxTiles = maxTilesFor(calculate);
    if (maxTiles > budget) return { ok: false, maxTiles };
    if (perZoomCap !== null && maxTilesPerZoomFor && maxTilesPerZoomFor(calculate) > perZoomCap) {
      return { ok: false, maxTiles };
    }
    return { ok: true, maxTiles };
  };

  // If the user explicitly locked minZoom === maxZoom, honor that single level directly.
  if (custom?.minZoom != null && custom?.maxZoom != null && custom.minZoom === custom.maxZoom) {
    const lockedZoom = custom.minZoom;
    const calc = withCustomTileZoom(withStudioTileZoomPlan(clampedBase, { zoom: lockedZoom, fromZoom: 0 }), custom);
    return { zoom: lockedZoom, fromZoom: 0, maxTiles: maxTilesFor(calc) };
  }

  const zooms = routeZooms.filter(Number.isFinite).sort((a, b) => a - b);
  if (zooms.length === 0) return null;
  const median = zooms[Math.floor(zooms.length / 2)];
  const markerNative = Math.floor(median + tileSizeZoomOffset);
  let native = markerNative + (detail === 'high' ? 1 : 0) + zoomOffset;
  if (custom?.maxZoom != null) native = Math.min(native, custom.maxZoom);
  if (custom?.minZoom != null) native = Math.max(native, custom.minZoom);
  const minCandidateZoom = custom?.minZoom != null ? Math.max(custom.minZoom, native - 2) : native - 2;

  const buildCandidate = (zoom: number, fromZoom: number) =>
    custom ? withCustomTileZoom(withStudioTileZoomPlan(clampedBase, { zoom, fromZoom }), custom) : withStudioTileZoomPlan(clampedBase, { zoom, fromZoom });

  if (preferHorizonUniformity) {
    // Pass 1: prioritise pushing the colour seam all the way to the horizon
    // (covering 5, then 4, then 3 zoom levels below `zoom`), stepping down
    // from `native` to `native - 1` / `native - 2` before shrinking the horizon.
    const minHorizonSpan = Math.min(maxRaisedLevels, 3);
    for (let span = maxRaisedLevels; span >= minHorizonSpan; span -= 1) {
      for (let zoom = native; zoom >= minCandidateZoom; zoom -= 1) {
        const fromZoom = zoom - span;
        const result = fits(buildCandidate(zoom, fromZoom));
        if (result.ok) return { zoom, fromZoom, maxTiles: result.maxTiles };
      }
    }
  }

  // For High detail, require the uniform high-res band to cover at least the
  // marker's own zoom and two levels ahead (`fromZoom <= zoom - 2`) so
  // high-res tiles never pop in right in front of or behind the marker.
  // Standard keeps its full span fallback down to `fromZoom = zoom`.
  if (detail === 'high') {
    for (let minSpan = Math.min(maxRaisedLevels, 2); minSpan >= 1; minSpan -= 1) {
      for (let zoom = native; zoom >= minCandidateZoom; zoom -= 1) {
        const maxFromZoom = Math.min(zoom - minSpan, zoom > markerNative ? markerNative : zoom - minSpan);
        for (let fromZoom = zoom - maxRaisedLevels; fromZoom <= maxFromZoom; fromZoom += 1) {
          const result = fits(buildCandidate(zoom, fromZoom));
          if (result.ok) return { zoom, fromZoom, maxTiles: result.maxTiles };
        }
      }
    }
    return null;
  }

  for (let zoom = native; zoom >= minCandidateZoom; zoom -= 1) {
    for (let fromZoom = zoom - maxRaisedLevels; fromZoom <= zoom; fromZoom += 1) {
      const result = fits(buildCandidate(zoom, fromZoom));
      if (result.ok) return { zoom, fromZoom, maxTiles: result.maxTiles };
    }
  }
  return null;
}
