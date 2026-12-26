import { useCallback } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { getProgressBucket, trackEvent } from '@/utils/analytics';
import { getCameraUsageAnalyticsParams, trackConfigurationUsage } from '@/utils/configurationAnalytics';

/** How playback was started, for analytics. */
export type PlaybackSource = 'play_button' | 'keyboard_shortcut' | 'restart_button';

/**
 * Start or stop playback, with the reporting that goes with it.
 *
 * Shared so the play button and the space-bar shortcut cannot drift apart:
 * they are the same action, and the only thing that differs is what gets
 * recorded as having triggered it.
 */
export function usePlaybackToggle() {
  return useCallback((source: PlaybackSource) => {
    const { playback, pause, play, tracks, pictures, textAnnotations, cameraSettings, settings } = useAppStore.getState();
    const { isPlaying, progress } = playback;
    const { mapStyle, show3DTerrain } = settings;
    if (isPlaying) {
      pause();
      trackEvent('playback_paused', {
        playback_progress_bucket: getProgressBucket(progress * 100),
      });
      return;
    }

    play();
    trackEvent('playback_started', {
      playback_source: source,
      has_pictures: pictures.length > 0,
      has_annotations: textAnnotations.length > 0,
      track_count: tracks.length,
      camera_mode: cameraSettings.mode,
      ...getCameraUsageAnalyticsParams(cameraSettings),
      camera_preset: cameraSettings.mode === 'follow-behind' ? cameraSettings.followBehindPreset : 'not_applicable',
      map_style: mapStyle,
      terrain_3d_enabled: show3DTerrain,
    });
    trackConfigurationUsage('playback', useAppStore.getState());
  }, []);
}
