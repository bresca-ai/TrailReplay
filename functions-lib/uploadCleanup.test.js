import { readFileSync } from 'node:fs';
import { getContainer } from '@cloudflare/containers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../render-worker/src/index.ts';
import { discardUpload } from '../render-worker/src/uploads.ts';
import { localDb } from './localDb.test-helper.js';

vi.mock('@cloudflare/containers', () => ({ Container: class {}, getContainer: vi.fn() }));

const HOUR = 60 * 60 * 1000;
let db, env, objects, sessions, hooks;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request'); }));
  const fixture = localDb();
  db = fixture.db;
  db.exec(readFileSync(new URL('../render-worker/schema/proposed-0005.sql', import.meta.url), 'utf8'));
  db.exec("INSERT INTO render_codes(code, uses_remaining, created_at, updated_at) VALUES ('stub', 0, 'now', 'now')");
  objects = new Map();
  sessions = new Map();
  hooks = {};
  const gone = () => new Error('abort: The specified multipart upload does not exist. (10024)');
  env = {
    LEADS_DB: fixture.d1, RENDER_WORKER_SECRET: 'local-only', UPLOAD_CLEANUP: 'on',
    EXPORTS_BUCKET: {
      async put(key, body) {
        const data = await new Response(body).text();
        await hooks.beforePut?.(data);
        objects.set(key, data);
        await hooks.afterPut?.(data);
        return { size: data.length };
      },
      async delete(key) { await hooks.delete?.(key); objects.delete(key); },
      async createMultipartUpload(key) {
        const uploadId = 'r2-' + sessions.size;
        sessions.set(uploadId, { key, parts: [] });
        return { uploadId, abort: async () => { sessions.delete(uploadId); } };
      },
      resumeMultipartUpload(key, uploadId) {
        const session = () => {
          const found = sessions.get(uploadId);
          if (found?.key !== key) throw gone();
          return found;
        };
        return {
          async uploadPart(partNumber, data) {
            session().parts.push(new TextDecoder().decode(data));
            return { partNumber, etag: 'part' };
          },
          async complete() {
            objects.set(key, session().parts.join(''));
            sessions.delete(uploadId);
            await hooks.afterPut?.();
            return { size: objects.get(key).length };
          },
          async abort() { await hooks.abort?.(uploadId); session(); sessions.delete(uploadId); },
        };
      },
    },
  };
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  db.close();
});

function render(id) {
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO render_jobs(id, status, email, input_key, code_used, claimed_at, created_at, updated_at)
    VALUES (?, 'rendering', 'test@example.invalid', 'input', 'stub', ?, ?, ?)`).run(id, now, now, now);
}
async function run(call) {
  const tasks = [];
  const result = await call({ waitUntil: task => tasks.push(task) });
  await Promise.all(tasks);
  return result;
}
const post = (id, query, body, type = 'application/json') => run(ctx => worker.fetch(
  new Request(`https://example.test/api/render-jobs/${id}${query}`, {
    method: 'POST', headers: { Authorization: 'Bearer local-only', 'Content-Type': type }, body,
  }), env, ctx));
const direct = (id, data) => post(id, '', data, 'video/mp4');
const fail = id => post(id, '', JSON.stringify({ status: 'failed' }));
async function openSession(id, data) {
  const { uploadId } = await (await post(id, '?upload=start')).json();
  if (data) await post(id, `?upload=part&partNumber=1&uploadId=${uploadId}`, data, 'application/octet-stream');
  return uploadId;
}
const complete = (id, uploadId) => post(id, `?upload=complete&uploadId=${uploadId}`,
  JSON.stringify({ parts: [{ partNumber: 1, etag: 'part' }] }));
const cron = ms => {
  vi.setSystemTime(Date.now() + ms);
  return run(ctx => worker.scheduled({}, env, ctx));
};
const attempts = () => db.prepare('SELECT * FROM render_upload_attempts ORDER BY created_at').all();
const job = id => db.prepare('SELECT status, output_key FROM render_jobs WHERE id = ?').get(id);
const uses = () => db.prepare('SELECT uses_remaining FROM render_codes').get().uses_remaining;

it('aborts abandoned sessions only after the job has failed, and forgets them a day later', async () => {
  render('job');
  await openSession('job');
  await openSession('job', 'part');
  await cron(5 * 60_000);
  expect(sessions.size).toBe(2);
  await cron(6 * 60_000);
  expect(job('job').status).toBe('failed');
  expect(sessions.size).toBe(2);
  await cron(HOUR);
  expect(sessions.size).toBe(0);
  expect(attempts().map(row => row.state)).toEqual(['discarded', 'discarded']);
  await cron(HOUR);
  expect(attempts()).toHaveLength(2);
  await cron(24 * HOUR);
  expect(attempts()).toEqual([]);
  expect(uses()).toBe(1);
});

it.each(['direct', 'multipart'])('removes a %s video confirmed after the lease expired', async kind => {
  render('job');
  const uploadId = kind === 'multipart' ? await openSession('job', 'late') : null;
  hooks.afterPut = async () => { hooks = {}; await cron(11 * 60_000); };
  const late = await (uploadId ? complete('job', uploadId) : direct('job', 'late'));
  expect(late.status).toBe(409);
  expect(objects.size).toBe(0);
  expect(job('job')).toMatchObject({ status: 'failed', output_key: null });
  expect(uses()).toBe(1);
});

