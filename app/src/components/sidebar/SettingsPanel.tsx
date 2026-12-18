import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { STUDIO_TILE_DETAILS } from '@/components/sidebar/export/studioTileDetail';
import { useStudioTileDetail } from '@/components/sidebar/export/studioTileDetailPreference';
import { TileZoomAdvancedControls } from '@/components/sidebar/TileZoomAdvancedControls';
import { WINTER_BASEMAP_ENABLED } from '@/components/map/mapStyle';
import type { MapStyle, MapFilter, CameraMode, MapOverlays, CameraSettings } from '@/types';
import { useI18n } from '@/i18n/useI18n';
import {
  FOLLOW_BEHIND_STOP_COUNT,
  getFollowBehindCameraTarget,
  getFollowBehindLevelForStopIndex,
  getFollowBehindStopIndexForLevel,
  getNearestFollowBehindPreset,
} from '@/utils/followBehindCamera';
import { trackEvent } from '@/utils/analytics';
import { RouteLandmarksEditor } from './RouteLandmarksEditor';
import { MapNavigationGuide } from './MapNavigationGuide';
import { CinematicCameraEditor } from './CinematicCameraEditor';
import {
  Map as MapIcon,
  Video,
  Mountain,
  Palette,
  ChevronLeft,
  ChevronRight,
  Navigation,
  Navigation2,
  LocateFixed,
} from 'lucide-react';

const MAP_STYLES: { id: MapStyle; nameKey: string }[] = [
  { id: 'satellite', nameKey: 'settings.mapStyles.satellite' },
  { id: 'topo', nameKey: 'settings.mapStyles.topo' },
  { id: 'street', nameKey: 'settings.mapStyles.street' },
  { id: 'esri-clarity', nameKey: 'settings.mapStyles.esri' },
  { id: 'wayback', nameKey: 'settings.mapStyles.wayback' },
  ...(WINTER_BASEMAP_ENABLED ? [{ id: 'sentinel-winter' as MapStyle, nameKey: 'settings.mapStyles.winter' }] : []),
  ...(import.meta.env.VITE_MAPBOX_TOKEN
    ? [{ id: 'mapbox-streets' as MapStyle, nameKey: 'settings.mapStyles.mapboxStreets' }]
    : []),
];

// Imagery-only color treatments, so a busy satellite basemap can be pushed
// back until the route reads first (issue #99).
const MAP_FILTERS: { id: MapFilter; nameKey: string }[] = [
  { id: 'none', nameKey: 'settings.mapFilters.none' },
  { id: 'muted', nameKey: 'settings.mapFilters.muted' },
  { id: 'mono', nameKey: 'settings.mapFilters.mono' },
  { id: 'noir', nameKey: 'settings.mapFilters.noir' },
];

const MAP_OVERLAYS: { id: string; nameKey: string; icon: string; descriptionKey: string }[] = [
  { id: 'placeLabels', nameKey: 'settings.overlays.placeLabels', icon: '🗺️', descriptionKey: 'settings.overlays.placeLabelsDesc' },
  { id: 'skiPistes', nameKey: 'settings.overlays.skiPistes', icon: '⛷️', descriptionKey: 'settings.overlays.skiPistesDesc' },
  { id: 'slopeOverlay', nameKey: 'settings.overlays.slope', icon: '📐', descriptionKey: 'settings.overlays.slopeDesc' },
  { id: 'aspectOverlay', nameKey: 'settings.overlays.aspect', icon: '🧭', descriptionKey: 'settings.overlays.aspectDesc' },
];

const CAMERA_MODES: { id: CameraMode; nameKey: string; descriptionKey: string }[] = [
  { id: 'overview', nameKey: 'settings.cameraModes.overview', descriptionKey: 'settings.cameraModes.overviewDesc' },
  { id: 'follow', nameKey: 'settings.cameraModes.follow', descriptionKey: 'settings.cameraModes.followDesc' },
  { id: 'follow-behind', nameKey: 'settings.cameraModes.followBehind', descriptionKey: 'settings.cameraModes.followBehindDesc' },
  { id: 'cinematic', nameKey: 'settings.cameraModes.cinematic', descriptionKey: 'settings.cameraModes.cinematicDesc' },
];

/** Label shown for the distance the slider currently sits nearest to. */
const FOLLOW_PRESET_NAME_KEYS: Record<CameraSettings['followBehindPreset'], string> = {
  'maximum-close': 'maximumClose',
  'extreme-close': 'extremeClose',
  'ultra-close': 'ultraClose',
  'very-close': 'veryClose',
  close: 'close',
  medium: 'medium',
  far: 'far',
};

