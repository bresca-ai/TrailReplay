/**
 * Schema preflight for the render worker. Reads files only, no D1 credentials.
 *
 *   (no arguments)      migrations-leads alone, for a fresh installation
 *   --proposal          the same plus render-worker/schema/proposed-0005.sql
 *   --live <file>       fail unless a live schema has everything the worker uses
 *   --plan <file>       print the additive SQL which that live schema is missing
 *
 * <file> is the JSON output of render-worker/schema/live-schema.sql run through
 * `wrangler d1 execute --json`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const TABLES = ['render_jobs', 'render_codes', 'render_analytics_events', 'render_upload_attempts'];
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

function build(withProposal) {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations-leads/', import.meta.url)).filter(f => f.endsWith('.sql')).sort()) {
    db.exec(read('../migrations-leads/' + name));
  }
  if (withProposal) db.exec(read('../render-worker/schema/proposed-0005.sql'));
  return db;
}

const INDEX = 'idx_render_upload_attempts_sweep';

const columnsOf = (db, table) => db.prepare('SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(?)').all(table);

/** Compare a schema with the target. Statements add, problems need a person. */
function compare(target, live) {
  const statements = [], problems = [];
  for (const table of TABLES) {
    const have = new Map(live(table).map(column => [column.name, column]));
    const want = columnsOf(target, table);
    if (have.size === 0) {
      if (table === 'render_jobs' || table === 'render_codes') {
        problems.push(`${table} does not exist, apply migrations-leads first`);
        continue;
      }
      for (const { sql } of target.prepare('SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND sql IS NOT NULL ORDER BY type DESC').all(table)) {
        statements.push(sql + ';');
      }
      continue;
    }
    for (const column of want) {
      const existing = have.get(column.name);
      if (existing) {
        if (existing.type.toUpperCase() !== column.type) {
          problems.push(`${table}.${column.name} is ${existing.type || 'untyped'}, expected ${column.type}`);
        }
        if (table === 'render_upload_attempts'
          && (Boolean(existing.pk) !== Boolean(column.pk) || existing.dflt_value !== column.dflt_value)) {
          problems.push(`${table}.${column.name} has another key or default than the worker relies on`);
        }
      } else if (column.pk || (column.notnull && column.dflt_value === null)) {
        // An auto-assigned id which the worker never reads or writes.
        if (table !== 'render_analytics_events' || column.name !== 'id') {
          problems.push(`${table}.${column.name} is missing and cannot be added to existing rows`);
        }
      } else {
        statements.push(`ALTER TABLE ${table} ADD COLUMN ${column.name} ${column.type}`
          + (column.notnull ? ' NOT NULL' : '')
          + (column.dflt_value === null ? '' : ` DEFAULT ${column.dflt_value}`) + ';');
      }
    }
    if (table === 'render_upload_attempts' && !live('indexes').some(index => index.name === INDEX)) {
      statements.push(target.prepare('SELECT sql FROM sqlite_schema WHERE name = ?').get(INDEX).sql + ';');
    }
    const known = new Map(want.map(column => [column.name, column]));
    for (const column of have.values()) {
      if (column.notnull && column.dflt_value === null && !column.pk && !known.get(column.name)?.notnull) {
        problems.push(`${table}.${column.name} is NOT NULL without a default, inserts that omit it will fail`);
      }
    }
  }
  return { statements, problems };
}

function liveSchema(file) {
  const rows = [JSON.parse(readFileSync(file, 'utf8'))].flat().flatMap(result => result.results ?? []);
  if (!rows.length || rows.some(row => ![...TABLES, 'indexes'].includes(row.table_name) || typeof row.name !== 'string' || typeof row.type !== 'string')) {
    throw new Error('Not the output of render-worker/schema/live-schema.sql');
  }
  return table => rows.filter(row => row.table_name === table);
}

const [mode, file, ...rest] = process.argv.slice(2);
const wantsFile = mode === '--live' || mode === '--plan';
if (rest.length || Boolean(file) !== wantsFile || !(mode === undefined || mode === '--proposal' || wantsFile)) {
  console.error('Usage: node scripts/check-render-schema.mjs [--proposal | --live <file> | --plan <file>]');
  process.exit(2);
}
const checked = wantsFile ? null : build(mode === '--proposal');
const { statements, problems } = compare(build(true), wantsFile ? liveSchema(file) : table => (table === 'indexes'
    ? checked.prepare("SELECT name FROM sqlite_schema WHERE type = 'index'").all()
    : columnsOf(checked, table)));
for (const problem of problems) console.error('Needs review: ' + problem);
if (mode === '--plan') {
  if (problems.length) process.exitCode = 1;
  else console.log(statements.length ? statements.join('\n') : '-- Nothing to add.');
} else if (statements.length || problems.length) {
  console.error(`The schema is missing:\n${statements.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log('The schema has everything the render worker uses.');
}
