import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { Slider } from '@/components/ui/slider';
import { useIsMobile } from '@/hooks/use-mobile';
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
  const isMobile = useIsMobile();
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

  const togglePlayback = usePlaybackToggle();

  // Space does the same thing from anywhere on the page.
  usePlayPauseShortcut();

  return (
    <div className="h-full flex items-center gap-2 sm:gap-4 px-2 sm:px-4 min-w-0">
      {/* Time Display */}
      <div className={`flex-shrink-0 flex items-center gap-1.5 text-sm font-mono text-[var(--evergreen)] ${isMobile ? 'hidden' : ''} ${compactMobile ? 'hidden lg:block' : ''}`}>
        {animationPhase === 'intro' && (
          <span className="rounded bg-[var(--trail-orange-15)] px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-[var(--trail-orange)]">
            {t('settings.cinematicCamera.introBadge')}
          </span>
        )}
        <span className="font-bold">{formatDuration(elapsedDisplayMs / 1000)}</span>
        <span className="text-[var(--evergreen-60)] mx-0.5">/</span>
        <span className="text-[var(--evergreen-60)]">{formatDuration(totalDisplayMs / 1000)}</span>
      </div>
      
      {/* Progress Slider (includes opening zoom-in segment) */}
      <div className="relative flex-1 min-w-[4rem]">
        {introBoundaryPercent > 0 && introBoundaryPercent < 95 && (
          <span
            aria-hidden="true"
            title={t('settings.cinematicCamera.introTitle')}
            style={{ left: `${introBoundaryPercent}%` }}
            className="pointer-events-none absolute top-1/2 z-10 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--evergreen)]/45"
          />
        )}
        <Slider
          value={[timelinePercent]}
          onValueChange={handleSliderChange}
          onValueCommit={(value) => trackSeek('slider', value[0] / 100)}
          max={100}
          step={0.1}
          className="w-full"
        />
      </div>
      
      {/* Controls */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        {/* Speed Selector */}
        <div className={`items-center gap-1 bg-[var(--evergreen)]/10 rounded-lg p-1 ${isMobile ? 'hidden' : 'flex'} ${compactMobile ? '!hidden lg:!flex' : ''}`}>
          {SPEED_OPTIONS.map((speed) => (
            <button
              key={speed}
              onClick={() => {
                if (playback.speed === speed) return;
                setSpeed(speed);
                trackEvent('playback_speed_changed', { playback_speed: speed });
              }}
              className={`
                px-2 py-1 text-xs font-medium rounded transition-colors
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
          className="p-1.5 sm:p-2 hover:bg-[var(--evergreen)]/10 rounded-lg transition-colors"
          aria-label={t('playback.skipBackward')}
          title={t('playback.skipBackward')}
        >
          <SkipBack className="w-4 h-4 sm:w-5 sm:h-5 text-[var(--evergreen)]" />
        </button>
        
        {/* Restart */}
        <button
          onClick={restart}
          className={`p-1.5 sm:p-2 hover:bg-[var(--evergreen)]/10 rounded-lg transition-colors ${isMobile ? 'hidden' : 'inline-flex'} ${compactMobile ? '!hidden lg:!inline-flex' : ''}`}
          aria-label={t('playback.restart')}
          title={t('playback.restart')}
        >
          <RotateCcw className="w-5 h-5 text-[var(--evergreen)]" />
        </button>
        
        {/* Play/Pause */}
        <button
          onClick={() => togglePlayback('play_button')}
          className={`tr-playback-btn shrink-0 ${compactMobile ? '!h-9 !w-9 lg:!h-14 lg:!w-14' : ''}`}
          style={isMobile ? { width: '48px', height: '48px' } : undefined}
          aria-label={playback.isPlaying ? t('playback.pause') : t('playback.play')}
          title={playback.isPlaying ? t('playback.pause') : t('playback.play')}
        >
          {playback.isPlaying ? (
            <Pause className={`${isMobile ? 'w-5 h-5' : 'w-6 h-6'}`} />
          ) : (
            <Play className={`${isMobile ? 'w-5 h-5 ml-0.5' : 'w-6 h-6 ml-1'}`} />
          )}
        </button>
        
        {/* Skip Forward */}
        <button
          onClick={skipForward}
          className="p-1.5 sm:p-2 hover:bg-[var(--evergreen)]/10 rounded-lg transition-colors"
          aria-label={t('playback.skipForward')}
          title={t('playback.skipForward')}
        >
          <SkipForward className="w-4 h-4 sm:w-5 sm:h-5 text-[var(--evergreen)]" />
        </button>
      </div>
    </div>
  );
}
