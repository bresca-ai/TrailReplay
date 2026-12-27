import { createElement, Suspense, useCallback, useContext, useReducer } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/useI18n';
import { useAppStore } from '@/store/useAppStore';
import type { AppState } from '@/store/storeTypes';
import { downloadReplayArchive } from '@/utils/projectFile/downloadReplayArchive';
import { hasUnsavedProjectContent } from '@/utils/projectFile/hasUnsavedWork';
import { WorkflowGuide } from './WorkflowGuide';
import { PanelErrorBoundary } from './PanelErrorBoundary';
import { MenuDesignContext } from './menuDesign';
import { createLazyPanel } from './panelLoader';

const getTracksPanel = createLazyPanel('TracksPanel', () => import('./TracksPanel'));
const getJourneyPanel = createLazyPanel('JourneyPanel', () => import('./JourneyPanel'));
const getAnnotationsPanel = createLazyPanel('AnnotationsPanel', () => import('./AnnotationsPanel'));
const getPicturesPanel = createLazyPanel('PicturesPanel', () => import('./PicturesPanel'));
const getExportPanel = createLazyPanel('ExportPanel', () => import('./ExportPanel'));
const getSettingsPanel = createLazyPanel('SettingsPanel', () => import('./SettingsPanel'));

function PanelFallback() {
  const { t } = useI18n();

  return (
    <div role="status" className="flex h-48 items-center justify-center rounded-xl border border-[var(--evergreen)]/10 bg-[var(--evergreen)]/3">
      <div className="flex items-center gap-3 text-sm text-[var(--evergreen-60)]">
        <div className="h-4 w-4 rounded-full border-2 border-[var(--trail-orange)] border-t-transparent animate-spin" />
        <span>{t('playback.loadingPanel')}</span>
      </div>
    </div>
  );
}

const panelRegistry: Record<
  AppState['activePanel'],
  (desktop: boolean) => ReactNode
> = {
  tracks: () => createElement(getTracksPanel()),
  journey: () => createElement(getJourneyPanel()),
  annotations: () => createElement(getAnnotationsPanel()),
  pictures: () => createElement(getPicturesPanel()),
  export: () => createElement(getExportPanel()),
  settings: (desktop) => createElement(getSettingsPanel(), { section: desktop ? 'map' : 'all' }),
  camera: (desktop) => createElement(getSettingsPanel(), { section: desktop ? 'camera' : 'all' }),
};

export function SidebarPanelContent() {
  const { t } = useI18n();
  const activePanel = useAppStore((state) => state.activePanel);
  const canSave = useAppStore((state) => hasUnsavedProjectContent(state));
  const desktop = useContext(MenuDesignContext) === 'new';
  // Read the new lazy wrapper without remounting the boundary that owns keyboard focus.
  const [, handleRetry] = useReducer((attempt: number) => attempt + 1, 0);
  const renderPanel = panelRegistry[activePanel];

  const handleSave = useCallback(async () => {
    await downloadReplayArchive(useAppStore.getState(), 'panel_error');
  }, []);

  return (
    <>
      <WorkflowGuide />
      <PanelErrorBoundary
        key={activePanel}
        title={t('sidebar.panelLoadError')}
        message={t(canSave ? 'sidebar.panelLoadErrorHelp' : 'sidebar.panelLoadErrorHelpEmpty')}
        retryLabel={t('sidebar.retryPanel')}
        reloadLabel={t('sidebar.reloadPage')}
        saveLabel={t('sidebar.saveProject')}
        savingLabel={t('projectFile.saving')}
        saveErrorMessage={t('sidebar.panelSaveError')}
        canSave={canSave}
        onRetry={handleRetry}
        onSave={handleSave}
      >
        <Suspense fallback={<PanelFallback />}>{renderPanel(desktop)}</Suspense>
      </PanelErrorBoundary>
    </>
  );
}
