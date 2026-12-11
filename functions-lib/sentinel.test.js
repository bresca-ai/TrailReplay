import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/api/sentinel.js';
import { DatabaseSync } from 'node:sqlite';

const id = '00000000-0000-4000-8000-000000000000';
const png = new Uint8Array([137,80,78,71,13,10,26,10,0]);
const request = (query) => new Request(`https://example.test/api/sentinel?${query}`);
const valid = 'date=2025-03-30&z=12&x=2067&y=1511';
const db = (allowed = true) => ({ prepare: vi.fn(() => ({ bind: vi.fn(() => ({ first: vi.fn(async () => allowed ? { requests: 1 } : null) })) })) });
const context = (query = valid, database = db()) => ({ request: request(query), env: { SENTINEL_INSTANCE_ID: id, LANDMARKS_DB: database }, waitUntil: vi.fn() });
afterEach(() => vi.unstubAllGlobals());

describe('Sentinel tiles', () => {
  it('validates inputs and never permits arbitrary upstream URLs', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    for (const query of ['date=2025-02-30&z=12&x=0&y=0', 'date=2025-03-30&z=6&x=0&y=0', 'date=2025-03-30&z=17&x=0&y=0', 'date=2025-03-30&z=8&x=256&y=0', valid + '&url=https://example.org', valid + '&v=3', valid + '&v=2&v=2']) {
      expect((await onRequestGet(context(query))).status).toBe(400);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('accepts the current imagery version and isolates its cache from older tiles', async () => {
    const cache = { match: vi.fn(async () => undefined), put: vi.fn(async () => {}) };
    vi.stubGlobal('caches', { default: cache });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png, { headers: { 'content-type':'image/png' } })));
    const res = await onRequestGet(context(valid + '&v=2'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(new URL(cache.match.mock.calls[0][0].url).searchParams.get('v')).toBe('2');
  });
  it('serves R2 hits with immutable caching without touching quota or upstream, and stores misses in R2', async () => {
    const bucket = {
      get: vi.fn(async () => ({ body: png })),
      put: vi.fn(async () => {}),
    };
    const database = db(true);
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    const hitCtx = { request: request(valid + '&v=2'), env: { SENTINEL_INSTANCE_ID: id, LANDMARKS_DB: database, SENTINEL_TILES_BUCKET: bucket }, waitUntil: vi.fn() };
    const hit = await onRequestGet(hitCtx);
    expect(hit.status).toBe(200);
    expect(hit.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(Buffer.from(await hit.arrayBuffer())).toEqual(Buffer.from(png));
    expect(bucket.get).toHaveBeenCalledWith('v2/2025-03-30/12/2067/1511.png');
    expect(database.prepare).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();

    bucket.get.mockResolvedValueOnce(null);
    fetcher.mockResolvedValueOnce(new Response(png, { headers: { 'content-type': 'image/png' } }));
    const missCtx = { request: request(valid + '&v=2'), env: { SENTINEL_INSTANCE_ID: id, LANDMARKS_DB: database, SENTINEL_TILES_BUCKET: bucket }, waitUntil: vi.fn() };
    const miss = await onRequestGet(missCtx);
    expect(miss.status).toBe(200);
    expect(bucket.put).toHaveBeenCalledWith('v2/2025-03-30/12/2067/1511.png', expect.any(Uint8Array), expect.objectContaining({
      httpMetadata: expect.objectContaining({ contentType: 'image/png', cacheControl: 'public, max-age=31536000, immutable' }),
    }));
  });
  it('protects the quota and keeps upstream credentials out of responses', async () => {
    const fetcher = vi.fn(async () => new Response(png, { headers: { 'content-type':'image/png' } })); vi.stubGlobal('fetch', fetcher);
    const result = await onRequestGet(context());
    expect(result.status).toBe(200);
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get('TIME')).toBe('2025-03-30/2025-03-30');
    expect(Buffer.from(await result.arrayBuffer())).toEqual(Buffer.from(png));
    expect((await onRequestGet(context(valid, db(false)))).status).toBe(429);
  });
  it('fails closed on missing quota binding and invalid upstream content', async () => {
    const missing = context(); delete missing.env.LANDMARKS_DB;
    expect((await onRequestGet(missing)).status).toBe(503);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('upstream details', { headers: { 'content-type':'image/png' } })));
    const result = await onRequestGet(context());
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain('upstream details');
  });
  it('rejects an oversized upstream image and malformed PNG data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(1024 * 1024 + 1), { headers: { 'content-type':'image/png' } })));
    expect((await onRequestGet(context())).status).toBe(502);
  });
  it('enforces both quota counters with real SQLite statements without polluting daily when monthly is exhausted', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec('CREATE TABLE sentinel_quota (period TEXT PRIMARY KEY NOT NULL, requests INTEGER NOT NULL CHECK(requests >= 0))');
    const actualDb = { prepare: sql => ({ bind: (...args) => ({ first: async () => sqlite.prepare(sql).get(...args) }) }) };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png, { headers: { 'content-type':'image/png' } })));
    expect((await onRequestGet(context(valid, actualDb))).status).toBe(200);
    const now = new Date().toISOString().slice(0,10);
    expect(sqlite.prepare('SELECT requests FROM sentinel_quota WHERE period=?').get(`day:${now}`).requests).toBe(1);
    sqlite.prepare('UPDATE sentinel_quota SET requests=35000 WHERE period=?').run(`month:${now.slice(0,7)}`);
    expect((await onRequestGet(context(valid, actualDb))).status).toBe(429);
    expect(sqlite.prepare('SELECT requests FROM sentinel_quota WHERE period=?').get(`day:${now}`).requests).toBe(1);
    sqlite.close();
  });
});
