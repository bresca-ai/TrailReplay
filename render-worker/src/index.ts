import { Container, getContainer } from '@cloudflare/containers';

export interface Env {
  RENDER_CONTAINER: DurableObjectNamespace<RenderContainer>;
  LEADS_DB: D1Database;
  EXPORTS_BUCKET: R2Bucket;
  API_BASE_URL: string;
  APP_URL: string;
  CLOUD_RENDER_PASSWORD: string;
  RENDER_WORKER_SECRET: string;
  RESEND_API_KEY?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_EMAIL_API_TOKEN?: string;
  EMAIL_FROM?: string;
}

async function sendCompletionEmail(env: Env, to: string, downloadUrl: string): Promise<void> {
  const from = env.EMAIL_FROM || 'TrailReplay <videos@mail.trailreplay.com>';
  const subject = 'Your TrailReplay cloud video is ready!';
  const text = `Your TrailReplay video has finished rendering on our cloud server.\n\nDownload your MP4 here:\n${downloadUrl}\n\n(The link stays active for 30 days.)`;
  const html = `<p>Your <strong>TrailReplay</strong> video has finished rendering on our cloud server.</p><p><a href="${downloadUrl}" style="display:inline-block;padding:10px 18px;background:#e05a2b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Download MP4 Video</a></p><p style="color:#666;font-size:12px;">This download link stays active for 30 days.</p>`;

  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_EMAIL_API_TOKEN) {
    await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/email/sending/send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.CLOUDFLARE_EMAIL_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from, to, subject, html, text }),
      },
    );
    return;
  }

  if (env.RESEND_API_KEY) {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to, subject, html, text }),
    });
  }
}

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const LEASE_TIMEOUT_MS = 10 * 60 * 1000;

export class RenderContainer extends Container<Env> {
  defaultPort = 8080;
  // Allow up to 15m for long 4K/Studio renders, then scale to zero ($0 idle cost).
  sleepAfter = '15m';

  override envVars = {
    CONTAINER_MODE: '1',
    PORT: '8080',
    USE_FFMPEG: '1',
    API_BASE_URL: this.env.API_BASE_URL,
    APP_URL: this.env.APP_URL,
    RENDER_WORKER_SECRET: this.env.RENDER_WORKER_SECRET,
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i += 1) diff |= bufA[i] ^ bufB[i];
  return diff === 0;
}

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true; // Expo / native / curl
  try {
    const { hostname } = new URL(origin);
    return (
      hostname === 'trailreplay.com'
      || hostname === 'www.trailreplay.com'
      || hostname.endsWith('.trailreplay-web.pages.dev')
      || hostname === 'trailreplay-web.pages.dev'
      || hostname === 'localhost'
      || hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  const allowOrigin = origin && isAllowedOrigin(origin) ? origin : '*';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
}

function json(request: Request, body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...corsHeaders(request) },
  });
}

function errJson(request: Request, code: string, message: string, status: number): Response {
  return json(request, { error: code, message }, status);
}

function isAuthorizedWorker(request: Request, env: Env): boolean {
  const secret = env.RENDER_WORKER_SECRET;
  if (!secret) return false;
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return timingSafeEqual(token, secret.trim());
}

