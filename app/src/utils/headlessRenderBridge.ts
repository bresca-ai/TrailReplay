import { getResolution } from '@/components/sidebar/export/exportConfig';
import { useAppStore } from '@/store/useAppStore';
import type { VideoExportSettings, VideoQuality } from '@/types';
import { mapGlobalRef } from '@/utils/mapRef';
import { hydrateProject } from '@/utils/projectFile/hydrateProject';
import { parseReplayArchive } from '@/utils/projectFile/parseReplayArchive';
import { applyRecipe } from '@/utils/recipe/applyRecipe';
import { resolveCoverPhotos } from '@/utils/recipe/resolveCoverPhotos';
import { resolveRecipe } from '@/utils/recipe/resolveRecipe';
import { parseRouteFiles } from '@/utils/routeFileParser';

export const HEADLESS_RENDER_QUERY_FLAG = 'headlessRender';

export interface HeadlessRenderStatus {
  isExporting: boolean;
  exportProgress: number;
  exportStage: string;
  trackCount: number;
}

export interface HeadlessRenderChunkConfig {
  index: number;
  total: number;
}

export interface HeadlessRenderChunkBounds {
  startFrame: number;
  endFrame: number;
  warmupStartFrame: number;
  includeIntro: boolean;
  includeOutro: boolean;
}

export function computeRenderChunkBounds(
  frameCount: number,
  chunkIndex: number,
  chunkCount: number,
): HeadlessRenderChunkBounds {
  if (chunkCount <= 1 || frameCount < chunkCount * 30) {
    return {
      startFrame: 1,
      endFrame: frameCount,
      warmupStartFrame: 1,
      includeIntro: true,
      includeOutro: true,
    };
  }
  const safeIndex = Math.max(0, Math.min(chunkCount - 1, Math.floor(chunkIndex)));
  const base = Math.floor(frameCount / chunkCount);
  const startFrame = safeIndex * base + 1;
  const endFrame = safeIndex === chunkCount - 1 ? frameCount : (safeIndex + 1) * base;
  return {
    startFrame,
    endFrame,
    // 60 frames (~2s at 30fps) of fast non-encoded camera convergence so
    // exponential camera smoothing matches chunk k-1's pose seamlessly.
    warmupStartFrame: safeIndex === 0 ? startFrame : Math.max(1, startFrame - 60),
    includeIntro: safeIndex === 0,
    includeOutro: safeIndex === chunkCount - 1,
  };
}

let activeRenderChunk: HeadlessRenderChunkConfig | null = null;

export function getHeadlessRenderChunk(): HeadlessRenderChunkConfig | null {
  return activeRenderChunk;
}

export interface HeadlessRenderBridge {
  loadReplayBase64: (
    base64: string,
    fileName?: string,
  ) => Promise<{
    trackCount: number;
    pictureCount: number;
    totalDurationMs: number;
    aspectRatio: string;
  }>;
  getStatus: () => HeadlessRenderStatus;
  setExportSettings: (partial: Partial<VideoExportSettings>) => void;
  clampMaxQuality: (maxQuality: VideoQuality) => void;
  setChunkConfig: (chunk: HeadlessRenderChunkConfig | null) => void;
  preloadRouteTiles: (sampleCount?: number) => Promise<{ sampled: number }>;
  startExport: () => Promise<void>;
}

let registeredExportStarter: (() => void) | null = null;

export function registerHeadlessExportStarter(starter: (() => void) | null): void {
  registeredExportStarter = starter;
}

declare global {
  interface Window {
    __TRAILREPLAY_RENDER__?: HeadlessRenderBridge;
  }
}

