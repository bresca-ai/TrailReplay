import { Suspense, useCallback, useContext, useId } from 'react';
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

const TracksPanel = createLazyPanel('TracksPanel', () => import('./TracksPanel'), PanelFallback);
const JourneyPanel = createLazyPanel('JourneyPanel', () => import('./JourneyPanel'), PanelFallback);
const AnnotationsPanel = createLazyPanel('AnnotationsPanel', () => import('./AnnotationsPanel'), PanelFallback);
const PicturesPanel = createLazyPanel('PicturesPanel', () => import('./PicturesPanel'), PanelFallback);
const ExportPanel = createLazyPanel('ExportPanel', () => import('./ExportPanel'), PanelFallback);
const SettingsPanel = createLazyPanel('SettingsPanel', () => import('./SettingsPanel'), PanelFallback);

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
  tracks: () => <TracksPanel />,
  journey: () => <JourneyPanel />,
  annotations: () => <AnnotationsPanel />,
  pictures: () => <PicturesPanel />,
  export: () => <ExportPanel />,
  settings: (desktop) => <SettingsPanel section={desktop ? 'map' : 'all'} />,
  camera: (desktop) => <SettingsPanel section={desktop ? 'camera' : 'all'} />,
};

export function SidebarPanelContent() {
  const { t } = useI18n();
  const panelTitleId = useId();
  const activePanel = useAppStore((state) => state.activePanel);
  const canSave = useAppStore((state) => hasUnsavedProjectContent(state));
  const desktop = useContext(MenuDesignContext) === 'new';
  const renderPanel = panelRegistry[activePanel];

  const handleSave = useCallback(async () => {
    await downloadReplayArchive(useAppStore.getState(), 'panel_error');
  }, []);

  return (
    <>
      <WorkflowGuide titleId={panelTitleId} />
      <PanelErrorBoundary
        key={activePanel}
        panelTitleId={panelTitleId}
        title={t('sidebar.panelLoadError')}
        message={t(canSave ? 'sidebar.panelLoadErrorHelp' : 'sidebar.panelLoadErrorHelpEmpty')}
        retryLabel={t('sidebar.retryPanel')}
        reloadLabel={t('sidebar.reloadPage')}
        saveLabel={t('sidebar.saveProject')}
        savingLabel={t('projectFile.saving')}
        saveErrorMessage={t('sidebar.panelSaveError')}
        canSave={canSave}
        onSave={handleSave}
      >
        <Suspense fallback={<PanelFallback />}>{renderPanel(desktop)}</Suspense>
      </PanelErrorBoundary>
    </>
  );
}
