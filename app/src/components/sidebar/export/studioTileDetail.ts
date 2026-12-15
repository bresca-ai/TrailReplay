/** MapLibre's tile zoom calculator receives projected camera distances. */
export type TileZoomCalculator = (zoom: number, distance2d: number, distanceZ: number, centerDistance: number, fov: number) => number;

/** How much basemap imagery detail a Studio export requests. */
export type StudioTileDetail = 'standard' | 'high' | 'maximum';
export const STUDIO_TILE_DETAILS: readonly StudioTileDetail[] = ['standard', 'high', 'maximum'];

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
 * - `high`: one extra zoom level everywhere, horizon included (~1.8× the
 *   tiles of standard on steep shots).
 * - `maximum`: never coarser than the zoom at the camera target, plus the
 *   standard foreground boost (~10× the tiles of standard on steep 4K shots).
 *
 * MapLibre still caps every tile at the source's own maximum zoom.
 */
export function withStudioForegroundDetail(base: TileZoomCalculator, detail: StudioTileDetail = 'standard'): TileZoomCalculator {
  return (zoom, distance2d, distanceZ, centerDistance, fov) => {
    const budgeted = base(zoom, distance2d, distanceZ, centerDistance, fov);
    if (detail === 'high') return budgeted + 1;
    const standard = budgeted + standardDetailWeight(distance2d, distanceZ, centerDistance);
    return detail === 'maximum' ? Math.max(standard, zoom) : standard;
  };
}
