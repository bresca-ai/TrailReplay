import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawPicturePopup, getObjectCoverSourceRect, wrapCaption } from './drawPicturePopup';

const measure = (text: string) => text.length * 10;

describe('wrapCaption', () => {
  it('wraps words greedily within the width', () => {
    expect(wrapCaption(measure, 'aaa bbb ccc', 75, 2)).toEqual(['aaa bbb', 'ccc']);
  });

  it('clamps to the line limit with an ellipsis like line-clamp', () => {
    const lines = wrapCaption(measure, 'aaa bbb ccc ddd eee', 75, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('…')).toBe(true);
    expect(measure(lines[1])).toBeLessThanOrEqual(75);
  });

  it('returns nothing for an empty caption', () => {
    expect(wrapCaption(measure, '   ', 100, 2)).toEqual([]);
  });
});

describe('getObjectCoverSourceRect', () => {
  it('uses the whole photo when the box has its shape', () => {
    expect(getObjectCoverSourceRect(4000, 3000, 400, 300)).toEqual({ sx: 0, sy: 0, sw: 4000, sh: 3000 });
  });

  it('trims the sides of a photo wider than the box', () => {
    const rect = getObjectCoverSourceRect(4000, 2000, 300, 300);
    expect(rect).toEqual({ sx: 1000, sy: 0, sw: 2000, sh: 2000 });
  });
});

describe('drawPicturePopup', () => {
  afterEach(() => document.body.replaceChildren());

  function mountPopup({ loaded }: { loaded: boolean }) {
    const popup = document.createElement('div');
    popup.className = 'tr-picture-popup';
    popup.style.opacity = '1';
    popup.getBoundingClientRect = () => new DOMRect(100, 50, 400, 300);
    const image = document.createElement('img');
    Object.defineProperty(image, 'complete', { value: loaded });
    Object.defineProperty(image, 'naturalWidth', { value: loaded ? 800 : 0 });
    Object.defineProperty(image, 'naturalHeight', { value: loaded ? 600 : 0 });
    image.getBoundingClientRect = () => new DOMRect(104, 54, 392, 292);
    popup.appendChild(image);
    document.body.appendChild(popup);
    return image;
  }

  function fakeContext() {
    const noop = () => undefined;
    return {
      save: noop, restore: noop, beginPath: noop, moveTo: noop, arcTo: noop, closePath: noop,
      fill: noop, clip: noop, stroke: noop, fillRect: noop, fillText: noop,
      measureText: (text: string) => ({ width: text.length }),
      createLinearGradient: () => ({ addColorStop: noop }),
      drawImage: vi.fn(),
    };
  }

  const frame = { containerRect: new DOMRect(0, 0, 1000, 600), cropX: 0, cropY: 0, scaleToRecording: 2 };

  it('paints the loaded photo into its box on the recording', () => {
    const image = mountPopup({ loaded: true });
    const context = fakeContext();
    expect(drawPicturePopup(context as unknown as CanvasRenderingContext2D, frame)).toBe(true);
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    const [source, , , , , x, y, width, height] = context.drawImage.mock.calls[0];
    expect(source).toBe(image);
    expect([x, y, width, height]).toEqual([208, 108, 784, 584]);
  });

  it('leaves an unloaded photo to the html2canvas snapshot', () => {
    mountPopup({ loaded: false });
    const context = fakeContext();
    expect(drawPicturePopup(context as unknown as CanvasRenderingContext2D, frame)).toBe(false);
    expect(context.drawImage).not.toHaveBeenCalled();
  });
});
