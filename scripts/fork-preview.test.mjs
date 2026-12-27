// Run the trusted cleanup step with an in-memory GitHub event and no live transport.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';

const workflow = readFileSync(new URL('../.github/workflows/approved-fork-preview.yml', import.meta.url), 'utf8');
const source = workflow.match(/node <<'NODE'\n([\s\S]+?)\n +NODE\n/)[1];
const cleanup = new Script(source);
const path = '.github/workflows/request-approved-fork-preview.yml';
const base = { id: 1, full_name: 'example/site' };
const fork = { id: 2, full_name: 'contributor/site', fork: true };
const sha = 'a'.repeat(40);
const ref = 'heads/cloudflare-preview/pr-37';
const read = 'GET git/ref/' + ref;
const pull = 'GET pulls/37';
const remove = 'DELETE git/refs/' + ref;

async function replay(edit, responses) {
  const run = {
    path: path + '@main', status: 'completed', created_at: '2026-01-02T00:00:01Z',
    repository: base, head_repository: fork, head_branch: 'demo', head_sha: sha,
    pull_requests: [], display_title: 'Fork preview PR 37',
  };
  const pr = {
    number: 37, state: 'closed', closed_at: '2026-01-02T00:00:00Z',
    base: { repo: base }, head: { repo: fork, ref: 'demo', sha },
  };
  edit(run, pr);
  const event = JSON.stringify({ workflow: { path }, repository: base, workflow_run: run });
  const calls = [];
  const requests = [];
  const process = { env: { GITHUB_REPOSITORY: base.full_name, GH_TOKEN: 'fixture' }, exitCode: 0 };
  const prefix = 'https://api.github.com/repos/example/site/';
  await cleanup.runInNewContext({
    require(name) {
      assert.equal(name, 'node:fs');
      return { readFileSync: () => event };
    },
    process, console: { log() {}, error() {} }, AbortSignal: { timeout() {} },
    async fetch(url, options) {
      requests.push({ url, options });
      const route = options.method + ' ' + url.slice(prefix.length);
      const status = responses[calls.length];
      calls.push(route);
      if (route === pull) return { status, json: async () => pr };
      return { status, json: async () => ({ ref: 'refs/' + ref, object: { type: 'commit' } }) };
    },
  }, { timeout: 1000 });
  for (const { url, options } of requests) {
    assert.ok(url.startsWith(prefix));
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, url === prefix + 'pulls/37' ? undefined : 'Bearer fixture');
  }
  return [process.exitCode, calls];
}

test('delete only the exact mirror after a live closed fork check', async () => {
  assert.deepEqual(await replay(() => {}, [200, 200, 204]), [0, [read, pull, remove]]);
  assert.deepEqual(await replay(() => {}, [404]), [0, [read]]);
});

test('reject untrusted hints and stale head metadata, preserve reopened mirrors', async () => {
  assert.deepEqual(await replay(run => { run.display_title += '/other'; }, []), [1, []]);
  assert.deepEqual(await replay((_, pr) => { pr.head.repo = base; }, [200, 200]), [1, [read, pull]]);
  assert.deepEqual(await replay((_, pr) => { pr.head.sha = 'b'.repeat(40); }, [200, 200]), [1, [read, pull]]);
  assert.deepEqual(await replay((_, pr) => { pr.closed_at = '2026-03-01T00:00:00Z'; }, [200, 200]), [1, [read, pull]]);
  assert.deepEqual(await replay((_, pr) => { pr.state = 'open'; }, [200, 200]), [0, [read, pull]]);
});

test('concurrent deletion requires a confirmed absence, API failures stay visible', async () => {
  assert.deepEqual(await replay(() => {}, [403]), [1, [read]]);
  assert.deepEqual(await replay(() => {}, [200, 200, 422, 503]), [1, [read, pull, remove, read]]);
  assert.deepEqual(await replay(() => {}, [200, 200, 422, 404]), [0, [read, pull, remove, read]]);
});
