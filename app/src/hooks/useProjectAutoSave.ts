import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import { buildReplayArchive } from '@/utils/projectFile/buildReplayArchive';
import {
  clearProjectDraft,
  loadProjectDraft,
  saveProjectDraft,
} from '@/utils/projectFile/draftAutoSave';
import { hydrateProject } from '@/utils/projectFile/hydrateProject';
import { parseReplayArchive } from '@/utils/projectFile/parseReplayArchive';

const AUTOSAVE_DEBOUNCE_MS = 5_000;

export function useProjectAutoSave() {
  const { t } = useI18n();
  const trackCount = useAppStore((state) => state.tracks.length);
  const pictureCount = useAppStore((state) => state.pictures.length);
  const annotationCount = useAppStore((state) => state.textAnnotations.length);
  const segmentCount = useAppStore((state) => state.journeySegments.length);
  const isExporting = useAppStore((state) => state.isExporting);
  const promptedRef = useRef(false);
  const savingRef = useRef(false);

  // Check for a recovered draft once on startup when the workspace is empty.
  useEffect(() => {
    if (promptedRef.current) return;
    promptedRef.current = true;

    let cancelled = false;
    void loadProjectDraft().then((draft) => {
      if (cancelled || !draft) return;
      if (useAppStore.getState().tracks.length > 0) return;

      toast(t('projectFile.draftFound'), {
        duration: 15_000,
        action: {
          label: t('projectFile.draftRestore'),
          onClick: () => {
            void (async () => {
              try {
                const file = new File([draft.blob], 'recovered.replay', {
                  type: 'application/zip',
                });
                const parsed = await parseReplayArchive(file);
                if (parsed.project) {
                  hydrateProject({ ...parsed, project: parsed.project }, useAppStore.getState());
                }
                await clearProjectDraft();
              } catch (error) {
                console.warn('Failed to restore project draft:', error);
              }
            })();
          },
        },
        cancel: {
          label: t('projectFile.draftDismiss'),
          onClick: () => {
            void clearProjectDraft();
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, [t]);

  // Debounced auto-save whenever tracks, photos, annotations, or segments change.
  useEffect(() => {
    if (trackCount === 0) return;

    const timer = window.setTimeout(() => {
      if (savingRef.current) return;
      savingRef.current = true;
      const state = useAppStore.getState();
      void buildReplayArchive(state, { includeMedia: true })
        .then((blob) =>
          saveProjectDraft(blob, {
            trackCount: state.tracks.length,
            pictureCount: state.pictures.length,
          }),
        )
        .catch(() => {})
        .finally(() => {
          savingRef.current = false;
        });
    }, AUTOSAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [annotationCount, pictureCount, segmentCount, trackCount]);

  // Snapshot immediately when an export starts so a freeze/reboot never loses work.
  useEffect(() => {
    if (!isExporting || trackCount === 0 || savingRef.current) return;
    savingRef.current = true;
    const state = useAppStore.getState();
    void buildReplayArchive(state, { includeMedia: true })
      .then((blob) =>
        saveProjectDraft(blob, {
          trackCount: state.tracks.length,
          pictureCount: state.pictures.length,
        }),
      )
      .catch(() => {})
      .finally(() => {
        savingRef.current = false;
      });
  }, [isExporting, trackCount]);
}