it('removes bytes that land after their upload was already discarded', async () => {
  render('job');
  const reached = Promise.withResolvers(), release = Promise.withResolvers();
  hooks.beforePut = async () => { reached.resolve(); await release.promise; };
  const late = direct('job', 'late');
  await reached.promise;
  await cron(11 * 60_000);
  await cron(HOUR);
  expect(attempts()[0].state).toBe('discarded');
  release.resolve();
  expect((await late).status).toBe(409);
  expect(objects.size).toBe(0);
});

it('keeps published videos through every later pass, retry and late failure', async () => {
  render('small');
  render('large');
  expect((await direct('small', 'small video')).status).toBe(200);
  const uploadId = await openSession('large', 'large video');
  expect((await complete('large', uploadId)).status).toBe(200);
  const keys = ['small', 'large'].map(id => job(id).output_key);
  for (const key of keys) expect(await discardUpload(env, key)).toBe(false);
  await fail('small');
  // The Pages endpoint can still move a published job to failed.
  db.exec("UPDATE render_jobs SET status = 'failed' WHERE id = 'large'");
  for (const key of keys) expect(await discardUpload(env, key)).toBe(false);
  for (const ms of [HOUR, HOUR, 24 * HOUR, 24 * HOUR]) await cron(ms);
  expect([...objects.values()].sort()).toEqual(['large video', 'small video']);
  expect(attempts()).toEqual([]);
});

it('keeps the winner when two producers deliver the same job', async () => {
  render('job');
  hooks.afterPut = async () => { hooks = {}; expect((await direct('job', 'winner')).status).toBe(200); };
  expect((await direct('job', 'loser')).status).toBe(409);
  expect([...objects]).toEqual([[job('job').output_key, 'winner']]);
});

it('cannot publish an upload once it is discarded', async () => {
  render('job');
  hooks.afterPut = async () => {
    hooks = {};
    await fail('job');
    expect(await discardUpload(env, attempts()[0].output_key)).toBe(true);
    db.exec("UPDATE render_jobs SET status = 'rendering' WHERE id = 'job'");
  };
  expect((await direct('job', 'video')).status).toBe(409);
  expect(job('job')).toMatchObject({ status: 'rendering', output_key: null });
});

it('leaves unrecorded, active and unknown uploads alone', async () => {
  objects.set('exports/old.mp4', 'legacy');
  objects.set('exports/other-file.mp4', 'other');
  sessions.set('legacy-session', { key: 'exports/old.mp4', parts: [] });
  db.exec("INSERT INTO render_jobs(id, status, email, input_key, created_at, updated_at) VALUES ('old', 'failed', 'a', 'b', '2025', '2025')");
  render('active');
  render('erased');
  await openSession('active', 'part');
  await openSession('erased', 'part');
  db.exec("DELETE FROM render_jobs WHERE id = 'erased'");
  for (let i = 0; i < 30; i++) {
    await post('active', '', JSON.stringify({ progress: i }));
    await cron(9 * 60_000);
  }
  expect(sessions.size).toBe(3);
  expect(objects.size).toBe(2);
  expect(job('active').status).toBe('rendering');
});

it('finishes a session opened by the previous worker under its original key', async () => {
  render('job');
  sessions.set('legacy', { key: 'exports/job.mp4', parts: ['video'] });
  expect((await complete('job', 'legacy')).status).toBe(200);
  expect(job('job').output_key).toBe('exports/job.mp4');
  expect(objects.get('exports/job.mp4')).toBe('video');
});

it('retries after a storage error without blocking other uploads', async () => {
  render('job');
  await openSession('job', 'one');
  await openSession('job', 'two');
  await fail('job');
  hooks.abort = async id => { if (id === 'r2-0') throw new Error('R2 is unavailable'); };
  await cron(HOUR);
  expect([...sessions.keys()]).toEqual(['r2-0']);
  hooks = {};
  await cron(HOUR);
  expect(sessions.size).toBe(0);
  // The delayed success is still only the first look.
  await cron(HOUR);
  expect(attempts()).toHaveLength(2);
  await cron(24 * HOUR);
  expect(attempts()).toEqual([]);
});

it('wakes the renderer at most once per 20 s however often a queued job is polled', async () => {
  render('job');
  db.exec("UPDATE render_jobs SET status = 'queued'");
  const wake = vi.fn(async () => new Response('ok'));
  getContainer.mockReturnValue({ fetch: wake });
  const poll = () => run(ctx => worker.fetch(new Request('https://example.test/api/render-jobs/job'), env, ctx));
  await poll();
  expect(wake).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 20_000);
  await Promise.all([poll(), poll(), poll()]);
  await poll();
  expect(wake).toHaveBeenCalledTimes(1);
  expect(job('job').status).toBe('queued');
});

it('deletes nothing unless cleanup is on, and still publishes', async () => {
  env.UPLOAD_CLEANUP = 'off';
  render('job');
  render('done');
  await openSession('job', 'part');
  await direct('done', 'video');
  hooks.afterPut = async () => { hooks = {}; await fail('job'); };
  expect((await direct('job', 'late')).status).toBe(409);
  for (const ms of [HOUR, 24 * HOUR]) await cron(ms);
  expect(sessions.size).toBe(1);
  expect(objects.size).toBe(2);
  expect(job('done').status).toBe('completed');
  env.UPLOAD_CLEANUP = 'on';
  await cron(HOUR);
  expect(sessions.size).toBe(0);
  expect([...objects.values()]).toEqual(['video']);
});

it('expires leases even if the ledger table is missing', async () => {
  render('job');
  db.exec('DROP TABLE render_upload_attempts');
  await cron(11 * 60_000);
  expect(job('job').status).toBe('failed');
  expect(uses()).toBe(1);
});
