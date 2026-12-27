import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PictureAnnotation } from '@/types';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import {
  getPicturePopupLayout,
  type PicturePopupExportFrame,
} from '@/utils/picturePopup';
import { ImageOff, Link2 } from 'lucide-react';
import { getPicturePopupMotion, type PicturePopupOrigin } from '@/utils/picturePopupMotion';

interface PicturePopupProps {
  picture: PictureAnnotation;
  onClose?: () => void;
  exportFrame?: PicturePopupExportFrame | null;
  playbackCurrentTime?: number;
  onElapsedChange?: (elapsedMs: number | null) => void;
}

export function PicturePopup({ picture, onClose, exportFrame, playbackCurrentTime, onElapsedChange }: PicturePopupProps) {
  const { t } = useI18n();
  const relinkPictureFile = useAppStore((state) => state.relinkPictureFile);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [imageSrc, setImageSrc] = useState(picture.url);
  const progressIntervalRef = useRef<number | null>(null);
  const fallbackImageUrlRef = useRef<string | null>(null);
  const playbackPopupStartTimeRef = useRef<number | null>(null);
  const hasClosedRef = useRef(false);
  const relinkInputRef = useRef<HTMLInputElement>(null);

  const displayDuration = picture.displayDuration || 3000;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [mediaAspect, setMediaAspect] = useState<number | null>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null);
  const { imageBoxWidth, imageBoxHeight, popupStyle } = getPicturePopupLayout(exportFrame, { mediaAspect, containerSize });
  // Until the photo's shape is known the box would briefly be a full-screen
  // frame, so keep it invisible rather than flashing the wrong size.
  const waitingForShape = !picture.isPlaceholder && Boolean(imageSrc) && mediaAspect === null;

  // Where the photo's pin is, so the photo can grow out of it and return to it.
  // The map is paused during a photo hold, so measuring once per layout holds.
  const [origin, setOrigin] = useState<PicturePopupOrigin | null>(null);
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const pin = document.querySelector(`.tr-picture-marker[data-picture-id="${CSS.escape(picture.id)}"]`);
    if (!wrapper || !pin) { setOrigin(null); return; }
    const box = wrapper.getBoundingClientRect();
    const pinRect = pin.getBoundingClientRect();
    const parentRect = wrapper.parentElement?.getBoundingClientRect();
    const pinCenterX = pinRect.left + pinRect.width / 2;
    const pinCenterY = pinRect.top + pinRect.height / 2;
    const visible = parentRect
      && pinCenterX >= parentRect.left && pinCenterX <= parentRect.right
      && pinCenterY >= parentRect.top && pinCenterY <= parentRect.bottom;
    if (!visible || box.width <= 0 || pinRect.width <= 0) { setOrigin(null); return; }
    setOrigin({
      dx: pinCenterX - (box.left + box.width / 2),
      dy: pinCenterY - (box.top + box.height / 2),
      scale: pinRect.width / box.width,
    });
  }, [picture.id, imageBoxWidth, imageBoxHeight]);

  useEffect(() => {
    if (exportFrame) return;
    const parent = wrapperRef.current?.parentElement;
    if (!parent) return;
    const measure = () => setContainerSize({ width: parent.clientWidth, height: parent.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [exportFrame]);

  useEffect(() => () => {
    if (fallbackImageUrlRef.current !== null) {
      URL.revokeObjectURL(fallbackImageUrlRef.current);
      fallbackImageUrlRef.current = null;
    }
  }, []);

  const clearProgressLoop = useCallback(() => {
    if (progressIntervalRef.current !== null) {
      window.cancelAnimationFrame(progressIntervalRef.current);
      progressIntervalRef.current = null;
    }
  }, []);

  const requestClose = useCallback(() => {
    if (hasClosedRef.current) return;
    hasClosedRef.current = true;
    clearProgressLoop();
    onClose?.();
  }, [clearProgressLoop, onClose]);

  // Wall-clock path: drives the live preview when playback isn't a
  // deterministic export. Uses requestAnimationFrame so the reveal, slow
  // Ken Burns push-in, and exit stay synced to the display refresh rate
  // instead of juddering on a 30 ms setInterval.
  useEffect(() => {
    if (playbackCurrentTime !== undefined) return;

    const startTime = Date.now();
    const step = () => {
      const elapsed = Math.min(displayDuration, Math.max(0, Date.now() - startTime));
      setElapsedMs(elapsed);
      onElapsedChange?.(elapsed);

      if (elapsed >= displayDuration) {
        requestClose();
        return;
      }
      progressIntervalRef.current = window.requestAnimationFrame(step);
    };
    progressIntervalRef.current = window.requestAnimationFrame(step);

    return () => {
      clearProgressLoop();
      onElapsedChange?.(null);
    };
  }, [clearProgressLoop, displayDuration, playbackCurrentTime, requestClose, onElapsedChange]);

  // Deterministic-export path: driven off the replay clock so the zoom
  // animation bakes into exported frames instead of jumping straight to
  // "visible" the way the previous implementation did.
  useEffect(() => {
    if (playbackCurrentTime === undefined) return;

    if (playbackPopupStartTimeRef.current === null) {
      playbackPopupStartTimeRef.current = playbackCurrentTime;
    }

    const elapsed = Math.max(0, playbackCurrentTime - playbackPopupStartTimeRef.current);
    setElapsedMs(elapsed);

    if (elapsed >= displayDuration) {
      requestClose();
    }
  }, [displayDuration, playbackCurrentTime, requestClose]);

  const motion = getPicturePopupMotion(elapsedMs, displayDuration, origin);
  const opacity = waitingForShape ? 0 : motion.opacity;
  const scrimOpacity = waitingForShape ? 0 : motion.scrimOpacity;

  return (
    <div className="tr-picture-stage absolute inset-0 pointer-events-none">
    {/* Dims the map (and stats) behind the photo; the export repaints it
        from this element's opacity (drawPicturePopup). */}
    <div data-picture-scrim aria-hidden="true" className="pointer-events-none absolute inset-0 z-[199] bg-black" style={{ opacity: scrimOpacity }} />
    <div ref={wrapperRef} className="absolute z-[200] pointer-events-auto" style={{ ...popupStyle, width: imageBoxWidth, height: imageBoxHeight }}>
      {/* Box in the photo's own shape (see getPicturePopupLayout), with a
          clean light edge. The photo fills the box for an uninterrupted image.
          Opacity, scale, and position are derived from the hold clock (see
          `getPicturePopupMotion`) rather than a CSS transition, so exported
          frames match the live preview: a CSS transition runs on wall-clock
          time and finishes long before a slow export has captured it.
          Note: the size lives on the *outer* wrapper (whose percentage
          values resolve against the map container, a definite-size
          ancestor) rather than here — an absolutely-positioned box with no
          explicit size shrink-wraps its content, and shrink-to-fit sizing
          treats percentage-width children as 0, which collapsed the photo
          to nothing. */}
      <div
        className="tr-picture-popup relative w-full h-full overflow-hidden rounded-xl border-[3px] border-white/90 bg-black/40 origin-center"
        style={{
          opacity,
          transform: `translate3d(${motion.translateX}px, ${motion.translateY}px, 0) scale3d(${motion.scale}, ${motion.scale}, 1)`,
          willChange: 'transform, opacity',
          backfaceVisibility: 'hidden',
        }}
      >
        {picture.isPlaceholder ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--evergreen)]/10 text-[var(--evergreen-60)] text-sm">
            <ImageOff className="w-6 h-6" />
            <span className="px-3 text-center text-xs">{t('media.placeholderFile')}</span>
            <button
              type="button"
              onClick={() => relinkInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-full bg-[var(--trail-orange)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--trail-orange)]/80"
            >
              <Link2 className="w-3.5 h-3.5" />
              {t('media.relinkFile')}
            </button>
            <input
              ref={relinkInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) relinkPictureFile(picture.id, [file]);
              }}
            />
          </div>
        ) : imageSrc ? (
          <>
            <div data-picture-frame className="absolute inset-1 overflow-hidden rounded-lg">
            <img
              src={imageSrc}
              alt={picture.title || t('media.trailPictureAlt')}
              className="absolute inset-0 h-full w-full object-cover"
              style={{
                transform: `translate3d(0, 0, 0) scale3d(${motion.imageScale}, ${motion.imageScale}, 1)`,
                willChange: 'transform',
                backfaceVisibility: 'hidden',
              }}
              ref={(element) => {
                // A cached image can finish loading before React attaches onLoad.
                if (element?.complete && element.naturalWidth > 0 && element.naturalHeight > 0) {
                  const aspect = element.naturalWidth / element.naturalHeight;
                  setMediaAspect((current) => current ?? aspect);
                }
              }}
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) setMediaAspect(naturalWidth / naturalHeight);
              }}
              onError={() => {
                if (picture.displayFile && imageSrc === picture.url) {
                  fallbackImageUrlRef.current = URL.createObjectURL(picture.displayFile);
                  setImageSrc(fallbackImageUrlRef.current);
                  return;
                }
                setImageSrc('');
                setMediaAspect(null);
              }}
            />
            </div>
            {picture.description?.trim() && (
              <div data-picture-caption className="absolute inset-x-1 bottom-1 rounded-b-lg bg-gradient-to-t from-black/75 via-black/40 to-transparent px-5 pb-4 pt-12 sm:px-7 sm:pb-6 sm:pt-16 pointer-events-none">
                <p className="mx-auto max-w-3xl text-center text-sm font-medium leading-relaxed text-white drop-shadow-md sm:text-base [text-wrap:pretty] line-clamp-2">
                  {picture.description.trim()}
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-[var(--evergreen)]/10 text-[var(--evergreen-60)] text-sm">
            {t('media.imageUnavailable')}
          </div>
        )}

      </div>
    </div>
    </div>
  );
}
