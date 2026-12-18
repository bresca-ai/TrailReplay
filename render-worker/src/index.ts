import { Container, getContainer } from '@cloudflare/containers';

export interface Env {
  RENDER_CONTAINER: DurableObjectNamespace<RenderContainer>;
  LEADS_DB: D1Database;
  EXPORTS_BUCKET: R2Bucket;
  API_BASE_URL: string;
  APP_URL: string;
  CLOUD_RENDER_PASSWORD: string;
  RENDER_WORKER_SECRET: string;
  /** Optional external scale-to-zero GPU worker URL (e.g. Cloud Run NVIDIA L4 or Modal). */
  GPU_WORKER_URL?: string;
  /** Ko-fi webhook verification token for automatic single-use render codes. */
  KOFI_VERIFICATION_TOKEN?: string;
  /** Admin email to notify immediately when any render fails (defaults to alex@bresca.ai). */
  ADMIN_ALERT_EMAIL?: string;
  RESEND_API_KEY?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_EMAIL_API_TOKEN?: string;
  EMAIL_FROM?: string;
}

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const LEASE_TIMEOUT_MS = 10 * 60 * 1000;

interface TraceEvent {
  ts: string;
  stage: string;
  progress?: number;
  detail?: string;
}

export class RenderContainer extends Container<Env> {
  defaultPort = 8080;
  // Allow up to 15m for long renders, then scale to zero ($0 idle cost).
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

function generateAccessCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `TR-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

async function sendTransactionalEmail(
  env: Env,
  { to, subject, html, text }: { to: string; subject: string; html: string; text: string },
): Promise<boolean> {
  const from = env.EMAIL_FROM || 'TrailReplay <videos@mail.trailreplay.com>';

  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_EMAIL_API_TOKEN) {
    const res = await fetch(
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
    return res.ok;
  }

  if (env.RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to, subject, html, text }),
    });
    return res.ok;
  }

  return false;
}

async function appendJobTrace(
  db: D1Database,
  jobId: string,
  event: Omit<TraceEvent, 'ts'>,
): Promise<void> {
  const row = await db
    .prepare('SELECT trace_json FROM render_jobs WHERE id = ?')
    .bind(jobId)
    .first<{ trace_json?: string }>();
  let trace: TraceEvent[] = [];
  try {
    if (row?.trace_json) trace = JSON.parse(row.trace_json) as TraceEvent[];
  } catch {
    trace = [];
  }
  trace.push({ ts: new Date().toISOString(), ...event });
  if (trace.length > 60) trace = trace.slice(-60);
  await db
    .prepare('UPDATE render_jobs SET trace_json = ? WHERE id = ?')
    .bind(JSON.stringify(trace), jobId)
    .run();
}

async function handleJobFailureSideEffects(
  env: Env,
  jobId: string,
  errorMessage: string,
): Promise<void> {
  const row = await env.LEADS_DB.prepare(
    'SELECT email, code_used, trace_json, client FROM render_jobs WHERE id = ?',
  )
    .bind(jobId)
    .first<{ email: string; code_used: string | null; trace_json: string | null; client: string }>();

  if (!row) return;

  // Auto-refund single-use code so a failed render never wastes a customer's Ko-fi payment.
  let codeRefunded = false;
  if (row.code_used) {
    const refunded = await env.LEADS_DB.prepare(
      'UPDATE render_codes SET uses_remaining = uses_remaining + 1, updated_at = ? WHERE code = ?',
    )
      .bind(new Date().toISOString(), row.code_used)
      .run();
    codeRefunded = Boolean(refunded.meta?.changes);
  }

  const adminEmail = env.ADMIN_ALERT_EMAIL || 'alex@bresca.ai';
  const traceText = row.trace_json || '[]';

  await sendTransactionalEmail(env, {
    to: adminEmail,
    subject: `[TrailReplay Alert] Cloud render failed (${jobId.slice(0, 8)})`,
    text: [
      `Job ID: ${jobId}`,
      `Customer: ${row.email}`,
      `Client: ${row.client}`,
      `Code used: ${row.code_used || 'master-password'}${codeRefunded ? ' (AUTO-REFUNDED +1 use)' : ''}`,
      `Error: ${errorMessage}`,
      '',
      `Trace:`,
      traceText,
    ].join('\n'),
    html: `<h3>TrailReplay Cloud Render Failed</h3>
      <ul>
        <li><strong>Job ID:</strong> <code>${jobId}</code></li>
        <li><strong>Customer:</strong> ${row.email}</li>
        <li><strong>Client:</strong> ${row.client}</li>
        <li><strong>Code used:</strong> <code>${row.code_used || 'master-password'}</code> ${codeRefunded ? '✅ Auto-refunded (+1 use)' : ''}</li>
        <li><strong>Error:</strong> <code>${errorMessage}</code></li>
      </ul>
      <pre style="background:#f5f5f5;padding:10px;border-radius:6px;font-size:11px;overflow:auto;">${traceText}</pre>`,
  }).catch((err) => console.warn('Admin alert email failed:', err));

  if (row.email) {
    const codeLine = codeRefunded
      ? `Your access code (${row.code_used}) has been automatically restored so you can retry right away.`
      : 'Our team has been notified and will follow up with you shortly.';
    await sendTransactionalEmail(env, {
      to: row.email,
      subject: 'Your TrailReplay cloud render ran into an issue',
      text: `Hi,\n\nSomething went wrong while rendering your TrailReplay video on our cloud server.\n\n${codeLine}\n\nReference ID: ${jobId}\n\nSorry for the trouble,\nTrailReplay`,
      html: `<p>Hi,</p><p>Something went wrong while rendering your <strong>TrailReplay</strong> video on our cloud server.</p><p>${codeLine}</p><p style="color:#666;font-size:12px;">Reference ID: <code>${jobId}</code></p>`,
    }).catch((err) => console.warn('Customer failure email failed:', err));
  }
}

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true;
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

async function wakeRenderWorker(env: Env): Promise<Response> {
  if (env.GPU_WORKER_URL) {
    const target = `${env.GPU_WORKER_URL.replace(/\/$/, '')}/process`;
    return fetch(target, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RENDER_WORKER_SECRET}` },
    });
  }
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
      return json(request, {
        ok: true,
        service: 'trailreplay-render-worker',
        backend: env.GPU_WORKER_URL ? 'gpu-external' : 'cloudflare-container',
      });
    }

    // POST /wake (worker-auth)
    if (pathname === '/wake' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      const res = await wakeRenderWorker(env);
      return new Response(await res.text(), {
        status: res.status,
        headers: { 'content-type': 'application/json', ...corsHeaders(request) },
      });
    }

    // POST /reset (worker-auth)
    if (pathname === '/reset' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      await getContainer(env.RENDER_CONTAINER, 'runner-v2').destroy();
      return json(request, { ok: true, reset: true });
    }

    // POST /api/kofi-webhook — Automatically issue & email a single-use render code on Ko-fi support
    if (pathname === '/api/kofi-webhook' && request.method === 'POST') {
      if (!env.KOFI_VERIFICATION_TOKEN) {
        return errJson(request, 'kofi_not_configured', 'Ko-fi webhook token is not set', 503);
      }
      let payload: {
        verification_token?: string;
        kofi_transaction_id?: string;
        type?: string;
        email?: string;
        amount?: string;
        currency?: string;
        from_name?: string;
        shop_items?: Array<{ direct_link_code?: string; variation_name?: string; quantity?: number }>;
      };
      try {
        const contentType = request.headers.get('content-type') || '';
        if (contentType.includes('application/x-www-form-urlencoded')) {
          const form = await request.formData();
          payload = JSON.parse(String(form.get('data') || '{}'));
        } else {
          payload = (await request.json()) as typeof payload;
        }
      } catch {
        return errJson(request, 'bad_request', 'Invalid Ko-fi payload', 400);
      }

      if (!timingSafeEqual(String(payload.verification_token || ''), env.KOFI_VERIFICATION_TOKEN)) {
        return errJson(request, 'unauthorized', 'Invalid Ko-fi verification token', 401);
      }

      const txId = String(payload.kofi_transaction_id || '').trim() || crypto.randomUUID();
      const buyerEmail = String(payload.email || '').trim().toLowerCase();
      const existing = await env.LEADS_DB.prepare(
        'SELECT code FROM render_codes WHERE kofi_tx_id = ?',
      )
        .bind(txId)
        .first<{ code: string }>();

      if (existing) {
        return json(request, { ok: true, duplicate: true, code: existing.code });
      }

      const shopQuantity = Array.isArray(payload.shop_items) && payload.shop_items.length > 0
        ? payload.shop_items.reduce((sum, item) => sum + Math.max(1, Math.floor(Number(item?.quantity || 1))), 0)
        : 1;
      const uses = Math.max(1, Math.min(20, shopQuantity));
      const code = generateAccessCode();
      const now = new Date().toISOString();
      const amount = payload.amount ? String(payload.amount).trim().slice(0, 32) : null;
      const currency = payload.currency ? String(payload.currency).trim().toUpperCase().slice(0, 12) : null;
      await env.LEADS_DB.prepare(
        `INSERT INTO render_codes (code, email, source, uses_remaining, initial_uses, amount, currency, kofi_tx_id, created_at, updated_at)
         VALUES (?, ?, 'kofi', ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(code, buyerEmail || null, uses, uses, amount, currency, txId, now, now)
        .run();

      ctx.waitUntil(
        env.LEADS_DB.prepare(
          `INSERT INTO render_analytics_events (event_name, client, email, meta_json, created_at)
           VALUES ('kofi_purchase', 'kofi', ?, ?, ?)`,
        )
          .bind(buyerEmail || null, JSON.stringify({ uses, amount, currency, txId }), now)
          .run()
          .catch(() => {}),
      );

      const usesLabel = uses === 1 ? '1 Cloud GPU video render' : `${uses} Cloud GPU video renders`;
      if (buyerEmail) {
        ctx.waitUntil(
          sendTransactionalEmail(env, {
            to: buyerEmail,
            subject: 'Your TrailReplay Cloud Render access code',
            text: `Thanks for supporting TrailReplay!\n\nYour Cloud Render access code (${usesLabel}) is:\n${code}\n\nOpen Export → Cloud Render on trailreplay.com, enter your email and this code, and we'll render your video on our NVIDIA L4 GPU server (up to 2K Studio quality) and email you the MP4. If anything fails, your code is refunded automatically.`,
            html: `<p>Thanks for supporting <strong>TrailReplay</strong>!</p><p>Your Cloud Render access code (<strong>${usesLabel}</strong>) is:</p><p style="font-size:20px;font-weight:700;letter-spacing:2px;background:#f4f4f4;padding:12px 16px;border-radius:8px;display:inline-block;">${code}</p><p>Open <strong>Export → Cloud Render</strong> on <a href="https://trailreplay.com">trailreplay.com</a>, enter your email and this code, and we'll render your video on our NVIDIA L4 GPU server (up to 2K Studio quality) and email you the MP4. If anything fails, your code is refunded automatically.</p>`,
          }).catch((err) => console.warn('Failed to send Ko-fi code email:', err)),
        );
      }

      return json(request, { ok: true, code, uses });
    }

    // GET /api/admin/render-jobs — Inspect recent jobs with full stage trace (worker-auth)
    if (pathname === '/api/admin/render-jobs' && request.method === 'GET') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      const { results } = await env.LEADS_DB.prepare(
        `SELECT id, status, progress, client, email, locale, code_used, error, attempts,
                archive_bytes, output_bytes, aspect_ratio, quality, fps, video_duration_ms,
                queue_wait_ms, render_duration_ms, total_duration_ms, download_count, last_downloaded_at,
                claimed_at, completed_at, failed_at, trace_json, created_at, updated_at
         FROM render_jobs ORDER BY created_at DESC LIMIT 50`,
      ).all<Record<string, unknown>>();
      const jobs = (results ?? []).map((r) => ({
        ...r,
        trace: (() => {
          try {
            return JSON.parse(String(r.trace_json || '[]'));
          } catch {
            return [];
          }
        })(),
      }));
      return json(request, { jobs });
    }

    // POST /api/admin/render-codes — Manually issue a replacement code (worker-auth)
    if (pathname === '/api/admin/render-codes' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      const body = (await request.json().catch(() => ({}))) as {
        email?: string;
        uses?: number;
        sendEmail?: boolean;
      };
      const code = generateAccessCode();
      const uses = Math.max(1, Math.min(50, Math.round(Number(body.uses) || 1)));
      const targetEmail = body.email ? String(body.email).trim().toLowerCase() : null;
      const now = new Date().toISOString();

      await env.LEADS_DB.prepare(
        `INSERT INTO render_codes (code, email, source, uses_remaining, initial_uses, created_at, updated_at)
         VALUES (?, ?, 'manual', ?, ?, ?, ?)`,
      )
        .bind(code, targetEmail, uses, uses, now, now)
        .run();

      if (targetEmail && body.sendEmail !== false) {
        ctx.waitUntil(
          sendTransactionalEmail(env, {
            to: targetEmail,
            subject: 'Your TrailReplay Cloud Render access code',
            text: `Here is your TrailReplay Cloud Render access code (${uses} render${uses > 1 ? 's' : ''}):\n\n${code}\n\nEnter it under Export → Cloud Render on trailreplay.com.`,
            html: `<p>Here is your <strong>TrailReplay Cloud Render</strong> access code (${uses} render${uses > 1 ? 's' : ''}):</p><p style="font-size:20px;font-weight:700;letter-spacing:2px;background:#f4f4f4;padding:12px 16px;border-radius:8px;display:inline-block;">${code}</p>`,
          }).catch(() => {}),
        );
      }

      return json(request, { ok: true, code, uses, email: targetEmail }, 201);
    }

    // POST /api/render-events — Lightweight funnel analytics stored in D1 (works even with ad-blockers)
    if (pathname === '/api/render-events' && request.method === 'POST') {
      const allowedEvents = new Set([
        'panel_toggle',
        'kofi_click',
        'submit_click',
        'auth_error',
        'submit_error',
        'job_queued',
        'job_completed',
        'job_failed',
        'download_click',
      ]);
      const body = (await request.json().catch(() => ({}))) as {
        event?: string;
        client?: string;
        locale?: string;
        jobId?: string;
        meta?: Record<string, unknown>;
      };
      const eventName = String(body.event || '').trim();
      if (!allowedEvents.has(eventName)) {
        return errJson(request, 'invalid_event', 'Unsupported analytics event', 400);
      }
      const client = String(body.client || 'web').toLowerCase() === 'expo' ? 'expo' : 'web';
      const locale = body.locale ? String(body.locale).slice(0, 12) : null;
      const jobId = body.jobId ? String(body.jobId).slice(0, 64) : null;
      const metaJson = body.meta && typeof body.meta === 'object'
        ? JSON.stringify(body.meta).slice(0, 500)
        : null;
      const now = new Date().toISOString();
      ctx.waitUntil(
        env.LEADS_DB.prepare(
          `INSERT INTO render_analytics_events (event_name, client, locale, job_id, meta_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
          .bind(eventName, client, locale, jobId, metaJson, now)
          .run()
          .catch((err) => console.warn('Failed to log render event:', err)),
      );
      return json(request, { ok: true }, 202);
    }

    // GET /api/admin/render-stats — Comprehensive usage, timing, user, and funnel analytics (worker-auth)
    if (pathname === '/api/admin/render-stats' && request.method === 'GET') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }

      const [summary, kofiStats, byUser, byClient, bySettings, byDay, funnelAll, funnel30d] = await Promise.all([
        env.LEADS_DB.prepare(
          `SELECT
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_jobs,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_jobs,
            SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued_jobs,
            SUM(CASE WHEN status = 'rendering' THEN 1 ELSE 0 END) AS rendering_jobs,
            COUNT(DISTINCT email) AS unique_users,
            ROUND(AVG(CASE WHEN queue_wait_ms IS NOT NULL THEN queue_wait_ms / 1000.0 END), 1) AS avg_queue_wait_sec,
            ROUND(AVG(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS avg_render_sec,
            ROUND(MIN(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS min_render_sec,
            ROUND(MAX(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS max_render_sec,
            ROUND(AVG(CASE WHEN status = 'completed' AND total_duration_ms IS NOT NULL THEN total_duration_ms / 1000.0 END), 1) AS avg_total_sec,
            COALESCE(SUM(output_bytes), 0) AS total_output_bytes,
            COALESCE(SUM(download_count), 0) AS total_downloads
           FROM render_jobs`,
        ).first<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT
            source,
            COALESCE(currency, 'EUR') AS currency,
            COUNT(*) AS codes_issued,
            COALESCE(SUM(initial_uses), 0) AS total_uses_issued,
            COALESCE(SUM(uses_remaining), 0) AS uses_remaining,
            ROUND(COALESCE(SUM(CAST(amount AS REAL)), 0), 2) AS total_amount
           FROM render_codes
           GROUP BY source, COALESCE(currency, 'EUR')`,
        ).all<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT
            email,
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_jobs,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_jobs,
            ROUND(AVG(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS avg_render_sec,
            COALESCE(SUM(download_count), 0) AS total_downloads,
            MIN(created_at) AS first_used_at,
            MAX(created_at) AS last_used_at
           FROM render_jobs
           GROUP BY email
           ORDER BY total_jobs DESC, last_used_at DESC
           LIMIT 100`,
        ).all<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT
            client,
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_jobs,
            ROUND(AVG(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS avg_render_sec
           FROM render_jobs
           GROUP BY client`,
        ).all<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT
            COALESCE(aspect_ratio, 'unknown') AS aspect_ratio,
            COALESCE(quality, 'unknown') AS quality,
            fps,
            COUNT(*) AS total_jobs,
            ROUND(AVG(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS avg_render_sec
           FROM render_jobs
           GROUP BY COALESCE(aspect_ratio, 'unknown'), COALESCE(quality, 'unknown'), fps
           ORDER BY total_jobs DESC
           LIMIT 30`,
        ).all<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT
            substr(created_at, 1, 10) AS day,
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_jobs,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_jobs,
            COUNT(DISTINCT email) AS unique_users,
            ROUND(AVG(CASE WHEN status = 'completed' AND render_duration_ms IS NOT NULL THEN render_duration_ms / 1000.0 END), 1) AS avg_render_sec
           FROM render_jobs
           WHERE created_at >= datetime('now', '-30 days')
           GROUP BY substr(created_at, 1, 10)
           ORDER BY day DESC`,
        ).all<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT event_name, COUNT(*) AS count
           FROM render_analytics_events
           GROUP BY event_name
           ORDER BY count DESC`,
        ).all<Record<string, unknown>>(),
        env.LEADS_DB.prepare(
          `SELECT event_name, COUNT(*) AS count
           FROM render_analytics_events
           WHERE created_at >= datetime('now', '-30 days')
           GROUP BY event_name
           ORDER BY count DESC`,
        ).all<Record<string, unknown>>(),
      ]);

      const totalJobs = Number(summary?.total_jobs ?? 0);
      const completedJobs = Number(summary?.completed_jobs ?? 0);
      const failedJobs = Number(summary?.failed_jobs ?? 0);
      const finishedJobs = completedJobs + failedJobs;

      return json(request, {
        summary: {
          ...summary,
          success_rate_pct: finishedJobs > 0 ? Number(((completedJobs / finishedJobs) * 100).toFixed(1)) : null,
          total_output_mb: Number((Number(summary?.total_output_bytes ?? 0) / (1024 * 1024)).toFixed(2)),
        },
        codes: kofiStats.results ?? [],
        byUser: byUser.results ?? [],
        byClient: byClient.results ?? [],
        bySettings: bySettings.results ?? [],
        byDay: byDay.results ?? [],
        funnel: {
          allTime: funnelAll.results ?? [],
          last30Days: funnel30d.results ?? [],
        },
      });
    }

    // POST /api/render-jobs — Direct FE/Expo submission (master password OR single-use code)
    if (pathname === '/api/render-jobs' && request.method === 'POST') {
      let formData: FormData;
      try {
        formData = await request.formData();
      } catch {
        return errJson(request, 'bad_request', 'Expected multipart/form-data', 400);
      }

      const providedCode = String(formData.get('password') ?? '').trim();
      const isMaster = Boolean(
        env.CLOUD_RENDER_PASSWORD && timingSafeEqual(providedCode, env.CLOUD_RENDER_PASSWORD.trim()),
      );

      let codeUsed: string | null = null;
      if (!isMaster) {
        const normalizedCode = providedCode.toUpperCase();
        const consumed = await env.LEADS_DB.prepare(
          `UPDATE render_codes
           SET uses_remaining = uses_remaining - 1, updated_at = ?
           WHERE code = ? AND uses_remaining > 0`,
        )
          .bind(new Date().toISOString(), normalizedCode)
          .run();
        if (!consumed.meta?.changes) {
          const emailAttempt = String(formData.get('email') ?? '').trim().toLowerCase() || null;
          ctx.waitUntil(
            env.LEADS_DB.prepare(
              `INSERT INTO render_analytics_events (event_name, client, email, created_at)
               VALUES ('auth_failed', ?, ?, ?)`,
            )
              .bind(
                String(formData.get('client') || 'web').toLowerCase() === 'expo' ? 'expo' : 'web',
                emailAttempt,
                new Date().toISOString(),
              )
              .run()
              .catch(() => {}),
          );
          return errJson(request, 'unauthorized', 'Invalid or already-used access code', 401);
        }
        codeUsed = normalizedCode;
      }

      const email = String(formData.get('email') ?? '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        if (codeUsed) {
          await env.LEADS_DB.prepare(
            'UPDATE render_codes SET uses_remaining = uses_remaining + 1 WHERE code = ?',
          ).bind(codeUsed).run();
        }
        return errJson(request, 'invalid_email', 'Enter a valid email address', 400);
      }

      const client = String(formData.get('client') || 'web').toLowerCase() === 'expo' ? 'expo' : 'web';
      const locale = String(formData.get('locale') || 'en').slice(0, 10) || 'en';
      const aspectRatio = formData.get('aspectRatio') ? String(formData.get('aspectRatio')).slice(0, 16) : null;
      const quality = formData.get('quality') ? String(formData.get('quality')).slice(0, 24) : null;
      const fpsRaw = Number(formData.get('fps'));
      const fps = Number.isFinite(fpsRaw) && fpsRaw > 0 && fpsRaw <= 120 ? Math.round(fpsRaw) : null;
      const videoDurationRaw = Number(formData.get('videoDurationMs'));
      const videoDurationMs = Number.isFinite(videoDurationRaw) && videoDurationRaw > 0
        ? Math.round(videoDurationRaw)
        : null;
      const archive = formData.get('archive');
      if (!archive || typeof archive === 'string') {
        if (codeUsed) {
          await env.LEADS_DB.prepare(
            'UPDATE render_codes SET uses_remaining = uses_remaining + 1 WHERE code = ?',
          ).bind(codeUsed).run();
        }
        return errJson(request, 'missing_archive', 'Attach a .replay project archive', 400);
      }
      const file = archive as File;
      if (file.size <= 0 || file.size > MAX_ARCHIVE_BYTES) {
        if (codeUsed) {
          await env.LEADS_DB.prepare(
            'UPDATE render_codes SET uses_remaining = uses_remaining + 1 WHERE code = ?',
          ).bind(codeUsed).run();
        }
        return errJson(request, 'invalid_archive_size', 'Archive must be between 1 B and 100 MB', 400);
      }

      const jobId = crypto.randomUUID();
      const inputKey = `inputs/${jobId}.replay`;
      const now = new Date().toISOString();
      const initialTrace = JSON.stringify([
        { ts: now, stage: 'queued', progress: 0, detail: `archive=${file.size}B client=${client}` },
      ]);

      try {
        await env.EXPORTS_BUCKET.put(inputKey, await file.arrayBuffer(), {
          httpMetadata: { contentType: 'application/zip' },
          customMetadata: { jobId, client, email },
        });
        await env.LEADS_DB.prepare(
          `INSERT INTO render_jobs (
            id, status, progress, client, email, locale, input_key, code_used, trace_json,
            archive_bytes, aspect_ratio, quality, fps, video_duration_ms, created_at, updated_at
          ) VALUES (?, 'queued', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            jobId,
            client,
            email,
            locale,
            inputKey,
            codeUsed,
            initialTrace,
            file.size,
            aspectRatio,
            quality,
            fps,
            videoDurationMs,
            now,
            now,
          )
          .run();
        ctx.waitUntil(
          env.LEADS_DB.prepare(
            `INSERT INTO render_analytics_events (event_name, client, locale, job_id, email, meta_json, created_at)
             VALUES ('job_created', ?, ?, ?, ?, ?, ?)`,
          )
            .bind(
              client,
              locale,
              jobId,
              email,
              JSON.stringify({ archiveBytes: file.size, aspectRatio, quality, fps, videoDurationMs, isMaster }),
              now,
            )
            .run()
            .catch(() => {}),
        );
      } catch (err) {
        if (codeUsed) {
          await env.LEADS_DB.prepare(
            'UPDATE render_codes SET uses_remaining = uses_remaining + 1 WHERE code = ?',
          ).bind(codeUsed).run();
        }
        return errJson(
          request,
          'render_enqueue_failed',
          err instanceof Error ? err.message : 'Failed to enqueue render job',
          500,
        );
      }

      ctx.waitUntil(
        wakeRenderWorker(env).catch((err) => console.error('Failed to wake render worker:', err)),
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

    // POST /api/render-jobs/claim — Worker claims next queued job
    if (pathname === '/api/render-jobs/claim' && request.method === 'POST') {
      if (!isAuthorizedWorker(request, env)) {
        return errJson(request, 'unauthorized', 'Worker authorization required', 401);
      }
      const now = new Date().toISOString();
      const staleBefore = new Date(Date.now() - LEASE_TIMEOUT_MS).toISOString();

      // Expire stale rendering jobs cleanly and trigger auto-refund + alert.
      const { results: staleJobs } = await env.LEADS_DB.prepare(
        `SELECT id FROM render_jobs WHERE status = 'rendering' AND updated_at < ?`,
      )
        .bind(staleBefore)
        .all<{ id: string }>();

      for (const stale of staleJobs ?? []) {
        await env.LEADS_DB.prepare(
          `UPDATE render_jobs SET status = 'failed', error = 'Render lease expired', updated_at = ? WHERE id = ?`,
        )
          .bind(now, stale.id)
          .run();
        await appendJobTrace(env.LEADS_DB, stale.id, { stage: 'failed', detail: 'Render lease expired' });
        ctx.waitUntil(handleJobFailureSideEffects(env, stale.id, 'Render lease expired'));
      }

      const candidate = await env.LEADS_DB.prepare(
        `SELECT id, client, email, locale, input_key, attempts, created_at
         FROM render_jobs
         WHERE status = 'queued'
         ORDER BY created_at ASC
         LIMIT 1`,
      ).first<Record<string, unknown>>();

      if (!candidate) return json(request, { job: null });

      const queueWaitMs = candidate.created_at
        ? Math.max(0, Date.now() - Date.parse(String(candidate.created_at)))
        : null;

      const updated = await env.LEADS_DB.prepare(
        `UPDATE render_jobs
         SET status = 'rendering', attempts = attempts + 1, claimed_at = ?, queue_wait_ms = ?, updated_at = ?
         WHERE id = ? AND status = 'queued'`,
      )
        .bind(now, queueWaitMs, now, candidate.id)
        .run();

      if (!updated.meta?.changes) return json(request, { job: null });

      await appendJobTrace(env.LEADS_DB, String(candidate.id), {
        stage: 'claimed',
        progress: 0,
        detail: env.GPU_WORKER_URL ? 'gpu-worker' : 'cloudflare-container',
      });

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
           FROM render_jobs WHERE id = ?`,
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
          const dlNow = new Date().toISOString();
          ctx.waitUntil(
            Promise.all([
              env.LEADS_DB.prepare(
                `UPDATE render_jobs SET download_count = COALESCE(download_count, 0) + 1, last_downloaded_at = ? WHERE id = ?`,
              )
                .bind(dlNow, jobId)
                .run(),
              env.LEADS_DB.prepare(
                `INSERT INTO render_analytics_events (event_name, client, job_id, created_at)
                 VALUES ('video_downloaded', ?, ?, ?)`,
              )
                .bind(row.client, jobId, dlNow)
                .run(),
            ]).catch(() => {}),
          );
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
               AND created_at < ?`,
          )
            .bind(staleBefore, row.created_at)
            .first<{ cnt: number }>();
          queuePosition = Number(ahead?.cnt ?? 0);
          const perJobSec = env.GPU_WORKER_URL ? 35 : 180;
          estimatedWaitSeconds = queuePosition > 0 ? queuePosition * perJobSec : 15;
          if (queuePosition === 0) {
            ctx.waitUntil(wakeRenderWorker(env).catch(() => {}));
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
          const putResult = await env.EXPORTS_BUCKET.put(outputKey, request.body, {
            httpMetadata: { contentType: 'video/mp4' },
          });
          const outputBytes = putResult?.size ?? (Number(request.headers.get('content-length')) || null);
          const timingRow = await env.LEADS_DB.prepare(
            'SELECT email, client, created_at, claimed_at FROM render_jobs WHERE id = ?',
          )
            .bind(jobId)
            .first<{ email: string; client: string; created_at: string; claimed_at: string | null }>();
          const nowMs = Date.now();
          const renderDurationMs = timingRow?.claimed_at
            ? Math.max(0, nowMs - Date.parse(timingRow.claimed_at))
            : null;
          const totalDurationMs = timingRow?.created_at
            ? Math.max(0, nowMs - Date.parse(timingRow.created_at))
            : null;

          await env.LEADS_DB.prepare(
            `UPDATE render_jobs
             SET status = 'completed', progress = 100, output_key = ?, output_bytes = ?,
                 completed_at = ?, render_duration_ms = ?, total_duration_ms = ?,
                 error = NULL, updated_at = ?
             WHERE id = ?`,
          )
            .bind(outputKey, outputBytes, now, renderDurationMs, totalDurationMs, now, jobId)
            .run();
          await appendJobTrace(env.LEADS_DB, jobId, {
            stage: 'completed',
            progress: 100,
            detail: `renderMs=${renderDurationMs ?? 0} outputBytes=${outputBytes ?? 0}`,
          });
          ctx.waitUntil(
            env.LEADS_DB.prepare(
              `INSERT INTO render_analytics_events (event_name, client, job_id, email, meta_json, created_at)
               VALUES ('job_completed', ?, ?, ?, ?, ?)`,
            )
              .bind(
                timingRow?.client || 'web',
                jobId,
                timingRow?.email || null,
                JSON.stringify({ renderDurationMs, totalDurationMs, outputBytes }),
                now,
              )
              .run()
              .catch(() => {}),
          );
          ctx.waitUntil(env.EXPORTS_BUCKET.delete(`inputs/${jobId}.replay`).catch(() => {}));
          ctx.waitUntil(
            Promise.resolve(timingRow)
              .then((jobRow) => {
                if (!jobRow?.email) return;
                const downloadUrl = `${url.origin}/api/render-jobs/${jobId}?file=output`;
                return sendTransactionalEmail(env, {
                  to: jobRow.email,
                  subject: 'Your TrailReplay cloud video is ready!',
                  text: `Your TrailReplay video has finished rendering on our cloud server.\n\nDownload your MP4 here:\n${downloadUrl}\n\n(The link stays active for 30 days.)`,
                  html: `<p>Your <strong>TrailReplay</strong> video has finished rendering on our cloud server.</p><p><a href="${downloadUrl}" style="display:inline-block;padding:10px 18px;background:#e05a2b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Download MP4 Video</a></p><p style="color:#666;font-size:12px;">This download link stays active for 30 days.</p>`,
                });
              })
              .catch((err) => console.warn('Completion email failed:', err)),
          );
          return json(request, { ok: true, status: 'completed', outputKey, outputBytes, renderDurationMs });
        }

        let body: { status?: string; progress?: number; error?: string; message?: string };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return errJson(request, 'bad_request', 'Expected JSON body or video/mp4 upload', 400);
        }

        if (body.status === 'failed') {
          const errMsg = String(body.error || 'Render failed').slice(0, 500);
          const timingRow = await env.LEADS_DB.prepare(
            'SELECT email, client, created_at, claimed_at FROM render_jobs WHERE id = ?',
          )
            .bind(jobId)
            .first<{ email: string; client: string; created_at: string; claimed_at: string | null }>();
          const nowMs = Date.now();
          const renderDurationMs = timingRow?.claimed_at
            ? Math.max(0, nowMs - Date.parse(timingRow.claimed_at))
            : null;
          const totalDurationMs = timingRow?.created_at
            ? Math.max(0, nowMs - Date.parse(timingRow.created_at))
            : null;
          await env.LEADS_DB.prepare(
            `UPDATE render_jobs
             SET status = 'failed', error = ?, failed_at = ?,
                 render_duration_ms = ?, total_duration_ms = ?, updated_at = ?
             WHERE id = ?`,
          )
            .bind(errMsg, now, renderDurationMs, totalDurationMs, now, jobId)
            .run();
          await appendJobTrace(env.LEADS_DB, jobId, { stage: 'failed', detail: errMsg });
          ctx.waitUntil(
            env.LEADS_DB.prepare(
              `INSERT INTO render_analytics_events (event_name, client, job_id, email, meta_json, created_at)
               VALUES ('job_failed', ?, ?, ?, ?, ?)`,
            )
              .bind(
                timingRow?.client || 'web',
                jobId,
                timingRow?.email || null,
                JSON.stringify({ error: errMsg.slice(0, 160), renderDurationMs, totalDurationMs }),
                now,
              )
              .run()
              .catch(() => {}),
          );
          ctx.waitUntil(handleJobFailureSideEffects(env, jobId, errMsg));
          return json(request, { ok: true, status: 'failed' });
        }

        const progress = Math.max(0, Math.min(99, Math.round(Number(body.progress) || 0)));
        await env.LEADS_DB.prepare(
          `UPDATE render_jobs SET progress = ?, updated_at = ? WHERE id = ?`,
        )
          .bind(progress, now, jobId)
          .run();
        if (body.message) {
          await appendJobTrace(env.LEADS_DB, jobId, {
            stage: 'progress',
            progress,
            detail: String(body.message).slice(0, 120),
          });
        }
        return json(request, { ok: true, progress });
      }
    }

    return errJson(request, 'not_found', 'Not found', 404);
  },
};
