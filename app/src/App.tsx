import { resolveSharedRouteMoments } from '@/utils/sharedRouteMoments';
import { ExportAwareSidebar } from '@/components/sidebar/ExportAwareSidebar';
import { AnimatedInfoPanel } from '@/components/info/AnimatedInfoPanel';
import { MenuDesignContext, type MenuDesign } from '@/components/sidebar/menuDesign';
import { useDesktopViewport } from '@/components/sidebar/useDesktopSidebar';
import { WaypointImportDialog } from '@/components/app/WaypointImportDialog';
import { CloudRenderStatusBanner } from '@/components/app/CloudRenderStatusBanner';
import { ActionClipPreview } from '@/components/app/ActionClipPreview';
import { getActionClipPreview, useMapResolution } from '@/utils/actionClip';
import { ReelsOverlayPreview } from '@/components/app/ReelsOverlayPreview';
import { VideoLogoPreview } from '@/components/app/VideoLogoPreview';
import { lazy, Suspense, useEffect, useRef, useState, useCallback, useMemo, type CSSProperties, type RefObject } from 'react';
import { useAppStore } from '@/store/useAppStore';
import type { AppState } from '@/store/storeTypes';
import { useGPX } from '@/hooks/useGPX';
import { useEditHistory } from '@/hooks/useEditHistory';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { usePictureRouteSync } from '@/hooks/usePictureRouteSync';
import { useProjectAutoSave } from '@/hooks/useProjectAutoSave';
import { usePlaybackMediaPopups } from '@/hooks/usePlaybackMediaPopups';
import { useAvailableStats } from '@/hooks/useAvailableStats';
import { installFocusModalityTracking } from '@/utils/focusModality';
import { AppHeader } from '@/components/app/AppHeader';
import { AppLoadingOverlay } from '@/components/app/AppLoadingOverlay';
import { FileImportBanner } from '@/components/app/FileImportBanner';
import { CropPreviewBars } from '@/components/app/CropPreviewBars';
import { PendingPicturePlacementBanner } from '@/components/app/PendingPicturePlacementBanner';
import { WelcomeOverlay } from '@/components/app/WelcomeOverlay';
import { PlaybackControls } from '@/components/playback/PlaybackControls';
import { MediaTimeline } from '@/components/playback/MediaTimeline';
import { CameraTimeline } from '@/components/playback/CameraTimeline';
import { setMediaHoldClock } from '@/utils/mediaHoldClock';
import { PlaybackProvider } from '@/components/playback/PlaybackProvider';
import { StatsOverlay } from '@/components/stats/StatsOverlay';
import { PicturePopup } from '@/components/annotations/PicturePopup';
import { VideoPopup } from '@/components/annotations/VideoPopup';
import { ScreenAnnotation } from '@/components/annotations/ScreenAnnotation';
import { RouteOverview } from '@/components/map/RouteOverview';
import { localizedAnnotation } from '@/utils/annotationTranslations';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { getCropPreviewMetrics, getVideoCropPreviewMetrics, type CropPreviewMetrics } from '@/utils/crop';
import { getActivePlaybackAnnotationId } from '@/utils/playbackAnnotations';
import { installHeadlessRenderBridge, isHeadlessRenderMode } from '@/utils/headlessRenderBridge';
import { isMovingNote } from '@/utils/annotationTiming';
import { installProbeBridge, isProbeEnabled } from '@/utils/probeBridge';
import { trackEvent } from '@/utils/analytics';
import { useI18n } from '@/i18n/useI18n';
import { overlayFontFamily } from '@/utils/typography';
import { statsUnderClearProfile } from '@/components/stats/statsDragTarget';

const Sidebar = lazy(() => import('@/components/sidebar/Sidebar').then((module) => ({ default: module.Sidebar })));
const FeedbackSolicitation = lazy(() => import('@/components/feedback/FeedbackSolicitation').then((module) => ({ default: module.FeedbackSolicitation })));
const TrailMap = lazy(() => import('@/components/map/TrailMap').then((module) => ({ default: module.TrailMap })));

function SidebarFallback() {
  return <div className="h-full bg-[var(--canvas)]" />;
}

function isNarrowFrame(width: number, height: number) {
  return width <= height || width < 560;
}

function chooseStatsColumns(width: number, height: number, statCount: number) {
  const count = Math.max(1, statCount);
  const targetRatio = Math.max(0.1, width / Math.max(1, height));
  let bestColumns = 1;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const gridRatio = columns / rows;
    const score = Math.abs(Math.log(targetRatio / gridRatio));
    if (score < bestScore) {
      bestScore = score;
      bestColumns = columns;
    }
  }
  return bestColumns;
}

/** How close to the frame's centre the stats box has to be to snap onto it. */
const STATS_CENTER_SNAP_PX = 8;

type StatsResizeCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

interface StatsResizeStart {
  corner: StatsResizeCorner;
  mouseX: number;
  mouseY: number;
  width: number;
  height: number;
  left: number;
  top: number;
  scale: number;
}

interface StatsResizeGuide {
  corner: StatsResizeCorner;
  left: number;
  top: number;
  width: number;
  height: number;
}

