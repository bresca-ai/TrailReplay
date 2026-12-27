import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const draft = readFileSync(new URL('../schema/proposed-0005.sql', import.meta.url), 'utf8');

function baseline(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const name of ['0001_leads', '0002_lead_attribution', '0003_render_jobs', '0004_render_codes_and_traces']) {
    db.exec(readFileSync(new URL(`../../migrations-leads/${name}.sql`, import.meta.url), 'utf8'));
  }
  db.exec(`
    INSERT INTO leads (email, created_at, export_count) VALUES ('old@example.invalid', '2026', 3);
    INSERT INTO render_codes (code, uses_remaining, source, created_at, updated_at)
      VALUES ('fixture', 2, 'manual', '2026', '2026');
    INSERT INTO render_jobs (id, status, email, input_key, code_used, created_at, updated_at)
      VALUES ('old', 'queued', 'old@example.invalid', 'input', 'fixture', '2026', '2026');
  `);
  return db;
}

test('preserves queued jobs and unknown history while supporting older writers', t => {
  const db = baseline(t);
  const claim = "UPDATE render_jobs SET status='rendering', queue_wait_ms=10 WHERE id='old' AND status='queued'";
  assert.throws(() => db.prepare(claim), /queue_wait_ms/);
  db.exec(draft);
  assert.equal(db.prepare('SELECT export_count FROM leads').get().export_count, 3);
  assert.deepEqual({ ...db.prepare('SELECT uses_remaining, initial_uses, amount, currency FROM render_codes').get() },
    { uses_remaining: 2, initial_uses: null, amount: null, currency: null });
  assert.deepEqual({ ...db.prepare('SELECT code_used, trace_json, output_bytes, completed_at, download_count FROM render_jobs').get() },
    { code_used: 'fixture', trace_json: '[]', output_bytes: null, completed_at: null, download_count: 0 });
  assert.equal(db.prepare(claim).run().changes, 1);
  assert.equal(db.prepare(claim).run().changes, 0);
  db.exec(`
    INSERT INTO render_jobs (id, email, input_key, created_at, updated_at)
      VALUES ('new', 'new@example.invalid', 'input2', '2026', '2026');
    INSERT INTO render_codes (code, created_at, updated_at) VALUES ('new', '2026', '2026');
    INSERT INTO render_analytics_events (event_name, client, created_at) VALUES ('opened', 'web', '2026');
  `);
  assert.equal(db.prepare("SELECT download_count FROM render_jobs WHERE id='new'").get().download_count, 0);
  assert.equal(db.prepare("SELECT initial_uses FROM render_codes WHERE code='new'").get().initial_uses, null);
  assert.equal(db.prepare('SELECT job_id FROM render_analytics_events').get().job_id, null);
  assert.throws(() => db.exec(draft), /duplicate column/);
});

test('a late conflict rolls back the entire offline trial inside a SQLite transaction', t => {
  const db = baseline(t);
  db.exec('ALTER TABLE render_codes ADD COLUMN currency TEXT');
  const schema = db.prepare('SELECT name, sql FROM sqlite_schema ORDER BY name');
  const before = schema.all();
  db.exec('BEGIN');
  try {
    assert.throws(() => db.exec(draft), /duplicate column name: currency/);
  } finally {
    db.exec('ROLLBACK');
  }
  assert.deepEqual(schema.all(), before);
  assert.equal(db.prepare('SELECT uses_remaining FROM render_codes').get().uses_remaining, 2);
});

const script = fileURLToPath(new URL('../../scripts/check-render-schema.mjs', import.meta.url));
const liveQuery = readFileSync(new URL('../schema/live-schema.sql', import.meta.url), 'utf8');
function check(t, db, mode) {
  const directory = mkdtempSync(join(tmpdir(), 'render-schema-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const file = join(directory, 'live.json');
  writeFileSync(file, JSON.stringify([{ results: db.prepare(liveQuery).all(), success: true }]));
  return spawnSync(process.execPath, [script, mode, file], { encoding: 'utf8' });
}

const partial = {
  'nothing beyond 0004': '',
  'some columns': 'ALTER TABLE render_codes ADD COLUMN currency TEXT; ALTER TABLE render_jobs ADD COLUMN output_bytes INTEGER;',
  'every older column and the events table': draft.slice(0, draft.indexOf('CREATE TABLE render_upload_attempts')),
  'an events table without locale': 'CREATE TABLE render_analytics_events (id INTEGER PRIMARY KEY, event_name TEXT NOT NULL, client TEXT, job_id TEXT, email TEXT, meta_json TEXT, created_at TEXT NOT NULL);',
  'everything but the index': draft.slice(0, draft.indexOf('CREATE INDEX')),
  everything: draft,
};
for (const [name, sql] of Object.entries(partial)) {
  test('plans only what is missing from a database with ' + name, t => {
    const db = baseline(t);
    db.exec(sql);
    assert.equal(check(t, db, '--live').status, name === 'everything' ? 0 : 1);
    const plan = check(t, db, '--plan');
    assert.equal(plan.status, 0, plan.stderr);
    assert.doesNotMatch(plan.stdout, /\b(DROP|DELETE|UPDATE|INSERT|RENAME)\b/i);
    db.exec(plan.stdout);
    assert.equal(check(t, db, '--live').status, 0);
    assert.match(check(t, db, '--plan').stdout, /Nothing to add/);
    assert.equal(db.prepare('SELECT uses_remaining FROM render_codes').get().uses_remaining, 2);
    assert.equal(db.prepare('SELECT status FROM render_jobs').get().status, 'queued');
  });
}

test('stops for a person when a live column conflicts', t => {
  const db = baseline(t);
  db.exec("ALTER TABLE render_jobs ADD COLUMN fps TEXT; CREATE TABLE render_analytics_events (event_name TEXT, tenant TEXT NOT NULL);");
  db.exec("CREATE TABLE render_upload_attempts (output_key TEXT, job_id TEXT NOT NULL, upload_id TEXT, state TEXT NOT NULL, sweep_after TEXT NOT NULL, cleaned_at TEXT, created_at TEXT NOT NULL)");
  const plan = check(t, db, '--plan');
  assert.equal(plan.status, 1);
  assert.match(plan.stderr, /render_upload_attempts\.output_key has another key/);
  assert.match(plan.stderr, /render_upload_attempts\.state has another key or default/);
  assert.equal(plan.stdout, '');
  assert.match(plan.stderr, /render_jobs\.fps is TEXT, expected INTEGER/);
  assert.match(plan.stderr, /tenant is NOT NULL without a default/);
});
