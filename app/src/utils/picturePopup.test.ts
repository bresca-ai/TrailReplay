import { describe, expect, it } from 'vitest';
import { fitMediaBox, getPicturePopupLayout, PICTURE_POPUP_MAX_HEIGHT, PICTURE_POPUP_MAX_WIDTH } from './picturePopup';

describe('getPicturePopupLayout', () => {
  it('centers a near-fullscreen box in the map container when no export frame is active', () => {
    const layout = getPicturePopupLayout();

    expect(layout.isExportSafe).toBe(false);
    expect(layout.imageBoxWidth).toBe('97%');
    expect(layout.imageBoxHeight).toBe('95%');
    expect(layout.popupStyle).toEqual({
      left: '50%',
      top: '50%',
      transform: 'translate(-50%, -50%)',
    });
  });

  it('centers a near-fullscreen box inside the exported crop frame, in CSS px', () => {
    const layout = getPicturePopupLayout({
      left: 0,
      right: 120,
      top: 0,
      bottom: 80,
      frameWidth: 720,
      frameHeight: 405,
    });

    expect(layout.isExportSafe).toBe(true);
    expect(layout.imageBoxWidth).toBe(720 * 0.97);
    expect(layout.imageBoxHeight).toBe(405 * 0.95);
    expect(layout.popupStyle).toEqual({
      left: 360,
      top: 202.5,
      transform: 'translate(-50%, -50%)',
    });
  });

  it('accounts for asymmetric crop bars when centering', () => {
    const layout = getPicturePopupLayout({
      left: 40,
      right: 0,
      top: 100,
      bottom: 100,
      frameWidth: 230,
      frameHeight: 409,
    });

    expect(layout.popupStyle.left).toBe(40 + 230 / 2);
    expect(layout.popupStyle.top).toBe(100 + 409 / 2);
  });
});

describe('getPicturePopupLayout with a known photo shape', () => {
  const frame = { left: 0, right: 0, top: 0, bottom: 0, frameWidth: 1600, frameHeight: 900 };

  it('hugs a portrait photo instead of drawing a full-screen frame around it', () => {
    const layout = getPicturePopupLayout(frame, { mediaAspect: 3 / 4 });
    expect(layout.imageBoxHeight).toBeCloseTo(900 * PICTURE_POPUP_MAX_HEIGHT);
    expect(layout.imageBoxWidth).toBeCloseTo(900 * PICTURE_POPUP_MAX_HEIGHT * 3 / 4);
    expect(layout.popupStyle).toEqual({ left: 800, top: 450, transform: 'translate(-50%, -50%)' });
  });

  it('limits a wide panorama by the frame width', () => {
    const layout = getPicturePopupLayout(frame, { mediaAspect: 4 });
    expect(layout.imageBoxWidth).toBeCloseTo(1600 * PICTURE_POPUP_MAX_WIDTH);
    expect(layout.imageBoxHeight).toBeCloseTo(1600 * PICTURE_POPUP_MAX_WIDTH / 4);
  });

  it('fits the live map container in px once it has been measured', () => {
    const layout = getPicturePopupLayout(null, { mediaAspect: 16 / 9, containerSize: { width: 1000, height: 1000 } });
    expect(layout.isExportSafe).toBe(false);
    expect(layout.imageBoxWidth).toBeCloseTo(1000 * PICTURE_POPUP_MAX_WIDTH);
    expect(layout.imageBoxHeight).toBeCloseTo(1000 * PICTURE_POPUP_MAX_WIDTH * 9 / 16);
  });

  it('keeps the old box until the live container size is known', () => {
    expect(getPicturePopupLayout(null, { mediaAspect: 1.5 }).imageBoxWidth).toBe('97%');
  });

  it('fitMediaBox never exceeds either limit', () => {
    for (const aspect of [0.3, 0.75, 1, 1.78, 3]) {
      const box = fitMediaBox(1280, 720, aspect);
      expect(box.width).toBeLessThanOrEqual(1280 * PICTURE_POPUP_MAX_WIDTH + 1e-9);
      expect(box.height).toBeLessThanOrEqual(720 * PICTURE_POPUP_MAX_HEIGHT + 1e-9);
      expect(box.width / box.height).toBeCloseTo(aspect);
    }
  });
});
