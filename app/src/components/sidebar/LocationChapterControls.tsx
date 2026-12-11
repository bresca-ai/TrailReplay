import { Route } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { DEFAULT_LOCATION_CHAPTER_SETTINGS } from '@/store/defaults';
import { useAppStore } from '@/store/useAppStore';
import type { LocationChapterSettings } from '@/types';
import { LOCATION_LEVELS, levelCode } from '@/utils/locationBoundaries';
import { getIntroLevels, getMinimumStaySeconds, getZoomDurationSeconds } from '@/utils/locationChapterCamera';
import {
  JourneySettingsDisclosure,
  JourneySettingsSection,
  PlaceColorField,
  RangeSetting,
  ToggleRow,
} from './journey/JourneySettingsFields';

export function LocationChapterControls({ openingControlsVisible = false }: { openingControlsVisible?: boolean }) {
  const { t } = useI18n();
  const saved = useAppStore((state) => state.settings.locationChapters);
  const setSettings = useAppStore((state) => state.setSettings);
  const settings = { ...DEFAULT_LOCATION_CHAPTER_SETTINGS, ...saved };
  const update = (patch: Partial<LocationChapterSettings>) => setSettings({ locationChapters: { ...settings, ...patch } });
  const selectedIntroLevels = getIntroLevels(settings);
  const hasOpeningPlaces = selectedIntroLevels.length > 0;
  const movingLevel = settings.level;
  const hasMovingBoundaries = movingLevel !== 'off';
  const unit = t('common.secondsShort');

  return (
    <JourneySettingsSection
      title={t('locationChapters.title')}
      summary={hasMovingBoundaries ? levelCode(movingLevel) : t(hasOpeningPlaces ? 'locationChapters.openingOnly' : 'locationChapters.off')}
      icon={Route}
    >
      <p className="text-xs leading-relaxed text-[var(--evergreen-70)]">{t('locationChapters.description')}</p>
      <label className="block space-y-1.5 text-xs font-semibold text-[var(--evergreen)]">
        <span>{t('locationChapters.playbackLevel')}</span>
        <select
          className="min-h-11 w-full rounded-md border border-[var(--evergreen)]/25 bg-white px-3 text-sm text-[var(--evergreen)] focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)]"
          value={movingLevel}
          onChange={(event) => {
            const level = event.target.value as LocationChapterSettings['level'];
            update({
              level,
              // Save the effective opening selection for older projects that inherit the moving level.
              introLevels: settings.introLevels ?? selectedIntroLevels,
              ...(level === 'off' && hasMovingBoundaries ? { introWhenPlaybackOff: true } : {}),
            });
          }}
        >
          <option value="off">{t('locationChapters.off')}</option>
          {LOCATION_LEVELS.map((level) => {
            const label = level === 'country' ? t('locationChapters.country')
              : level === 'region' ? t('locationChapters.region') : t('locationChapters.adminLevel');
            const code = levelCode(level);
            return <option key={level} value={level}>{level === 'country' || level === 'region' ? `${label} (${code})` : `${code} · ${label}`}</option>;
          })}
        </select>
      </label>

      {(hasMovingBoundaries || hasOpeningPlaces) && (
        <JourneySettingsDisclosure title={t('locationChapters.advanced')}>
          {hasMovingBoundaries && (
            <div className="space-y-2">
              <ToggleRow
                label={t('locationChapters.playbackZoom')}
                checked={settings.zoomToPlace}
                onChange={(checked) => update({ zoomToPlace: checked, introZoomToPlace: settings.introZoomToPlace ?? settings.zoomToPlace })}
              />
              {settings.zoomToPlace && (
                <RangeSetting label={t('locationChapters.zoomDuration')} value={getZoomDurationSeconds(settings)} min={4} max={20} step={0.5} unit={unit} onChange={(value) => update({ zoomDurationSeconds: value })} />
              )}
              <RangeSetting label={t('locationChapters.revealDuration')} value={settings.durationSeconds} min={2} max={8} step={0.5} unit={unit} onChange={(value) => update({ durationSeconds: value })} />
              <RangeSetting label={t('locationChapters.minimumStay')} value={getMinimumStaySeconds(settings)} min={0} max={2} step={0.1} unit={unit} onChange={(value) => update({ minimumStaySeconds: value })} />
            </div>
          )}
          <div className="divide-y divide-[var(--evergreen)]/10">
            <h3 className="py-2 text-xs font-semibold text-[var(--evergreen)]">{t('locationChapters.appearanceTitle')}</h3>
            {!(openingControlsVisible && hasOpeningPlaces) && (
              <PlaceColorField label={t('locationChapters.color')} value={settings.color} onChange={(color) => update({ color })} />
            )}
            <RangeSetting label={t('locationChapters.width')} value={settings.width} min={1} max={8} step={1} onChange={(value) => update({ width: value })} />
            {(['fill', 'showName', 'showFlag'] as const).map((key) => (
              <ToggleRow key={key} label={t(`locationChapters.${key}`)} checked={settings[key]} onChange={(checked) => update({ [key]: checked })} />
            ))}
            <ToggleRow label={t('locationChapters.traceBorder')} checked={settings.traceBorder !== false} onChange={(checked) => update({ traceBorder: checked })} />
          </div>
          <div className="space-y-1.5 text-xs leading-relaxed text-[var(--evergreen-60)]">
            <p>{t('locationChapters.privacy')}</p>
            <p>{t('locationChapters.credit')}</p>
          </div>
        </JourneySettingsDisclosure>
      )}
    </JourneySettingsSection>
  );
}
