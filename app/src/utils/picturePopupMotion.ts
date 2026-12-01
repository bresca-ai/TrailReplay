/**
 * How a photo popup moves, as a pure function of the hold clock so the live
 * preview and a deterministic export produce identical frames.
 *
 * The photo grows out of its own pin on the map into the centre, rests there
 * with a slow push-in (Ken Burns), then shrinks back into the pin. Tying the
 * photo to the pin tells the viewer where it was taken, and the map dims a
 * little behind it so the photo, not the stats or the route, is what reads.
 */

/** Where the photo's pin sits relative to the centred popup, in CSS px. */
export interface PicturePopupOrigin {
  /** Pin centre minus popup centre. */
  dx: number;
  dy: number;
  /** Pin width / popup width: the scale at which the popup covers the pin. */
  scale: number;
}

export interface PicturePopupMotion {
  opacity: number;
  translateX: number;
  translateY: number;
  scale: number;
  /** Push-in applied to the photo inside its frame. */
  imageScale: number;
  /** Opacity of the black scrim over the map behind the popup (0..SCRIM_OPACITY). */
  scrimOpacity: number;
}

export const PICTURE_REVEAL_MS = 650;
export const PICTURE_EXIT_MS = 450;
export const PICTURE_SCRIM_OPACITY = 0.35;
export const PICTURE_KEN_BURNS_SCALE = 0.05;
/** Without a pin on screen the photo rises gently from slightly smaller. */
const FALLBACK_ORIGIN: PicturePopupOrigin = { dx: 0, dy: 18, scale: 0.92 };
const MIN_ORIGIN_SCALE = 0.04;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInCubic = (t: number) => t ** 3;
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

/**
 * Short holds keep a still moment in the middle: reveal and exit together
 * never take more than 60% of the hold.
 */
function phaseDurations(displayDuration: number) {
  const budget = Math.max(0, displayDuration) * 0.6;
  const wanted = PICTURE_REVEAL_MS + PICTURE_EXIT_MS;
  const factor = wanted > budget ? budget / wanted : 1;
  return { reveal: PICTURE_REVEAL_MS * factor, exit: PICTURE_EXIT_MS * factor };
}

export function getPicturePopupMotion(
  elapsedMs: number,
  displayDuration: number,
  origin?: PicturePopupOrigin | null,
): PicturePopupMotion {
  const from = origin && Number.isFinite(origin.dx) && Number.isFinite(origin.dy) && origin.scale > 0
    ? { ...origin, scale: Math.max(MIN_ORIGIN_SCALE, Math.min(1, origin.scale)) }
    : FALLBACK_ORIGIN;
  const fromPin = from !== FALLBACK_ORIGIN;
  const elapsed = Math.max(0, elapsedMs);
  const duration = Math.max(1, displayDuration);
  const { reveal, exit } = phaseDurations(duration);
  const exitStart = duration - exit;

  // 0 = at the pin (or fallback start), 1 = resting in the centre.
  let presence = 1;
  if (reveal > 0 && elapsed < reveal) presence = easeOutCubic(clamp01(elapsed / reveal));
  else if (exit > 0 && elapsed > exitStart) presence = 1 - easeInCubic(clamp01((elapsed - exitStart) / exit));

  // Emerging from a pin the photo is visible almost at once (the pin already
  // shows its thumbnail); the fallback simply fades.
  const opacity = fromPin ? clamp01(presence * 3) : presence;

  return {
    opacity,
    translateX: from.dx * (1 - presence) + 0, // + 0 avoids -0 in styles
    translateY: from.dy * (1 - presence) + 0,
    scale: from.scale + (1 - from.scale) * presence,
    imageScale: 1 + PICTURE_KEN_BURNS_SCALE * easeInOutSine(clamp01(elapsed / duration)),
    scrimOpacity: PICTURE_SCRIM_OPACITY * presence,
  };
}
