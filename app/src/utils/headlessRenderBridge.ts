import { getResolution } from '@/components/sidebar/export/exportConfig';
import { useAppStore } from '@/store/useAppStore';
import type { VideoExportSettings, VideoQuality } from '@/types';
import { mapGlobalRef } from '@/utils/mapRef';
import { hydrateProject } from '@/utils/projectFile/hydrateProject';
import { parseReplayArchive } from '@/utils/projectFile/parseReplayArchive';

export const HEADLESS_RENDER_QUERY_FLAG = 'headlessRender';

export interface HeadlessRenderStatus {
  isExporting: boolean;
  exportProgress: number;
  exportStage: string;
  trackCount: number;
}

export interface HeadlessRenderBridge {
  loadReplayBase64: (
    base64: string,
    fileName?: string,
  ) => Promise<{ trackCount: number; pictureCount: number }>;
  getStatus: () => HeadlessRenderStatus;
  setExportSettings: (partial: Partial<VideoExportSettings>) => void;
  clampMaxQuality: (maxQuality: VideoQuality) => void;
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
      if (!parsed.project) {
        throw new Error('Replay archive does not contain a project.json file');
      }

      hydrateProject({ ...parsed, project: parsed.project }, useAppStore.getState());
      useAppStore.getState().setActivePanel('export');

      const state = useAppStore.getState();
      return {
        trackCount: state.tracks.length,
        pictureCount: state.pictures.length,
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
