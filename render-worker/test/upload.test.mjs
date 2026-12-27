import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadJobVideo } from '../upload.mjs';

const apiBaseUrl = 'https://worker.invalid';
const jobId = 'synthetic';
const updateUrl = apiBaseUrl + '/api/render-jobs/' + jobId;
const small = Buffer.from('local fixture');
const large = Buffer.alloc(51 * 1024 * 1024);
const job = { apiBaseUrl, jobId, updateUrl, secret: 'offline', mp4Buffer: large };
const completed = { ok: true, status: 'completed' };
const published = { id: jobId, status: 'completed', downloadUrl: updateUrl + '?file=output' };

for (const uploadId of ['legacy:/+&', 'tr1:00000000-0000-0000-0000-000000000001:opaque/+&']) {
  test('recovers a lost second part using the original session and latest tag ' + uploadId.split(':')[0], async () => {
    const sequence = [];
    let prior;
    await uploadJobVideo(job, async (url, opts) => {
      const params = new URL(url).searchParams;
      const stage = params.get('upload');
      const n = Number(params.get('partNumber'));
      sequence.push(n || stage);
      if (stage === 'start') return Response.json({ uploadId });
      assert.equal(params.get('uploadId'), uploadId);
      if (stage === 'part') {
        if (n === 2) {
          if (!prior) {
            prior = opts.body;
            throw new TypeError('acknowledgement lost');
          }
          assert.equal(opts.body, prior);
        }
        return Response.json({ partNumber: n, etag: 'etag' + sequence.length });
      }
      assert.equal(stage, 'complete');
      assert.deepEqual(JSON.parse(opts.body), {
        outputBytes: large.length,
        parts: [2, 4, 5].map((i, index) => ({ partNumber: index + 1, etag: 'etag' + i })),
      });
      return Response.json(completed);
    });
    assert.deepEqual(sequence, ['start', 1, 2, 2, 3, 'complete']);
  });
}

test('a completed start or part ends the transfer without another part or finalization', async () => {
  for (const stage of ['start', 'part']) {
    const calls = [];
    await uploadJobVideo(job, async url => {
      const op = new URL(url).searchParams.get('upload');
      calls.push(op);
      return Response.json(op === stage ? completed : { uploadId: 'old' });
    });
    assert.deepEqual(calls, stage === 'start' ? ['start'] : ['start', 'part']);
  }
});

test('one retry at most, none on explicit rejection, abort or invalid start', async () => {
  for (const [fail, expected] of [
    [() => { throw new TypeError('offline'); }, 2],
    [() => { throw new DOMException('cancelled', 'AbortError'); }, 1],
    ...[403, 409, 429].map(status => [() => new Response(null, { status }), 1]),
  ]) {
    let count = 0;
    await assert.rejects(uploadJobVideo(job, async url => {
      if (url.endsWith('upload=start')) return Response.json({ uploadId: 'session' });
      count++;
      return fail();
    }));
    assert.equal(count, expected);
  }
  for (const start of [() => Response.json({}), () => { throw new TypeError('offline'); }]) {
    let calls = 0;
    await assert.rejects(uploadJobVideo(job, async () => { calls++; return start(); }));
    assert.equal(calls, 1);
  }
});

test('invalid part receipts cannot be used to finalize', async () => {
  for (const receipt of [{ partNumber: 1 }, { partNumber: 1, etag: '' }, { partNumber: 2, etag: 'other' }]) {
    const calls = [];
    await assert.rejects(uploadJobVideo(job, async url => {
      const stage = new URL(url).searchParams.get('upload');
      calls.push(stage);
      return Response.json(stage === 'start' ? { uploadId: 'session' } : receipt);
    }));
    assert.deepEqual(calls, ['start', 'part']);
  }
});

test('after a lost final response only a matching publication confirms success', async () => {
  for (const status of [published, { ...published, id: 'other' }, { ...published, status: 'rendering' },
    { ...published, downloadUrl: null }, { ...published, downloadUrl: 'https://elsewhere.invalid/file' }, null]) {
    const calls = [];
    const result = uploadJobVideo({ ...job, mp4Buffer: small }, async (url, opts) => {
      calls.push(opts.method);
      assert.equal(url, updateUrl);
      if (opts.method === 'POST') throw new TypeError('lost final acknowledgement');
      assert.equal(opts.redirect, 'error');
      assert.equal(new Headers(opts.headers).has('Authorization'), false);
      if (!status) throw new TypeError('unreachable');
      return Response.json(status);
    });
    assert.equal(await result, status === published ? 'completed' : 'unconfirmed');
    assert.deepEqual(calls, ['POST', 'GET']);
  }
});

test('never probes an unexpected status target or a rejected upload', async () => {
  for (const target of [updateUrl, updateUrl + '?file=input', apiBaseUrl + '/other', 'https://another.invalid/api/render-jobs/synthetic']) {
    let calls = 0;
    const result = uploadJobVideo({ ...job, updateUrl: target, mp4Buffer: small }, async () => {
      calls++;
      if (target === updateUrl) return new Response(null, { status: 409 });
      throw new TypeError('offline');
    });
    if (target === updateUrl) await assert.rejects(result, /409/);
    else assert.equal(await result, 'unconfirmed');
    assert.equal(calls, 1);
  }
});

test('a gateway timeout can precede the final database write', async () => {
  for (const status of [408, 502, 504]) {
    const calls = [];
    const outcome = await uploadJobVideo({ ...job, mp4Buffer: small }, async (url, opts) => {
      calls.push(opts.method);
      if (opts.method === 'POST') return new Response(null, { status });
      return Response.json({ id: jobId, status: 'rendering', downloadUrl: null });
    });
    assert.equal(outcome, 'unconfirmed');
    assert.deepEqual(calls, ['POST', 'GET']);
  }
});

test('a multipart commit with a lost response stays unconfirmed while the receiver is publishing', async () => {
  const calls = [];
  const outcome = await uploadJobVideo(job, async (url, opts) => {
    const params = new URL(url).searchParams;
    const op = params.get('upload');
    calls.push(op ?? opts.method);
    if (op === 'start') return Response.json({ uploadId: 'legacy' });
    if (op === 'part') {
      const partNumber = Number(params.get('partNumber'));
      return Response.json({ partNumber, etag: 'part' + partNumber });
    }
    if (op === 'complete') throw new TypeError('response lost');
    return Response.json({ id: jobId, status: 'rendering', downloadUrl: null });
  });
  assert.equal(outcome, 'unconfirmed');
  assert.deepEqual(calls, ['start', 'part', 'part', 'part', 'complete', 'GET']);
});
