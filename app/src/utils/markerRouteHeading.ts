import { calculateBearing } from './journeyUtils';

/** Projects [lon, lat] to screen pixels, e.g. `(c) => map.project(c)`. */
export type ScreenProjector = (coordinate: [number, number]) => { x: number; y: number };

/**
 * Below this screen length the painted trail is GPS detail rather than
 * direction: a dense track zig-zags inside a few pixels, and steering by the
 * one segment under the marker made the 3D figure twitch from frame to frame.
 */
export const MARKER_HEADING_MIN_PIXELS = 30;

/**
 * Heading of the painted trail under a marker, without looking ahead.
 *
 * With a `project` function the heading is the chord from the point on the
 * trail at least `minPixels` behind the marker (on screen) to the marker, so it
 * follows the line a viewer sees instead of sub-pixel GPS noise; it falls back
 * to the segment under the marker when the trail behind is shorter than that.
 */
export function markerRouteHeading(
  coordinates: number[][],
  position: readonly number[] | null,
  project?: ScreenProjector,
  minPixels = MARKER_HEADING_MIN_PIXELS,
): number | null {
  if (!position || coordinates.length < 2) return null;
  const longitudeScale = Math.cos(position[1] * Math.PI / 180);
  let bestDistance = Infinity;
  let bestIndex = -1;
  // Search backwards so an overlapping trail uses the most recently travelled segment.
  for (let i = coordinates.length - 2; i >= 0; i--) {
    const from = coordinates[i], to = coordinates[i + 1];
    const dx = (to[0] - from[0]) * longitudeScale, dy = to[1] - from[1];
    const lengthSquared = dx * dx + dy * dy;
    if (!Number.isFinite(lengthSquared) || lengthSquared < 1e-24) continue;
    const px = (position[0] - from[0]) * longitudeScale, py = position[1] - from[1];
    const fraction = Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared));
    const distance = (px - fraction * dx) ** 2 + (py - fraction * dy) ** 2;
    if (distance < bestDistance) { bestDistance = distance; bestIndex = i; }
    if (distance < 1e-24) break;
  }
  if (bestIndex < 0) return null;

  const segmentHeading = () => {
    const from = coordinates[bestIndex], to = coordinates[bestIndex + 1];
    return calculateBearing({ lon: from[0], lat: from[1] }, { lon: to[0], lat: to[1] });
  };
  if (!project || !(minPixels > 0)) return segmentHeading();

  const here = project([position[0], position[1]]);
  if (!Number.isFinite(here.x) || !Number.isFinite(here.y)) return segmentHeading();
  let prevPoint: readonly number[] = position;
  let prevDist = 0;
  for (let i = bestIndex; i >= 0; i--) {
    const point = coordinates[i];
    const screen = project([point[0], point[1]]);
    const dist = Math.hypot(screen.x - here.x, screen.y - here.y);
    if (dist >= minPixels) {
      // Interpolate the exact point at `minPixels` along this segment so the
      // chord heading slides continuously instead of popping between vertices.
      const span = dist - prevDist;
      const fraction = span > 1e-6 ? Math.max(0, Math.min(1, (minPixels - prevDist) / span)) : 1;
      const lon = prevPoint[0] + (point[0] - prevPoint[0]) * fraction;
      const lat = prevPoint[1] + (point[1] - prevPoint[1]) * fraction;
      return calculateBearing({ lon, lat }, { lon: position[0], lat: position[1] });
    }
    prevPoint = point;
    prevDist = dist;
  }
  return segmentHeading();
}
