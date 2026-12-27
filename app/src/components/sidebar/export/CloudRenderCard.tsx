import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Cloud,
  Coffee,
  Download,
  ExternalLink,
  FolderDown,
  Loader2,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { trackEvent } from '@/utils/analytics';
import { buildReplayArchive } from '@/utils/projectFile/buildReplayArchive';
import { formatExportEta } from './exportWatchdog';
import {
  clearActiveCloudRender,
  loadActiveCloudRender,
  RENDER_API_BASE,
  saveActiveCloudRender,
} from './cloudRenderStorage';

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
export const CLOUD_RENDER_MAX_DURATION_MS = 90_000;
export const CLOUD_RENDER_MAX_FPS = 30;

function sendCloudAnalytics(
  event: string,
  meta: Record<string, unknown> = {},
  jobId?: string,
): void {
  trackEvent(`cloud_render_${event}`, {
    ...meta,
    ...(jobId ? { job_id: jobId } : {}),
  });

  const locale = typeof document !== 'undefined' ? document.documentElement.lang || 'en' : 'en';
  const payload = JSON.stringify({
    event,
    client: 'web',
    locale,
    ...(jobId ? { jobId } : {}),
    meta,
  });
  const endpoint = `${RENDER_API_BASE}/api/render-events`;

  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      navigator.sendBeacon(endpoint, new Blob([payload], { type: 'text/plain;charset=UTF-8' }));
      return;
    } catch {
      // Fall through to fetch fallback below.
    }
  }

  if (import.meta.env.MODE === 'test' || typeof fetch !== 'function') return;
  void Promise.resolve(
    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: payload,
      keepalive: true,
    }),
  ).catch(() => {
    // Analytics must never interrupt user actions.
  });
}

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
  const initialStored = loadActiveCloudRender();
  const [expanded, setExpanded] = useState(true);
  const [email, setEmail] = useState(initialStored?.email ?? '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [job, setJob] = useState<RenderJobState | null>(() =>
    initialStored
      ? { jobId: initialStored.jobId, status: 'queued', progress: 0 }
      : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [savePromptArchive, setSavePromptArchive] = useState<Blob | null>(null);

  const subscribedDuration = useAppStore((s) => s.playback?.totalDuration);
  const totalDurationMs =
    typeof subscribedDuration === 'number' && Number.isFinite(subscribedDuration)
      ? Math.round(subscribedDuration)
      : 0;
  const exceedsDurationLimit = totalDurationMs > CLOUD_RENDER_MAX_DURATION_MS;

  const isJobActive = job !== null && (job.status === 'queued' || job.status === 'rendering');
  const isBusy = submitting || isJobActive;
  const canSubmit = !disabled && !isBusy && !exceedsDurationLimit && email.trim().length > 0 && password.trim().length > 0;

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
          if (response.status === 404) {
            clearActiveCloudRender();
            setJob(null);
            return;
          }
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
          sendCloudAnalytics('job_failed', { error: data.error || 'Render failed' }, jobId);
        }
        if (nextStatus === 'completed') {
          sendCloudAnalytics('job_completed', {}, jobId);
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
      const state = useAppStore.getState();
      const exportSettings = state.videoExportSettings;
      const locale = typeof document !== 'undefined' ? document.documentElement.lang || 'en' : 'en';
      const videoDurationMs = typeof state.playback?.totalDuration === 'number'
        ? Math.round(state.playback.totalDuration)
        : undefined;

      sendCloudAnalytics('submit_click', {
        aspect_ratio: exportSettings?.aspectRatio,
        quality: exportSettings?.quality,
        fps: exportSettings?.fps,
        video_duration_ms: videoDurationMs,
      });

      const archive = await buildReplayArchive(state, { includeMedia: true });
      const formData = new FormData();
      formData.append('email', email.trim());
      formData.append('password', password);
      formData.append('client', 'web');
      formData.append('locale', locale);
      const cappedQuality = exportSettings?.quality === 'ultra' ? 'high' : exportSettings?.quality;
      const cappedFps =
        typeof exportSettings?.fps === 'number' && Number.isFinite(exportSettings.fps)
          ? Math.min(CLOUD_RENDER_MAX_FPS, Math.round(exportSettings.fps))
          : undefined;
      if (exportSettings?.aspectRatio) formData.append('aspectRatio', exportSettings.aspectRatio);
      if (cappedQuality) formData.append('quality', cappedQuality);
      if (cappedFps) formData.append('fps', String(cappedFps));
      if (videoDurationMs) formData.append('videoDurationMs', String(videoDurationMs));
      formData.append('archive', archive, 'project.trailreplay');

      const response = await fetch(`${RENDER_API_BASE}/api/render-jobs`, {
        method: 'POST',
        body: formData,
      });

      if (response.status === 401) {
        const errData = (await response.json().catch(() => ({}))) as { error?: string };
        const isExhausted = errData.error === 'code_exhausted';
        sendCloudAnalytics('auth_error', isExhausted ? { reason: 'code_exhausted' } : undefined);
        setError(t(isExhausted ? 'export.cloudRenderPasswordUsed' : 'export.cloudRenderInvalidPassword'));
        return;
      }

      if (!response.ok) {
        const message = await readErrorMessage(response);
        sendCloudAnalytics('submit_error', { status: response.status });
        setError(message);
        return;
      }

      const data = (await response.json()) as { jobId?: string };
      if (!data.jobId) {
        setError('Invalid server response: missing jobId');
        return;
      }

      sendCloudAnalytics('job_queued', {
        aspect_ratio: exportSettings?.aspectRatio,
        quality: exportSettings?.quality,
        fps: exportSettings?.fps,
      }, data.jobId);

      useAppStore.getState().resetPlayback?.();
      useAppStore.getState().play?.();
      saveActiveCloudRender({ jobId: data.jobId, email: email.trim() });
      setSavePromptArchive(archive);
      setJob({
        jobId: data.jobId,
        status: 'queued',
        progress: 0,
      });
    } catch (err) {
      sendCloudAnalytics('submit_error', { reason: 'network' });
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
      className="rounded-xl border border-[var(--evergreen)]/12 bg-[var(--canvas)]"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          const next = !expanded;
          setExpanded(next);
          sendCloudAnalytics('panel_toggle', { expanded: next });
        }}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left text-xs font-semibold text-[var(--evergreen)] transition-colors hover:bg-[var(--evergreen)]/[0.03]"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--trail-orange)]/12 text-[var(--trail-orange)]">
            <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="truncate whitespace-nowrap">{t('export.cloudRenderTitle')}</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--evergreen-60)] transition-transform ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-[var(--evergreen)]/10 px-3.5 py-3.5">
          <div className="space-y-1.5">
            <p className="text-xs leading-relaxed text-[var(--evergreen)]">
              {t('export.cloudRenderHint')}
            </p>
            <p className="text-[11px] leading-relaxed text-[var(--evergreen-60)]">
              {t('export.cloudRenderKofiSubtext')}
            </p>
            <p className="text-[11px] font-medium text-[var(--evergreen-60)]">
              {t('export.cloudRenderLimits')}
            </p>
          </div>

          {exceedsDurationLimit && (
            <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] font-medium text-amber-900">
              {t('export.cloudRenderDurationLimitExceeded', {
                maxSeconds: Math.round(CLOUD_RENDER_MAX_DURATION_MS / 1000),
                currentSeconds: Math.round(totalDurationMs / 1000),
              })}
            </p>
          )}

          <a
            href="https://ko-fi.com/s/2792c46f28"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => sendCloudAnalytics('kofi_click')}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--trail-orange)] px-3.5 py-2 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
          >
            <Coffee className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t('export.cloudRenderKofiLink')} ({t('export.cloudRenderKofiBadge')})
            </span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-90" aria-hidden="true" />
          </a>

          <div className="flex items-center gap-2 pt-1">
            <div className="h-px flex-1 bg-[var(--evergreen)]/10" />
            <span className="text-[10px] font-medium text-[var(--evergreen-60)]">
              {t('export.cloudRenderHaveCode')}
            </span>
            <div className="h-px flex-1 bg-[var(--evergreen)]/10" />
          </div>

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
                placeholder="you@example.com"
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
                placeholder="TR-XXXX-XXXX"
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
                  {t('export.cloudRenderQueued', { count: job.queuePosition ?? 0 })}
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
                  {t('export.cloudRenderRendering')}
                  {typeof job.estimatedRemainingSeconds === 'number'
                    ? ` · ${t('export.cloudRenderTimeLeft', { eta: `~${formatExportEta(job.estimatedRemainingSeconds * 1000)}` })}`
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
              onClick={() => sendCloudAnalytics('download_click', {}, job.jobId)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--evergreen)]/20 bg-[var(--evergreen)] px-3 py-2 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('export.download')}</span>
            </a>
          )}
        </div>
      )}
      {savePromptArchive && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cloud-render-save-prompt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[var(--evergreen)]/15 bg-[var(--canvas)] p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--trail-orange)]/12 text-[var(--trail-orange)]">
                  <FolderDown className="h-4.5 w-4.5" aria-hidden="true" />
                </span>
                <h3
                  id="cloud-render-save-prompt-title"
                  className="text-sm font-bold text-[var(--evergreen)]"
                >
                  {t('export.cloudRenderSavePromptTitle')}
                </h3>
              </div>
              <button
                type="button"
                aria-label={t('export.cloudRenderSavePromptSkip')}
                onClick={() => setSavePromptArchive(null)}
                className="rounded-lg p-1 text-[var(--evergreen-60)] transition-colors hover:bg-[var(--evergreen)]/10 hover:text-[var(--evergreen)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[var(--evergreen-60)]">
              {t('export.cloudRenderSavePromptBody')}
            </p>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                onClick={() => {
                  const blobUrl = URL.createObjectURL(savePromptArchive);
                  const link = document.createElement('a');
                  link.href = blobUrl;
                  const journeyName = useAppStore.getState().journey?.name?.trim();
                  const slug = (journeyName || 'trailreplay-project')
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-+|-+$/g, '') || 'trailreplay-project';
                  link.download = `${slug}.replay`;
                  document.body.appendChild(link);
                  link.click();
                  link.remove();
                  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
                  setSavePromptArchive(null);
                }}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--trail-orange)] px-3.5 py-2 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('export.cloudRenderSavePromptDownload')}</span>
              </button>
              <button
                type="button"
                onClick={() => setSavePromptArchive(null)}
                className="flex-1 rounded-lg border border-[var(--evergreen)]/20 bg-white px-3.5 py-2 text-xs font-semibold text-[var(--evergreen)] transition-colors hover:bg-[var(--evergreen)]/[0.05]"
              >
                {t('export.cloudRenderSavePromptSkip')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
