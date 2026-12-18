import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, Cloud, Download, ExternalLink, Loader2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { buildReplayArchive } from '@/utils/projectFile/buildReplayArchive';
import { formatExportEta } from './exportWatchdog';

type Props = {
  disabled: boolean;
  t: (key: string, params?: Record<string, string | number>) => string;
};

type RenderJobStatus = 'queued' | 'rendering' | 'completed' | 'failed';

type RenderJobState = {
  jobId: string;
  status: RenderJobStatus;
  progress: number;
  queuePosition?: number;
  estimatedWaitSeconds?: number | null;
  estimatedRemainingSeconds?: number | null;
  downloadUrl?: string;
  error?: string;
};

const POLL_INTERVAL_MS = 3000;
const DEFAULT_RENDER_WORKER_URL = 'https://trailreplay-render-worker.reserbee.workers.dev';
const RENDER_API_BASE = (
  (import.meta.env.VITE_RENDER_WORKER_URL as string | undefined)
  ?? DEFAULT_RENDER_WORKER_URL
).replace(/\/$/, '');

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const record = body as { error?: unknown; message?: unknown };
      if (typeof record.error === 'string' && record.error.trim()) return record.error;
      if (typeof record.message === 'string' && record.message.trim()) return record.message;
    }
  } catch {
    // Fall back to HTTP status text when response body is not JSON.
  }
  return response.statusText || `Request failed (${response.status})`;
}

