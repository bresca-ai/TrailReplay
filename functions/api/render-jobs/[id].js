// GET  /api/render-jobs/:id              — poll job status / download URL (Web + Expo)
// GET  /api/render-jobs/:id?file=input   — worker downloads .replay input from R2
// GET  /api/render-jobs/:id?file=output  — client downloads finished .mp4 from R2
// POST /api/render-jobs/:id              — worker updates progress, uploads MP4, or marks failed

import {
  errorResponse,
  json,
  methodNotAllowed,
  nowIso,
  requireLeadsDb,
} from '../../../functions-lib/http.js';
import { isAuthorizedWorker } from '../../../functions-lib/renderJobsAuth.js';

export async function onRequest({ request, env, params }) {
  const jobId = String(params?.id || '').trim();
  if (!jobId) return errorResponse('bad_request', 'Missing job id', 400);

  const notConfigured = requireLeadsDb(env);
  if (notConfigured) return notConfigured;

  const url = new URL(request.url);
  const fileKind = url.searchParams.get('file');

  if (request.method === 'GET') {
    const row = await env.LEADS_DB.prepare(
      `SELECT id, status, progress, client, input_key, output_key, error, created_at, updated_at
       FROM render_jobs WHERE id = ?`
    )
      .bind(jobId)
      .first();

    if (!row) return errorResponse('not_found', 'Render job not found', 404);

    if (fileKind === 'input') {
      if (!isAuthorizedWorker(request, env)) {
        return errorResponse('unauthorized', 'Worker authorization required', 401);
      }
      const object = await env.EXPORTS_BUCKET.get(row.input_key);
      if (!object) return errorResponse('not_found', 'Input archive not found', 404);
      return new Response(object.body, {
        headers: { 'content-type': 'application/zip' },
      });
    }

    if (fileKind === 'output') {
      if (row.status !== 'completed' || !row.output_key) {
        return errorResponse('not_ready', 'Rendered video is not ready yet', 404);
      }
      const object = await env.EXPORTS_BUCKET.get(row.output_key);
      if (!object) return errorResponse('not_found', 'Rendered video not found', 404);
      return new Response(object.body, {
        headers: {
          'content-type': 'video/mp4',
          'content-disposition': `attachment; filename="trail-replay-${jobId.slice(0, 8)}.mp4"`,
        },
      });
    }

    return json({
      id: row.id,
      status: row.status,
      progress: row.progress,
      client: row.client,
      error: row.error,
      downloadUrl: row.status === 'completed' && row.output_key
        ? `/api/render-jobs/${row.id}?file=output`
        : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  if (request.method === 'POST') {
    if (!isAuthorizedWorker(request, env)) {
      return errorResponse('unauthorized', 'Worker authorization required', 401);
    }
    const contentType = request.headers.get('content-type') || '';
    const now = nowIso();

    if (contentType.includes('video/mp4')) {
      const outputKey = `exports/${jobId}.mp4`;
      await env.EXPORTS_BUCKET.put(outputKey, request.body, {
        httpMetadata: { contentType: 'video/mp4' },
      });
      await env.LEADS_DB.prepare(
        `UPDATE render_jobs
         SET status = 'completed', progress = 100, output_key = ?, error = NULL, updated_at = ?
         WHERE id = ?`
      )
        .bind(outputKey, now, jobId)
        .run();
      return json({ ok: true, status: 'completed', outputKey });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return errorResponse('bad_request', 'Expected JSON body or video/mp4 upload', 400);
    }

    if (body.status === 'failed') {
      await env.LEADS_DB.prepare(
        `UPDATE render_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`
      )
        .bind(String(body.error || 'Render failed').slice(0, 500), now, jobId)
        .run();
      return json({ ok: true, status: 'failed' });
    }

    const progress = Math.max(0, Math.min(99, Math.round(Number(body.progress) || 0)));
    await env.LEADS_DB.prepare(
      `UPDATE render_jobs SET progress = ?, updated_at = ? WHERE id = ?`
    )
      .bind(progress, now, jobId)
      .run();
    return json({ ok: true, progress });
  }

  return methodNotAllowed('GET, POST');
}
