// POST /api/render-jobs/claim — worker-only endpoint to atomically claim the
// next queued render job (or re-claim a stale job whose lease expired).

import {
  errorResponse,
  json,
  methodNotAllowed,
  nowIso,
  requireLeadsDb,
} from '../../../functions-lib/http.js';
import { isAuthorizedWorker } from '../../../functions-lib/renderJobsAuth.js';

const LEASE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 2;

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (!isAuthorizedWorker(request, env)) {
    return errorResponse('unauthorized', 'Worker authorization required', 401);
  }

  const notConfigured = requireLeadsDb(env);
  if (notConfigured) return notConfigured;

  const now = nowIso();
  const staleBefore = new Date(Date.now() - LEASE_TIMEOUT_MS).toISOString();

  const candidate = await env.LEADS_DB.prepare(
    `SELECT id, client, email, locale, input_key, attempts
     FROM render_jobs
     WHERE (status = 'queued')
        OR (status = 'rendering' AND updated_at < ? AND attempts < ?)
     ORDER BY created_at ASC
     LIMIT 1`
  )
    .bind(staleBefore, MAX_ATTEMPTS)
    .first();

  if (!candidate) {
    return json({ job: null }, 200);
  }

  const updated = await env.LEADS_DB.prepare(
    `UPDATE render_jobs
     SET status = 'rendering',
         attempts = attempts + 1,
         claimed_at = ?,
         updated_at = ?
     WHERE id = ?
       AND (status = 'queued' OR (status = 'rendering' AND updated_at < ?))`
  )
    .bind(now, now, candidate.id, staleBefore)
    .run();

  if (!updated.meta?.changes) {
    return json({ job: null }, 200);
  }

  return json({
    job: {
      id: candidate.id,
      client: candidate.client,
      email: candidate.email,
      locale: candidate.locale,
      inputUrl: `/api/render-jobs/${candidate.id}?file=input`,
      updateUrl: `/api/render-jobs/${candidate.id}`,
    },
  });
}
