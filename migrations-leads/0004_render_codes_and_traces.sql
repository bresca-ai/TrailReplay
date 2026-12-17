-- Single-use / multi-use render access codes (Ko-fi webhook + manual admin issue)
-- and structured stage tracing on render_jobs.
CREATE TABLE IF NOT EXISTS render_codes (
  code TEXT PRIMARY KEY,
  email TEXT,
  source TEXT NOT NULL DEFAULT 'kofi', -- kofi | manual
  uses_remaining INTEGER NOT NULL DEFAULT 1,
  kofi_tx_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_render_codes_email
  ON render_codes (email);

ALTER TABLE render_jobs ADD COLUMN code_used TEXT;
ALTER TABLE render_jobs ADD COLUMN trace_json TEXT NOT NULL DEFAULT '[]';
