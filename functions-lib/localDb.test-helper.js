import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

/** Run the real SQL against a private in-memory database. No D1 bindings. */
export function localDb() {
  const db = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations-leads/', import.meta.url);
  for (const file of readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  const d1 = {
    prepare(sql) {
      const statement = db.prepare(sql);
      const bind = (...args) => ({
        first: async () => statement.get(...args) ?? null,
        all: async () => ({ results: statement.all(...args) }),
        run: async () => ({ meta: statement.run(...args) }),
      });
      return { ...bind(), bind };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = await Promise.all(statements.map(statement => statement.run()));
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, d1 };
}
