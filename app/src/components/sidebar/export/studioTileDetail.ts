/** MapLibre's tile zoom calculator receives projected camera distances. */
export type TileZoomCalculator = (zoom: number, distance2d: number, distanceZ: number, centerDistance: number, fov: number) => number;

/** How much basemap imagery detail a Studio export requests. */
export type StudioTileDetail = 'standard' | 'high';
export const STUDIO_TILE_DETAILS: readonly StudioTileDetail[] = ['standard', 'high'];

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
    if (detail === 'high') return budgeted + 1;
    return budgeted + standardDetailWeight(distance2d, distanceZ, centerDistance);
  };
}