// Subscribe to changes in the annotation shown on screen. Most playback
// ticks change the clock but leave the header and editor untouched.
function selectActiveAnnotation(state: AppState) {
  if (!state.textAnnotations.length) return null;
  return getActivePlaybackAnnotationId({
    annotations: resolveSharedRouteMoments(state.textAnnotations, state.journeySegments, state.tracks, state.playback.routeTimingMode),
    currentTime: state.playback.currentTime,
    totalDuration: state.playback.totalDuration,
    phase: state.animationPhase,
  });
}

function editorNoticeOffset(desktop: boolean, hasTracks: boolean, drawerOpen: boolean) {
  // Keep the bottom tabs and player usable while a notification is visible.
  if (desktop) return hasTracks ? { bottom: '6rem' } : undefined;
  const clearance = hasTracks && !drawerOpen ? '7rem' : '3.5rem';
  return { bottom: `calc(${clearance} + env(safe-area-inset-bottom))` };
}

/**
 * Room for the split frame: the size it has while recording. On phones the player floats over the
 * map, so its height is left out; an open drawer covers the frame, as it does for any tall video.
 */
function useSplitArea(areaRef: RefObject<HTMLDivElement | null>, playerRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const area = areaRef.current;
    if (!enabled || !area) return;
    const update = () => {
      const rect = area.getBoundingClientRect();
      const player = playerRef.current?.getBoundingClientRect();
      const covered = player && player.top < rect.bottom - 1 ? player.height + 16 : 0;
      setSize({ width: rect.width, height: Math.max(1, rect.height - covered) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    if (playerRef.current) observer.observe(playerRef.current);
    return () => observer.disconnect();
  }, [areaRef, playerRef, enabled]);
  return enabled ? size : null;
}

function App() {
  const editHistory = useEditHistory();
  const menuDesign: MenuDesign = 'new';
  const { t } = useI18n();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapAreaRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const statsScaleWrapperRef = useRef<HTMLDivElement>(null);
  const statsDragStartRef = useRef<{ mouseX: number; mouseY: number; startX: number; startY: number } | null>(null);
  const statsResizeStartRef = useRef<StatsResizeStart | null>(null);
  const [isDraggingStats, setIsDraggingStats] = useState(false);
  const [statsSelected, setStatsSelected] = useState(false);
  const [statsDragFrame, setStatsDragFrame] = useState<{
    frameLeft: number; frameTop: number; frameWidth: number; frameHeight: number;
  } | null>(null);
  // Which centre lines the stats box is currently snapped to, so the guides
  // can say so while it is being dragged.
  const [statsCenterSnap, setStatsCenterSnap] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const [isResizingStats, setIsResizingStats] = useState(false);
  const [statsResizeGuide, setStatsResizeGuide] = useState<StatsResizeGuide | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showInfoPanel, setShowInfoPanel] = useState(false);
  const [isMapReady, setIsMapReady] = useState(false);
  const [isNarrowScreen, setIsNarrowScreen] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 900 : false
  );
  const [exportCropMetrics, setExportCropMetrics] = useState<CropPreviewMetrics | null>(null);
  const [annotationCropMetrics, setAnnotationCropMetrics] = useState<CropPreviewMetrics | null>(null);
  const [annotationContainerSize, setAnnotationContainerSize] = useState({ width: 340, height: 600 });

  const { parseFiles } = useGPX();
  // Installed once for the whole page, not per panel: the click that moves
  // focus routinely lands before the component that needs to know about it
  // exists. Keyboard shortcuts on Space and Enter depend on it.
  installFocusModalityTracking();
  useUnsavedWorkGuard();
  // Keeps photo placement on the route current when the timing mode is
  // switched after import, or when a saved project brings an older value.
  usePictureRouteSync();
  useProjectAutoSave();
  const tracks = useAppStore((state) => state.tracks);
  const showSidebar = useAppStore((state) => state.isSidebarOpen);
  const setShowSidebar = useAppStore((state) => state.setSidebarOpen);
  const exploreMode = useAppStore((state) => state.exploreMode);
  const setExploreMode = useAppStore((state) => state.setExploreMode);
  const activeTextAnnotationId = useAppStore(selectActiveAnnotation);
  const exportPictureTime = useAppStore((state) => state.isDeterministicExport
    ? state.exportPictureHoldElapsedMs ?? state.playback.currentTime : undefined);
  const exportVideoHoldTimeSeconds = useAppStore((state) => state.exportVideoHoldTimeSeconds);
  const pendingPicturePlacements = useAppStore((state) => state.pendingPicturePlacements);
  const textAnnotations = useAppStore((state) => state.textAnnotations);
  const settings = useAppStore((state) => state.settings);
  const { visibleStats: availableStats } = useAvailableStats();
  const setSettings = useAppStore((state) => state.setSettings);
  const error = useAppStore((state) => state.error);
  const setError = useAppStore((state) => state.setError);
  const activePanel = useAppStore((state) => state.activePanel);
  const cameraMode = useAppStore((state) => state.cameraSettings.mode);
  const exportAspectRatio = useAppStore((state) => state.videoExportSettings.aspectRatio);
  const outputResolution = useAppStore((state) => state.videoExportSettings.resolution);
  const exportResolution = useMapResolution();
  const socialShareAspectRatio = useAppStore((state) => state.socialShareSettings.aspectRatio);
  const showReelsOverlay = useAppStore((state) => state.showReelsOverlay);
  const exportSubMode = useAppStore((state) => state.exportSubMode);
  const isExporting = useAppStore((state) => state.isExporting);
  const isDeterministicExport = useAppStore((state) => state.isDeterministicExport);
  const fileImportStatus = useAppStore((state) => state.fileImportStatus);

  useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  // Opt-in handle for measuring a replay from outside the browser; see
  // utils/probeBridge.ts and scripts/probe-replay.mjs.
  useEffect(() => {
    if (!isProbeEnabled()) return;
    return installProbeBridge();
  }, []);

  // Opt-in bridge for server-side headless rendering (?headlessRender=1).
  useEffect(() => {
    if (!isHeadlessRenderMode()) return;
    installHeadlessRenderBridge();
  }, []);

  // Show error toast
  useEffect(() => {
    if (error) {
      toast.error(error);
      setError(null);
    }
  }, [error, setError]);
  
  useEffect(() => {
    const syncFullscreenState = () => setIsFullscreen(document.fullscreenElement !== null);

    syncFullscreenState();
    document.addEventListener('fullscreenchange', syncFullscreenState);
    return () => document.removeEventListener('fullscreenchange', syncFullscreenState);
  }, []);

  // Toggle fullscreen. The fullscreenchange event above remains the source of truth,
  // because browsers can reject requests or exit fullscreen outside this component.
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    } else {
      void document.exitFullscreen().catch(() => undefined);
    }
  };

  // Handle file input change
  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      try {
        if (files && files.length > 0) {
          const importedTracks = await parseFiles(files, 'file_picker');
          setShowSidebar(true);
          if (importedTracks?.length) {
            toast.success(t('workflow.routeImported'));
          }
        }
      } catch {
        // `parseFiles` already reports a localized error through the app store.
        // Handling it here keeps the DOM event free of unhandled rejections.
      } finally {
        // Always reset so the user can retry the same file after a failed import.
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    },
    [parseFiles, setShowSidebar, t]
  );

  // Provider bookmarklets open this tab synchronously, then transfer the GPX
  // with postMessage. Accept it only from the matching provider page that
  // opened this tab, and feed it into the local file import path.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const source = params.get('stravaImport') === '1'
      ? 'strava'
      : params.get('wikilocImport') === '1'
        ? 'wikiloc'
        : null;
    if (!source) return;

    const stravaOrigins = new Set(['https://www.strava.com', 'https://strava.com']);
    const isProviderOrigin = source === 'strava'
      ? (origin: string) => stravaOrigins.has(origin)
      : (origin: string) => {
        try {
          const hostname = new URL(origin).hostname;
          return hostname === 'wikiloc.com' || hostname.endsWith('.wikiloc.com');
        } catch {
          return false;
        }
      };
    const messageType = `trailreplay:${source}-gpx`;
    let received = false;
    const onProviderMessage = (event: MessageEvent) => {
      if (received || !isProviderOrigin(event.origin) || event.source !== window.opener) return;
      const payload = event.data as { type?: unknown; fileName?: unknown; gpx?: unknown; simplified?: unknown } | null;
      if (payload?.type !== messageType || typeof payload.gpx !== 'string') return;
      if (payload.gpx.length === 0 || payload.gpx.length > 50 * 1024 * 1024 || !/<gpx(?:\s|>)/i.test(payload.gpx)) {
        toast.error(t(`help.gpxGuide.providers.${source}.bookmarklet.invalidGpx`));
        return;
      }

      received = true;
      const expectedFileName = source === 'strava' ? /^strava-\d+\.gpx$/ : /^wikiloc-\d+\.gpx$/;
      const fallbackFileName = source === 'strava' ? 'strava-activity.gpx' : 'wikiloc-trail.gpx';
      const fileName = typeof payload.fileName === 'string' && expectedFileName.test(payload.fileName)
        ? payload.fileName
        : fallbackFileName;
      const file = new File([payload.gpx], fileName, { type: 'application/gpx+xml' });
      void parseFiles([file], 'file_picker')
        .then((importedTracks) => {
          if (importedTracks?.length) {
            setShowSidebar(true);
            toast.success(t('workflow.routeImported'));
            if (source === 'wikiloc' && payload.simplified === true) {
              toast.warning(t('help.gpxGuide.providers.wikiloc.bookmarklet.simplifiedFallback'));
            }
            window.history.replaceState(null, '', window.location.pathname);
          }
        })
        .catch(() => {
          // `parseFiles` reports localized failures through app state.
        });
    };

    window.addEventListener('message', onProviderMessage);
    // This readiness ping contains no user data; the bookmarklet also checks
    // the sender's origin and window before sending the GPX.
    window.opener?.postMessage({ type: 'trailreplay:ready' }, '*');
    return () => window.removeEventListener('message', onProviderMessage);
  }, [parseFiles, setShowSidebar, t]);

  // Trigger file picker
  const openFilePicker = () => {
    trackEvent('file_picker_opened', { picker_location: 'welcome_overlay' });
    fileInputRef.current?.click();
  };

  const actionClip = useAppStore((state) => state.actionClip);
  const splitClip = (activePanel === 'export' || isExporting) && exportSubMode === 'video' ? actionClip : null;
  const videoCropRatio = splitClip ? exportResolution.width / exportResolution.height : exportAspectRatio;
  const activeCropRatio = exportSubMode === 'image' ? socialShareAspectRatio : videoCropRatio;
  const splitArea = useSplitArea(mapAreaRef, playerRef, splitClip !== null);
  const split = splitClip && splitArea ? getActionClipPreview(splitArea, outputResolution, splitClip.share) : null;
  // Next to a clip on a phone, the map can be narrower than the stats panel (about 220 px).
  const statsPreviewScale = settings.statsScale * (split ? Math.min(1, Math.max(0.5, (split.map.width - 28) / 220)) : 1);

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return;

    const update = () => {
      setExportCropMetrics((exportSubMode === 'image' ? getCropPreviewMetrics : getVideoCropPreviewMetrics)(el.clientWidth, el.clientHeight, activeCropRatio));
      setAnnotationCropMetrics(getVideoCropPreviewMetrics(el.clientWidth, el.clientHeight, videoCropRatio));
      setAnnotationContainerSize(previous => previous.width === el.clientWidth && previous.height === el.clientHeight ? previous : { width: el.clientWidth, height: el.clientHeight });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activePanel, activeCropRatio, videoCropRatio, exportSubMode, isExporting]);

  // Stats overlay positioning only applies to video export, not image export
  const activeExportCropMetrics = (activePanel === 'export' || isExporting) && exportSubMode !== 'image'
    ? exportCropMetrics
    : null;
  const statsShouldUseNarrowLayout = activeExportCropMetrics
    ? isNarrowFrame(activeExportCropMetrics.frameWidth, activeExportCropMetrics.frameHeight)
    : isNarrowScreen;
  const resolvedStatsLayout = settings.statsColumns !== null
    ? statsShouldUseNarrowLayout ? 'narrow' : 'default'
    : settings.statsLayout === 'auto'
    ? statsShouldUseNarrowLayout ? 'narrow' : 'default'
    : settings.statsLayout;
  const previewStatCount = Math.max(1, availableStats.length);
  const previewColumns = settings.statsColumns !== null
    ? Math.max(1, Math.min(previewStatCount, Math.round(settings.statsColumns)))
    : settings.statsLayout === 'vertical'
      ? 1
      : settings.statsLayout === 'horizontal'
        ? previewStatCount
        : statsShouldUseNarrowLayout ? Math.min(previewStatCount, 2) : Math.min(previewStatCount, 4);
  const previewColumnOptions = Array.from({ length: previewStatCount }, (_, index) => index + 1);
  const resizeGuideTargets = statsResizeGuide
    ? previewColumnOptions.map((columns) => {
      const rows = Math.ceil(previewStatCount / columns);
      const ratio = columns / rows;
      const area = statsResizeGuide.width * statsResizeGuide.height;
      const targetWidth = Math.sqrt(area * ratio);
      const targetHeight = Math.sqrt(area / ratio);
      const fromLeft = statsResizeGuide.corner.includes('left');
      const fromTop = statsResizeGuide.corner.includes('top');
      const anchorRight = statsResizeGuide.left + statsResizeGuide.width;
      const anchorBottom = statsResizeGuide.top + statsResizeGuide.height;
      const targetLeft = fromLeft ? anchorRight - targetWidth : statsResizeGuide.left;
      const targetTop = fromTop ? anchorBottom - targetHeight : statsResizeGuide.top;
      return {
        columns,
        rows,
        left: targetLeft,
        top: targetTop,
        width: targetWidth,
        height: targetHeight,
      };
    })
    : [];

  const statsOverlayStyle = (() => {
    if (settings.statsPosition) {
      const { x, y } = settings.statsPosition;
      return {
        top: `${y * 100}%`,
        left: `${x * 100}%`,
        width: 'auto',
        maxWidth: isNarrowScreen ? 'min(calc(100% - 24px), 312px)' : 'min(calc(100% - 32px), 408px)',
      } satisfies CSSProperties;
    }

    if (activeExportCropMetrics) {
      const { frameLeft, frameTop, frameWidth, frameHeight } = activeExportCropMetrics;
      const narrowFrame = isNarrowFrame(frameWidth, frameHeight);

      if (narrowFrame) {
        return {
          top: frameTop + 14,
          left: frameLeft + (frameWidth / 2),
          // Match the auto-sized wrapper used after a drag. Giving the wrapper
          // the whole frame width makes the overlay background appear too wide
          // until the first drag updates statsPosition.
          width: 'fit-content',
          maxWidth: Math.min(Math.max(frameWidth - 24, 0), 268),
          transform: 'translateX(-50%)',
        } satisfies CSSProperties;
      }

      return {
        top: frameTop + 16,
        left: frameLeft + 16,
        width: 'fit-content',
        maxWidth: Math.min(Math.max(frameWidth - 32, 0), 320),
      } satisfies CSSProperties;
    }

    if (isNarrowScreen) {
      return {
        top: 12,
        left: '50%',
        width: 'min(calc(100% - 24px), 312px)',
        transform: 'translateX(-50%)',
      } satisfies CSSProperties;
    }

    return {
      top: 16,
      left: 16,
      width: 'min(calc(100% - 32px), 408px)',
    } satisfies CSSProperties;
  })();

  const handleStatsDragStart = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setStatsSelected(true);
    e.preventDefault();
    const container = mapContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    setStatsDragFrame(activeExportCropMetrics ?? {
      frameLeft: 0, frameTop: 0, frameWidth: rect.width, frameHeight: rect.height,
    });
    const overlayRect = statsScaleWrapperRef.current?.getBoundingClientRect();
    const pos = overlayRect && rect.width && rect.height
      ? { x: (overlayRect.left - rect.left) / rect.width, y: (overlayRect.top - rect.top) / rect.height }
      : settings.statsPosition ?? { x: 0.02, y: 0.04 };
    statsDragStartRef.current = { mouseX: e.clientX, mouseY: e.clientY, startX: pos.x, startY: pos.y };
    setIsDraggingStats(true);
  }, [activeExportCropMetrics, settings.statsPosition]);

  const handleStatsResizeStart = useCallback((e: React.PointerEvent, corner: StatsResizeCorner) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const wrapper = statsScaleWrapperRef.current;
    const container = mapContainerRef.current;
    if (!wrapper || !container) return;

    const rect = wrapper.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    // Materialize the automatic starting position so resizing keeps the
    // panel's visible top-left corner stable.
    setSettings({
      statsPosition: {
        x: (rect.left - containerRect.left) / containerRect.width,
        y: (rect.top - containerRect.top) / containerRect.height,
      },
    });
    statsResizeStartRef.current = {
      corner,
      mouseX: e.clientX,
      mouseY: e.clientY,
      width: rect.width,
      height: rect.height,
      left: rect.left - containerRect.left,
      top: rect.top - containerRect.top,
      scale: settings.statsScale,
    };
    setStatsResizeGuide({
      corner,
      left: rect.left - containerRect.left,
      top: rect.top - containerRect.top,
      width: rect.width,
      height: rect.height,
    });
    setIsResizingStats(true);
  }, [setSettings, settings.statsScale]);

  useEffect(() => {
    if (!statsSelected) return;
    const deselect = (event: PointerEvent) => {
      if (!statsScaleWrapperRef.current?.contains(event.target as Node)) setStatsSelected(false);
    };
    window.addEventListener('pointerdown', deselect);
    return () => window.removeEventListener('pointerdown', deselect);
  }, [statsSelected]);

  useEffect(() => {
    if (!isDraggingStats) return;
    const onMove = (e: PointerEvent) => {
      const container = mapContainerRef.current;
      if (!container || !statsDragStartRef.current) return;
      const rect = container.getBoundingClientRect();
      const dx = (e.clientX - statsDragStartRef.current.mouseX) / rect.width;
      const dy = (e.clientY - statsDragStartRef.current.mouseY) / rect.height;
      let x = statsDragStartRef.current.startX + dx;
      let y = statsDragStartRef.current.startY + dy;

      // Centring the stats by eye is guesswork, and in the export it is
      // guesswork against a frame whose edges are not the window's. The box
      // therefore snaps to the centre of the *exported* frame when it comes
      // close, and the guides below show which axis caught.
      const box = statsScaleWrapperRef.current?.getBoundingClientRect();
      let snappedX = false;
      let snappedY = false;
      if (box) {
        const frame = activeExportCropMetrics ?? {
          frameLeft: 0, frameTop: 0, frameWidth: rect.width, frameHeight: rect.height,
        };
        const targetLeft = frame.frameLeft + (frame.frameWidth - box.width) / 2;
        const targetTop = frame.frameTop + (frame.frameHeight - box.height) / 2;
        if (Math.abs(x * rect.width - targetLeft) <= STATS_CENTER_SNAP_PX) {
          x = targetLeft / rect.width;
          snappedX = true;
        }
        if (Math.abs(y * rect.height - targetTop) <= STATS_CENTER_SNAP_PX) {
          y = targetTop / rect.height;
          snappedY = true;
        }
      }

      setStatsCenterSnap((current) => (
        current.x === snappedX && current.y === snappedY ? current : { x: snappedX, y: snappedY }
      ));
      setSettings({ statsPosition: { x, y } });
    };
    const onUp = () => {
      setIsDraggingStats(false);
      setStatsDragFrame(null);
      setStatsCenterSnap({ x: false, y: false });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); };
  }, [activeExportCropMetrics, isDraggingStats, setSettings]);

  useEffect(() => {
    if (!isResizingStats) return;
    const onMove = (e: PointerEvent) => {
      const container = mapContainerRef.current;
      const start = statsResizeStartRef.current;
      if (!container || !start) return;

      const containerRect = container.getBoundingClientRect();
      const dx = e.clientX - start.mouseX;
      const dy = e.clientY - start.mouseY;
      const fromLeft = start.corner.includes('left');
      const fromTop = start.corner.includes('top');
      const width = Math.max(72, start.width + (fromLeft ? -dx : dx));
      const height = Math.max(52, start.height + (fromTop ? -dy : dy));
      const areaRatio = (width * height) / Math.max(1, start.width * start.height);
      const scale = Math.max(0.6, Math.min(8, start.scale * Math.sqrt(areaRatio)));
      const columns = chooseStatsColumns(width, height, availableStats.length);
      const left = fromLeft ? start.left + start.width - width : start.left;
      const top = fromTop ? start.top + start.height - height : start.top;

      setSettings({
        statsScale: Math.round(scale * 100) / 100,
        statsLayout: 'auto',
        statsColumns: columns,
        statsPosition: {
          x: left / containerRect.width,
          y: top / containerRect.height,
        },
      });
    };
    const onUp = () => {
      statsResizeStartRef.current = null;
      setStatsResizeGuide(null);
      setIsResizingStats(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
    };
  }, [availableStats.length, isResizingStats, setSettings]);

  const { activePicture, activeVideo, autoPictureId, autoVideoId, closeActivePicture, closeActiveVideo } = usePlaybackMediaPopups();
  const onPictureElapsed = useCallback((elapsedMs: number | null) => { setMediaHoldClock(elapsedMs === null || !autoPictureId ? null : { kind: 'picture', id: autoPictureId, elapsedMs }); }, [autoPictureId]);
  const onVideoElapsed = useCallback((elapsedMs: number | null) => { setMediaHoldClock(elapsedMs === null || !autoVideoId ? null : { kind: 'video', id: autoVideoId, elapsedMs }); }, [autoVideoId]);

  const screenAnnotation = textAnnotations.find(annotation => annotation.id === activeTextAnnotationId && (annotation.presentation !== 'side-panel' || isMovingNote(annotation)));
  const localizedScreenAnnotation = useMemo(() => screenAnnotation ? localizedAnnotation(screenAnnotation, settings.language) : null, [screenAnnotation, settings.language]);
  const annotationFrame = (activePanel === 'export' || isExporting) ? annotationCropMetrics : null;
  const annotationNarrow = annotationFrame ? isNarrowFrame(annotationFrame.frameWidth, annotationFrame.frameHeight) : isNarrowScreen;
  const annotationBottom = settings.showElevationProfile ? (annotationNarrow ? 110 : 88) + Math.max(0, ((settings.elevationProfileHeight ?? 1) - 1) * (annotationNarrow ? 72 : 60)) : 24;
  const annotationWidth = annotationFrame ? Math.max(64, Math.min(500, annotationNarrow ? annotationFrame.frameWidth - 32 : annotationFrame.frameWidth * 0.52)) : Math.max(64, Math.min(500, annotationContainerSize.width - 40));
  const activePendingPicturePlacement = pendingPicturePlacements[0];
  const widePreview = activePanel === 'export' && exportSubMode === 'video' && activeCropRatio === '16:9' && !splitClip && !activePendingPicturePlacement;
  
  const hasTracks = tracks.length > 0;
  const desktop = useDesktopViewport();
  // The timeline can wrap, expand or disappear. Measure its player once per
  // size change, without resizing the map or subscribing to the playhead.
  useEffect(() => {
    const player = playerRef.current;
    const area = player?.parentElement;
    if (desktop || isExporting || !area || !player) return;
    const observer = new ResizeObserver(() => {
      area.style.setProperty('--player-height', `${player.offsetHeight}px`);
    });
    observer.observe(player);
    return () => {
      observer.disconnect();
      area.style.removeProperty('--player-height');
    };
  }, [desktop, hasTracks, isExporting]);

  const noticeOffset = menuDesign === 'new' && !isExporting
    ? editorNoticeOffset(desktop, hasTracks, showSidebar)
    : undefined;

  useEffect(() => {
    const updateViewport = () => {
      setIsNarrowScreen(window.innerWidth < 900);
    };

    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
    };
  }, []);
  
  return (
    <MenuDesignContext.Provider value={menuDesign}>
    <PlaybackProvider>
      <div
        className="app-container bg-[var(--canvas)] flex flex-col overflow-hidden"
        data-menu-design={menuDesign}
        aria-busy={fileImportStatus !== null}
        style={{ '--font-family-overlay': overlayFontFamily(settings.trailStyle.overlayFont) } as CSSProperties}
      >
        <FileImportBanner />
        <AppHeader
          isFullscreen={isFullscreen}
          showInfoPanel={showInfoPanel}
          showSidebar={showSidebar}
          onToggleFullscreen={toggleFullscreen}
          onToggleInfoPanel={() => setShowInfoPanel((open) => !open)}
          onToggleSidebar={() => setShowSidebar(!showSidebar)}
          history={editHistory}
          menuDesign={menuDesign}
        />
        
        {/* Main Content */}
        <main
          data-open-panel={hasTracks && showSidebar ? activePanel : undefined}
          data-has-tracks={hasTracks || undefined}
          className={`relative min-h-0 flex-1 flex overflow-hidden ${menuDesign === 'new' && !isExporting ? 'tr-editor-preview pb-[calc(3rem+env(safe-area-inset-bottom))] lg:pb-0' : ''}`}
        >
          {/* Sidebar */}
          <ExportAwareSidebar open={showSidebar} exporting={isExporting}>
            <Suspense fallback={<SidebarFallback />}>
              <Sidebar />
            </Suspense>
          </ExportAwareSidebar>
          
          {/* Map Area */}
          <div className={`flex-1 min-w-0 min-h-0 flex flex-col ${menuDesign === 'new' ? 'lg:relative' : 'relative'}`}>
            {/* Map Container */}
            <div ref={mapAreaRef} className={`relative flex min-h-0 min-w-0 flex-1 ${split ? 'bg-[var(--evergreen)]' : ''}`}>
            {split && splitClip && <ActionClipPreview clip={splitClip} rect={split.clip} />}
            {split && (exportAspectRatio === '9:16' || exportAspectRatio === '4:5') && showReelsOverlay && !isExporting && (
              <ReelsOverlayPreview frame={{ left: 0, right: 0, top: 0, bottom: 0, frameLeft: split.frame.x, frameTop: split.frame.y, frameWidth: split.frame.width, frameHeight: split.frame.height }} ratio={exportAspectRatio} />
            )}
            <div
              style={split ? { position: 'absolute', left: split.map.x, top: split.map.y, width: split.map.width, height: split.map.height } : undefined}
              id="map-capture-container"
              data-wide-preview={widePreview || undefined}
              onPointerDownCapture={widePreview && !desktop && !isExporting ? (event) => {
                if (statsUnderClearProfile(event)) handleStatsDragStart(event);
              } : undefined}
              ref={mapContainerRef}
              className="flex-1 min-w-0 min-h-0 relative"
            >
              <Suspense fallback={<AppLoadingOverlay />}>
                <TrailMap
                  activeTextAnnotationId={activeTextAnnotationId}
                  mapContainerRef={mapContainerRef}
                  onReadyChange={setIsMapReady}
                  exportFrame={activeExportCropMetrics}
                />
              </Suspense>


              {localizedScreenAnnotation && <ScreenAnnotation exportPixelRatio={isExporting ? exportResolution.width / Math.max(1, annotationFrame?.frameWidth ?? annotationContainerSize.width) : undefined} annotation={localizedScreenAnnotation} font={settings.trailStyle.overlayFont} size={Math.max(0.5, Math.min(2, settings.annotationTextScale ?? settings.annotationScale ?? 1))} maxWidth={annotationWidth} maxHeight={Math.max(40, (annotationFrame?.frameHeight ?? annotationContainerSize.height) - annotationBottom - 24)} style={{ right: (annotationFrame?.right ?? 0) + 20, bottom: (annotationFrame?.bottom ?? 0) + annotationBottom }} />}
              <RouteOverview containerSize={annotationContainerSize} frame={activeExportCropMetrics} />
              {!isMapReady && <AppLoadingOverlay />}

              {/* Aspect ratio crop preview when in Export panel */}
              {activePanel === 'export' && !split && (
                <CropPreviewBars ratio={activeCropRatio} containerRef={mapContainerRef} videoCrop={exportSubMode !== 'image'} />
              )}

              {activePanel === 'export' && exportSubMode === 'video' && !split && (exportAspectRatio === '9:16' || exportAspectRatio === '4:5') && showReelsOverlay && !isExporting && activeExportCropMetrics && (
                <ReelsOverlayPreview frame={activeExportCropMetrics} ratio={exportAspectRatio} />
              )}

              {hasTracks && activeExportCropMetrics && (
                <VideoLogoPreview frame={activeExportCropMetrics} />
              )}

              {/* Stats Overlay */}
              {hasTracks && (
                <div
                  className="tr-stats-container group absolute z-10"
                  style={{
                    ...statsOverlayStyle,
                    cursor: isDraggingStats ? 'grabbing' : isResizingStats ? 'default' : 'grab',
                    userSelect: 'none',
                    touchAction: 'none',
                  }}
                  onPointerDown={handleStatsDragStart}
                >
                  <div
                    ref={statsScaleWrapperRef}
                    data-stats-scale-wrapper
                    style={{
                      position: 'relative',
                      width: 'fit-content',
                      transform: `scale(${statsPreviewScale})`,
                      outline: isResizingStats ? '1px dashed rgba(255,255,255,0.8)' : undefined,
                      outlineOffset: isResizingStats ? '4px' : undefined,
                      transformOrigin: settings.statsPosition || !statsShouldUseNarrowLayout || statsPreviewScale < settings.statsScale
                        ? 'top left'
                        : 'top center',
                    }}
                  >
                    {isResizingStats && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute left-0 top-[-42px] z-30 flex w-max max-w-[min(90vw,520px)] gap-1 rounded-lg border border-white/20 bg-[rgba(9,14,19,0.94)] p-1 shadow-lg"
                      >
                        {previewColumnOptions.map((columns) => {
                          const rows = Math.ceil(previewStatCount / columns);
                          const active = columns === previewColumns;
                          return (
                            <div
                              key={columns}
                              className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                                active ? 'bg-[var(--evergreen)] text-[var(--canvas)]' : 'text-white/65'
                              }`}
                            >
                              {columns} × {rows}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <StatsOverlay
                      layout={resolvedStatsLayout}
                      variant={activeExportCropMetrics ? 'export' : 'default'}
                    />
                    {!isExporting && (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((corner) => {
                      const vertical = corner.startsWith('top') ? 'top-[-8px]' : 'bottom-[-8px]';
                      const horizontal = corner.endsWith('left') ? 'left-[-8px]' : 'right-[-8px]';
                      const cursor = corner === 'top-left' || corner === 'bottom-right'
                        ? 'cursor-nwse-resize'
                        : 'cursor-nesw-resize';
                      return (
                        <button
                          key={corner}
                          type="button"
                          aria-label="Resize stats"
                          className={`absolute ${vertical} ${horizontal} ${cursor} z-20 h-5 w-5 rounded-sm border-2 border-white bg-[var(--evergreen)] shadow-md transition-opacity ${
                            isResizingStats || statsSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                          // Refs are read by the handler on mouse-down, never during render.
                          // eslint-disable-next-line react-hooks/refs
                          onPointerDown={(event) => handleStatsResizeStart(event, corner)}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              {isDraggingStats && statsDragFrame && (() => {
                const centerX = statsDragFrame.frameLeft + statsDragFrame.frameWidth / 2;
                const centerY = statsDragFrame.frameTop + statsDragFrame.frameHeight / 2;
                return (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20">
                    <div
                      className={`absolute w-px ${statsCenterSnap.x ? 'bg-[var(--trail-orange)]' : 'bg-white/35'}`}
                      style={{ left: centerX, top: statsDragFrame.frameTop, height: statsDragFrame.frameHeight }}
                    />
                    <div
                      className={`absolute h-px ${statsCenterSnap.y ? 'bg-[var(--trail-orange)]' : 'bg-white/35'}`}
                      style={{ top: centerY, left: statsDragFrame.frameLeft, width: statsDragFrame.frameWidth }}
                    />
                  </div>
                );
              })()}

              {isResizingStats && statsResizeGuide && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20">
                  {resizeGuideTargets.map((target) => (
                    <div
                      key={`${target.columns}-${target.rows}`}
                      className={`absolute flex items-center justify-center rounded-lg border-2 border-dashed text-[11px] font-semibold shadow-lg transition-colors ${
                        target.columns === previewColumns
                          ? 'border-[var(--evergreen)] bg-[var(--evergreen)]/20 text-white'
                          : 'border-white/30 bg-white/[0.03] text-white/65'
                      }`}
                      style={{
                        left: target.left,
                        top: target.top,
                        width: target.width,
                        height: target.height,
                      }}
                    >
                      {target.columns} × {target.rows}
                    </div>
                  ))}
                </div>
              )}

              {activePendingPicturePlacement && (
                <PendingPicturePlacementBanner />
              )}
              
              {/* Picture Popup */}
              {activePicture && settings.showPictures && (
                <PicturePopup 
                  key={activePicture.id}
                  picture={activePicture} 
                  onClose={closeActivePicture}
                  onElapsedChange={autoPictureId ? onPictureElapsed : undefined}
                  exportFrame={activeExportCropMetrics}
                  playbackCurrentTime={exportPictureTime}
                />
              )}
              
              {/* Video Popup */}
              {activeVideo && (
                <VideoPopup
                  key={activeVideo.id}
                  video={activeVideo}
                  onClose={closeActiveVideo}
                  onElapsedChange={autoVideoId ? onVideoElapsed : undefined}
                  exportFrame={activeExportCropMetrics}
                  exportCurrentTimeSeconds={isDeterministicExport ? exportVideoHoldTimeSeconds : undefined}
                />
              )}

              {/* Hidden file input */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".gpx,.kml,.fit,.igc,.replay,.json,application/gpx+xml,application/vnd.google-earth.kml+xml,application/json"
                multiple
                disabled={fileImportStatus !== null}
                onChange={handleFileChange}
                className="hidden"
              />

              {/* No tracks message */}
              {isMapReady && !hasTracks && !exploreMode && !isNarrowScreen && (
                <WelcomeOverlay
                  onOpenFilePicker={openFilePicker}
                  onExplore={() => {
                    setExploreMode(true);
                    setShowSidebar(false);
                  }}
                />
              )}

              {/* Feedback Solicitation */}
              {hasTracks && (
                <Suspense fallback={null}>
                  <FeedbackSolicitation />
                </Suspense>
              )}
            </div>
            </div>
            
            {/* Playback Controls */}
            {hasTracks && (
              <div ref={playerRef} className={menuDesign === 'new' ? `absolute inset-x-2 z-40 rounded-xl border border-[var(--evergreen)]/15 bg-[var(--canvas)] shadow-lg transition-[bottom] duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:static lg:inset-auto lg:shrink-0 lg:rounded-none lg:border-0 lg:border-t-2 lg:border-[var(--evergreen)] lg:shadow-none ${showSidebar ? 'bottom-[calc(3.5rem+env(safe-area-inset-bottom)+var(--mobile-panel-height))]' : 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))]'}` : 'shrink-0 bg-[var(--canvas)] border-t-2 border-[var(--evergreen)]'}>
                {activePanel === 'pictures' && showSidebar && !isExporting && <MediaTimeline />}
                {activePanel === 'camera' && (cameraMode === 'cinematic' || cameraMode === 'aerial-follow') && showSidebar && !isExporting && <CameraTimeline />}
                <div className={menuDesign === 'new' ? 'h-12 lg:h-20' : 'h-20'}><PlaybackControls compactMobile={menuDesign === 'new'} /></div>
              </div>
            )}
          </div>

          {/* Info Panel (Right Side) */}
          <AnimatedInfoPanel open={showInfoPanel} onClose={() => setShowInfoPanel(false)} />
        </main>
        
        <WaypointImportDialog />
        <CloudRenderStatusBanner />
        <Toaster 
          position="bottom-right"
          offset={noticeOffset}
          mobileOffset={noticeOffset}
          toastOptions={{
            style: {
              background: 'var(--canvas)',
              border: '2px solid var(--evergreen)',
              fontFamily: 'var(--font-family-primary)',
            },
          }}
        />
      </div>
    </PlaybackProvider>
    </MenuDesignContext.Provider>
  );
}

export default App;
