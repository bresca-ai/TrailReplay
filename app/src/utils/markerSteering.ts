/** Heading is measured clockwise from north, and time is in replay milliseconds. */
export interface MarkerSteeringState { heading: number; timeMs: number }
// The figure eases toward the trail heading with this time constant instead of
// snapping to it at a fixed turn rate: on a dense track that snap happened on
// almost every frame and read as a twitch. Exponential easing is independent of
// the frame rate, so live playback and a 30 or 60 fps export turn the same, and
// it still comes round a hairpin in about half a second.
export const MARKER_TURN_TIME_CONSTANT_MS = 110;
const HEADING_DEADBAND_DEGREES = 2;
const SEEK_RESET_MS = 2000;

export function steerMarker(previous: MarkerSteeringState | null, target: number, timeMs: number): MarkerSteeringState {
  const heading = ((target % 360) + 360) % 360;
  if (!previous || !Number.isFinite(previous.timeMs) || timeMs < previous.timeMs || timeMs - previous.timeMs > SEEK_RESET_MS) {
    return { heading, timeMs };
  }
  const delta = ((heading - previous.heading + 540) % 360) - 180;
  if (Math.abs(delta) <= HEADING_DEADBAND_DEGREES) return { heading: previous.heading, timeMs };
  const step = delta * (1 - Math.exp(-(timeMs - previous.timeMs) / MARKER_TURN_TIME_CONSTANT_MS));
  return { heading: ((previous.heading + step) % 360 + 360) % 360, timeMs };
}
