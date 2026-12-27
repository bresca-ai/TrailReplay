-- Render worker schema on top of an exact 0004 baseline. Additive only.
-- Kept outside migrations-leads because the live database may already have
-- some of these columns, and SQLite has no ADD COLUMN IF NOT EXISTS. For a
-- live database, generate the missing statements instead of running this file:
--   node scripts/check-render-schema.mjs --plan live-schema.json
-- Unknown historical measurements stay NULL. Count downloads from adoption.
ALTER TABLE render_jobs ADD COLUMN archive_bytes INTEGER;
ALTER TABLE render_jobs ADD COLUMN output_bytes INTEGER;
ALTER TABLE render_jobs ADD COLUMN aspect_ratio TEXT;
ALTER TABLE render_jobs ADD COLUMN quality TEXT;
ALTER TABLE render_jobs ADD COLUMN fps INTEGER;
ALTER TABLE render_jobs ADD COLUMN video_duration_ms INTEGER;
ALTER TABLE render_jobs ADD COLUMN queue_wait_ms INTEGER;
ALTER TABLE render_jobs ADD COLUMN render_duration_ms INTEGER;
ALTER TABLE render_jobs ADD COLUMN total_duration_ms INTEGER;
ALTER TABLE render_jobs ADD COLUMN download_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE render_jobs ADD COLUMN last_downloaded_at TEXT;
ALTER TABLE render_jobs ADD COLUMN completed_at TEXT;
ALTER TABLE render_jobs ADD COLUMN failed_at TEXT;

-- A remaining balance cannot reconstruct the original number of uses.
ALTER TABLE render_codes ADD COLUMN initial_uses INTEGER;
ALTER TABLE render_codes ADD COLUMN amount TEXT;
ALTER TABLE render_codes ADD COLUMN currency TEXT;

-- Events can precede a job or refer to a job which has since expired.
CREATE TABLE render_analytics_events (
  id INTEGER PRIMARY KEY,
  event_name TEXT NOT NULL,
  client TEXT,
  locale TEXT,
  job_id TEXT,
  email TEXT,
  meta_json TEXT,
  created_at TEXT NOT NULL
);

-- One row per MP4 upload, written before its bytes. See src/uploads.ts.
CREATE TABLE render_upload_attempts (
  output_key TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  upload_id TEXT,
  state TEXT NOT NULL DEFAULT 'open', -- open | discarded
  sweep_after TEXT NOT NULL,
  cleaned_at TEXT, -- first time its storage was confirmed gone
  created_at TEXT NOT NULL
);
CREATE INDEX idx_render_upload_attempts_sweep ON render_upload_attempts (sweep_after);
