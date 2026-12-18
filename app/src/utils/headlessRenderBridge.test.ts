import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeRenderChunkBounds,
  installHeadlessRenderBridge,
  isHeadlessRenderMode,
} from './headlessRenderBridge';

const {
  parseReplayArchiveMock,
  hydrateProjectMock,
  setActivePanelMock,
  setVideoExportSettingsMock,
  mockState,
} = vi.hoisted(() => {
  const setActivePanelMock = vi.fn((panel: string) => {
    mockState.activePanel = panel;
  });
  const setVideoExportSettingsMock = vi.fn((partial: Record<string, unknown>) => {
    mockState.videoExportSettings = { ...mockState.videoExportSettings, ...partial };
  });
  const mockState = {
    tracks: [] as Array<{ id: string }>,
    pictures: [] as Array<{ id: string }>,
    isExporting: false,
    exportProgress: 0,
    exportStage: '',
    activePanel: 'tracks',
    videoExportSettings: { fps: 30 } as Record<string, unknown>,
    setActivePanel: setActivePanelMock,
    setVideoExportSettings: setVideoExportSettingsMock,
  };
  return {
    parseReplayArchiveMock: vi.fn(),
    hydrateProjectMock: vi.fn(),
    setActivePanelMock,
    setVideoExportSettingsMock,
    mockState,
  };
});

vi.mock('@/store/useAppStore', () => ({
  useAppStore: {
    getState: () => mockState,
  },
}));

vi.mock('@/utils/projectFile/parseReplayArchive', () => ({
  parseReplayArchive: parseReplayArchiveMock,
}));

vi.mock('@/utils/projectFile/hydrateProject', () => ({
  hydrateProject: hydrateProjectMock,
}));

describe('headlessRenderBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete window.__TRAILREPLAY_RENDER__;
    mockState.tracks = [];
    mockState.pictures = [];
    mockState.isExporting = false;
    mockState.exportProgress = 0;
    mockState.exportStage = '';
    mockState.activePanel = 'tracks';
    mockState.videoExportSettings = { fps: 30 };
  });

  afterEach(() => {
    delete window.__TRAILREPLAY_RENDER__;
  });

  describe('isHeadlessRenderMode', () => {
    it('returns true when headlessRender=1 is present', () => {
      expect(isHeadlessRenderMode('?headlessRender=1')).toBe(true);
      expect(isHeadlessRenderMode('?foo=bar&headlessRender=1&baz=2')).toBe(true);
    });

    it('returns false when headlessRender is missing or not 1', () => {
      expect(isHeadlessRenderMode('')).toBe(false);
      expect(isHeadlessRenderMode('?headlessRender=0')).toBe(false);
      expect(isHeadlessRenderMode('?headlessRender=true')).toBe(false);
    });
  });

  describe('installHeadlessRenderBridge', () => {
    it('attaches window.__TRAILREPLAY_RENDER__ with expected methods', () => {
      installHeadlessRenderBridge();
      expect(window.__TRAILREPLAY_RENDER__).toBeDefined();
      expect(typeof window.__TRAILREPLAY_RENDER__?.loadReplayBase64).toBe('function');
      expect(typeof window.__TRAILREPLAY_RENDER__?.getStatus).toBe('function');
      expect(typeof window.__TRAILREPLAY_RENDER__?.setExportSettings).toBe('function');
    });

    it('decodes base64, parses archive, hydrates project, switches to export panel, and returns counts', async () => {
      installHeadlessRenderBridge();

      const fakeParsed = {
        manifest: { formatVersion: 1 },
        project: { formatVersion: 1, tracks: [] },
        recipe: null,
        routes: [],
        media: new Map(),
      };
      parseReplayArchiveMock.mockResolvedValue(fakeParsed);
      hydrateProjectMock.mockImplementation(() => {
        mockState.tracks = [{ id: 't1' }, { id: 't2' }];
        mockState.pictures = [{ id: 'p1' }];
      });

      const payload = btoa('hello replay');
      const result = await window.__TRAILREPLAY_RENDER__!.loadReplayBase64(payload, 'demo.replay');

      expect(parseReplayArchiveMock).toHaveBeenCalledTimes(1);
      const passedFile = parseReplayArchiveMock.mock.calls[0][0] as File;
      expect(passedFile).toBeInstanceOf(File);
      expect(passedFile.name).toBe('demo.replay');
      const text = new TextDecoder().decode(await passedFile.arrayBuffer());
      expect(text).toBe('hello replay');

      expect(hydrateProjectMock).toHaveBeenCalledWith(
        { ...fakeParsed, project: fakeParsed.project },
        mockState,
      );
      expect(setActivePanelMock).toHaveBeenCalledWith('export');
      expect(mockState.activePanel).toBe('export');
      expect(result).toEqual({ trackCount: 2, pictureCount: 1, totalDurationMs: 0, aspectRatio: '16:9' });
    });

    it('partitions deterministic frame ranges across parallel chunks cleanly', () => {
      const c0 = computeRenderChunkBounds(900, 0, 3);
      const c1 = computeRenderChunkBounds(900, 1, 3);
      const c2 = computeRenderChunkBounds(900, 2, 3);
      expect(c0).toEqual({ startFrame: 1, endFrame: 300, warmupStartFrame: 1, includeIntro: true, includeOutro: false });
      expect(c1).toEqual({ startFrame: 301, endFrame: 600, warmupStartFrame: 241, includeIntro: false, includeOutro: false });
      expect(c2).toEqual({ startFrame: 601, endFrame: 900, warmupStartFrame: 541, includeIntro: false, includeOutro: true });
      expect(computeRenderChunkBounds(45, 0, 3)).toEqual({
        startFrame: 1,
        endFrame: 45,
        warmupStartFrame: 1,
        includeIntro: true,
        includeOutro: true,
      });
    });

    it('throws if parsed archive has no project', async () => {
      installHeadlessRenderBridge();
      parseReplayArchiveMock.mockResolvedValue({
        manifest: {},
        project: null,
        recipe: null,
        routes: [],
        media: new Map(),
      });

      await expect(
        window.__TRAILREPLAY_RENDER__!.loadReplayBase64(btoa('empty')),
      ).rejects.toThrow('Replay archive does not contain a project.json or recipe.json file');
    });

    it('reports export status and track count via getStatus', () => {
      installHeadlessRenderBridge();

      mockState.isExporting = true;
      mockState.exportProgress = 42;
      mockState.exportStage = 'encoding';
      mockState.tracks = [{ id: 't1' }];

      expect(window.__TRAILREPLAY_RENDER__!.getStatus()).toEqual({
        isExporting: true,
        exportProgress: 42,
        exportStage: 'encoding',
        trackCount: 1,
      });
    });

    it('updates video export settings via setExportSettings', () => {
      installHeadlessRenderBridge();

      window.__TRAILREPLAY_RENDER__!.setExportSettings({ fps: 60 });
      expect(setVideoExportSettingsMock).toHaveBeenCalledWith({ fps: 60 });
      expect(mockState.videoExportSettings.fps).toBe(60);
    });
  });
});