export function isHeadlessRenderMode(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get(HEADLESS_RENDER_QUERY_FLAG) === '1';
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function installHeadlessRenderBridge(): void {
  const bridge: HeadlessRenderBridge = {
    async loadReplayBase64(base64: string, fileName = 'project.replay') {
      const bytes = decodeBase64ToBytes(base64);
      const file = new File([bytes as BlobPart], fileName, { type: 'application/octet-stream' });
      const parsed = await parseReplayArchive(file);
      if (parsed.project) {
        hydrateProject({ ...parsed, project: parsed.project }, useAppStore.getState());
        useAppStore.getState().setSourceRecipe(parsed.recipe);
      } else if (parsed.recipe) {
        const parsedRoutes = await parseRouteFiles(parsed.routes.map((route) =>
          new File([route.gpxText], route.fileName, { type: 'application/gpx+xml' }),
        ));
        if (parsedRoutes.length !== parsed.routes.length) {
          throw new Error('One or more archived routes in recipe could not be parsed');
        }
        const resolved = resolveRecipe(
          parsed.recipe,
          parsedRoutes.map((route) => route.track),
          parsedRoutes.map((route) => route.fileName),
        );
        const coverImageUrls = await resolveCoverPhotos(
          parsed.recipe,
          (parsed.coverPhotos ?? []).map(({ fileName, bytes }) => new File([bytes as BlobPart], fileName)),
        );
        applyRecipe(parsed.recipe, resolved, useAppStore.getState(), coverImageUrls);
      } else {
        throw new Error('Replay archive does not contain a project.json or recipe.json file');
      }
      useAppStore.getState().setActivePanel('export');

      const state = useAppStore.getState();
      return {
        trackCount: state.tracks.length,
        pictureCount: state.pictures.length,
        totalDurationMs: state.playback?.totalDuration ?? 0,
        aspectRatio: state.videoExportSettings?.aspectRatio ?? '16:9',
      };
    },

    getStatus() {
      const state = useAppStore.getState();
      return {
        isExporting: state.isExporting,
        exportProgress: state.exportProgress,
        exportStage: state.exportStage,
        trackCount: state.tracks.length,
      };
    },

    setExportSettings(partial: Partial<VideoExportSettings>) {
      useAppStore.getState().setVideoExportSettings(partial);
    },

    clampMaxQuality(maxQuality: VideoQuality) {
      const order: VideoQuality[] = ['low', 'medium', 'high', 'ultra'];
      const current = useAppStore.getState().videoExportSettings;
      if (order.indexOf(current.quality) > order.indexOf(maxQuality)) {
        useAppStore.getState().setVideoExportSettings({
          quality: maxQuality,
          resolution: getResolution(maxQuality, current.aspectRatio),
        });
      }
    },

    setChunkConfig(chunk: HeadlessRenderChunkConfig | null) {
      activeRenderChunk = chunk;
    },

    async preloadRouteTiles(sampleCount = 16) {
      const map = mapGlobalRef.current;
      const state = useAppStore.getState();
      const allPoints = state.tracks.flatMap((track) => track.points);
      if (!map || allPoints.length === 0) return { sampled: 0 };

      const count = Math.max(2, Math.min(sampleCount, allPoints.length));
      const zoom = Math.max(13, state.cameraSettings.zoom || 14);
      const pitch = state.cameraSettings.pitch ?? 55;
      const savedCenter = map.getCenter();
      const savedZoom = map.getZoom();
      const savedPitch = map.getPitch();
      const savedBearing = map.getBearing();

      const waitForIdle = (timeoutMs = 1_500) =>
        new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            window.clearTimeout(timer);
            map.off('idle', finish);
            resolve();
          };
          const timer = window.setTimeout(finish, timeoutMs);
          if (map.loaded() && map.areTilesLoaded()) {
            finish();
            return;
          }
          map.once('idle', finish);
        });

      for (let i = 0; i < count; i += 1) {
        const idx = Math.min(
          allPoints.length - 1,
          Math.round((i / (count - 1)) * (allPoints.length - 1)),
        );
        const pt = allPoints[idx];
        map.jumpTo({ center: [pt.lon, pt.lat], zoom, pitch });
        await waitForIdle();
      }

      map.jumpTo({
        center: savedCenter,
        zoom: savedZoom,
        pitch: savedPitch,
        bearing: savedBearing,
      });
      await waitForIdle(2_000);
      return { sampled: count };
    },

    async startExport() {
      if (!registeredExportStarter) {
        throw new Error('Export starter is not mounted; ensure activePanel is set to export');
      }
      registeredExportStarter();
    },
  };

  window.__TRAILREPLAY_RENDER__ = bridge;
}
