/** Heading is measured clockwise from north, and time is in replay milliseconds. */
export interface MarkerSteeringState { heading: number; timeMs: number }
// Adaptive exponential steering:
// - Small heading changes (< 45 deg, typical GPS/road wiggle on fast flyovers)
//   use a calmer time constant (320 ms) so back-and-forth wiggles cancel out
//   instead of making the 3D figure twitch.
// - Larger turns (>= 45 deg, real corners and hairpins) ramp smoothly down to
//   a fast time constant (95 ms) so the marker turns crisply into corners.
// Sub-stepping in small fixed increments keeps the nonlinear curve independent
// of frame rate across live playback and 30/60 fps exports.
export const MARKER_TURN_TIME_CONSTANT_MS = 95;
export const MARKER_CALM_TIME_CONSTANT_MS = 320;
const HEADING_DEADBAND_DEGREES = 3.5;
const FAST_TURN_ANGLE_DEGREES = 45;
const INTEGRATION_SUBSTEP_MS = 5;
const SEEK_RESET_MS = 2000;

function adaptiveTimeConstantMs(absDeltaDeg: number): number {
  if (absDeltaDeg >= FAST_TURN_ANGLE_DEGREES) return MARKER_TURN_TIME_CONSTANT_MS;
  const t = Math.max(0, Math.min(1, (absDeltaDeg - HEADING_DEADBAND_DEGREES) / (FAST_TURN_ANGLE_DEGREES - HEADING_DEADBAND_DEGREES)));
  const smooth = t * t * (3 - 2 * t);
  return MARKER_CALM_TIME_CONSTANT_MS + (MARKER_TURN_TIME_CONSTANT_MS - MARKER_CALM_TIME_CONSTANT_MS) * smooth;
}

export function steerMarker(previous: MarkerSteeringState | null, target: number, timeMs: number): MarkerSteeringState {
  const targetHeading = ((target % 360) + 360) % 360;
  if (!previous || !Number.isFinite(previous.timeMs) || timeMs < previous.timeMs || timeMs - previous.timeMs > SEEK_RESET_MS) {
    return { heading: targetHeading, timeMs };
  }
  let remainingMs = timeMs - previous.timeMs;
  if (remainingMs <= 0) return { heading: previous.heading, timeMs };

  let current = previous.heading;
  while (remainingMs > 1e-6) {
    const dt = Math.min(remainingMs, INTEGRATION_SUBSTEP_MS);
    const delta = ((targetHeading - current + 540) % 360) - 180;
    const absDelta = Math.abs(delta);
    if (absDelta <= HEADING_DEADBAND_DEGREES) break;
    const tau = adaptiveTimeConstantMs(absDelta);
    current = ((current + delta * (1 - Math.exp(-dt / tau))) % 360 + 360) % 360;
    remainingMs -= dt;
  }
  return { heading: current, timeMs };
}
