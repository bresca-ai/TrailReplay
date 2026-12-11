import { MapPinned } from 'lucide-react';
import type { useStartLocationLevels } from '@/hooks/useStartLocationLevels';
import { useI18n } from '@/i18n/useI18n';
import type { LocationChapterSettings } from '@/types';
import { LOCATION_LEVELS, levelCode, type LocationLevel } from '@/utils/locationBoundaries';
import { JourneySettingsDisclosure, PlaceColorField, ToggleRow } from './JourneySettingsFields';

type OpeningPlacesProps = ReturnType<typeof useStartLocationLevels> & {
  settings: LocationChapterSettings;
  selectedLevels: LocationLevel[];
  onChange: (patch: Partial<LocationChapterSettings>) => void;
};

export function OpeningPlaces({ settings, selectedLevels, results, hasStart, retry, onChange }: OpeningPlacesProps) {
  const { t } = useI18n();
  const availableLevels = LOCATION_LEVELS.filter((level) => results[level].status === 'available');
  const checking = hasStart && LOCATION_LEVELS.some((level) => results[level].status === 'pending');
  const hasErrors = hasStart && LOCATION_LEVELS.some((level) => results[level].status === 'error');

  return (
    <JourneySettingsDisclosure
      title={t('locationChapters.introLevels')}
      summary={selectedLevels.length
        ? t('locationChapters.introPlacesSelected', { count: selectedLevels.length })
        : t('locationChapters.introAddPlaces')}
      icon={MapPinned}
    >
      <p className="text-xs leading-relaxed text-[var(--evergreen-70)]">{t('locationChapters.introLevelsHint')}</p>
      {availableLevels.length > 0 && (
        <div className="divide-y divide-[var(--evergreen)]/10">
          {availableLevels.map((level) => {
            const checked = selectedLevels.includes(level);
            const label = t(level === 'country' ? 'locationChapters.country' : level === 'region' ? 'locationChapters.region' : 'locationChapters.adminLevel');
            const code = levelCode(level);
            return (
              <label key={level} className="flex min-h-11 cursor-pointer items-center gap-2.5 py-1.5 text-xs text-[var(--evergreen)]">
                <input
                  type="checkbox"
                  aria-label={`${label} (${code})`}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--trail-orange)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--trail-orange)]"
                  checked={checked}
                  onChange={(event) => onChange({
                    introLevels: event.target.checked
                      ? [...selectedLevels, level]
                      : selectedLevels.filter((item) => item !== level),
                    ...(settings.level === 'off' ? { introWhenPlaybackOff: true } : {}),
                  })}
                />
                <span className="min-w-0">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{results[level].name}</span>
                  <span className="block text-[11px] text-[var(--evergreen-60)]">
                    {level === 'country' || level === 'region' ? `${label} · ${code}` : code}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
      <div aria-live="polite" className="text-xs text-[var(--evergreen-70)] empty:hidden">
        {!hasStart && <p>{t('locationChapters.startNoRoute')}</p>}
        {checking && <p>{t('locationChapters.startLoading')}</p>}
        {hasErrors && (
          <p>
            {t('locationChapters.startError')}{' '}
            {!checking && <button type="button" className="font-semibold underline" onClick={retry}>{t('locationChapters.startRetry')}</button>}
          </p>
        )}
        {hasStart && !checking && !hasErrors && availableLevels.length === 0 && <p>{t('locationChapters.startNone')}</p>}
      </div>
      {selectedLevels.length > 0 && (
        <div className="divide-y divide-[var(--evergreen)]/10 border-t border-[var(--evergreen)]/10">
          <PlaceColorField label={t('locationChapters.color')} value={settings.color} onChange={(color) => onChange({ color })} />
          <ToggleRow
            label={t('locationChapters.introZoom')}
            checked={settings.introZoomToPlace ?? settings.zoomToPlace}
            onChange={(checked) => onChange({ introZoomToPlace: checked })}
          />
        </div>
      )}
    </JourneySettingsDisclosure>
  );
}
