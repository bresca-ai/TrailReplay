const STORAGE_KEY = 'trailreplay-active-cloud-render-v1';
const CHANGE_EVENT = 'trailreplay-cloud-render-change';
const TTL_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_RENDER_WORKER_URL = 'https://trailreplay-render-worker.reserbee.workers.dev';
export const RENDER_API_BASE = (
  (import.meta.env.VITE_RENDER_WORKER_URL as string | undefined)
  ?? DEFAULT_RENDER_WORKER_URL
).replace(/\/$/, '');

export interface StoredCloudRenderJob {
  jobId: string;
  email: string;
  createdAt: number;
}

export function loadActiveCloudRender(): StoredCloudRenderJob | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCloudRenderJob> | null;
    if (!parsed || typeof parsed.jobId !== 'string' || !parsed.jobId.trim()) return null;
    const createdAt = typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now();
    if (Date.now() - createdAt > TTL_MS) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      jobId: parsed.jobId,
      email: typeof parsed.email === 'string' ? parsed.email : '',
      createdAt,
    };
  } catch {
    return null;
  }
}

export function saveActiveCloudRender(job: Omit<StoredCloudRenderJob, 'createdAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    const record: StoredCloudRenderJob = {
      jobId: job.jobId,
      email: job.email,
      createdAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: record }));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function clearActiveCloudRender(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: null }));
  } catch {
    // Ignore storage errors.
  }
}

export function subscribeActiveCloudRender(
  listener: (job: StoredCloudRenderJob | null) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => listener(loadActiveCloudRender());
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener(loadActiveCloudRender());
  };
  window.addEventListener(CHANGE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
