import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Cloud, Download, Loader2, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { isHeadlessRenderMode } from '@/utils/headlessRenderBridge';
import { formatExportEta } from '@/components/sidebar/export/exportWatchdog';
import {
  clearActiveCloudRender,
  loadActiveCloudRender,
  RENDER_API_BASE,
  subscribeActiveCloudRender,
  type StoredCloudRenderJob,
} from '@/components/sidebar/export/cloudRenderStorage';

type RenderStatus = 'queued' | 'rendering' | 'completed' | 'failed';

interface PolledJob {
  jobId: string;
  email: string;
  status: RenderStatus;
  progress: number;
  queuePosition: number;
  estimatedWaitSeconds: number | null;
  estimatedRemainingSeconds: number | null;
  downloadUrl?: string;
  error?: string;
}

const POLL_INTERVAL_MS = 4000;

export function CloudRenderStatusBanner() {
  const { t } = useI18n();
  const [stored, setStored] = useState<StoredCloudRenderJob | null>(() =>
    isHeadlessRenderMode() ? null : loadActiveCloudRender(),
  );
  const [job, setJob] = useState<PolledJob | null>(null);

  useEffect(() => {
    if (isHeadlessRenderMode()) return;
    return subscribeActiveCloudRender((next) => {
      setStored(next);
      if (!next) setJob(null);
    });
  }, []);

  useEffect(() => {
    if (!stored || isHeadlessRenderMode()) return;
    let cancelled = false;
    let timerId: number | null = null;

    const poll = async () => {
      try {
        const res = await fetch(`${RENDER_API_BASE}/api/render-jobs/${encodeURIComponent(stored.jobId)}`);
        if (cancelled) return;
        if (res.status === 404) {
          clearActiveCloudRender();
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          status?: RenderStatus;
          progress?: number;
          queuePosition?: number;
          estimatedWaitSeconds?: number | null;
          estimatedRemainingSeconds?: number | null;
          downloadUrl?: string;
          error?: string;
        };
        if (cancelled) return;
        const status: RenderStatus = data.status ?? 'queued';
        setJob({
          jobId: stored.jobId,
          email: stored.email,
          status,
          progress: typeof data.progress === 'number'
            ? Math.max(0, Math.min(100, Math.round(data.progress)))
            : 0,
          queuePosition: typeof data.queuePosition === 'number' ? data.queuePosition : 0,
          estimatedWaitSeconds: data.estimatedWaitSeconds ?? null,
          estimatedRemainingSeconds: data.estimatedRemainingSeconds ?? null,
          downloadUrl: data.downloadUrl,
          error: data.error,
        });
        if (status === 'queued' || status === 'rendering') {
          timerId = window.setTimeout(() => {
            void poll();
          }, POLL_INTERVAL_MS);
        }
      } catch {
        if (!cancelled) {
          timerId = window.setTimeout(() => {
            void poll();
          }, POLL_INTERVAL_MS * 2);
        }
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [stored]);

  if (!stored || !job) return null;

  const isActive = job.status === 'queued' || job.status === 'rendering';

  return (
    <aside
      role="status"
      aria-live="polite"
      className="fixed right-3 top-14 z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-xl border border-[var(--evergreen)]/20 bg-[var(--canvas)] p-3 shadow-lg"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isActive && (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--trail-orange)]" aria-hidden="true" />
          )}
          {job.status === 'completed' && (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          )}
          {job.status === 'failed' && (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--evergreen)]">
              <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--trail-orange)]" aria-hidden="true" />
              <span className="truncate">{t('export.cloudRenderTitle')}</span>
            </div>
            {job.status === 'queued' && (
              <p className="text-[11px] text-[var(--evergreen-60)]">
                {t('export.cloudRenderQueued', { count: job.queuePosition })}
                {typeof job.estimatedWaitSeconds === 'number'
                  ? ` · ~${formatExportEta(job.estimatedWaitSeconds * 1000)}`
                  : ''}
              </p>
            )}
            {job.status === 'rendering' && (
              <p className="text-[11px] text-[var(--evergreen-60)]">
                {t('export.cloudRenderRendering')} · {job.progress}%
                {typeof job.estimatedRemainingSeconds === 'number'
                  ? ` · ${t('export.cloudRenderTimeLeft', { eta: `~${formatExportEta(job.estimatedRemainingSeconds * 1000)}` })}`
                  : ''}
              </p>
            )}
            {job.status === 'completed' && (
              <p className="text-[11px] text-[var(--evergreen-60)]">
                {t('export.cloudRenderReady')}
              </p>
            )}
            {job.status === 'failed' && (
              <p className="truncate text-[11px] text-red-700">
                {job.error || 'Render failed'}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => clearActiveCloudRender()}
          aria-label={t('export.cloudRenderSavePromptSkip')}
          className="rounded-md p-1 text-[var(--evergreen-60)] transition-colors hover:bg-[var(--evergreen)]/10 hover:text-[var(--evergreen)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {job.status === 'rendering' && (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--evergreen)]/10">
          <div
            className="h-full rounded-full bg-[var(--trail-orange)] transition-all"
            style={{ width: `${job.progress}%` }}
          />
        </div>
      )}

      {job.status === 'completed' && job.downloadUrl && (
        <a
          href={job.downloadUrl}
          download
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--trail-orange)] px-3 py-1.5 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('export.download')}</span>
        </a>
      )}
    </aside>
  );
}
