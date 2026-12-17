import { describe, expect, it, vi } from 'vitest';
import {
  isAuthorizedWorker,
  isValidRenderPassword,
  timingSafeEqual,
} from './renderJobsAuth.js';
import { onRequest as renderJobsHandler } from '../functions/api/render-jobs.js';
import { onRequest as claimHandler } from '../functions/api/render-jobs/claim.js';
import { onRequest as jobByIdHandler } from '../functions/api/render-jobs/[id].js';

function createMockR2() {
  const store = new Map();
  return {
    store,
    put: vi.fn(async (key, value, options) => {
      let bytes;
      if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      } else if (value && typeof value.getReader === 'function') {
        const reader = value.getReader();
        const chunks = [];
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          chunks.push(chunk);
        }
        const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
        bytes = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          bytes.set(c, offset);
          offset += c.byteLength;
        }
      } else {
        bytes = new TextEncoder().encode(String(value ?? ''));
      }
      store.set(key, { bytes, options });
    }),
    get: vi.fn(async (key) => {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        body: entry.bytes,
        httpMetadata: entry.options?.httpMetadata,
        customMetadata: entry.options?.customMetadata,
      };
    }),
  };
}

function createMockD1(initialRows = []) {
  const rows = new Map();
  for (const row of initialRows) {
    rows.set(row.id, { ...row });
  }

  return {
    rows,
    prepare: vi.fn((sql) => ({
      bind: (...values) => ({
        run: async () => {
          if (sql.includes('INSERT INTO render_jobs')) {
            const [id, client, email, locale, input_key, created_at, updated_at] = values;
            rows.set(id, {
              id,
              status: 'queued',
              progress: 0,
              client,
              email,
              locale,
              input_key,
              output_key: null,
              error: null,
              attempts: 0,
              claimed_at: null,
              created_at,
              updated_at,
            });
            return { success: true, meta: { changes: 1 } };
          }

          if (sql.includes("SET status = 'rendering'")) {
            const [claimed_at, updated_at, id, staleBefore] = values;
            const row = rows.get(id);
            if (
              row &&
              (row.status === 'queued' ||
                (row.status === 'rendering' && row.updated_at < staleBefore))
            ) {
              row.status = 'rendering';
              row.attempts = (row.attempts || 0) + 1;
              row.claimed_at = claimed_at;
              row.updated_at = updated_at;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }

          if (sql.includes("SET status = 'completed'")) {
            const [output_key, updated_at, id] = values;
            const row = rows.get(id);
            if (row) {
              row.status = 'completed';
              row.progress = 100;
              row.output_key = output_key;
              row.error = null;
              row.updated_at = updated_at;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }

          if (sql.includes("SET status = 'failed'")) {
            const [error, updated_at, id] = values;
            const row = rows.get(id);
            if (row) {
              row.status = 'failed';
              row.error = error;
              row.updated_at = updated_at;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }

          if (sql.includes('SET progress = ?')) {
            const [progress, updated_at, id] = values;
            const row = rows.get(id);
            if (row) {
              row.progress = progress;
              row.updated_at = updated_at;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }

          return { success: true, meta: { changes: 0 } };
        },
        first: async () => {
          if (sql.includes('WHERE id = ?')) {
            const [id] = values;
            return rows.get(id) ?? null;
          }

          if (sql.includes("WHERE (status = 'queued')")) {
            const [staleBefore, maxAttempts] = values;
            const eligible = [...rows.values()]
              .filter(
                (r) =>
                  r.status === 'queued' ||
                  (r.status === 'rendering' &&
                    r.updated_at < staleBefore &&
                    (r.attempts || 0) < maxAttempts),
              )
              .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
            return eligible[0] ?? null;
          }

          return null;
        },
      }),
    })),
  };
}

function createEnv(overrides = {}) {
  return {
    LEADS_DB: createMockD1(),
    EXPORTS_BUCKET: createMockR2(),
    CLOUD_RENDER_PASSWORD: 'secret-pass',
    RENDER_WORKER_SECRET: 'worker-token-123',
    ...overrides,
  };
}

function createEnqueueRequest({
  password = 'secret-pass',
  email = 'rider@example.com',
  client = 'web',
  locale = 'en',
  archiveBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
} = {}) {
  const form = new FormData();
  if (password != null) form.set('password', password);
  if (email != null) form.set('email', email);
  if (client != null) form.set('client', client);
  if (locale != null) form.set('locale', locale);
  if (archiveBytes != null) {
    form.set('archive', new File([archiveBytes], 'project.replay', { type: 'application/zip' }));
  }
  return new Request('https://trailreplay.com/api/render-jobs', {
    method: 'POST',
    body: form,
  });
}

describe('renderJobsAuth', () => {
  it('compares strings in constant time', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'ab')).toBe(false);
    expect(timingSafeEqual('abc', null)).toBe(false);
  });

  it('validates CLOUD_RENDER_PASSWORD', () => {
    const env = { CLOUD_RENDER_PASSWORD: '  my-pass  ' };
    expect(isValidRenderPassword(env, 'my-pass')).toBe(true);
    expect(isValidRenderPassword(env, ' my-pass ')).toBe(true);
    expect(isValidRenderPassword(env, 'wrong')).toBe(false);
    expect(isValidRenderPassword(env, '')).toBe(false);
    expect(isValidRenderPassword({}, 'my-pass')).toBe(false);
  });

  it('validates worker Bearer token against RENDER_WORKER_SECRET', () => {
    const env = { RENDER_WORKER_SECRET: 'worker-secret' };
    const okReq = new Request('https://trailreplay.com/api/render-jobs/claim', {
      headers: { authorization: 'Bearer worker-secret' },
    });
    const wrongReq = new Request('https://trailreplay.com/api/render-jobs/claim', {
      headers: { authorization: 'Bearer nope' },
    });
    const missingReq = new Request('https://trailreplay.com/api/render-jobs/claim');

    expect(isAuthorizedWorker(okReq, env)).toBe(true);
    expect(isAuthorizedWorker(wrongReq, env)).toBe(false);
    expect(isAuthorizedWorker(missingReq, env)).toBe(false);
    expect(isAuthorizedWorker(okReq, {})).toBe(false);
  });
});

describe('POST /api/render-jobs', () => {
  it('returns 503 when CLOUD_RENDER_PASSWORD is unset', async () => {
    const env = createEnv({ CLOUD_RENDER_PASSWORD: undefined });
    const res = await renderJobsHandler({ request: createEnqueueRequest(), env });

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ error: 'cloud_render_disabled' });
  });

  it('returns 401 when password is wrong or missing', async () => {
    const env = createEnv();

    const wrongRes = await renderJobsHandler({
      request: createEnqueueRequest({ password: 'wrong' }),
      env,
    });
    expect(wrongRes.status).toBe(401);
    await expect(wrongRes.json()).resolves.toMatchObject({ error: 'unauthorized' });

    const missingRes = await renderJobsHandler({
      request: createEnqueueRequest({ password: null }),
      env,
    });
    expect(missingRes.status).toBe(401);
    await expect(missingRes.json()).resolves.toMatchObject({ error: 'unauthorized' });
  });

  it('stores archive in R2, inserts row in D1, and returns 202 with jobId', async () => {
    const env = createEnv();
    const res = await renderJobsHandler({
      request: createEnqueueRequest({ client: 'expo', email: 'User@Example.com', locale: 'es' }),
      env,
    });

    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({
      status: 'queued',
      progress: 0,
      statusUrl: `/api/render-jobs/${body.jobId}`,
    });
    expect(body.jobId).toBeTruthy();

    const inputKey = `inputs/${body.jobId}.replay`;
    expect(env.EXPORTS_BUCKET.put).toHaveBeenCalledTimes(1);
    expect(env.EXPORTS_BUCKET.store.has(inputKey)).toBe(true);

    const row = env.LEADS_DB.rows.get(body.jobId);
    expect(row).toMatchObject({
      id: body.jobId,
      status: 'queued',
      progress: 0,
      client: 'expo',
      email: 'user@example.com',
      locale: 'es',
      input_key: inputKey,
    });
  });
});

