import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { Slider } from '@/components/ui/slider';
import { 
  Play, 
  Pause, 
  SkipBack, 
  SkipForward, 
  RotateCcw
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { formatDuration } from '@/utils/units';
import { getProgressBucket, trackEvent } from '@/utils/analytics';
import { usePlaybackToggle } from '@/hooks/usePlaybackToggle';
import { usePlayPauseShortcut } from '@/hooks/usePlayPauseShortcut';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { defaultIntroEasing, getIntroDuration, locationChapterIntroProgressRef } from '@/utils/locationChapterCamera';
import { getDeterministicIntroStartPose } from '@/utils/replayCameraWarmupPlan';
import { getIntroCameraPose, resolveReplayCameraMode } from '@/utils/replayCameraPlan';
import { mapGlobalRef } from '@/utils/mapRef';

const SPEED_OPTIONS = [0.25, 0.5, 1, 2, 4, 8];

export function PlaybackControls({ compactMobile = false }: { compactMobile?: boolean }) {
  const { t } = useI18n();
  const playback = useAppStore((state) => state.playback);
  const animationPhase = useAppStore((state) => state.animationPhase);
  const cinematicPlayed = useAppStore((state) => state.cinematicPlayed);
  const cameraSettings = useAppStore((state) => state.cameraSettings);
  const cinematicKeyframes = useAppStore((state) => state.cinematicCameraKeyframes);
  const locationChapters = useAppStore((state) => state.settings.locationChapters);
  const resetPlayback = useAppStore((state) => state.resetPlayback);
  const seekToProgress = useAppStore((state) => state.seekToProgress);
  const setSpeed = useAppStore((state) => state.setSpeed);
  const { allCoordinates, cameraPathCoordinates, elevationData } = useComputedJourney();

  const introDurationMs = cameraSettings.mode === 'overview'
    ? 0
    : getIntroDuration(locationChapters, cameraSettings);

  const [introProgress, setIntroProgress] = useState(0);
  useEffect(() => {
    if (animationPhase !== 'intro' || introDurationMs <= 0) {
      // Preserve a manually scrubbed pose while idle and clear it when a new phase takes over.
      if (animationPhase === 'idle') return;
      const frame = requestAnimationFrame(() => setIntroProgress(0));
      return () => cancelAnimationFrame(frame);
    }
    let rafId = 0;
    const tick = () => {
      setIntroProgress(Math.max(0, Math.min(1, locationChapterIntroProgressRef.current)));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [animationPhase, introDurationMs]);

  const routeDisplayMs = playback.totalDuration / playback.speed;
  const totalDisplayMs = introDurationMs + routeDisplayMs;
  const isBeforeRoute = animationPhase === 'preloading'
    || animationPhase === 'intro'
    || (animationPhase === 'idle' && !cinematicPlayed && playback.progress <= 0.001);
  const elapsedDisplayMs = animationPhase === 'intro' || (animationPhase === 'idle' && !cinematicPlayed && playback.progress <= 0.001 && introProgress > 0)
    ? introProgress * introDurationMs
    : isBeforeRoute
      ? 0
      : introDurationMs + playback.currentTime / playback.speed;
  const timelinePercent = totalDisplayMs > 0
    ? Math.max(0, Math.min(100, (elapsedDisplayMs / totalDisplayMs) * 100))
    : 0;
  const introBoundaryPercent = totalDisplayMs > 0 && introDurationMs > 0
    ? (introDurationMs / totalDisplayMs) * 100
    : 0;

  const scrubIntroCamera = useCallback((fraction: number) => {
    const map = mapGlobalRef.current;
    if (!map || allCoordinates.length === 0 || cameraSettings.mode === 'overview') return;
    const replayMode = resolveReplayCameraMode(
      cameraSettings.mode,
      cinematicKeyframes.filter((frame) => frame.scope !== 'local').length,
    );
    const endPose = getIntroCameraPose({
      cameraMode: replayMode === 'cinematic' ? 'follow-behind' : replayMode,
      coordinates: cameraPathCoordinates.length > 0 ? cameraPathCoordinates : allCoordinates,
      elevationData,
      followBehindZoomLevel: cameraSettings.followBehindZoomLevel,
      followBehindPitch: cameraSettings.followBehindPitch,
      cinematicZoomOffset: cameraSettings.cinematicZoomOffset,
      cinematicPitchOffset: cameraSettings.cinematicPitchOffset,
      durationSeconds: playback.totalDuration / 1000,
      progress: 0,
    });
    if (!endPose) return;
    const startPose = getDeterministicIntroStartPose({
      coordinates: allCoordinates,
      introTo: endPose,
      introStartZoom: cameraSettings.introStartZoom,
    });
    if (!startPose) return;
    const t = defaultIntroEasing(fraction);
    const deltaBearing = (((endPose.bearing - startPose.bearing) % 360) + 540) % 360 - 180;
    map.stop();
    map.jumpTo({
      center: [
        startPose.center[0] + (endPose.center[0] - startPose.center[0]) * t,
        startPose.center[1] + (endPose.center[1] - startPose.center[1]) * t,
      ],
      zoom: startPose.zoom + (endPose.zoom - startPose.zoom) * t,
      pitch: startPose.pitch + (endPose.pitch - startPose.pitch) * t,
      bearing: startPose.bearing + deltaBearing * t,
    });
  }, [allCoordinates, cameraPathCoordinates, cameraSettings, cinematicKeyframes, elevationData, playback.totalDuration]);

  const handleSliderChange = useCallback((value: number[]) => {
    const targetMs = (value[0] / 100) * totalDisplayMs;
    if (introDurationMs > 0 && targetMs <= introDurationMs) {
      const fraction = Math.max(0, Math.min(1, targetMs / introDurationMs));
      locationChapterIntroProgressRef.current = fraction;
      setIntroProgress(fraction);
      seekToProgress(0);
      scrubIntroCamera(fraction);
      return;
    }
    setIntroProgress(0);
    if (routeDisplayMs <= 0) {
      seekToProgress(0);
      return;
    }
    seekToProgress(Math.max(0, Math.min(1, (targetMs - introDurationMs) / routeDisplayMs)));
  }, [introDurationMs, routeDisplayMs, scrubIntroCamera, seekToProgress, totalDisplayMs]);

  const trackSeek = (
    method: 'slider' | 'skip_forward' | 'skip_backward' | 'restart',
    progress = playback.progress,
  ) => {
    trackEvent('playback_seeked', {
      seek_method: method,
      playback_progress_bucket: getProgressBucket(progress * 100),
    });
  };
  
  const skipForward = () => {
    const nextProgress = Math.min(playback.progress + 0.05, 1);
    seekToProgress(nextProgress);
    trackSeek('skip_forward', nextProgress);
  };
  
  const skipBackward = () => {
    const nextProgress = Math.max(playback.progress - 0.05, 0);
    seekToProgress(nextProgress);
    trackSeek('skip_backward', nextProgress);
  };
  
  const restart = () => {
    locationChapterIntroProgressRef.current = 0;
    setIntroProgress(0);
    resetPlayback({ preserveSpeed: true });
    trackSeek('restart', 0);
  };

  const changeSpeed = (speed: number) => {
    if (playback.speed === speed) return;
    setSpeed(speed);
    trackEvent('playback_speed_changed', { playback_speed: speed });
  };
  const elapsed = formatDuration(elapsedDisplayMs / 1000);
  const duration = formatDuration(totalDisplayMs / 1000);
  const timeLabel = `${elapsed} / ${duration}`;
  const togglePlayback = usePlaybackToggle();

  // Space does the same thing from anywhere on the page.
  usePlayPauseShortcut();

  return (
    <div className="@container flex h-full min-w-0 items-center gap-1.5 px-1.5 sm:gap-3 sm:px-3">
      <div className="hidden shrink-0 items-center gap-1.5 font-mono text-sm text-[var(--evergreen)] @3xl:flex">
        {animationPhase === 'intro' && (
          <span className="rounded bg-[var(--trail-orange-15)] px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-[var(--trail-orange)]">
            {t('settings.cinematicCamera.introBadge')}
          </span>
        )}
        <span className="font-bold">{elapsed}</span>
        <span className="text-[var(--evergreen-60)] mx-0.5">/</span>
        <span className="text-[var(--evergreen-60)]">{duration}</span>
      </div>
      
      {/* Progress Slider (includes opening zoom-in segment) */}
      <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center">
        <span aria-hidden="true" className="w-full truncate text-center font-mono text-[10px] leading-3 tabular-nums text-[var(--evergreen)] @3xl:hidden">
          {elapsed}<span className="hidden @xs:inline"> / {duration}</span>
        </span>
        {introBoundaryPercent > 0 && introBoundaryPercent < 95 && (
          <span
            aria-hidden="true"
            title={t('settings.cinematicCamera.introTitle')}
            style={{ left: `${introBoundaryPercent}%` }}
            className="pointer-events-none absolute top-[calc(50%+0.375rem)] z-10 h-3 @3xl:top-1/2 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--evergreen)]/45"
          />
        )}
        <Slider
          value={[timelinePercent]}
          aria-label={t('playback.position')}
          aria-valuetext={timeLabel}
          onValueChange={handleSliderChange}
          onValueCommit={(value) => trackSeek('slider', value[0] / 100)}
          max={100}
          step={0.1}
          className="h-7 w-full @3xl:h-11 [&_[data-slot=slider-thumb]]:size-5"
        />
      </div>
      
      {/* Controls */}
      <div className="flex shrink-0 items-center gap-0 @sm:gap-1 @3xl:gap-2">
        <select
          aria-label={t('playback.speed')}
          value={playback.speed}
          onChange={(event) => changeSpeed(Number(event.currentTarget.value))}
          className="h-11 w-[3.25rem] cursor-pointer rounded-lg bg-[var(--evergreen)]/5 px-0.5 text-[11px] font-semibold tabular-nums text-[var(--evergreen)] @sm:w-16 @3xl:hidden"
        >
          {!SPEED_OPTIONS.includes(playback.speed) && <option value={playback.speed}>{playback.speed}×</option>}
          {SPEED_OPTIONS.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
        </select>
        <div role="group" aria-label={t('playback.speed')} className="hidden items-center gap-1 rounded-lg bg-[var(--evergreen)]/10 p-1 @3xl:flex">
          {SPEED_OPTIONS.map((speed) => (
            <button
              type="button"
              key={speed}
              aria-pressed={playback.speed === speed}
              onClick={() => changeSpeed(speed)}
              className={`
                min-h-8 px-2 py-1 text-xs font-medium rounded transition-colors motion-reduce:transition-none
                ${playback.speed === speed
                  ? 'bg-[var(--trail-orange)] text-[var(--canvas)]'
                  : 'text-[var(--evergreen)] hover:bg-[var(--evergreen)]/20'
                }
              `}
            >
              {speed}x
            </button>
          ))}
        </div>
        
        {/* Skip Backward */}
        <button
          onClick={skipBackward}
          className="grid size-11 place-items-center rounded-lg hover:bg-[var(--evergreen)]/10"
          aria-label={t('playback.skipBackward')}
          title={t('playback.skipBackward')}
        >
          <SkipBack className="w-4 h-4 sm:w-5 sm:h-5 text-[var(--evergreen)]" />
        </button>
        
        {/* Restart */}
        <button
          onClick={restart}
          className="grid size-11 place-items-center rounded-lg hover:bg-[var(--evergreen)]/10"
          aria-label={t('playback.restart')}
          title={t('playback.restart')}
        >
          <RotateCcw className="w-5 h-5 text-[var(--evergreen)]" />
        </button>
        
        {/* Play/Pause */}
        <button
          onClick={() => togglePlayback('play_button')}
          className={`tr-playback-btn shrink-0 ${compactMobile ? '!size-11 lg:!size-14' : '!size-11 @3xl:!size-14'}`}
          aria-label={playback.isPlaying ? t('playback.pause') : t('playback.play')}
          title={playback.isPlaying ? t('playback.pause') : t('playback.play')}
        >
          {playback.isPlaying ? (
            <Pause className="size-5 @3xl:size-6" />
          ) : (
            <Play className="ml-0.5 size-5 @3xl:size-6" />
          )}
        </button>
        
        {/* Skip Forward */}
        <button
          onClick={skipForward}
          className="grid size-11 place-items-center rounded-lg hover:bg-[var(--evergreen)]/10"
          aria-label={t('playback.skipForward')}
          title={t('playback.skipForward')}
        >
          <SkipForward className="w-4 h-4 sm:w-5 sm:h-5 text-[var(--evergreen)]" />
        </button>
      </div>
    </div>
  );
}
