import { useEffect, useRef } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { getIntroDuration } from '@/utils/locationChapterCamera';
import { getActionClipTime, type ActionClip, type FrameRect } from '@/utils/actionClip';

/**
 * The clip beside the map. While previewing it runs and stops with the replay;
 * during a frame-by-frame export the recorder seeks it instead.
 */
export function ActionClipPreview({ clip, rect }: { clip: ActionClip; rect: FrameRect }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const isPlaying = useAppStore((state) => state.playback.isPlaying);
  const speed = useAppStore((state) => state.playback.speed);
  const phase = useAppStore((state) => state.animationPhase);
  const recorderSeeks = useAppStore((state) => state.isDeterministicExport);
  // Only a paused replay follows the playhead, so playing does not re-render this per tick.
  const pausedAt = useAppStore((state) => (state.playback.isPlaying ? null : state.playback.currentTime));
  const running = !recorderSeeks && (isPlaying || phase === 'intro' || phase === 'outro');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || recorderSeeks) return;
    if (!running) { video.pause(); return; }
    video.playbackRate = Math.max(0.25, Math.min(4, speed));
    void video.play().catch(() => { /* Interrupted by a pause or a new source. */ });
  }, [clip.url, recorderSeeks, running, speed]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || recorderSeeks) return;
    if (phase === 'intro') { video.currentTime = 0; return; }
    if (pausedAt === null || running) return;
    const { settings, cameraSettings } = useAppStore.getState();
    // The export starts the clip with the opening move, before the route clock runs.
    const introMs = pausedAt > 0 ? getIntroDuration(settings.locationChapters, cameraSettings) : 0;
    video.currentTime = getActionClipTime((introMs + pausedAt) / 1000, clip.durationSeconds);
  }, [clip.durationSeconds, clip.url, pausedAt, phase, recorderSeeks, running]);

  return (
    <video
      ref={videoRef}
      className="tr-action-clip pointer-events-none absolute object-cover"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      src={clip.url}
      aria-label={clip.name}
      muted
      loop
      playsInline
      preload="auto"
    />
  );
}
