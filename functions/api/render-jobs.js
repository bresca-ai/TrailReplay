// POST /api/render-jobs — enqueue a server-side video render job (Web + Expo).
// Protected by CLOUD_RENDER_PASSWORD so public visitors cannot trigger server
// compute until you choose to open it up.

import {
  errorResponse,
  json,
  methodNotAllowed,
  nowIso,
  requireLeadsDb,
} from '../../functions-lib/http.js';
import { isValidRenderPassword } from '../../functions-lib/renderJobsAuth.js';
import { normalizeEmail, normalizeLocale } from '../../functions-lib/validation.js';

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024; // 100 MiB

export async function onRequest({ request, env, waitUntil }) {
  if (request.method !== 'POST') return methodNotAllowed('POST');

  const notConfigured = requireLeadsDb(env);
  if (notConfigured) return notConfigured;
  if (!env.EXPORTS_BUCKET) {
    return errorResponse('storage_unavailable', 'Exports R2 bucket is not configured', 503);
  }
  if (!env.CLOUD_RENDER_PASSWORD) {
    return errorResponse('cloud_render_disabled', 'Cloud render is not enabled on this environment', 503);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return errorResponse('bad_request', 'Expected multipart/form-data', 400);
  }

  const password = formData.get('password');
  if (!isValidRenderPassword(env, password)) {
    return errorResponse('unauthorized', 'Invalid access password', 401);
  }

  const email = normalizeEmail(formData.get('email'));
  if (!email) {
    return errorResponse('invalid_email', 'Enter a valid email address', 400);
  }

  const clientRaw = String(formData.get('client') || 'web').toLowerCase();
  const client = clientRaw === 'expo' ? 'expo' : 'web';
  const locale = normalizeLocale(formData.get('locale')) || 'en';

  const archive = formData.get('archive');
  if (!archive || typeof archive === 'string' || typeof archive.arrayBuffer !== 'function') {
    return errorResponse('missing_archive', 'Attach a .replay project archive', 400);
  }
  if (archive.size <= 0 || archive.size > MAX_ARCHIVE_BYTES) {
    return errorResponse('invalid_archive_size', 'Project archive must be between 1 B and 100 MB', 400);
  }

  const jobId = crypto.randomUUID();
  const inputKey = `inputs/${jobId}.replay`;
  const now = nowIso();

  try {
    await env.EXPORTS_BUCKET.put(inputKey, await archive.arrayBuffer(), {
      httpMetadata: { contentType: 'application/zip' },
      customMetadata: { jobId, client, email },
    });

    await env.LEADS_DB.prepare(
      `INSERT INTO render_jobs (
        id, status, progress, client, email, locale, input_key, created_at, updated_at
      ) VALUES (?, 'queued', 0, ?, ?, ?, ?, ?, ?)`
    )
      .bind(jobId, client, email, locale, inputKey, now, now)
      .run();
  } catch (err) {
    console.error('Failed to enqueue render job:', err);
    return errorResponse(
      'render_enqueue_failed',
      err instanceof Error ? err.message : 'Failed to enqueue render job',
      500,
    );
  }

  if (env.RENDER_WORKER_WAKE_URL && env.RENDER_WORKER_SECRET) {
    const wakePromise = fetch(env.RENDER_WORKER_WAKE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RENDER_WORKER_SECRET}` },
    }).catch((err) => {
      console.warn('Failed to wake render worker:', err);
    });
    if (typeof waitUntil === 'function') {
      waitUntil(wakePromise);
    }
  }

  return json(
    {
      jobId,
      status: 'queued',
      progress: 0,
      statusUrl: `/api/render-jobs/${jobId}`,
    },
    202,
  );
}
