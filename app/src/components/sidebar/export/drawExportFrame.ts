import { customAnimationByKey } from '@/utils/customMarker';
import { drawBuildingsAttribution, drawCartoAttribution } from './mapAttribution';
import { showCartoLabels } from '@/utils/cartoLabels';
import { getVideoLogoBox, VIDEO_LOGO_OPACITY } from './videoExportBrand';
import type { RefObject } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { mapGlobalRef } from '@/utils/mapRef';
import { DEFAULT_SKY_COLOR, ENHANCED_TERRAIN_SKY } from '@/components/map/mapSky';
import { getVideoCropRegion } from '@/utils/crop';
import type { VideoExportSettings } from '@/types';
import { markerIconContrastFilter } from '@/utils/activityIcons';
import { animatedMarkerFramesUrl, coloredMarkerSprite, markerAnimationDuration, markerFramePosition, MARKER_FRAME_SIZE } from './animatedMarkerFrames';
import { overlayCanvasFontFamily } from '@/utils/typography';
import type { useExportOverlayCapture } from './useExportOverlayCapture';
import { drawComparisonLeaderboard } from './drawComparisonLeaderboard';
import { splitLocationChapterLabel } from '@/utils/locationChapterLabel';
import type { OverlayFont } from '@/types';
import type { PicturePopupDrawFrame } from './drawPicturePopup';

function drawLocationChapterLabel(context: CanvasRenderingContext2D, label: HTMLElement, width: number, height: number, font: OverlayFont) {
  const parsed = splitLocationChapterLabel(label.textContent ?? '');
  const flag = label.dataset.locationFlag ?? parsed.flag;
  const name = label.dataset.locationName ?? parsed.name;
  if (!flag && !name) return;
  const scale = width / 1080;
  const flagSize = Math.max(22, 34 * scale);
  const fontSize = Math.max(24, 42 * scale), lineHeight = fontSize * 1.12;
  const gap = Math.max(6, 10 * scale);
  const maxTextWidth = width * .88;
  context.save();
  context.font = `700 ${fontSize}px ${overlayCanvasFontFamily(font)}`;
  const lines: string[] = [];
  let line = '';
  for (const word of name.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && context.measureText(next).width > maxTextWidth) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  context.shadowColor = 'rgba(0,0,0,.95)'; context.shadowBlur = Math.max(6, 12 * scale);
  context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillStyle = '#fff';
  let y = height * .34;
  if (flag) {
    context.font = `${flagSize}px system-ui, sans-serif`;
    context.fillText(flag, width / 2, y + flagSize / 2);
    y += flagSize + gap;
  }
  if (lines.length) {
    context.font = `700 ${fontSize}px ${overlayCanvasFontFamily(font)}`;
    lines.forEach((item, index) => context.fillText(item, width / 2, y + (index + .5) * lineHeight, maxTextWidth));
    y += lines.length * lineHeight;
  }
  const ruleWidth = Math.max(26, 48 * scale), ruleHeight = Math.max(2, 2 * scale);
  context.fillStyle = label.dataset.locationAccent || '#ffbd66';
  context.fillRect((width - ruleWidth) / 2, y + gap, ruleWidth, ruleHeight);
  context.restore();
}

