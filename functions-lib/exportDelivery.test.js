import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { onRequest as confirm } from '../functions/api/subscribe/confirm.js';
import { onRequest as unsubscribe } from '../functions/api/unsubscribe.js';
import { onRequest as complete } from '../functions/api/exports/[jobId]/complete.js';
import { onRequest as upload } from '../functions/api/exports/[jobId]/upload.js';
import { hashToken } from './tokens.js';
import { sendEmail } from './email.js';
import { localDb } from './localDb.test-helper.js';

vi.mock('./email.js', () => ({ sendEmail: vi.fn() }));

let db, env;
const params = { jobId: 'job' };
const link = (action, token) => action({ env, request: new Request('https://example.test/?t=' + token) });
const jobRequest = (method, body) => new Request('https://example.test/', {
  method, body,
  headers: { Authorization: 'Bearer fixture', 'Content-Type': 'video/mp4', 'Content-Length': String(body?.length ?? 0) },
});
const deliver = () => complete({ env, params, request: jobRequest('POST') });
const put = body => upload({ env, params, request: jobRequest('PUT', body) });
const job = () => db.prepare('SELECT * FROM export_jobs').get();
const lead = () => db.prepare('SELECT * FROM leads').get();

beforeEach(async () => {
  const fixture = localDb();
  db = fixture.db;
  const objects = new Map();
  env = { LEADS_DB: fixture.d1, EXPORTS_BUCKET: {
    objects,
    put: async (key, body) => { objects.set(key, await new Response(body).text()); },
    head: async key => objects.has(key) ? { size: objects.get(key).length } : null,
    delete: async key => objects.delete(key),
  } };
  db.prepare(`INSERT INTO leads (email, created_at, marketing_opted_in_at, confirm_token_hash, unsubscribe_token_hash)
    VALUES ('test@example.invalid', 'now', 'opted', ?, ?)`).run(await hashToken('yes'), await hashToken('stop'));
  db.prepare(`INSERT INTO export_jobs (id, email, created_at, job_token_hash, expires_at)
    VALUES ('job', 'test@example.invalid', 'now', ?, '2099-01-01')`).run(await hashToken('fixture'));
  sendEmail.mockReset().mockResolvedValue({ provider: 'fixture' });
});
afterEach(() => db.close());

it('never restores consent from a confirmation read before an unsubscribe', async () => {
  const original = env.LEADS_DB.prepare;
  env.LEADS_DB.prepare = sql => {
    const statement = original(sql);
    if (!sql.includes('FROM leads WHERE confirm_token_hash')) return statement;
    return { bind: (...args) => ({ first: async () => {
      const snapshot = await statement.bind(...args).first();
      await link(unsubscribe, 'stop');
      return snapshot;
    } }) };
  };
  expect((await link(confirm, 'yes')).status).toBe(404);
  expect(lead().marketing_unsubscribed_at).toBeTruthy();
  expect(lead().marketing_confirmed_at).toBeNull();
});

it('confirms once, then honors a later unsubscribe', async () => {
  expect((await link(confirm, 'yes')).status).toBe(200);
  expect(lead().marketing_confirmed_at).toBeTruthy();
  expect((await link(confirm, 'yes')).status).toBe(404);
  expect((await link(unsubscribe, 'stop')).status).toBe(200);
  expect(lead().marketing_unsubscribed_at).toBeTruthy();
});

it('leaves both previous links usable on a delivery failure, then accepts a retry once', async () => {
  expect((await put('video')).status).toBe(200);
  const old = lead();
  sendEmail.mockRejectedValueOnce(new Error('simulated unavailable provider'));
  expect((await deliver()).status).toBe(502);
  expect(job().status).toBe('uploaded');
  expect(lead()).toEqual(old);
  expect((await deliver()).status).toBe(200);
  expect(job().status).toBe('emailed');
  expect(lead().confirm_token_hash).not.toEqual(old.confirm_token_hash);
  expect(lead().unsubscribe_token_hash).not.toEqual(old.unsubscribe_token_hash);
  expect((await deliver()).status).toBe(200);
  expect(sendEmail).toHaveBeenCalledTimes(2);
});

it('publishes exactly one object for concurrent PUTs, including its matching length', async () => {
  const attempts = ['first', 'second attempt'];
  const results = await Promise.all(attempts.map(put));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const winner = attempts[results.findIndex(r => r.status === 200)];
  expect(env.EXPORTS_BUCKET.objects.get(job().object_key)).toBe(winner);
  expect(job().size_bytes).toBe(winner.length);
  expect(env.EXPORTS_BUCKET.objects.size).toBe(1);
});

it('has working links if the job acknowledgement fails after the provider accepts the email', async () => {
  await put('video');
  const prepare = env.LEADS_DB.prepare;
  env.LEADS_DB.prepare = sql => {
    if (sql.includes("SET status = 'emailed'")) throw new Error('D1 unavailable after acceptance');
    return prepare(sql);
  };
  await expect(deliver()).rejects.toThrow('D1 unavailable after acceptance');
  const text = sendEmail.mock.calls[0][1].text;
  const token = path => new URL(text.split(/\s+/).find(word => word.includes(path))).searchParams.get('t');
  expect((await link(confirm, token('/subscribe/confirm'))).status).toBe(200);
  expect((await link(unsubscribe, token('/unsubscribe'))).status).toBe(200);
  expect((await deliver()).status).toBe(409);
  expect(sendEmail).toHaveBeenCalledOnce();
});

it('does not undo a concurrent unsubscribe when a delivery fails', async () => {
  await put('video');
  sendEmail.mockImplementationOnce(async () => {
    db.exec("UPDATE leads SET marketing_unsubscribed_at='later', confirm_token_hash=NULL");
    throw new Error('simulated provider rejection');
  });
  expect((await deliver()).status).toBe(502);
  expect(lead().marketing_unsubscribed_at).toBe('later');
  expect(lead().confirm_token_hash).toBeNull();
});
