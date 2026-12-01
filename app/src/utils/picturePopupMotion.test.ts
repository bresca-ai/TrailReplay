import { describe, expect, it } from 'vitest';
import { getPicturePopupMotion, PICTURE_EXIT_MS, PICTURE_KEN_BURNS_SCALE, PICTURE_REVEAL_MS, PICTURE_SCRIM_OPACITY } from './picturePopupMotion';

const pin = { dx: -300, dy: 200, scale: 0.05 };

describe('getPicturePopupMotion', () => {
  it('starts on the pin, at pin size', () => {
    const start = getPicturePopupMotion(0, 4000, pin);
    expect(start).toMatchObject({ translateX: -300, translateY: 200, scale: 0.05, opacity: 0, scrimOpacity: 0 });
  });

  it('rests centred and full size between reveal and exit', () => {
    const rest = getPicturePopupMotion(2000, 4000, pin);
    expect(rest).toMatchObject({ translateX: 0, translateY: 0, scale: 1, opacity: 1, scrimOpacity: PICTURE_SCRIM_OPACITY });
  });

  it('returns to the pin at the end of the hold', () => {
    const end = getPicturePopupMotion(4000, 4000, pin);
    expect(end.translateX).toBeCloseTo(-300);
    expect(end.scale).toBeCloseTo(0.05);
    expect(end.opacity).toBeCloseTo(0);
  });

  it('moves monotonically towards the centre during the reveal', () => {
    let previous = Infinity;
    for (let t = 0; t <= PICTURE_REVEAL_MS; t += 25) {
      const distance = Math.hypot(getPicturePopupMotion(t, 4000, pin).translateX, getPicturePopupMotion(t, 4000, pin).translateY);
      expect(distance).toBeLessThanOrEqual(previous);
      previous = distance;
    }
  });

  it('pushes in slowly and only forwards over the hold', () => {
    const samples = [0, 1000, 2000, 3000, 4000].map((t) => getPicturePopupMotion(t, 4000, pin).imageScale);
    expect(samples[0]).toBe(1);
    expect(samples[4]).toBeCloseTo(1 + PICTURE_KEN_BURNS_SCALE);
    samples.slice(1).forEach((value, i) => expect(value).toBeGreaterThanOrEqual(samples[i]));
  });

  it('keeps a still moment in very short holds', () => {
    const duration = 1000;
    const restAt = getPicturePopupMotion(duration * 0.5, duration, pin);
    expect(restAt.scale).toBe(1);
    expect((PICTURE_REVEAL_MS + PICTURE_EXIT_MS)).toBeGreaterThan(duration * 0.6);
  });

  it('fades up from slightly smaller when the pin is not on screen', () => {
    const start = getPicturePopupMotion(0, 4000, null);
    expect(start.opacity).toBe(0);
    expect(start.scale).toBeGreaterThan(0.8);
    expect(start.translateX).toBe(0);
  });
});
