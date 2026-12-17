import { useAppStore } from '@/store/useAppStore';
import type { VideoExportSettings } from '@/types';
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
  };

  window.__TRAILREPLAY_RENDER__ = bridge;
}
