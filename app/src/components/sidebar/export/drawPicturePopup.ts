import { getPopupOverlayDrawRect, isDrawableRect } from './exportOverlay';

type Rect = { left: number; top: number; width: number; height: number };

export interface PicturePopupDrawFrame {
  containerRect: Rect;
  cropX: number;
  cropY: number;
  scaleToRecording: number;
}

/** The live popup's loaded photo, when the export can draw it natively. */
export function getDrawablePicturePopup(root: ParentNode = document) {
  const popup = root.querySelector('.tr-picture-popup') as HTMLElement | null;
  const image = popup?.querySelector('img') as HTMLImageElement | null;
  if (!popup || !image || !image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
  return { popup, image };
}

/**
 * Source rectangle that crops an image the way CSS `object-fit: cover` does
 * for a box of the given shape. The popup box already takes the photo's shape
 * (see `getPicturePopupLayout`), so in practice this only trims the few pixels
 * the box's border adds.
 */
export function getObjectCoverSourceRect(naturalWidth: number, naturalHeight: number, boxWidth: number, boxHeight: number) {
  if (naturalWidth <= 0 || naturalHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) {
    return { sx: 0, sy: 0, sw: naturalWidth, sh: naturalHeight };
  }
  const boxAspect = boxWidth / boxHeight;
  const imageAspect = naturalWidth / naturalHeight;
  if (imageAspect > boxAspect) {
    const sw = naturalHeight * boxAspect;
    return { sx: (naturalWidth - sw) / 2, sy: 0, sw, sh: naturalHeight };
  }
  const sh = naturalWidth / boxAspect;
  return { sx: 0, sy: (naturalHeight - sh) / 2, sw: naturalWidth, sh };
}

/** Greedy word wrap, clamped to `maxLines` with an ellipsis like CSS line-clamp. */
export function wrapCaption(
  measure: (text: string) => number,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  let index = 0;
  for (; index < words.length; index += 1) {
    const next = line ? `${line} ${words[index]}` : words[index];
    if (line && measure(next) > maxWidth) {
      lines.push(line);
      line = words[index];
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines.length < maxLines) {
    if (line) lines.push(line);
    return lines;
  }
  // Clamped: the last kept line ends with an ellipsis.
  let last = lines[maxLines - 1];
  while (last.length > 0 && measure(`${last}…`) > maxWidth) last = last.slice(0, -1).trimEnd();
  lines[maxLines - 1] = `${last}…`;
  return lines;
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

/**
 * Paints the live photo popup straight onto an encoded frame: frame, photo
 * and caption, at the popup's current opacity and reveal scale.
 *
 * It runs on every encoded frame, after the stats, elevation profile and
 * markers, so the photo is in front of everything exactly as in the live view
 * (where the popup has the highest z-index). It used to be baked into the
 * cached html2canvas snapshot underneath the per-frame stats values and
 * elevation fill, which then painted over the photo, and its reveal only
 * advanced when that snapshot was refreshed.
 *
 * Returns false when there is no loaded photo to draw (no popup, placeholder
 * or broken image); the snapshot then carries the popup instead.
 */
export function drawPicturePopup(context: CanvasRenderingContext2D, frame: PicturePopupDrawFrame, root: ParentNode = document): boolean {
  // The scrim dims the whole frame behind the popup, whichever way the popup itself is drawn.
  const scrim = root.querySelector('[data-picture-scrim]') as HTMLElement | null;
  const scrimOpacity = Number.parseFloat(scrim?.style.opacity || '0');
  if (scrimOpacity > 0) {
    context.save();
    context.globalAlpha = Math.min(1, scrimOpacity);
    context.fillStyle = '#000000';
    context.fillRect(0, 0, context.canvas?.width ?? 0, context.canvas?.height ?? 0);
    context.restore();
  }

  const drawable = getDrawablePicturePopup(root);
  if (!drawable) return false;
  const { popup, image } = drawable;

  const opacity = Number.parseFloat(popup.style.opacity || '1');
  if (!(opacity > 0)) return true;

  const box = getPopupOverlayDrawRect({ ...frame, popupRect: popup.getBoundingClientRect() });
  // The photo is clipped by its frame; the <img> itself can be larger while
  // the slow push-in (Ken Burns) scales it.
  const frameElement = (image.closest('[data-picture-frame]') as HTMLElement | null) ?? image;
  const clipBox = getPopupOverlayDrawRect({ ...frame, popupRect: frameElement.getBoundingClientRect() });
  const imageBox = getPopupOverlayDrawRect({ ...frame, popupRect: image.getBoundingClientRect() });
  if (!isDrawableRect(box) || !isDrawableRect(clipBox) || !isDrawableRect(imageBox)) return true;

  // CSS px -> recording px, including the popup's reveal scale transform.
  const layoutWidth = popup.offsetWidth;
  const s = layoutWidth > 0 ? box.drawWidth / layoutWidth : frame.scaleToRecording;

  context.save();
  context.globalAlpha = Math.min(1, opacity);

  // Frame: translucent backing + photo + light edge (rounded-xl, border-[3px] white/90).
  roundedRect(context, box.drawX, box.drawY, box.drawWidth, box.drawHeight, 12 * s);
  context.fillStyle = 'rgba(0, 0, 0, 0.4)';
  context.fill();

  context.save();
  roundedRect(context, clipBox.drawX, clipBox.drawY, clipBox.drawWidth, clipBox.drawHeight, 8 * s);
  context.clip();
  const source = getObjectCoverSourceRect(image.naturalWidth, image.naturalHeight, imageBox.drawWidth, imageBox.drawHeight);
  context.drawImage(image, source.sx, source.sy, source.sw, source.sh, imageBox.drawX, imageBox.drawY, imageBox.drawWidth, imageBox.drawHeight);

  const caption = popup.querySelector('[data-picture-caption]') as HTMLElement | null;
  const captionText = caption?.textContent?.trim();
  if (caption && captionText) {
    const area = getPopupOverlayDrawRect({ ...frame, popupRect: caption.getBoundingClientRect() });
    if (isDrawableRect(area)) {
      const gradient = context.createLinearGradient(0, area.drawY + area.drawHeight, 0, area.drawY);
      gradient.addColorStop(0, 'rgba(0, 0, 0, 0.75)');
      gradient.addColorStop(0.5, 'rgba(0, 0, 0, 0.4)');
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      context.fillStyle = gradient;
      context.fillRect(area.drawX, area.drawY, area.drawWidth, area.drawHeight);

      const paragraph = (caption.querySelector('p') as HTMLElement | null) ?? caption;
      const style = getComputedStyle(paragraph);
      const fontSize = (Number.parseFloat(style.fontSize) || 14) * s;
      const lineHeight = (Number.parseFloat(style.lineHeight) || (Number.parseFloat(style.fontSize) || 14) * 1.625) * s;
      const textBox = getPopupOverlayDrawRect({ ...frame, popupRect: paragraph.getBoundingClientRect() });
      context.font = `${style.fontWeight || '500'} ${fontSize}px ${style.fontFamily || 'sans-serif'}`;
      const maxWidth = textBox.drawWidth > 0 ? textBox.drawWidth : area.drawWidth * 0.9;
      const lines = wrapCaption((text) => context.measureText(text).width, captionText, maxWidth, 2);
      const centerX = textBox.drawWidth > 0 ? textBox.drawX + textBox.drawWidth / 2 : area.drawX + area.drawWidth / 2;
      const bottom = textBox.drawHeight > 0 ? textBox.drawY + textBox.drawHeight : area.drawY + area.drawHeight - 16 * s;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#ffffff';
      context.shadowColor = 'rgba(0, 0, 0, 0.5)';
      context.shadowBlur = 4 * s;
      context.shadowOffsetY = 2 * s;
      lines.forEach((line, index) => {
        const y = bottom - (lines.length - index - 0.5) * lineHeight;
        context.fillText(line, centerX, y, maxWidth);
      });
    }
  }
  context.restore();

  const border = 3 * s;
  roundedRect(context, box.drawX + border / 2, box.drawY + border / 2, box.drawWidth - border, box.drawHeight - border, 12 * s - border / 2);
  context.lineWidth = border;
  context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  context.stroke();

  context.restore();
  return true;
}
