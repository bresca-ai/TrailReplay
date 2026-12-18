import { useEffect, useState } from 'react';
import type { CoveringTilesOptions } from 'maplibre-gl';
import { RotateCcw } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import { mapGlobalRef } from '@/utils/mapRef';
import { BASEMAP_PRESENTATIONS } from '@/components/map/mapStyle';
import {
  hasCustomTileZoomConfig,
  TILE_BUDGET_MAX_BOUND,
  TILE_BUDGET_MIN_BOUND,
  TILE_PER_ZOOM_MAX_BOUND,
  TILE_PER_ZOOM_MIN_BOUND,
  TILE_ZOOM_LEVELS_MAX_BOUND,
  TILE_ZOOM_LEVELS_MIN_BOUND,
  TILE_ZOOM_MAX_BOUND,
  TILE_ZOOM_MIN_BOUND,
  type TileZoomCalculator,
} from '@/components/sidebar/export/studioTileDetail';
import type { TileZoomConfig } from '@/types';

interface LiveTileSummary {
  total: number;
  levels: Array<{ zoom: number; count: number }>;
}

function readLiveTileSummary(mapStyle: string): LiveTileSummary | null {
  const map = mapGlobalRef.current;
  if (!map || typeof map.coveringTiles !== 'function') return null;
  const sourceId = BASEMAP_PRESENTATIONS[mapStyle]?.sourceId;
  const source = sourceId
    ? map.getSource(sourceId) as { tileSize?: number; maxzoom?: number; calculateTileZoom?: TileZoomCalculator } | undefined
    : undefined;
  if (!source) return null;
  try {
    const terrain = (map as unknown as { terrain?: unknown }).terrain;
    const options = {
      tileSize: source.tileSize ?? 256,
      minzoom: 0,
      maxzoom: source.maxzoom ?? 22,
      calculateTileZoom: source.calculateTileZoom,
      terrain,
    } as CoveringTilesOptions;
    const tiles = map.coveringTiles(options);
    const counts = new Map<number, number>();
    for (const id of tiles) {
      const z = (id as unknown as { canonical?: { z?: number } }).canonical?.z;
      if (typeof z === 'number') counts.set(z, (counts.get(z) ?? 0) + 1);
    }
    const levels = [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([zoom, count]) => ({ zoom, count }));
    return { total: tiles.length, levels };
  } catch {
    return null;
  }
}

function parseOptionalInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function TileZoomAdvancedControls() {
  const { t } = useI18n();
  const mapStyle = useAppStore((s) => s.settings.mapStyle);
  const tileZoomConfig = useAppStore((s) => s.videoExportSettings.tileZoomConfig);
  const setVideoExportSettings = useAppStore((s) => s.setVideoExportSettings);
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<LiveTileSummary | null>(null);

  const hasCustom = hasCustomTileZoomConfig(tileZoomConfig);

  useEffect(() => {
    if (!open) return;
    const update = () => setSummary(readLiveTileSummary(mapStyle));
    update();
    const map = mapGlobalRef.current;
    if (!map) return;
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        update();
      }, 250);
    };
    map.on('moveend', schedule);
    map.on('idle', schedule);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      map.off('moveend', schedule);
      map.off('idle', schedule);
    };
  }, [open, mapStyle, tileZoomConfig]);

  const updateField = (patch: Partial<TileZoomConfig>) => {
    const next: TileZoomConfig = { ...(tileZoomConfig ?? {}), ...patch };
    setVideoExportSettings({ tileZoomConfig: hasCustomTileZoomConfig(next) ? next : undefined });
  };

  const resetAll = () => {
    setVideoExportSettings({ tileZoomConfig: undefined });
  };

  return (
    <details
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
      className="mt-3 border-t border-[var(--evergreen)]/15 pt-2.5"
    >
      <summary className="flex cursor-pointer items-center justify-between text-xs font-semibold text-[var(--evergreen)]">
        <span>
          {t('settings.tileZoomAdvancedTitle')}
          {hasCustom && (
            <span className="ml-1.5 font-normal text-[var(--trail-orange)]">
              · {t('settings.tileZoomCustomBadge')}
            </span>
          )}
        </span>
      </summary>

      <div className="mt-2 space-y-2.5">
        <p className="text-[11px] leading-relaxed text-[var(--evergreen-60)]">
          {t('settings.tileZoomAdvancedHint')}
        </p>

        {summary && (
          <div className="rounded-md bg-[var(--evergreen)]/5 px-2.5 py-1.5 text-[11px] text-[var(--evergreen)]">
            <span className="font-semibold">{t('settings.tileZoomLiveNow')}: </span>
            {summary.levels.length > 0
              ? summary.levels.map((l) => `z${l.zoom} (${l.count})`).join(' · ')
              : '—'}
            <span className="text-[var(--evergreen-60)]"> · {summary.total} {t('settings.tileZoomTilesUnit')}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-[11px] font-medium text-[var(--evergreen)]">{t('settings.tileZoomMin')}</span>
            <input
              type="number"
              min={TILE_ZOOM_MIN_BOUND}
              max={TILE_ZOOM_MAX_BOUND}
              step={1}
              placeholder={t('settings.tileZoomAuto')}
              value={tileZoomConfig?.minZoom ?? ''}
              onChange={(e) => updateField({ minZoom: parseOptionalInt(e.target.value) })}
              className="mt-1 w-full rounded-md border border-[var(--evergreen)]/20 bg-white px-2 py-1 text-xs text-[var(--evergreen)] focus:border-[var(--trail-orange)] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-medium text-[var(--evergreen)]">{t('settings.tileZoomMax')}</span>
            <input
              type="number"
              min={TILE_ZOOM_MIN_BOUND}
              max={TILE_ZOOM_MAX_BOUND}
              step={1}
              placeholder={t('settings.tileZoomAuto')}
              value={tileZoomConfig?.maxZoom ?? ''}
              onChange={(e) => updateField({ maxZoom: parseOptionalInt(e.target.value) })}
              className="mt-1 w-full rounded-md border border-[var(--evergreen)]/20 bg-white px-2 py-1 text-xs text-[var(--evergreen)] focus:border-[var(--trail-orange)] focus:outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-[11px] font-medium text-[var(--evergreen)]">{t('settings.tileZoomMaxPerLevel')}</span>
            <input
              type="number"
              min={TILE_PER_ZOOM_MIN_BOUND}
              max={TILE_PER_ZOOM_MAX_BOUND}
              step={8}
              placeholder={t('settings.tileZoomAuto')}
              value={tileZoomConfig?.maxTilesPerZoom ?? ''}
              onChange={(e) => updateField({ maxTilesPerZoom: parseOptionalInt(e.target.value) })}
              className="mt-1 w-full rounded-md border border-[var(--evergreen)]/20 bg-white px-2 py-1 text-xs text-[var(--evergreen)] focus:border-[var(--trail-orange)] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-medium text-[var(--evergreen)]">{t('settings.tileZoomMaxTotal')}</span>
            <input
              type="number"
              min={TILE_BUDGET_MIN_BOUND}
              max={TILE_BUDGET_MAX_BOUND}
              step={50}
              placeholder={t('settings.tileZoomAuto')}
              value={tileZoomConfig?.maxTiles ?? ''}
              onChange={(e) => updateField({ maxTiles: parseOptionalInt(e.target.value) })}
              className="mt-1 w-full rounded-md border border-[var(--evergreen)]/20 bg-white px-2 py-1 text-xs text-[var(--evergreen)] focus:border-[var(--trail-orange)] focus:outline-none"
            />
          </label>
        </div>

        <label className="block">
          <span className="block text-[11px] font-medium text-[var(--evergreen)]">{t('settings.tileZoomMaxLevels')}</span>
          <input
            type="number"
            min={TILE_ZOOM_LEVELS_MIN_BOUND}
            max={TILE_ZOOM_LEVELS_MAX_BOUND}
            step={1}
            placeholder={t('settings.tileZoomAuto')}
            value={tileZoomConfig?.maxZoomLevels ?? ''}
            onChange={(e) => updateField({ maxZoomLevels: parseOptionalInt(e.target.value) })}
            className="mt-1 w-full rounded-md border border-[var(--evergreen)]/20 bg-white px-2 py-1 text-xs text-[var(--evergreen)] focus:border-[var(--trail-orange)] focus:outline-none"
          />
          <span className="mt-0.5 block text-[10px] text-[var(--evergreen-60)]">{t('settings.tileZoomMaxLevelsHint')}</span>
        </label>

        {hasCustom && (
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--evergreen-60)] hover:text-[var(--trail-orange)]"
          >
            <RotateCcw className="h-3 w-3" />
            {t('settings.tileZoomReset')}
          </button>
        )}
      </div>
    </details>
  );
}
