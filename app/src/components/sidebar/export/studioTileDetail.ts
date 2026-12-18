/** MapLibre's tile zoom calculator receives projected camera distances. */
export type TileZoomCalculator = (zoom: number, distance2d: number, distanceZ: number, centerDistance: number, fov: number) => number;

/** How much basemap imagery detail a Studio export requests. */
export type StudioTileDetail = 'smooth' | 'standard' | 'high';
export const STUDIO_TILE_DETAILS: readonly StudioTileDetail[] = ['smooth', 'standard', 'high'];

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
    if (detail === 'high') return budgeted + 1;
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
}): StudioTileZoomPlan | null {
  const {
    base,
    routeZooms,
    maxTilesFor,
    detail = 'standard',
    budget = STUDIO_TILE_BUDGET,
    maxRaisedLevels = MAX_RAISED_LEVELS,
    preferHorizonUniformity = false,
    zoomOffset = 0,
    tileSizeZoomOffset = 1,
  } = options;
  const zooms = routeZooms.filter(Number.isFinite).sort((a, b) => a - b);
  if (zooms.length === 0) return null;
  const median = zooms[Math.floor(zooms.length / 2)];
  const native = Math.floor(median + tileSizeZoomOffset) + (detail === 'high' ? 1 : 0) + zoomOffset;

  if (preferHorizonUniformity) {
    // Pass 1: prioritise pushing the colour seam all the way to the horizon
    // (covering 5, then 4, then 3 zoom levels below `zoom`), stepping down
    // from `native` to `native - 1` / `native - 2` before shrinking the horizon.
    const minHorizonSpan = Math.min(maxRaisedLevels, 3);
    for (let span = maxRaisedLevels; span >= minHorizonSpan; span -= 1) {
      for (let zoom = native; zoom >= native - 2; zoom -= 1) {
        const fromZoom = zoom - span;
        const maxTiles = maxTilesFor(withStudioTileZoomPlan(base, { zoom, fromZoom }));
        if (maxTiles <= budget) return { zoom, fromZoom, maxTiles };
      }
    }
  }

  for (let zoom = native; zoom >= native - 2; zoom -= 1) {
    for (let fromZoom = zoom - maxRaisedLevels; fromZoom <= zoom; fromZoom += 1) {
      const maxTiles = maxTilesFor(withStudioTileZoomPlan(base, { zoom, fromZoom }));
      if (maxTiles <= budget) return { zoom, fromZoom, maxTiles };
    }
  }
  return null;
}