async function wakeContainer(env: Env): Promise<Response> {
  const container = getContainer(env.RENDER_CONTAINER, 'runner-v2');
  return container.fetch(new Request('http://container/process', { method: 'POST' }));
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/health') {
      return json(request, { ok: true, service: 'trailreplay-render-worker' });
    }

    // POST /wake (worker-auth)
    if (pathname === '/wake' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      const res = await wakeContainer(env);
      return new Response(await res.text(), {
        status: res.status,
        headers: { 'content-type': 'application/json', ...corsHeaders(request) },
      });
    }

    // POST /reset (worker-auth) — stop current container instance so next wake boots latest image
    if (pathname === '/reset' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      await getContainer(env.RENDER_CONTAINER, 'runner-v2').destroy();
      return json(request, { ok: true, reset: true });
    }

    // POST /api/render-jobs — Direct FE/Expo submission (password-gated) + instant container wake
    if (pathname === '/api/render-jobs' && request.method === 'POST') {
      if (!env.CLOUD_RENDER_PASSWORD) {
        return errJson(request, 'cloud_render_disabled', 'Cloud render is not enabled', 503);
      }
      let formData: FormData;
      try {
        formData = await request.formData();
      } catch {
        return errJson(request, 'bad_request', 'Expected multipart/form-data', 400);
      }

      const password = String(formData.get('password') ?? '').trim();
      if (!timingSafeEqual(password, env.CLOUD_RENDER_PASSWORD.trim())) {
        return errJson(request, 'unauthorized', 'Invalid access password', 401);
      }

      const email = String(formData.get('email') ?? '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        return errJson(request, 'invalid_email', 'Enter a valid email address', 400);
      }

      const client = String(formData.get('client') || 'web').toLowerCase() === 'expo' ? 'expo' : 'web';
      const locale = String(formData.get('locale') || 'en').slice(0, 10) || 'en';
      const archive = formData.get('archive');
      if (!archive || typeof archive === 'string') {
        return errJson(request, 'missing_archive', 'Attach a .replay project archive', 400);
      }
      const file = archive as File;
      if (file.size <= 0 || file.size > MAX_ARCHIVE_BYTES) {
        return errJson(request, 'invalid_archive_size', 'Archive must be between 1 B and 100 MB', 400);
      }

      const jobId = crypto.randomUUID();
      const inputKey = `inputs/${jobId}.replay`;
      const now = new Date().toISOString();

      try {
        await env.EXPORTS_BUCKET.put(inputKey, await file.arrayBuffer(), {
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
        return errJson(
          request,
          'render_enqueue_failed',
          err instanceof Error ? err.message : 'Failed to enqueue render job',
          500,
        );
      }

      // Wake the container immediately in-process (<1ms, no cron needed).
      ctx.waitUntil(
        wakeContainer(env).catch((err) => console.error('Failed to wake container:', err)),
      );

      return json(
        request,
        {
          jobId,
          status: 'queued',
          progress: 0,
          statusUrl: `${url.origin}/api/render-jobs/${jobId}`,
        },
        202,
      );
    }

    // POST /api/render-jobs/claim — Container claims next queued job
    if (pathname === '/api/render-jobs/claim' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      const now = new Date().toISOString();
      const staleBefore = new Date(Date.now() - LEASE_TIMEOUT_MS).toISOString();
      // Expire stale rendering jobs so timed-out jobs never block new users in the queue.
      await env.LEADS_DB.prepare(
        `UPDATE render_jobs
         SET status = 'failed', error = 'Render lease expired', updated_at = ?
         WHERE status = 'rendering' AND updated_at < ?`
      )
        .bind(now, staleBefore)
        .run();

      const candidate = await env.LEADS_DB.prepare(
        `SELECT id, client, email, locale, input_key, attempts
         FROM render_jobs
         WHERE status = 'queued'
         ORDER BY created_at ASC
         LIMIT 1`
      )
        .first<Record<string, unknown>>();

      if (!candidate) return json(request, { job: null });

      const updated = await env.LEADS_DB.prepare(
        `UPDATE render_jobs
         SET status = 'rendering', attempts = attempts + 1, claimed_at = ?, updated_at = ?
         WHERE id = ? AND status = 'queued'`
      )
        .bind(now, now, candidate.id)
        .run();

      if (!updated.meta?.changes) return json(request, { job: null });

      return json(request, {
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

    // /api/render-jobs/:id
    const jobMatch = pathname.match(/^\/api\/render-jobs\/([^/]+)$/);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1]);
      const fileKind = url.searchParams.get('file');

      if (request.method === 'GET') {
        const row = await env.LEADS_DB.prepare(
          `SELECT id, status, progress, client, input_key, output_key, error, claimed_at, created_at, updated_at
           FROM render_jobs WHERE id = ?`
        )
          .bind(jobId)
          .first<{
            id: string;
            status: string;
            progress: number;
            client: string;
            input_key: string;
            output_key: string | null;
            error: string | null;
            claimed_at: string | null;
            created_at: string;
            updated_at: string;
          }>();

        if (!row) return errJson(request, 'not_found', 'Render job not found', 404);

        if (fileKind === 'input') {
          if (!isAuthorizedWorker(request, env)) {
            return errJson(request, 'unauthorized', 'Worker authorization required', 401);
          }
          const object = await env.EXPORTS_BUCKET.get(row.input_key);
          if (!object) return errJson(request, 'not_found', 'Input archive not found', 404);
          return new Response(object.body, {
            headers: { 'content-type': 'application/zip', ...corsHeaders(request) },
          });
        }

        if (fileKind === 'output') {
          if (row.status !== 'completed' || !row.output_key) {
            return errJson(request, 'not_ready', 'Rendered video is not ready yet', 404);
          }
          const object = await env.EXPORTS_BUCKET.get(row.output_key);
          if (!object) return errJson(request, 'not_found', 'Rendered video not found', 404);
          return new Response(object.body, {
            headers: {
              'content-type': 'video/mp4',
              'content-disposition': `attachment; filename="trail-replay-${jobId.slice(0, 8)}.mp4"`,
              ...corsHeaders(request),
            },
          });
        }

        let queuePosition = 0;
        let estimatedWaitSeconds: number | null = null;
        let estimatedRemainingSeconds: number | null = null;

        if (row.status === 'queued') {
          const staleBefore = new Date(Date.now() - LEASE_TIMEOUT_MS).toISOString();
          const ahead = await env.LEADS_DB.prepare(
            `SELECT COUNT(*) AS cnt FROM render_jobs
             WHERE (status = 'queued' OR (status = 'rendering' AND updated_at >= ?))
               AND created_at < ?`
          )
            .bind(staleBefore, row.created_at)
            .first<{ cnt: number }>();
          queuePosition = Number(ahead?.cnt ?? 0);
          // Estimate ~90s per job ahead, or ~15s cold-start if you are next.
          estimatedWaitSeconds = queuePosition > 0 ? queuePosition * 90 : 15;
          // Self-healing: if nobody is ahead and job is still queued, ensure container is awake.
          if (queuePosition === 0) {
            ctx.waitUntil(wakeContainer(env).catch(() => {}));
          }
        } else if (row.status === 'rendering' && row.progress > 5 && row.claimed_at) {
          const elapsedSec = Math.max(1, (Date.now() - Date.parse(row.claimed_at)) / 1000);
          estimatedRemainingSeconds = Math.max(
            5,
            Math.round(elapsedSec * ((100 - row.progress) / row.progress)),
          );
        }

        return json(request, {
          id: row.id,
          status: row.status,
          progress: row.progress,
          queuePosition,
          estimatedWaitSeconds,
          estimatedRemainingSeconds,
          client: row.client,
          error: row.error,
          downloadUrl:
            row.status === 'completed' && row.output_key
              ? `${url.origin}/api/render-jobs/${row.id}?file=output`
              : null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
      }

      if (request.method === 'POST') {
        if (!isAuthorizedWorker(request, env)) {
          return errJson(request, 'unauthorized', 'Worker authorization required', 401);
        }
        const contentType = request.headers.get('content-type') || '';
        const now = new Date().toISOString();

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
          // Clean up input archive immediately to save R2 storage.
          ctx.waitUntil(
            env.EXPORTS_BUCKET.delete(`inputs/${jobId}.replay`).catch(() => {}),
          );
          // Email the user their finished MP4 link if an email provider is configured.
          ctx.waitUntil(
            env.LEADS_DB.prepare('SELECT email FROM render_jobs WHERE id = ?')
              .bind(jobId)
              .first<{ email: string }>()
              .then((jobRow) => {
                if (!jobRow?.email) return;
                const downloadUrl = `${url.origin}/api/render-jobs/${jobId}?file=output`;
                return sendCompletionEmail(env, jobRow.email, downloadUrl);
              })
              .catch((err) => console.warn('Completion email failed:', err)),
          );
          return json(request, { ok: true, status: 'completed', outputKey });
        }

        let body: { status?: string; progress?: number; error?: string };
        try {
          body = (await request.json()) as { status?: string; progress?: number; error?: string };
        } catch {
          return errJson(request, 'bad_request', 'Expected JSON body or video/mp4 upload', 400);
        }

        if (body.status === 'failed') {
          await env.LEADS_DB.prepare(
            `UPDATE render_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`
          )
            .bind(String(body.error || 'Render failed').slice(0, 500), now, jobId)
            .run();
          return json(request, { ok: true, status: 'failed' });
        }

        const progress = Math.max(0, Math.min(99, Math.round(Number(body.progress) || 0)));
        await env.LEADS_DB.prepare(
          `UPDATE render_jobs SET progress = ?, updated_at = ? WHERE id = ?`
        )
          .bind(progress, now, jobId)
          .run();
        return json(request, { ok: true, progress });
      }
    }

    return errJson(request, 'not_found', 'Not found', 404);
  },
};
