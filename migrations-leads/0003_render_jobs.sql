-- Server-side video render job queue (shared by Web and Expo clients).
CREATE TABLE IF NOT EXISTS render_jobs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'queued', -- queued | rendering | completed | failed
  progress INTEGER NOT NULL DEFAULT 0,   -- 0..100
  client TEXT NOT NULL DEFAULT 'web',    -- web | expo
  email TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  input_key TEXT NOT NULL,
  output_key TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_render_jobs_status_created
  ON render_jobs (status, created_at);
