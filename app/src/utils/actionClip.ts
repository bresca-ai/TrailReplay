import { useMemo } from 'react';
import { useAppStore } from '@/store/useAppStore';

/** A clip shown beside the map in the exported video. It lives for the session only; projects do not store it. */
export interface ActionClip {
  url: string;
  name: string;
  durationSeconds: number;
  /** How much of the video the clip takes, 0-1. */
  share: number;
}

export const ACTION_CLIP_SHARES = [0.35, 0.5, 0.65] as const;

export interface FrameRect { x: number; y: number; width: number; height: number }
type Size = { width: number; height: number };

const even = (value: number) => Math.round(value / 2) * 2;

/** Clip above the map, or beside it when the video is wider than tall. The two parts tile the frame exactly. */
export function getActionClipLayout({ width, height }: Size, share: number): { clip: FrameRect; map: FrameRect } {
  if (width > height) {
    const clipWidth = even(width * share);
    return {
      clip: { x: 0, y: 0, width: clipWidth, height },
      map: { x: clipWidth, y: 0, width: width - clipWidth, height },
    };
  }
  const clipHeight = even(height * share);
  return {
    clip: { x: 0, y: 0, width, height: clipHeight },
    map: { x: 0, y: clipHeight, width, height: height - clipHeight },
  };
}

/** The part of the output the map is drawn into: all of it without a clip. */
export function getMapResolution(resolution: Size, clip: Pick<ActionClip, 'share'> | null): Size {
  if (!clip) return resolution;
  const { width, height } = getActionClipLayout(resolution, clip.share).map;
  return { width, height };
}

export function useMapResolution(): Size {
  const resolution = useAppStore((state) => state.videoExportSettings.resolution);
  const clip = useAppStore((state) => state.actionClip);
  return useMemo(() => getMapResolution(resolution, clip), [resolution, clip]);
}

/** The largest frame of the output's shape that fits an area, split the same way as the output. */
export function getActionClipPreview(area: Size, resolution: Size, share: number) {
  const scale = Math.min(area.width / resolution.width, area.height / resolution.height);
  const left = (area.width - resolution.width * scale) / 2;
  const top = (area.height - resolution.height * scale) / 2;
  const place = (rect: FrameRect): FrameRect => ({
    x: left + rect.x * scale, y: top + rect.y * scale, width: rect.width * scale, height: rect.height * scale,
  });
  const layout = getActionClipLayout(resolution, share);
  return {
    frame: place({ x: 0, y: 0, ...resolution }),
    clip: place(layout.clip),
    map: place(layout.map),
  };
}

/** Which instant of the clip to show; it repeats when the replay is longer. */
export function getActionClipTime(elapsedSeconds: number, durationSeconds: number): number {
  if (!(durationSeconds > 0)) return 0;
  return Math.max(0, elapsedSeconds) % durationSeconds;
}

export const ACTION_CLIP_SELECTOR = 'video.tr-action-clip';

const SEEK_TIMEOUT_MS = 5000;

/** Resolves once the element shows the frame at `seconds`. */
export async function seekActionClip(video: HTMLVideoElement, seconds: number, toleranceSeconds: number): Promise<void> {
  if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - seconds) <= toleranceSeconds) return;
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onReady);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
      if (error) reject(error); else resolve();
    };
    const onReady = () => { if (!video.seeking && video.readyState >= 2) finish(); };
    const onError = () => finish(new Error('The clip could not be decoded.'));
    const timer = window.setTimeout(() => finish(new Error('The clip took too long to decode.')), SEEK_TIMEOUT_MS);
    video.addEventListener('seeked', onReady);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
    video.currentTime = seconds;
  });
}

/** Fill the rectangle with the clip's current frame, cropping what does not fit. */
export function drawActionClip(context: CanvasRenderingContext2D, video: HTMLVideoElement | null, rect: FrameRect): void {
  // Between frames the last one drawn stays on the canvas.
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const scale = Math.max(rect.width / video.videoWidth, rect.height / video.videoHeight);
  const width = rect.width / scale;
  const height = rect.height / scale;
  context.drawImage(
    video,
    (video.videoWidth - width) / 2, (video.videoHeight - height) / 2, width, height,
    rect.x, rect.y, rect.width, rect.height,
  );
}

/** Reads a picked file, or rejects when this browser cannot show its picture. */
export async function loadActionClip(file: File): Promise<Omit<ActionClip, 'share'>> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), 15_000);
      video.onloadeddata = () => { window.clearTimeout(timer); resolve(); };
      video.onerror = () => { window.clearTimeout(timer); reject(new Error('unsupported')); };
      video.src = url;
    });
    // Audio-only decoding of an unsupported video codec still "loads".
    if (!video.videoWidth || !Number.isFinite(video.duration) || video.duration <= 0) throw new Error('unsupported');
    return { url, name: file.name, durationSeconds: video.duration };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    video.onloadeddata = null;
    video.onerror = null;
    video.removeAttribute('src');
    video.load();
  }
}
