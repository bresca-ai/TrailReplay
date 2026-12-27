/** Offline preflight for a fresh render worker installation. No D1 credentials. */
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const required = {
  render_jobs: [
    'id', 'status', 'progress', 'client', 'email', 'locale', 'code_used', 'error', 'attempts',
    'archive_bytes', 'output_bytes', 'aspect_ratio', 'quality', 'fps', 'video_duration_ms',
    'queue_wait_ms', 'render_duration_ms', 'total_duration_ms', 'download_count', 'last_downloaded_at',
    'claimed_at', 'completed_at', 'failed_at', 'trace_json', 'created_at', 'updated_at', 'input_key', 'output_key',
  ],
  render_codes: ['code', 'email', 'source', 'uses_remaining', 'initial_uses', 'amount', 'currency', 'kofi_tx_id', 'created_at', 'updated_at'],
  render_analytics_events: ['event_name', 'client', 'locale', 'job_id', 'email', 'meta_json', 'created_at'],
};

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--proposal')) {
  console.error('Usage: node scripts/check-render-schema.mjs [--proposal]');
  process.exit(2);
}
const proposal = args[0] === '--proposal';
const db = new DatabaseSync(':memory:');
const migrations = new URL('../migrations-leads/', import.meta.url);
for (const name of readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
  db.exec(readFileSync(new URL(name, migrations), 'utf8'));
}
if (proposal) {
  console.log('Offline proposal only. The deployment gate uses the default command without this flag.');
  db.exec(readFileSync(new URL('../render-worker/schema/proposed-0005.sql', import.meta.url), 'utf8'));
}
for (const [table, columns] of Object.entries(required)) {
  const present = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));
  const missing = columns.filter(column => !present.has(column));
  if (missing.length === 0) continue;
  console.error(present.size ? `${table} missing ${missing.length} columns: ${missing.join(', ')}` : `Missing table ${table}`);
  process.exitCode = 1;
}
db.close();
if (!process.exitCode) console.log(proposal
  ? 'The proposed schema contains the required render columns. Deployment remains blocked.'
  : 'The fresh schema contains the required render columns.');
