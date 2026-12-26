import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../render-worker/src/index.ts';
import { localDb } from './localDb.test-helper.js';

vi.mock('@cloudflare/containers', () => ({ Container: class {}, getContainer: vi.fn() }));

let db, env, ctx, tasks;
beforeEach(() => {
  const fixture = localDb();
  db = fixture.db;
  // Only the callback columns used here, in memory. The checked-in schema
  // alone cannot deploy this worker. See render-worker/README.md.
  for (const column of ['output_bytes', 'completed_at', 'failed_at', 'render_duration_ms', 'total_duration_ms']) {
    db.exec('ALTER TABLE render_jobs ADD COLUMN ' + column);
  }
  db.exec(`CREATE TABLE render_analytics_events(event_name, client, job_id, email, meta_json, created_at);
    INSERT INTO render_codes(code, uses_remaining, created_at, updated_at) VALUES ('stub', 0, 'now', 'now');
    INSERT INTO render_jobs(id, status, email, input_key, code_used, created_at, updated_at)
    VALUES ('fixture', 'rendering', 'test@example.invalid', 'test', 'stub', '2026-01-01', '2026-01-01');`);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request'); }));
  env = { LEADS_DB: fixture.d1, RENDER_WORKER_SECRET: 'local-only', ADMIN_ALERT_EMAIL: 'admin@example.invalid',
    EXPORTS_BUCKET: { put: vi.fn(async () => ({ size: 3 })), delete: vi.fn(async () => {}) } };
  tasks = [];
  ctx = { waitUntil: task => tasks.push(task) };
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  db.close();
});
const row = () => db.prepare('SELECT status, progress FROM render_jobs').get();
const uses = () => db.prepare('SELECT uses_remaining FROM render_codes').get().uses_remaining;
async function post(body) {
  const request = new Request('https://example.test/api/render-jobs/fixture', {
    method: 'POST', headers: { Authorization: 'Bearer local-only', 'Content-Type': body ? 'application/json' : 'video/mp4' },
    body: body ? JSON.stringify(body) : 'mp4',
  });
  const result = await worker.fetch(request, env, ctx);
  await Promise.all(tasks);
  return result;
}

it('keeps a completed render after acknowledgement loss and a late failure or progress callback', async () => {
  expect((await post()).status).toBe(200);
  await post({ status: 'failed' });
  await post({ progress: 5 });
  expect(row()).toEqual({ status: 'completed', progress: 100 });
  expect(uses()).toBe(0);
  expect((await post()).status).toBe(200);
  expect(env.EXPORTS_BUCKET.put).toHaveBeenCalledTimes(1);
});

it('allows just one failure to restore a use and rejects a late output', async () => {
  await Promise.all([post({ status: 'failed' }), post({ status: 'failed' })]);
  await post({ status: 'failed' });
  expect(uses()).toBe(1);
  expect((await post()).status).toBe(409);
  expect(row().status).toBe('failed');
  expect(env.EXPORTS_BUCKET.put).not.toHaveBeenCalled();
});

it('does not expire a lease refreshed after the reaper took its snapshot', async () => {
  const prepare = env.LEADS_DB.prepare;
  env.LEADS_DB.prepare = sql => {
    const query = prepare(sql);
    if (!sql.includes('SELECT id FROM render_jobs WHERE status = \'rendering\'')) return query;
    return { bind: (...args) => ({ all: async () => {
      const result = await query.bind(...args).all();
      db.exec("UPDATE render_jobs SET updated_at='2099-01-01'");
      return result;
    } }) };
  };
  await worker.scheduled({}, env, ctx);
  await Promise.all(tasks);
  expect(row().status).toBe('rendering');
  expect(uses()).toBe(0);
});