describe('POST /api/render-jobs/claim', () => {
  it('returns 401 without valid Bearer RENDER_WORKER_SECRET', async () => {
    const env = createEnv();
    const req = new Request('https://trailreplay.com/api/render-jobs/claim', {
      method: 'POST',
    });

    const res = await claimHandler({ request: req, env });
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ error: 'unauthorized' });
  });

  it('claims the next queued job and returns null when empty', async () => {
    const env = createEnv({
      LEADS_DB: createMockD1([
        {
          id: 'job-1',
          status: 'queued',
          progress: 0,
          client: 'web',
          email: 'rider@example.com',
          locale: 'en',
          input_key: 'inputs/job-1.replay',
          output_key: null,
          error: null,
          attempts: 0,
          claimed_at: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ]),
    });

    const makeReq = () =>
      new Request('https://trailreplay.com/api/render-jobs/claim', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RENDER_WORKER_SECRET}` },
      });

    const firstRes = await claimHandler({ request: makeReq(), env });
    expect(firstRes.status).toBe(200);
    await expect(firstRes.json()).resolves.toEqual({
      job: {
        id: 'job-1',
        client: 'web',
        email: 'rider@example.com',
        locale: 'en',
        inputUrl: '/api/render-jobs/job-1?file=input',
        updateUrl: '/api/render-jobs/job-1',
      },
    });
    expect(env.LEADS_DB.rows.get('job-1')).toMatchObject({
      status: 'rendering',
      attempts: 1,
    });

    const emptyRes = await claimHandler({ request: makeReq(), env });
    expect(emptyRes.status).toBe(200);
    await expect(emptyRes.json()).resolves.toEqual({ job: null });
  });
});

describe('/api/render-jobs/:id', () => {
  it('returns status, progress, and downloadUrl on GET', async () => {
    const env = createEnv({
      LEADS_DB: createMockD1([
        {
          id: 'job-queued',
          status: 'rendering',
          progress: 42,
          client: 'web',
          email: 'rider@example.com',
          locale: 'en',
          input_key: 'inputs/job-queued.replay',
          output_key: null,
          error: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:01:00.000Z',
        },
        {
          id: 'job-done',
          status: 'completed',
          progress: 100,
          client: 'expo',
          email: 'rider@example.com',
          locale: 'en',
          input_key: 'inputs/job-done.replay',
          output_key: 'exports/job-done.mp4',
          error: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:02:00.000Z',
        },
      ]),
    });

    const renderingRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-queued'),
      env,
      params: { id: 'job-queued' },
    });
    expect(renderingRes.status).toBe(200);
    await expect(renderingRes.json()).resolves.toMatchObject({
      id: 'job-queued',
      status: 'rendering',
      progress: 42,
      downloadUrl: null,
    });

    const doneRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-done'),
      env,
      params: { id: 'job-done' },
    });
    expect(doneRes.status).toBe(200);
    await expect(doneRes.json()).resolves.toMatchObject({
      id: 'job-done',
      status: 'completed',
      progress: 100,
      downloadUrl: '/api/render-jobs/job-done?file=output',
    });
  });

  it('requires worker auth for GET ?file=input and streams archive when authorized', async () => {
    const env = createEnv({
      LEADS_DB: createMockD1([
        {
          id: 'job-in',
          status: 'rendering',
          progress: 10,
          client: 'web',
          input_key: 'inputs/job-in.replay',
          output_key: null,
          error: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ]),
    });
    await env.EXPORTS_BUCKET.put('inputs/job-in.replay', new Uint8Array([1, 2, 3, 4]));

    const unauthRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-in?file=input'),
      env,
      params: { id: 'job-in' },
    });
    expect(unauthRes.status).toBe(401);

    const authRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-in?file=input', {
        headers: { authorization: `Bearer ${env.RENDER_WORKER_SECRET}` },
      }),
      env,
      params: { id: 'job-in' },
    });
    expect(authRes.status).toBe(200);
    expect(authRes.headers.get('content-type')).toBe('application/zip');
    expect(new Uint8Array(await authRes.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('returns mp4 on GET ?file=output only when completed', async () => {
    const env = createEnv({
      LEADS_DB: createMockD1([
        {
          id: 'job-pending',
          status: 'rendering',
          progress: 50,
          client: 'web',
          input_key: 'inputs/job-pending.replay',
          output_key: null,
          error: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        {
          id: '12345678-abcd',
          status: 'completed',
          progress: 100,
          client: 'web',
          input_key: 'inputs/12345678-abcd.replay',
          output_key: 'exports/12345678-abcd.mp4',
          error: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ]),
    });
    const mp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
    await env.EXPORTS_BUCKET.put('exports/12345678-abcd.mp4', mp4Bytes);

    const notReadyRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-pending?file=output'),
      env,
      params: { id: 'job-pending' },
    });
    expect(notReadyRes.status).toBe(404);
    await expect(notReadyRes.json()).resolves.toMatchObject({ error: 'not_ready' });

    const readyRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/12345678-abcd?file=output'),
      env,
      params: { id: '12345678-abcd' },
    });
    expect(readyRes.status).toBe(200);
    expect(readyRes.headers.get('content-type')).toBe('video/mp4');
    expect(readyRes.headers.get('content-disposition')).toBe(
      'attachment; filename="trail-replay-12345678.mp4"',
    );
    expect(new Uint8Array(await readyRes.arrayBuffer())).toEqual(mp4Bytes);
  });

  it('rejects POST without worker auth and handles progress, failure, and mp4 upload', async () => {
    const env = createEnv({
      LEADS_DB: createMockD1([
        {
          id: 'job-upd',
          status: 'rendering',
          progress: 0,
          client: 'web',
          input_key: 'inputs/job-upd.replay',
          output_key: null,
          error: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ]),
    });

    const unauthRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-upd', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ progress: 50 }),
      }),
      env,
      params: { id: 'job-upd' },
    });
    expect(unauthRes.status).toBe(401);

    const progressRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-upd', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RENDER_WORKER_SECRET}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ progress: 65 }),
      }),
      env,
      params: { id: 'job-upd' },
    });
    expect(progressRes.status).toBe(200);
    await expect(progressRes.json()).resolves.toEqual({ ok: true, progress: 65 });
    expect(env.LEADS_DB.rows.get('job-upd').progress).toBe(65);

    const failRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-upd', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RENDER_WORKER_SECRET}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'failed', error: 'ffmpeg crashed' }),
      }),
      env,
      params: { id: 'job-upd' },
    });
    expect(failRes.status).toBe(200);
    await expect(failRes.json()).resolves.toEqual({ ok: true, status: 'failed' });
    expect(env.LEADS_DB.rows.get('job-upd')).toMatchObject({
      status: 'failed',
      error: 'ffmpeg crashed',
    });

    const mp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
    const uploadRes = await jobByIdHandler({
      request: new Request('https://trailreplay.com/api/render-jobs/job-upd', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RENDER_WORKER_SECRET}`,
          'content-type': 'video/mp4',
        },
        body: mp4Bytes,
      }),
      env,
      params: { id: 'job-upd' },
    });
    expect(uploadRes.status).toBe(200);
    await expect(uploadRes.json()).resolves.toEqual({
      ok: true,
      status: 'completed',
      outputKey: 'exports/job-upd.mp4',
    });
    expect(env.EXPORTS_BUCKET.store.get('exports/job-upd.mp4')?.bytes).toEqual(mp4Bytes);
    expect(env.LEADS_DB.rows.get('job-upd')).toMatchObject({
      status: 'completed',
      progress: 100,
      output_key: 'exports/job-upd.mp4',
      error: null,
    });
  });
});
