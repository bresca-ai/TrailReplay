-- Mobile app beta signups (iOS TestFlight + Android Google Play closed testing)
-- and Website v2 comparison feedback.
-- Kept in trailreplay-leads so every beta signup and v2 feedback submission has
-- full lifecycle visibility (platform, watch brand, Apple TestFlight status,
-- v2 preference, detailed feedback, attribution, and error trace).

CREATE TABLE IF NOT EXISTS mobile_beta_signups (
  email TEXT PRIMARY KEY,
  platform TEXT NOT NULL,                  -- ios | android | both
  watch_brand TEXT,                        -- garmin | suunto | apple_watch | coros | other | none
  locale TEXT,
  country TEXT,
  status TEXT NOT NULL DEFAULT 'waitlisted', -- invited | waitlisted | failed
  ios_invite_status TEXT,                  -- invited | already_invited | waitlisted | not_configured | failed
  ios_tester_id TEXT,
  ios_invited_at TEXT,
  android_status TEXT,                     -- waitlisted | invited
  source TEXT,
  medium TEXT,
  campaign TEXT,
  referrer_host TEXT,
  landing_page TEXT,
  client_ip TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mobile_beta_status_created
  ON mobile_beta_signups(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mobile_beta_platform_status
  ON mobile_beta_signups(platform, status);

CREATE INDEX IF NOT EXISTS idx_mobile_beta_client_ip_created
  ON mobile_beta_signups(client_ip, created_at);

CREATE TABLE IF NOT EXISTS beta_feedback (
  id TEXT PRIMARY KEY,
  email TEXT,
  v2_preference TEXT,                      -- much_more | more | same | less
  feedback TEXT NOT NULL DEFAULT '',
  source_tab TEXT NOT NULL DEFAULT 'v2_feedback', -- v2_feedback | mobile_beta
  locale TEXT,
  country TEXT,
  source TEXT,
  campaign TEXT,
  client_ip TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_beta_feedback_created
  ON beta_feedback(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_beta_feedback_preference
  ON beta_feedback(v2_preference);

CREATE INDEX IF NOT EXISTS idx_beta_feedback_client_ip_created
  ON beta_feedback(client_ip, created_at);
