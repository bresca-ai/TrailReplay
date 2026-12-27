-- Mobile app beta signups (iOS TestFlight + Android closed testing).
-- Kept as its own table in trailreplay-leads so every beta signup has full
-- lifecycle visibility (platform, watch brand, Apple TestFlight invite status,
-- tester ID, attribution, and error trace) without overloading the general leads table.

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