type WaybackItem = {
  releaseNum: number;
  releaseDateLabel?: string;
  releaseDate?: string;
  releaseDatetime?: number;
  itemURL: string;
  itemTitle?: string;
};

const WAYBACK_CONFIG_URL = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';

const getWaybackItems = async (): Promise<WaybackItem[]> => {
  const response = await fetch(WAYBACK_CONFIG_URL);
  if (!response.ok) throw new Error('Wayback config fetch failed');
  const data = await response.json();
  const configData = data?.waybackConfigData ?? data ?? {};
  const entries = Object.entries(configData) as Array<[string, WaybackItem]>;
  const items = entries.map(([key, item]) => {
    const releaseNum = Number(item.releaseNum ?? key);
    const title = item.itemTitle ?? '';
    const dateMatch = typeof title === 'string' ? title.match(/(\d{4}-\d{2}-\d{2})/) : null;
    const releaseDateLabel = dateMatch?.[1] || item.releaseDateLabel || item.releaseDate || `Release ${releaseNum}`;
    return {
      ...item,
      releaseNum,
      releaseDateLabel,
      releaseDate: item.releaseDate ?? releaseDateLabel,
    };
  });
  const getReleaseTime = (item: WaybackItem) => {
    if (typeof item.releaseDatetime === 'number') return item.releaseDatetime;
    const label = item.releaseDateLabel || item.releaseDate || '';
    const parsed = Date.parse(label);
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  return items
    .filter((item) => Number.isFinite(item.releaseNum) && !!item?.itemURL)
    .sort((a, b) => getReleaseTime(b) - getReleaseTime(a));
};

export function SettingsPanel({ section = 'all' }: { section?: 'all' | 'map' | 'camera' }) {
  const { t } = useI18n();
  const [studioTileDetail, setStudioTileDetail] = useStudioTileDetail();
  const videoExportTileDetail = useAppStore((state) => state.videoExportSettings.studioTileDetail);
  const setVideoExportSettings = useAppStore((state) => state.setVideoExportSettings);
  const activeStudioTileDetail = videoExportTileDetail ?? studioTileDetail;
  const landmarkEditorRequested = useAppStore((state) => state.landmarkEditorRequested);
  const clearLandmarkEditorRequest = useAppStore((state) => state.clearLandmarkEditorRequest);
  const landmarkSectionRef = useRef<HTMLDetailsElement>(null);
  const cameraCarouselRef = useRef<HTMLDivElement>(null);
  const mapStylesRef = useRef<HTMLDivElement>(null);
  const [visibleMapStyles, setVisibleMapStyles] = useState(3);
  useEffect(() => {
    const element = mapStylesRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setVisibleMapStyles(Math.min(MAP_STYLES.length, Math.max(3, Math.floor((entry.contentRect.width + 8) / 98))));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [section]);
  useEffect(() => {
    if (!landmarkEditorRequested || !landmarkSectionRef.current) return;
    landmarkSectionRef.current.open = true;
    landmarkSectionRef.current.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    clearLandmarkEditorRequest();
  }, [landmarkEditorRequested, clearLandmarkEditorRequest]);
  const settings = useAppStore((state) => state.settings);
  const displayedMapStyle = settings.mapStyle === 'outdoor' ? 'topo' : settings.mapStyle;
  const [mapStyleWindow, setMapStyleWindow] = useState(() => ({ style: displayedMapStyle, start: Math.max(0, MAP_STYLES.findIndex(style => style.id === displayedMapStyle) - 2) }));
  const selectedStyleIndex = MAP_STYLES.findIndex(style => style.id === displayedMapStyle);
  const requestedMapStyleStart = mapStyleWindow.style === displayedMapStyle || selectedStyleIndex < 0 ? mapStyleWindow.start
    : selectedStyleIndex < mapStyleWindow.start ? selectedStyleIndex : selectedStyleIndex >= mapStyleWindow.start + visibleMapStyles ? selectedStyleIndex - visibleMapStyles + 1 : mapStyleWindow.start;
  const mapStyleStart = Math.min(requestedMapStyleStart, Math.max(0, MAP_STYLES.length - visibleMapStyles));
  const cameraSettings = useAppStore((state) => state.cameraSettings);
  const setSettings = useAppStore((state) => state.setSettings);
  const setCameraSettings = useAppStore((state) => state.setCameraSettings);
  const setCameraMode = useAppStore((state) => state.setCameraMode);
  const setMapStyle = useAppStore((state) => state.setMapStyle);
  const [waybackItems, setWaybackItems] = useState<WaybackItem[]>([]);
  const [waybackLoading, setWaybackLoading] = useState(false);
  const [waybackError, setWaybackError] = useState<string | null>(null);

  useEffect(() => {
    if (settings.mapStyle !== 'wayback') return;

    let cancelled = false;

    const loadWayback = async () => {
      setWaybackLoading(true);
      setWaybackError(null);
      try {
        const items = await getWaybackItems();
        if (cancelled) return;
        setWaybackItems(items);
        if (!settings.waybackRelease && items.length > 0) {
          setSettings({
            waybackRelease: items[0].releaseNum,
            waybackItemURL: items[0].itemURL,
          });
        }
      } catch {
        if (!cancelled) {
          setWaybackError(t('settings.waybackError'));
        }
      } finally {
        if (!cancelled) {
          setWaybackLoading(false);
        }
      }
    };

    loadWayback();
    return () => {
      cancelled = true;
    };
  }, [settings.mapStyle, settings.waybackRelease, setSettings, t]);

  const toggleOverlay = (key: keyof MapOverlays) => {
    const enabled = !settings.mapOverlays?.[key];
    setSettings({ mapOverlays: { ...settings.mapOverlays, [key]: enabled } });
    trackEvent('feature_enabled', {
      feature_name: `map_overlay_${key}`,
      feature_state: enabled ? 'enabled' : 'disabled',
      feature_context: 'settings',
    });
  };

  const selectMapStyle = (style: MapStyle) => {
    if (settings.mapStyle === style) return;
    setMapStyle(style);
    trackEvent('settings_changed', { setting_name: 'map_style', setting_value: style });
  };

  const selectMapFilter = (filter: MapFilter) => {
    if ((settings.mapFilter ?? 'none') === filter) return;
    setSettings({ mapFilter: filter });
    trackEvent('settings_changed', { setting_name: 'map_filter', setting_value: filter });
  };

  const selectCameraMode = (mode: CameraMode) => {
    if (cameraSettings.mode === mode) return;
    setCameraMode(mode);
    trackEvent('settings_changed', { setting_name: 'camera_mode', setting_value: mode });

    // Also reported on its own, so adoption of the cinematic camera can be
    // counted directly rather than filtered out of every settings change.
    if (mode === 'cinematic') {
      trackEvent('cinematic_mode_entered', {
        existing_keyframe_count: useAppStore.getState().cinematicCameraKeyframes.length,
      });
    }
  };

  const displayedCameraMode = cameraSettings.mode === 'aerial-follow' ? 'cinematic' : cameraSettings.mode;
  useEffect(() => {
    const carousel = cameraCarouselRef.current;
    const selected = carousel?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (carousel && selected) {
      const left = selected.offsetLeft - carousel.offsetLeft;
      if (left < carousel.scrollLeft || left + selected.offsetWidth > carousel.scrollLeft + carousel.clientWidth) {
        carousel.scrollLeft = Math.max(0, left + selected.offsetWidth - carousel.clientWidth);
      }
    }
  }, [displayedCameraMode]);

  return (
    <div className="space-y-6">
      {/* Camera Mode */}
      {section !== 'map' && <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-[var(--evergreen)]">
            <Video className="h-4 w-4" />{t('settings.cameraTitle')}
          </h3>
          <div className="flex items-center gap-1">
            <button type="button" aria-label={t('settings.previousCameraModes')} onClick={() => cameraCarouselRef.current?.scrollBy({ left: -150, behavior: 'smooth' })} className="flex h-9 w-9 items-center justify-center rounded text-[var(--evergreen)] hover:bg-[var(--evergreen)]/5 focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)]"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" aria-label={t('settings.nextCameraModes')} onClick={() => cameraCarouselRef.current?.scrollBy({ left: 150, behavior: 'smooth' })} className="flex h-9 w-9 items-center justify-center rounded text-[var(--evergreen)] hover:bg-[var(--evergreen)]/5 focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)]"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        </div>
        <div ref={cameraCarouselRef} role="group" aria-label={t('settings.cameraTitle')} className="relative flex snap-x snap-mandatory gap-2 overflow-x-auto pb-2">
          {CAMERA_MODES.map((mode) => {
            const Icon = mode.id === 'overview' ? MapIcon : mode.id === 'follow' ? LocateFixed : mode.id === 'follow-behind' ? Navigation2 : Navigation;
            return <button key={mode.id} type="button" onClick={() => selectCameraMode(mode.id)} aria-pressed={displayedCameraMode === mode.id}
              className={`flex min-w-0 flex-[0_0_min(132px,46%)] flex-col justify-start snap-start rounded-lg border-2 p-1.5 text-left text-[var(--evergreen)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--trail-orange)] ${displayedCameraMode === mode.id ? 'border-[var(--trail-orange)] bg-[var(--trail-orange-15)]' : 'border-[var(--evergreen)]/20 hover:border-[var(--trail-orange)]/50'}`}>
              <span className="relative flex h-14 items-center justify-center overflow-hidden rounded bg-[var(--evergreen)]/10">
                <img src="/media/images/map-previews/topo.png" alt="" className="absolute inset-0 h-full w-full object-cover opacity-55" />
                <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[var(--canvas)]/95 text-[var(--trail-orange)] shadow-sm"><Icon className="h-4 w-4" aria-hidden="true" /></span>
              </span>
              <span className="mt-1.5 block text-xs font-semibold leading-tight">{t(mode.nameKey)}</span>
              <span className="mt-1 block text-[10px] leading-snug text-[var(--evergreen-60)]">{t(mode.descriptionKey)}</span>
            </button>;
          })}
        </div>

        {/* Follow Behind Presets */}
        {cameraSettings.mode === 'follow-behind' && (
          <div className="mt-3 p-3 bg-[var(--evergreen)]/5 rounded-lg">
            <div className="flex items-baseline justify-between mb-2">
              <p className="text-xs text-[var(--evergreen-60)]">{t('settings.followPresets.title')}</p>
              <span className="text-[10px] font-medium text-[var(--evergreen-60)]">
                {t(`settings.followPresets.${FOLLOW_PRESET_NAME_KEYS[cameraSettings.followBehindPreset]}`)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={FOLLOW_BEHIND_STOP_COUNT - 1}
              step={1}
              value={getFollowBehindStopIndexForLevel(cameraSettings.followBehindZoomLevel)}
              onChange={(e) => {
                const level = getFollowBehindLevelForStopIndex(Number(e.target.value));
                setCameraSettings({
                  followBehindZoomLevel: level,
                  followBehindPreset: getNearestFollowBehindPreset(level),
                });
                trackEvent('settings_changed', {
                  setting_name: 'follow_behind_distance',
                  setting_value: level,
                });
              }}
              className="w-full accent-[var(--trail-orange)]"
            />
            <div className="flex justify-between text-[10px] text-[var(--evergreen-60)]">
              <span>{t('settings.followPresets.far')}</span>
              <span>{t('settings.followPresets.veryClose')}</span>
            </div>
            <div className="mt-4 flex items-center justify-between">
              <label htmlFor="follow-tilt" className="text-xs text-[var(--evergreen-60)]">{t('settings.followTilt')}</label>
              <span className="text-xs text-[var(--evergreen-60)]">{cameraSettings.followBehindPitch ?? getFollowBehindCameraTarget(cameraSettings.followBehindZoomLevel, 'playback').pitch}°</span>
            </div>
            <input id="follow-tilt" type="range" min={15} max={80} step={1}
              value={cameraSettings.followBehindPitch ?? getFollowBehindCameraTarget(cameraSettings.followBehindZoomLevel, 'playback').pitch}
              onChange={(e) => setCameraSettings({ followBehindPitch: Number(e.target.value) })}
              className="w-full accent-[var(--trail-orange)]" />
            <button type="button" onClick={() => setCameraSettings({ followBehindPitch: null })} className="text-xs underline text-[var(--evergreen-60)]">{t('settings.resetTilt')}</button>
          </div>
        )}

        {/* Cinematic keyframes */}
        {displayedCameraMode === 'cinematic' && <CinematicCameraEditor />}

        {/* Camera Stability (shown inline for follow modes; folded inside Automatic flight style in cinematic) */}
        {cameraSettings.mode !== 'overview' && displayedCameraMode !== 'cinematic' && (
          <div className="mt-3 p-3 bg-[var(--evergreen)]/5 rounded-lg">
            <p className="text-xs text-[var(--evergreen-60)] mb-2">{t('settings.cameraStability.title')}</p>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={cameraSettings.cameraStability}
              onChange={(e) => {
                const value = Number(e.target.value);
                setCameraSettings({ cameraStability: value });
                trackEvent('settings_changed', { setting_name: 'camera_stability', setting_value: value });
              }}
              className="w-full accent-[var(--trail-orange)]"
            />
            <div className="flex justify-between text-[10px] text-[var(--evergreen-60)]">
              <span>{t('settings.cameraStability.stable')}</span>
              <span>{t('settings.cameraStability.reactive')}</span>
            </div>
          </div>
        )}
      </div>}

      {section !== 'camera' && <>
      {/* Map Style */}
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-[var(--evergreen)]">
            <MapIcon className="w-4 h-4" />
            {t('settings.title')}
          </h3>
          <div className="flex items-center gap-1">
            <button type="button" aria-label={t('settings.previousMapStyles')} disabled={mapStyleStart === 0} onClick={() => setMapStyleWindow({ style: displayedMapStyle, start: Math.max(0, mapStyleStart - 1) })}
              className="flex h-9 w-9 items-center justify-center rounded text-[var(--evergreen)] hover:bg-[var(--evergreen)]/5 disabled:opacity-25 focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)]"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" aria-label={t('settings.nextMapStyles')} disabled={mapStyleStart >= MAP_STYLES.length - visibleMapStyles} onClick={() => setMapStyleWindow({ style: displayedMapStyle, start: Math.min(MAP_STYLES.length - visibleMapStyles, mapStyleStart + 1) })}
              className="flex h-9 w-9 items-center justify-center rounded text-[var(--evergreen)] hover:bg-[var(--evergreen)]/5 disabled:opacity-25 focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)]"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        </div>
        <div ref={mapStylesRef} className="overflow-hidden">
          <div className="flex gap-2 transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(calc(-${mapStyleStart} * (min(90px, (100% - 1rem) / 3) + 0.5rem)))` }}>
            {MAP_STYLES.map((style, index) => {
              const visible = index >= mapStyleStart && index < mapStyleStart + visibleMapStyles;
              return <button key={style.id} type="button" onClick={() => selectMapStyle(style.id)} aria-pressed={displayedMapStyle === style.id}
                aria-hidden={!visible || undefined} tabIndex={visible ? 0 : -1} style={{ flex: '0 0 min(90px, calc((100% - 1rem) / 3))' }}
                className={`min-w-0 rounded-lg border-2 p-1 text-center text-xs font-medium text-[var(--evergreen)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--trail-orange)] ${displayedMapStyle === style.id ? 'border-[var(--trail-orange)] bg-[var(--trail-orange-15)]' : 'border-[var(--evergreen)]/20 hover:border-[var(--trail-orange)]/50'}`}>
                <img src={`/media/images/map-previews/${style.id === 'satellite' || style.id === 'sentinel-winter' || style.id === 'esri-clarity' || style.id === 'wayback' ? 'satellite.jpg' : style.id === 'mapbox-streets' ? 'street.png' : `${style.id}.png`}`} alt="" className="h-14 w-full rounded object-cover" />
                <span className="block py-1 break-words">{t(style.nameKey)}</span>
              </button>;
            })}
          </div>
        </div>
        <p className="mt-1 text-[10px] text-[var(--evergreen-60)]">
          {displayedMapStyle === 'street' || displayedMapStyle === 'topo' || displayedMapStyle === 'mapbox-streets' ? <>
            {displayedMapStyle === 'mapbox-streets' && <>© <a className="underline" href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">Mapbox</a> · </>}
            © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
            {displayedMapStyle === 'topo' && <> · © <a className="underline" href="https://opentopomap.org/about" target="_blank" rel="noreferrer">OpenTopoMap</a> (CC-BY-SA)</>}
          </> : displayedMapStyle === 'sentinel-winter' ? <>Contains modified Copernicus Sentinel data{settings.winterImageryDate ? ` ${settings.winterImageryDate.slice(0, 4)} · ${settings.winterImageryDate}` : ''}</> : <>© Esri</>}
        </p>

        {/* Wayback options — date selector */}
        {settings.mapStyle === 'wayback' && (
          <div className="mt-3 p-3 bg-[var(--evergreen)]/5 border border-[var(--evergreen)]/20 rounded-lg space-y-3">
            <div>
              <label className="block text-xs font-medium text-[var(--evergreen)] mb-1">
                {t('settings.waybackDate')}
              </label>
              {waybackLoading ? (
                <p className="text-xs text-[var(--evergreen-60)]">{t('settings.waybackLoading')}</p>
              ) : (
                <select
                  value={settings.waybackRelease ?? ''}
                  onChange={(e) => {
                    const selected = waybackItems.find((item) => item.releaseNum === Number(e.target.value));
                    if (selected) {
                      setSettings({
                        waybackRelease: selected.releaseNum,
                        waybackItemURL: selected.itemURL,
                      });
                    }
                  }}
                  className="w-full text-sm rounded-lg border border-[var(--evergreen)]/30 bg-[var(--canvas)] text-[var(--evergreen)] px-2 py-1.5 focus:outline-none focus:border-[var(--trail-orange)]"
                >
                  <option value="" disabled>{t('settings.waybackSelect')}</option>
                  {waybackItems.map((item) => (
                    <option key={item.releaseNum} value={item.releaseNum}>
                      {item.releaseDateLabel || item.releaseDate}
                    </option>
                  ))}
                </select>
              )}
              {waybackError && (
                <p className="text-xs text-[var(--evergreen-60)] mt-1">{waybackError}</p>
              )}
            </div>
            <p className="text-xs text-[var(--evergreen-60)]">
              {t('settings.waybackNote')}
            </p>
          </div>
        )}

      </div>

      <details ref={landmarkSectionRef} className="rounded-lg border border-[var(--evergreen)]/20">
        <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-[var(--evergreen)]">{t('routeLandmarks.title')}</summary>
        <div className="px-3 pb-3"><RouteLandmarksEditor /></div>
      </details>

      {/* Map Overlays */}
      <details className="rounded-lg border border-[var(--evergreen)]/20">
        <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-[var(--evergreen)]">{t('settings.overlaysTitle')} <span className="font-normal text-[var(--evergreen-60)]"> · {MAP_OVERLAYS.filter((overlay) => settings.mapOverlays?.[overlay.id as keyof MapOverlays]).map((overlay) => t(overlay.nameKey)).join(', ') || t('settings.noOverlays')}</span></summary>
        <div className="px-3 pb-3">
        <div className="space-y-2">
          {MAP_OVERLAYS.map((overlay) => {
            const isActive = !!settings.mapOverlays?.[overlay.id as keyof MapOverlays];
            return (
              <button
                key={overlay.id}
                onClick={() => toggleOverlay(overlay.id as keyof MapOverlays)}
                className={`
                  w-full flex items-center gap-3 p-3 rounded-lg border-2 transition-colors text-left
                  ${isActive
                    ? 'border-[var(--trail-orange)] bg-[var(--trail-orange-15)]'
                    : 'border-[var(--evergreen)]/20 hover:border-[var(--trail-orange)]/50'
                  }
                `}
              >
                <span className="text-xl">{overlay.icon}</span>
                <div className="flex-1">
                  <span className="text-sm font-medium text-[var(--evergreen)] block">{t(overlay.nameKey)}</span>
                  <span className="text-xs text-[var(--evergreen-60)]">{t(overlay.descriptionKey)}</span>
                </div>
                {isActive && <div className="w-3 h-3 rounded-full bg-[var(--trail-orange)] flex-shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Ski pistes attribution */}
        {settings.mapOverlays?.skiPistes && (
          <div className="mt-2 p-3 bg-[var(--evergreen)]/5 border border-[var(--evergreen)]/20 rounded-lg">
            <p className="text-xs text-[var(--evergreen-60)]">
              Data ©{' '}
              <a href="https://www.opensnowmap.org" target="_blank" rel="noopener noreferrer"
                className="underline hover:text-[var(--trail-orange)]">OpenSnowMap.org
              </a>
              {' '}· OSM contributors ODbL · CC-BY-SA
            </p>
          </div>
        )}

        {/* Slope overlay legend */}
        {settings.mapOverlays?.slopeOverlay && (
          <div className="mt-2 p-3 bg-[var(--evergreen)]/5 border border-[var(--evergreen)]/20 rounded-lg">
            <p className="text-xs font-medium text-[var(--evergreen)] mb-2">{t('settings.slopeLegendTitle')}</p>
            <div className="space-y-1 text-xs text-[var(--evergreen-60)]">
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(255,255,0)'}}></span>{t('settings.slopeLegendMild')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(255,200,0)'}}></span>{t('settings.slopeLegendModerate')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(255,120,0)'}}></span>{t('settings.slopeLegendSteep')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(255,50,0)'}}></span>{t('settings.slopeLegendVerySteep')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(220,0,0)'}}></span>{t('settings.slopeLegendExtreme')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(160,0,80)'}}></span>{t('settings.slopeLegendCliff')}</p>
            </div>
            <p className="text-xs text-[var(--evergreen-60)] mt-2">
              {t('settings.slopeLegendFooter')}
            </p>
          </div>
        )}

        {/* Aspect overlay legend */}
        {settings.mapOverlays?.aspectOverlay && (
          <div className="mt-2 p-3 bg-[var(--evergreen)]/5 border border-[var(--evergreen)]/20 rounded-lg">
            <p className="text-xs font-medium text-[var(--evergreen)] mb-2">{t('settings.aspectLegendTitle')}</p>
            <div className="grid grid-cols-2 gap-1 text-xs text-[var(--evergreen-60)]">
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(0,122,255)'}}></span>{t('settings.aspectLegendNorth')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(0,200,255)'}}></span>{t('settings.aspectLegendNortheast')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(0,200,90)'}}></span>{t('settings.aspectLegendEast')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(180,220,0)'}}></span>{t('settings.aspectLegendSoutheast')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(255,165,0)'}}></span>{t('settings.aspectLegendSouth')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(255,80,0)'}}></span>{t('settings.aspectLegendSouthwest')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(200,0,200)'}}></span>{t('settings.aspectLegendWest')}</p>
              <p><span className="inline-block w-3 h-3 rounded mr-1" style={{backgroundColor:'rgb(120,0,255)'}}></span>{t('settings.aspectLegendNorthwest')}</p>
            </div>
            <p className="text-xs text-[var(--evergreen-60)] mt-2">
              {t('settings.aspectLegendFooter')}
            </p>
          </div>
        )}
        </div>
      </details>

      <details className="rounded-lg border border-[var(--evergreen)]/20">
        <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-[var(--evergreen)]">{t('settings.mapControlsHelp')}</summary>
        <div className="px-3 pb-3"><MapNavigationGuide /></div>
      </details>

      {/* Terrain */}
      <div>
        <h3 className="text-sm font-bold text-[var(--evergreen)] mb-3 uppercase tracking-wide flex items-center gap-2">
          <Mountain className="w-4 h-4" />
          {t('settings.terrainTitle')}
        </h3>
        <label className="flex items-center justify-between p-3 bg-[var(--evergreen)]/5 rounded-lg cursor-pointer">
          <div className="flex items-center gap-2">
            <Mountain className="w-4 h-4 text-[var(--evergreen)]" />
            <span className="text-sm text-[var(--evergreen)]">{t('settings.show3dTerrain')}</span>
          </div>
          <input
            type="checkbox"
            checked={settings.show3DTerrain}
            onChange={(e) => {
              const enabled = e.target.checked;
              setSettings({ show3DTerrain: enabled });
              trackEvent('feature_enabled', {
                feature_name: 'terrain_3d',
                feature_state: enabled ? 'enabled' : 'disabled',
                feature_context: 'settings',
              });
            }}
            className="w-5 h-5 accent-[var(--trail-orange)]"
          />
        </label>
        <label className="mt-3 flex items-center justify-between gap-3 text-sm text-[var(--evergreen)]">
          <span>{t('settings.enhancedTerrain')}</span>
          <input type="checkbox" checked={!!settings.enhancedTerrain} disabled={!settings.show3DTerrain} onChange={(e) => setSettings({ enhancedTerrain: e.target.checked })} className="w-5 h-5 accent-[var(--trail-orange)] disabled:opacity-40" />
        </label>
        <div className="mt-3 p-3 bg-[var(--evergreen)]/5 rounded-lg">
          <div className="flex justify-between">
            <label htmlFor="terrain-exaggeration" className="text-sm text-[var(--evergreen)]">{t('settings.terrainExaggeration')}</label>
            <span className="text-sm text-[var(--evergreen-60)]">{(settings.terrainExaggeration ?? 1).toFixed(1)}×</span>
          </div>
          <input id="terrain-exaggeration" type="range" min={0.5} max={3} step={0.1}
            value={settings.terrainExaggeration ?? 1} disabled={!settings.show3DTerrain || settings.recordedElevationPrototype}
            onChange={(e) => setSettings({ terrainExaggeration: Number(e.target.value) })}
            className="w-full accent-[var(--trail-orange)] disabled:opacity-50" />
          {settings.recordedElevationPrototype && <p className="text-xs text-[var(--evergreen-60)]">{t('settings.terrainExaggerationRecordedHint')}</p>}
        </div>
        <fieldset className="mt-3">
          <legend className="text-sm font-medium text-[var(--evergreen)]">{t('settings.routeElevationMode')}</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {[false, true].map((recorded) => (
              <button key={String(recorded)} type="button" aria-pressed={!!settings.recordedElevationPrototype === recorded}
                onClick={() => setSettings({ recordedElevationPrototype: recorded })}
                className={`rounded-lg border px-3 py-2 text-sm ${!!settings.recordedElevationPrototype === recorded ? 'border-[var(--trail-orange)] bg-[var(--trail-orange)]/10 text-[var(--evergreen)]' : 'border-[var(--evergreen)]/20 text-[var(--evergreen)]'}`}>
                {t(recorded ? 'settings.followRouteElevation' : 'settings.followTerrainElevation')}
              </button>
            ))}
          </div>
          {settings.recordedElevationPrototype && <p className="mt-2 text-xs text-[var(--evergreen-60)]">{t('settings.routeElevationHint')}</p>}
        </fieldset>
        <label className="mt-2 flex items-center justify-between p-3 bg-[var(--evergreen)]/5 rounded-lg cursor-pointer">
          <span className="text-sm text-[var(--evergreen)]">{t('settings.show3dBuildings')}</span>
          <input type="checkbox" checked={!!settings.show3DBuildings} onChange={(e) => setSettings({ show3DBuildings: e.target.checked })} className="w-5 h-5 accent-[var(--trail-orange)]" />
        </label>
        {settings.show3DBuildings && (
          <div className="mt-2 rounded-lg border border-[var(--evergreen)]/15 p-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm text-[var(--evergreen)]">{t('settings.paint3dBuildings')}</span>
              <input type="checkbox" checked={settings.paint3DBuildings !== false} onChange={(e) => setSettings({ paint3DBuildings: e.target.checked })} className="w-5 h-5 accent-[var(--trail-orange)]" />
            </label>
            <p className="mt-2 text-xs text-[var(--evergreen-60)]">{t('settings.paint3dBuildingsHint')}</p>
          </div>
        )}
      </div>

      {/* Map filter — last, since it restyles everything chosen above */}
      <div>
        <h3 className="text-sm font-bold text-[var(--evergreen)] mb-3 uppercase tracking-wide flex items-center gap-2">
          <Palette className="w-4 h-4" />
          {t('settings.mapFilterTitle')}
        </h3>
        <p className="text-xs text-[var(--evergreen-60)] mb-2">{t('settings.mapFilterHint')}</p>
        <div className="grid grid-cols-2 gap-2">
          {MAP_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              aria-pressed={(settings.mapFilter ?? 'none') === filter.id}
              onClick={() => selectMapFilter(filter.id)}
              className={`
                p-2 rounded-lg border-2 transition-colors text-left text-sm font-medium text-[var(--evergreen)]
                ${(settings.mapFilter ?? 'none') === filter.id
                  ? 'border-[var(--trail-orange)] bg-[var(--trail-orange-15)]'
                  : 'border-[var(--evergreen)]/20 hover:border-[var(--trail-orange)]/50'
                }
              `}
            >
              {t(filter.nameKey)}
            </button>
          ))}
        </div>
      </div>

      {/* Studio export detail — collapsed and last: a per-device power-user setting */}
      <details className="rounded-lg border border-[var(--evergreen)]/20">
        <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-[var(--evergreen)]">
          {t('settings.studioDetailTitle')}
          <span className="font-normal text-[var(--evergreen-60)]"> · {t(`settings.studioDetailLevels.${activeStudioTileDetail}`)}</span>
        </summary>
        <div className="px-3 pb-3">
          <p className="text-xs text-[var(--evergreen-60)] mb-2">{t('settings.studioDetailHint')}</p>
          <div role="radiogroup" aria-label={t('settings.studioDetailTitle')} className="space-y-2">
            {STUDIO_TILE_DETAILS.map((detail) => (
              <button
                key={detail}
                type="button"
                role="radio"
                aria-checked={activeStudioTileDetail === detail}
                onClick={() => {
                  setStudioTileDetail(detail);
                  setVideoExportSettings({ studioTileDetail: detail });
                }}
                className={`w-full rounded-lg border-2 p-2 text-left transition-colors ${activeStudioTileDetail === detail
                  ? 'border-[var(--trail-orange)] bg-[var(--trail-orange-15)]'
                  : 'border-[var(--evergreen)]/20 hover:border-[var(--trail-orange)]/50'}`}
              >
                <span className="block text-sm font-medium text-[var(--evergreen)]">{t(`settings.studioDetailLevels.${detail}`)}</span>
                <span className="block text-xs text-[var(--evergreen-60)]">{t(`settings.studioDetailLevelHints.${detail}`)}</span>
              </button>
            ))}
          </div>
          <TileZoomAdvancedControls />
        </div>
      </details>
      </>}
    </div>
  );
}
