import { useContext } from 'react';
import { ArrowRight } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import type { AppState } from '@/store/storeTypes';
import { MenuDesignContext } from './menuDesign';

const steps: Array<{ id: AppState['activePanel']; labelKey: string; descriptionKey: string }> = [
  { id: 'tracks', labelKey: 'sidebar.tabs.tracks', descriptionKey: 'workflow.routesDescription' },
  { id: 'journey', labelKey: 'sidebar.tabs.journey', descriptionKey: 'workflow.timelineDescription' },
  { id: 'annotations', labelKey: 'sidebar.tabs.annotations', descriptionKey: 'workflow.styleDescription' },
  { id: 'settings', labelKey: 'sidebar.tabs.map', descriptionKey: 'workflow.mapDescription' },
  { id: 'camera', labelKey: 'sidebar.tabs.camera', descriptionKey: 'workflow.cameraDescription' },
  { id: 'pictures', labelKey: 'sidebar.tabs.pictures', descriptionKey: 'workflow.mediaDescription' },
  { id: 'export', labelKey: 'sidebar.tabs.export', descriptionKey: 'workflow.generateDescription' },
];

export function WorkflowGuide({ titleId }: { titleId?: string }) {
  const { t } = useI18n();
  const activePanel = useAppStore((state) => state.activePanel);
  const setActivePanel = useAppStore((state) => state.setActivePanel);
  const splitCamera = useContext(MenuDesignContext) === 'new';
  const exporting = useAppStore((state) => state.isExporting);
  const visibleSteps = splitCamera ? steps : steps.filter((step) => step.id !== 'camera').map((step) => step.id === 'settings' ? { ...step, labelKey: 'sidebar.tabs.settings' } : step);
  const currentPanel = !splitCamera && activePanel === 'camera' ? 'settings' : activePanel;
  const activeIndex = Math.max(0, visibleSteps.findIndex((step) => step.id === currentPanel));
  const activeStep = visibleSteps[activeIndex];
  const nextStep = visibleSteps[activeIndex + 1];

  return (
    <section className="tr-workflow-guide mb-2">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--trail-orange)]">{t('workflow.step', { current: activeIndex + 1, total: visibleSteps.length })}</p>
        {nextStep && !exporting && <button type="button" onClick={() => setActivePanel(nextStep.id)}
          className="group inline-flex min-h-9 min-w-0 items-center gap-1 text-right text-xs font-semibold text-[var(--evergreen)] underline decoration-[var(--trail-orange)]/50 underline-offset-4 transition-colors hover:text-[var(--trail-orange)] hover:decoration-[var(--trail-orange)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--trail-orange)]">
          <span>{t('workflow.next', { step: t(nextStep.labelKey) })}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
        </button>}
      </div>
      <h2 id={titleId} className="mt-1 text-lg font-bold tracking-tight text-[var(--evergreen)]">{t(activeStep.labelKey)}</h2>
      <p className="mt-1 text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t(activePanel === 'journey' ? 'journey.editor.description' : !splitCamera && currentPanel === 'settings' ? 'workflow.mapCombinedDescription' : activeStep.descriptionKey)}</p>
      <div className={`mt-0.5 grid ${splitCamera ? 'grid-cols-7' : 'grid-cols-6'} gap-1`} role="group" aria-label={t('workflow.progressLabel')}>
        {visibleSteps.map((step, index) => (
          <button
            key={step.id}
            type="button"
            onClick={() => setActivePanel(step.id)}
            disabled={exporting && step.id !== 'export'}
            aria-label={t(step.labelKey)}
            aria-current={index === activeIndex ? 'step' : undefined}
            className="flex h-6 items-center rounded focus-visible:outline-2 focus-visible:outline-[var(--evergreen)] disabled:cursor-not-allowed"
          >
            <span className={`h-1 w-full rounded-full transition-colors motion-reduce:transition-none ${index <= activeIndex ? 'bg-[var(--trail-orange)]' : 'bg-[var(--evergreen)]/10'}`} />
          </button>
        ))}
      </div>
    </section>
  );
}
