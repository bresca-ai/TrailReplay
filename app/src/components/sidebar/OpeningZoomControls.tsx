import { Play, ZoomIn } from 'lucide-react';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { useStartLocationLevels } from '@/hooks/useStartLocationLevels';
import { useI18n } from '@/i18n/useI18n';
import { DEFAULT_LOCATION_CHAPTER_SETTINGS } from '@/store/defaults';
import { useAppStore } from '@/store/useAppStore';
import { mapGlobalRef } from '@/utils/mapRef';
import type { LocationChapterSettings } from '@/types';
import {
  DEFAULT_INTRO_START_ZOOM,
  getIntroDuration,
  getIntroLevels,
  INTRO_DURATION_MAX_SECONDS,
  INTRO_DURATION_MIN_SECONDS,
  INTRO_START_ZOOM_MAX,
  INTRO_START_ZOOM_MIN,
} from '@/utils/locationChapterCamera';
import { JourneySettingsSection, RangeSetting, ToggleRow } from './journey/JourneySettingsFields';
import { OpeningPlaces } from './journey/OpeningPlaces';

function introZoomScaleKey(zoom: number): string {
  if (zoom <= 2.5) return 'introZoomWorld';
  if (zoom <= 4.5) return 'introZoomContinent';
  if (zoom <= 6.5) return 'introZoomCountry';
  if (zoom <= 8.5) return 'introZoomRegion';
  return 'introZoomValley';
}

export function OpeningZoomControls() {
  const { t } = useI18n();
  const cameraSettings = useAppStore((state) => state.cameraSettings);
  const setCameraSettings = useAppStore((state) => state.setCameraSettings);
  const savedLocation = useAppStore((state) => state.settings.locationChapters);
  const setSettings = useAppStore((state) => state.setSettings);
  const resetPlayback = useAppStore((state) => state.resetPlayback);
  const play = useAppStore((state) => state.play);
  const isPlaying = useAppStore((state) => state.playback.isPlaying);
  const isExporting = useAppStore((state) => state.isExporting);
  const { allCoordinates } = useComputedJourney();
  const start = allCoordinates[0];
  const places = useStartLocationLevels(start);

  const updateStartZoom = (zoom: number) => {
    setCameraSettings({ introStartZoom: zoom });
    const map = mapGlobalRef.current;
    if (!map || !start || isPlaying || isExporting) return;
    map.stop();
    map.jumpTo({ center: [start[0], start[1]], zoom, pitch: 0, bearing: 0 });
  };

  const locationSettings = { ...DEFAULT_LOCATION_CHAPTER_SETTINGS, ...savedLocation };
  const updateLocation = (next: Partial<LocationChapterSettings>) =>
    setSettings({ locationChapters: { ...locationSettings, ...next } });
  const selectedLevels = getIntroLevels(locationSettings);
  const hasOpeningPlaces = selectedLevels.length > 0;
  const enabled = cameraSettings.introEnabled !== false || hasOpeningPlaces;
  const startZoom = cameraSettings.introStartZoom ?? DEFAULT_INTRO_START_ZOOM;
  const activeDuration = getIntroDuration(locationSettings, cameraSettings) / 1000;
  const unit = t('common.secondsShort');

  return (
    <JourneySettingsSection
      title={t('settings.cinematicCamera.introTitle')}
      summary={enabled ? `${activeDuration} ${unit}` : t('settings.cinematicCamera.introOff')}
      icon={ZoomIn}
    >
      <ToggleRow
        label={t('settings.cinematicCamera.introEnable')}
        checked={enabled}
        onChange={(checked) => {
          if (!checked && hasOpeningPlaces) updateLocation({ introLevels: [], introWhenPlaybackOff: false });
          setCameraSettings({ introEnabled: checked });
        }}
      />
      {enabled && (
        <>
          <OpeningPlaces {...places} settings={locationSettings} selectedLevels={selectedLevels} onChange={updateLocation} />
          {!hasOpeningPlaces && (
            <div className="space-y-2 border-t border-[var(--evergreen)]/15 pt-2">
              <RangeSetting
                label={t('settings.cinematicCamera.introStartZoom')}
                value={startZoom}
                displayValue={`${t(`settings.cinematicCamera.${introZoomScaleKey(startZoom)}`)} · ${startZoom.toFixed(1)}`}
                endLabels={[t('settings.cinematicCamera.introZoomWorld'), t('settings.cinematicCamera.introZoomValley')]}
                min={INTRO_START_ZOOM_MIN}
                max={INTRO_START_ZOOM_MAX}
                step={0.5}
                onChange={updateStartZoom}
              />
            </div>
          )}

          <RangeSetting
            label={t(hasOpeningPlaces ? 'locationChapters.introDuration' : 'settings.cinematicCamera.introDuration')}
            value={activeDuration}
            min={hasOpeningPlaces ? 5 : INTRO_DURATION_MIN_SECONDS}
            max={hasOpeningPlaces ? 30 : INTRO_DURATION_MAX_SECONDS}
            step={hasOpeningPlaces ? 1 : 0.5}
            unit={unit}
            onChange={(value) => {
              if (hasOpeningPlaces) updateLocation({ introDurationSeconds: value });
              else setCameraSettings({ introDurationSeconds: value });
            }}
          />

          {places.hasStart && (
            <button
              type="button"
              disabled={isExporting}
              onClick={() => {
                resetPlayback({ preserveSpeed: true });
                play();
              }}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-[var(--trail-orange)]/45 bg-[var(--trail-orange-15)] px-3 py-2 text-sm font-semibold text-[var(--evergreen)] hover:border-[var(--trail-orange)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--trail-orange)] disabled:opacity-40"
            >
              <Play className="h-4 w-4 shrink-0 text-[var(--trail-orange)]" aria-hidden="true" />
              {t('settings.cinematicCamera.introPreview')}
            </button>
          )}
        </>
      )}
    </JourneySettingsSection>
  );
}