export function CloudRenderCard({ disabled, t }: Props) {
  const [expanded, setExpanded] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [job, setJob] = useState<RenderJobState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isJobActive = job !== null && (job.status === 'queued' || job.status === 'rendering');
  const isBusy = submitting || isJobActive;
  const canSubmit = !disabled && !isBusy && email.trim().length > 0 && password.trim().length > 0;

  const activeJobId = job && (job.status === 'queued' || job.status === 'rendering') ? job.jobId : null;

  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    const jobId = activeJobId;

    const poll = async () => {
      try {
        const response = await fetch(`${RENDER_API_BASE}/api/render-jobs/${encodeURIComponent(jobId)}`);
        if (cancelled) return;
        if (!response.ok) {
          const message = await readErrorMessage(response);
          if (cancelled) return;
          setError(message);
          setJob((prev) => (prev ? { ...prev, status: 'failed', error: message } : null));
          return;
        }
        const data = (await response.json()) as {
          status?: RenderJobStatus;
          progress?: number;
          queuePosition?: number;
          estimatedWaitSeconds?: number | null;
          estimatedRemainingSeconds?: number | null;
          downloadUrl?: string;
          error?: string;
        };
        if (cancelled) return;
        const nextStatus: RenderJobStatus = data.status ?? 'queued';
        const nextProgress =
          typeof data.progress === 'number'
            ? Math.max(0, Math.min(100, Math.round(data.progress)))
            : 0;
        if (nextStatus === 'failed') {
          setError(data.error || 'Render failed');
        }
        if (nextStatus === 'completed' || nextStatus === 'failed') {
          useAppStore.getState().pause?.();
        }
        setJob({
          jobId,
          status: nextStatus,
          progress: nextProgress,
          queuePosition: typeof data.queuePosition === 'number' ? data.queuePosition : 0,
          estimatedWaitSeconds: data.estimatedWaitSeconds ?? null,
          estimatedRemainingSeconds: data.estimatedRemainingSeconds ?? null,
          downloadUrl: data.downloadUrl,
          error: data.error,
        });
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : 'Failed to check render status';
        setError(message);
        setJob((prev) => (prev ? { ...prev, status: 'failed', error: message } : null));
      }
    };

    const intervalId = window.setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeJobId]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError(null);
    setJob(null);

    try {
      const archive = await buildReplayArchive(useAppStore.getState(), { includeMedia: true });
      const formData = new FormData();
      formData.append('email', email.trim());
      formData.append('password', password);
      formData.append('client', 'web');
      formData.append('archive', archive, 'project.trailreplay');

      const response = await fetch(`${RENDER_API_BASE}/api/render-jobs`, {
        method: 'POST',
        body: formData,
      });

      if (response.status === 401) {
        setError(t('export.cloudRenderInvalidPassword'));
        return;
      }

      if (!response.ok) {
        setError(await readErrorMessage(response));
        return;
      }

      const data = (await response.json()) as { jobId?: string };
      if (!data.jobId) {
        setError('Invalid server response: missing jobId');
        return;
      }

      useAppStore.getState().resetPlayback?.();
      useAppStore.getState().play?.();
      setJob({
        jobId: data.jobId,
        status: 'queued',
        progress: 0,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start cloud render');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-[var(--evergreen)]/20 bg-[var(--canvas)] px-3 py-2 text-xs text-[var(--evergreen)] focus:border-[var(--trail-orange)] focus:outline-none disabled:opacity-50';

  return (
    <section
      aria-label={t('export.cloudRenderTitle')}
      className="rounded-xl border border-[var(--trail-orange)]/25 bg-[var(--trail-orange)]/[0.03]"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left text-xs font-semibold text-[var(--evergreen)] transition-colors hover:bg-[var(--trail-orange)]/[0.04]"
      >
        <span className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--trail-orange)]/15 text-[var(--trail-orange)]">
            <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span>{t('export.cloudRenderTitle')}</span>
          <span className="rounded-full bg-[var(--evergreen)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--evergreen)]">
            GPU
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 text-[var(--evergreen-60)] transition-transform ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-[var(--trail-orange)]/15 px-3.5 py-3">
          <p className="text-[11px] leading-relaxed text-[var(--evergreen-60)]">
            {t('export.cloudRenderHint')}
          </p>
          <a
            href="https://ko-fi.com/s/2792c46f28"
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--trail-orange)]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[var(--trail-orange)] transition-colors hover:bg-[var(--trail-orange)]/5"
          >
            <span>{t('export.cloudRenderKofiLink')}</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>

          <form onSubmit={(event) => void handleSubmit(event)} className="space-y-2.5">
            <div className="space-y-1">
              <label
                htmlFor="cloud-render-email"
                className="block text-xs font-semibold text-[var(--evergreen)]"
              >
                {t('export.cloudRenderEmail')}
              </label>
              <input
                id="cloud-render-email"
                type="email"
                autoComplete="email"
                required
                disabled={disabled || isBusy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="cloud-render-password"
                className="block text-xs font-semibold text-[var(--evergreen)]"
              >
                {t('export.cloudRenderPassword')}
              </label>
              <input
                id="cloud-render-password"
                type="password"
                autoComplete="current-password"
                required
                disabled={disabled || isBusy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={!canSubmit}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--trail-orange)] px-3 py-2 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>{t('export.cloudRenderStart')}</span>
            </button>
          </form>

          {error && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          {job && job.status === 'queued' && (
            <div role="status" className="flex items-center justify-between gap-2 text-xs text-[var(--evergreen)]">
              <span className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--trail-orange)]" aria-hidden="true" />
                <span>
                  queued · {job.queuePosition ?? 0} ahead
                </span>
              </span>
              {typeof job.estimatedWaitSeconds === 'number' && (
                <span className="text-[11px] text-[var(--evergreen-60)]">
                  ~{formatExportEta(job.estimatedWaitSeconds * 1000)}
                </span>
              )}
            </div>
          )}

          {job && job.status === 'rendering' && (
            <div role="status" className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[var(--evergreen)]">
                <span>
                  rendering
                  {typeof job.estimatedRemainingSeconds === 'number'
                    ? ` · ~${formatExportEta(job.estimatedRemainingSeconds * 1000)} left`
                    : ''}
                </span>
                <span className="font-semibold">{job.progress}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={job.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--evergreen)]/10"
              >
                <div
                  className="h-full rounded-full bg-[var(--trail-orange)] transition-all"
                  style={{ width: `${job.progress}%` }}
                />
              </div>
            </div>
          )}

          {job && (job.status === 'queued' || job.status === 'rendering') && (
            <p className="text-[11px] leading-relaxed text-[var(--evergreen-60)]">
              {t('export.cloudRenderEmailNotice', { email: email.trim() })}
            </p>
          )}

          {job && job.status === 'completed' && job.downloadUrl && (
            <a
              href={job.downloadUrl}
              download
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--evergreen)]/20 bg-[var(--evergreen)] px-3 py-2 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('export.download')}</span>
            </a>
          )}
        </div>
      )}
    </section>
  );
}