function extractCssUrl(value: string): string | null {
  const match = value.match(/url\((['"]?)(.*?)\1\)/);
  return match?.[2] ?? null;
}

function markerDotColors(element: HTMLElement): string[] {
  try {
    const colors = JSON.parse(decodeURIComponent(element.dataset.markerColors ?? ''));
    if (Array.isArray(colors) && colors.length > 0 && colors.every((color) => typeof color === 'string' && color.length > 0)) return colors;
  } catch { /* Older markers have no encoded colors. */ }
  return [element.style.backgroundColor || '#FF9800'];
}

/** Canvas cannot use a CSS conic-gradient as fillStyle, so paint its sectors explicitly. */
function drawMarkerDot(context: CanvasRenderingContext2D, element: HTMLElement, x: number, y: number, radius: number, scale: number) {
  const colors = markerDotColors(element);
  const strokeWidth = (parseFloat(element.style.borderWidth) || 2.5) * scale;
  const fillRadius = Math.max(0, radius - strokeWidth / 2);
  context.save();
  colors.forEach((color, index) => {
    const start = -Math.PI / 2 + index * Math.PI * 2 / colors.length;
    const end = -Math.PI / 2 + (index + 1) * Math.PI * 2 / colors.length;
    context.beginPath();
    if (colors.length > 1) context.moveTo(x, y);
    context.arc(x, y, fillRadius, start, end);
    context.closePath();
    context.fillStyle = color;
    context.fill();
  });
  context.beginPath();
  context.arc(x, y, radius - strokeWidth / 2, 0, Math.PI * 2);
  context.strokeStyle = element.style.borderColor || '#FFFFFF';
  context.lineWidth = strokeWidth;
  context.stroke();
  context.restore();
}

function drawTintedSvgIcon(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  options: {
    centerX: number;
    centerY: number;
    color: string;
    height: number;
    width: number;
    backing?: HTMLImageElement;
  },
) {
  const offscreen = document.createElement('canvas');
  offscreen.width = Math.max(1, Math.round(options.width));
  offscreen.height = Math.max(1, Math.round(options.height));
  const offscreenContext = offscreen.getContext('2d');
  if (!offscreenContext) return;

  offscreenContext.clearRect(0, 0, offscreen.width, offscreen.height);
  const fit = Math.min(offscreen.width / image.naturalWidth, offscreen.height / image.naturalHeight);
  const width = image.naturalWidth * fit;
  const height = image.naturalHeight * fit;
  offscreenContext.drawImage(image, (offscreen.width - width) / 2, (offscreen.height - height) / 2, width, height);
  offscreenContext.globalCompositeOperation = 'source-in';
  offscreenContext.fillStyle = options.color;
  offscreenContext.fillRect(0, 0, offscreen.width, offscreen.height);
  if (options.backing) {
    // Compose the opaque interior before applying the shared outline/shadow.
    offscreenContext.globalCompositeOperation = 'destination-over';
    offscreenContext.drawImage(options.backing, (offscreen.width - width) / 2, (offscreen.height - height) / 2, width, height);
  }

  context.drawImage(
    offscreen,
    options.centerX - options.width / 2,
    options.centerY - options.height / 2,
    options.width,
    options.height,
  );
}

type OverlayCapture = ReturnType<typeof useExportOverlayCapture>;

interface DrawExportFrameOptions {
  recordingCanvasRef: RefObject<HTMLCanvasElement | null>;
  recordingContextRef: RefObject<CanvasRenderingContext2D | null>;
  videoExportSettings: VideoExportSettings;
  cachedOverlayRef: OverlayCapture['cachedOverlayRef'];
  cachedPopupOverlayRef?: OverlayCapture['cachedPopupOverlayRef'];
  drawPicturePopup?: (context: CanvasRenderingContext2D, frame: PicturePopupDrawFrame) => boolean;
  drawVideoFrame: OverlayCapture['drawVideoFrame'];
  drawStatsValues: OverlayCapture['drawStatsValues'];
  drawElevationProgress: OverlayCapture['drawElevationProgress'];
  svgMarkerImageCacheRef: RefObject<Map<string, HTMLImageElement>>;
  preloadSvgMarkerIcon: (url: string) => void;
  markerTimeMs: number;
  getTrackLabel: (progress: number) => { color: string; text: string } | null;
  cachedLogoRef: RefObject<HTMLImageElement | null>;
  overlayLastUpdateRef: OverlayCapture['overlayLastUpdateRef'];
  overlayBusyRef: OverlayCapture['overlayBusyRef'];
  overlayFramesSinceRefreshRef: OverlayCapture['overlayFramesSinceRefreshRef'];
  overlayRefreshIntervalMs: number;
  updateOverlayAsync: OverlayCapture['updateOverlayAsync'];
  t: (key: string, params?: Record<string, string | number>) => string;
}

// The overlay snapshot (html2canvas) used to refresh every 83ms
// of wall-clock time. With paced/slow exports that meant nearly every frame.
// Stats values and elevation progress are drawn per frame anyway, so refresh
// the snapshot only every N encoded frames (default 30 = once per video second
// at 30fps). Tune with ?overlayEvery=<frames>.
const OVERLAY_EVERY_FRAMES = (() => {
  const value = Number(new URLSearchParams(window.location.search).get('overlayEvery'));
  return Number.isFinite(value) && value >= 1 ? Math.round(value) : 30;
})();

export function drawExportFrame({
  recordingCanvasRef,
  recordingContextRef,
  videoExportSettings,
  cachedOverlayRef,
  cachedPopupOverlayRef,
  drawPicturePopup,
  drawVideoFrame,
  drawStatsValues,
  drawElevationProgress,
  svgMarkerImageCacheRef,
  preloadSvgMarkerIcon,
  markerTimeMs,
  getTrackLabel,
  cachedLogoRef,
  overlayLastUpdateRef,
  overlayBusyRef,
  overlayFramesSinceRefreshRef,
  overlayRefreshIntervalMs,
  updateOverlayAsync,
}: DrawExportFrameOptions) {
    if (!recordingCanvasRef.current || !recordingContextRef.current) return;
    const { width: recordW, height: recordH } = videoExportSettings.resolution;
    const context = recordingContextRef.current;
    const mapCanvas = (mapGlobalRef.current?.getCanvas()
      ?? document.querySelector('.maplibregl-canvas')) as HTMLCanvasElement | null;
    const container = document.getElementById('map-capture-container');

    // Transparent map pixels must never retain terrain, labels or a cover from
    // a previous frame. This also supplies sky while the map is loading.
    const currentState = useAppStore.getState();
    context.fillStyle = currentState.settings.show3DTerrain && currentState.settings.enhancedTerrain
      ? ENHANCED_TERRAIN_SKY['horizon-color']
      : DEFAULT_SKY_COLOR;
    context.fillRect(0, 0, recordW, recordH);

    if (!mapCanvas || !container) return;

    const containerRect = container.getBoundingClientRect();
    const { cropX, cropY, cropW, cropH } = getVideoCropRegion(containerRect, recordW, recordH);
    // Map the crop onto the canvas through the canvas element's own box, not
    // the container's. They normally match, but during a photo hold the map
    // is never repainted: if the container changes size meanwhile (mobile
    // browser bars, layout shifts) before MapLibre resizes its canvas, a
    // container-based scale reads a smaller region of the stale canvas and
    // the map behind the photo jumps in, magnified and blurry, for the whole
    // hold. The canvas box always describes the pixels it holds.
    const canvasRect = mapCanvas.getBoundingClientRect();
    const sourceRect = canvasRect.width > 0 && canvasRect.height > 0 ? canvasRect : containerRect;
    const pixelScaleX = mapCanvas.width / sourceRect.width;
    const pixelScaleY = mapCanvas.height / sourceRect.height;
    const offsetX = containerRect.left - sourceRect.left;
    const offsetY = containerRect.top - sourceRect.top;

    context.drawImage(
      mapCanvas,
      (cropX + offsetX) * pixelScaleX,
      (cropY + offsetY) * pixelScaleY,
      cropW * pixelScaleX,
      cropH * pixelScaleY,
      0,
      0,
      recordW,
      recordH,
    );

    const scaleX = recordW / cropW;
    const scaleY = recordH / cropH;

    // Photo pin markers along the route (`usePictureMarkers.ts`) live as
    // MapLibre DOM markers outside the WebGL canvas, so — like the position
    // marker below — they need to be manually recreated here or they never
    // appear in the exported video at all.
    document.querySelectorAll('.tr-picture-marker').forEach((markerEl) => {
      const computed = getComputedStyle(markerEl as HTMLElement);
      if (computed.display === 'none' || computed.visibility === 'hidden') return;
      const opacity = computed.opacity === '' ? 1 : parseFloat(computed.opacity);
      if (!Number.isFinite(opacity) || opacity <= 0.05) return;

      const rect = (markerEl as HTMLElement).getBoundingClientRect();
      const centerX = (rect.left + rect.width / 2 - containerRect.left - cropX) * scaleX;
      const centerY = (rect.top + rect.height / 2 - containerRect.top - cropY) * scaleY;
      const radius = (rect.width / 2) * scaleX;
      if (radius <= 0) return;
      if (centerX < -radius || centerX > recordW + radius || centerY < -radius || centerY > recordH + radius) return;

      context.save();
      context.globalAlpha *= opacity;
      context.save();
      context.beginPath();
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      context.closePath();
      context.fillStyle = computed.backgroundColor || 'rgba(255, 152, 0, 0.9)';
      context.fill();

      const thumb = markerEl.querySelector('img') as HTMLImageElement | null;
      if (thumb && thumb.complete && thumb.naturalWidth > 0) {
        context.clip();
        context.drawImage(thumb, centerX - radius, centerY - radius, radius * 2, radius * 2);
      }
      context.restore();

      context.beginPath();
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      context.lineWidth = (parseFloat(computed.borderWidth) || 3) * scaleX;
      context.strokeStyle = computed.borderColor || '#ffffff';
      context.stroke();
      context.restore();
    });

    const markerElement = document.querySelector('.tr-marker') as HTMLElement | null;
    const markerContainer = markerElement?.style.visibility === 'hidden' ? null : markerElement;
    if (markerContainer) {
      const markerRect = markerContainer.getBoundingClientRect();
      const markerX = (markerRect.left + markerRect.width / 2 - containerRect.left - cropX) * scaleX;
      const markerY = (markerRect.top + markerRect.height / 2 - containerRect.top - cropY) * scaleY;

      const circleElement = markerContainer.querySelector('[data-marker-dot]') as HTMLElement | null;
      if (circleElement) {
        const circleSize = parseFloat(circleElement.style.width || '0');
        drawMarkerDot(context, circleElement, markerX, markerY, circleSize / 2 * scaleX, scaleX);
      }

      const markerIcon = markerContainer.querySelector('span') as HTMLElement | null;
      if (markerIcon) {
        context.save();
        const iconFrame = markerContainer.querySelector('[data-marker-icon]') as HTMLElement | null;
        if (iconFrame && iconFrame.style.filter !== 'none') {
          context.filter = markerIconContrastFilter(scaleX);
        }
        const markerIconWidth = parseFloat(markerIcon.style.width || '24') * scaleX;
        const markerIconHeight = parseFloat(markerIcon.style.height || '24') * scaleY;
        const maskImage = markerIcon.style.maskImage || markerIcon.style.webkitMaskImage || '';
        const maskUrl = extractCssUrl(maskImage);

        const animatedUrl = markerIcon.dataset.animatedIcon;
        if (markerIcon.hasAttribute('data-runner-3d')) {
          const canvas = markerIcon.querySelector('canvas:not([data-marker-transition])') as (HTMLCanvasElement & { renderRunnerAt?: (time: number) => void }) | null;
          if (canvas?.renderRunnerAt) {
            // The 3D renderer uses route time for steering and transition
            // selection, just like the live preview. The encoded timestamp
            // also includes the cover, intro and media holds.
            canvas.renderRunnerAt(useAppStore.getState().playback.currentTime);
            const transitionCanvas = markerIcon.querySelector('canvas[data-marker-transition]:not([hidden])') as HTMLCanvasElement | null;
            context.drawImage(transitionCanvas ?? canvas, markerX - markerIconWidth, markerY - markerIconHeight * 1.65, markerIconWidth * 2, markerIconHeight * 2);
          }
        } else if (animatedUrl) {
          const custom = markerIcon.dataset.customAnimation ? customAnimationByKey(markerIcon.dataset.customAnimation) : undefined;
          const name = custom ? undefined : animatedUrl.split('/').pop()?.replace(/\.svg$/, '');
          const spriteUrl = custom?.sprite ?? (name ? animatedMarkerFramesUrl(`animated-${name}`) : undefined);
          const sprite = spriteUrl ? svgMarkerImageCacheRef.current.get(spriteUrl) : undefined;
          const image = svgMarkerImageCacheRef.current.get(animatedUrl);
          if (sprite) {
            const frame = markerFramePosition(markerTimeMs, custom?.duration ?? markerAnimationDuration(`animated-${name}`));
            context.drawImage(!custom || /%23c1652f/i.test(custom.svg) ? coloredMarkerSprite(sprite, markerIcon.dataset.markerColor ?? '') : sprite, frame.x, frame.y, MARKER_FRAME_SIZE, MARKER_FRAME_SIZE,
              markerX - markerIconWidth / 2, markerY - markerIconHeight / 2, markerIconWidth, markerIconHeight);
          } else if (image) {
            const fit = Math.min(markerIconWidth / image.naturalWidth, markerIconHeight / image.naturalHeight);
            const width = image.naturalWidth * fit;
            const height = image.naturalHeight * fit;
            context.drawImage(image, markerX - width / 2, markerY - height / 2, width, height);
          } else {
            preloadSvgMarkerIcon(animatedUrl);
          }
        } else if (maskUrl) {
          const markerSvg = svgMarkerImageCacheRef.current.get(maskUrl);
          if (markerSvg) {
            const backingUrl = markerIcon.dataset.iconBacking;
            const backing = backingUrl ? svgMarkerImageCacheRef.current.get(backingUrl) : undefined;
            if (backingUrl && !backing) preloadSvgMarkerIcon(backingUrl);
            drawTintedSvgIcon(context, markerSvg, {
              centerX: markerX,
              centerY: markerY,
              color: markerIcon.style.backgroundColor || '#000000',
              backing,
              width: markerIconWidth,
              height: markerIconHeight,
            });
          } else {
            preloadSvgMarkerIcon(maskUrl);
          }
        } else if (markerIcon.textContent) {
          const fontSize = Math.round(parseFloat(markerIcon.style.fontSize || '24') * scaleX);
          context.font = `${fontSize}px serif`;
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillStyle = '#000000';
          context.fillText(markerIcon.textContent, markerX, markerY);
        }
        context.restore();
      }

      const trackLabel = getTrackLabel(useAppStore.getState().playback.progress);
      if (trackLabel?.text) {
        const labelFontSize = 12 * scaleY;
        const markerTop = markerY - (markerRect.height / 2) * scaleY;

        context.save();
        context.font = `700 ${labelFontSize}px ${overlayCanvasFontFamily(currentState.settings.trailStyle.overlayFont)}`;
        context.textAlign = 'center';
        context.textBaseline = 'bottom';
        context.lineJoin = 'round';
        context.strokeStyle = '#ffffff';
        context.lineWidth = 3 * scaleY;
        context.strokeText(trackLabel.text, markerX, markerTop - 8 * scaleY);
        context.fillStyle = trackLabel.color;
        context.fillText(trackLabel.text, markerX, markerTop - 8 * scaleY);
        context.restore();
      }
    }

    // Stats panel and elevation profile sit above the route, its photo pins
    // and the position marker, as they do in the live view.
    if (cachedOverlayRef.current) {
      context.drawImage(cachedOverlayRef.current, 0, 0, recordW, recordH);
    }


    // The static elevation profile remains in the cached DOM snapshot, while
    // its progress fill and label are cheap native-canvas primitives. Drawing
    // only those moving pieces here keeps them at the actual video frame rate
    // without running html2canvas 30 or 60 times per second.
    drawStatsValues(context, {
      containerRect,
      cropX,
      cropY,
      recordW,
      recordH,
      scaleToRecording: scaleX,
    });
    drawElevationProgress(context, {
      recordW,
      recordH,
      scaleToRecording: scaleX,
    });

    // HTML chapter labels are not part of the map canvas. Position them within
    // the output frame so portrait crops cannot remove the required credit.
    const chapterLabel = container.querySelector('.tr-location-chapter') as HTMLElement | null;
    const chapterCredit = container.querySelector('.tr-location-credit')?.textContent;
    const scale = recordW / 1080;
    if (chapterLabel) drawLocationChapterLabel(context, chapterLabel, recordW, recordH, useAppStore.getState().settings.trailStyle.overlayFont);
    if (chapterCredit) {
      context.save(); context.font = `${Math.max(12, 15 * scale)}px sans-serif`; context.textBaseline = 'bottom';
      const maxWidth = recordW - 24 * scale, lines: string[] = []; let line = '';
      for (const word of chapterCredit.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (line && context.measureText(next).width > maxWidth) { lines.push(line); line = word; } else line = next;
      }
      if (line) lines.push(line);
      const lineHeight = Math.max(14, 19 * scale), height = (lines.length + .5) * lineHeight;
      context.fillStyle = 'rgba(0,0,0,.75)'; context.fillRect(0, recordH - height, recordW, height);
      context.fillStyle = '#fff'; lines.forEach((text, i) => context.fillText(text, 8 * scale, recordH - (lines.length - i - .3) * lineHeight, maxWidth));
      context.restore();
    }

    // The overview canvas contains both the route and its current moving marker.
    const overview = container.querySelector('.tr-route-overview') as HTMLCanvasElement | null;
    if (overview && overview.width && overview.height) {
      const rect = overview.getBoundingClientRect();
      const scale = recordW / cropW;
      context.drawImage(overview, (rect.left - containerRect.left - cropX) * scale,
        (rect.top - containerRect.top - cropY) * scale, rect.width * scale, rect.height * scale);
    }

    // Screen annotations are DOM overlays; copy their exact drawing into the export crop.
    const screenNote = container.querySelector('.tr-screen-annotation') as HTMLCanvasElement | null;
    if (screenNote && screenNote.width && screenNote.height) {
      const rect = screenNote.getBoundingClientRect();
      const scale = recordW / cropW;
      context.drawImage(screenNote, (rect.left - containerRect.left - cropX) * scale,
        (rect.top - containerRect.top - cropY) * scale, rect.width * scale, rect.height * scale);
    }
    drawComparisonLeaderboard(context, document.querySelector('.tr-comparison-leaderboard'), { containerRect, cropX, cropY, scaleX, scaleY });


    // Popups last (below only the logo and credits), matching the live view
    // where they have the highest z-index: nothing — stats, elevation
    // profile, pins or marker — may paint over a photo or clip.
    if (cachedPopupOverlayRef?.current) {
      context.drawImage(cachedPopupOverlayRef.current, 0, 0, recordW, recordH);
    }
    drawVideoFrame(context, {
      containerRect,
      cropX,
      cropY,
      scaleToRecording: scaleX,
    });
    drawPicturePopup?.(context, { containerRect, cropX, cropY, scaleToRecording: scaleX });

    if (cachedLogoRef.current) {
      const box = getVideoLogoBox(recordW, recordH);
      context.save();
      context.globalAlpha = VIDEO_LOGO_OPACITY;
      context.drawImage(cachedLogoRef.current, box.x, box.y, box.w, box.h);
      context.restore();
    }

    if (currentState.settings.show3DBuildings) drawBuildingsAttribution(context, recordW, recordH);
    if (showCartoLabels(currentState.settings)) drawCartoAttribution(context, recordW, recordH);

    overlayFramesSinceRefreshRef.current += 1;
    const overlayDue = overlayLastUpdateRef.current === 0
      || overlayFramesSinceRefreshRef.current >= OVERLAY_EVERY_FRAMES;
    // Keep the wall-clock minimum as well, for the real-time WebM recorder.
    if (overlayDue && Date.now() - overlayLastUpdateRef.current >= overlayRefreshIntervalMs && !overlayBusyRef.current) {
      updateOverlayAsync(recordW, recordH);
    }
}
