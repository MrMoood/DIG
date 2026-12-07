-- DIG web app schema (product definition v0.2, section 4.4)
-- DIG moved from a WhatsApp bot to an iPhone web app (PWA) plus an iOS
-- Shortcut ("Send to DIG") that posts captures to the Worker.
-- Timestamps are ISO-8601 UTC text. Booleans are 0/1 integers.
-- The WhatsApp-era tables were empty when this migration was written.

PRAGMA defer_foreign_keys = on;

-- Drop WhatsApp-era tables (their indexes go with them).
DROP INDEX IF EXISTS idx_songs_user_list_status;
DROP INDEX IF EXISTS idx_songs_user_norm_key;
DROP TABLE IF EXISTS web_tokens;
DROP TABLE IF EXISTS processed_messages;
DROP TABLE IF EXISTS pending_confirmations;
DROP TABLE IF EXISTS songs;
DROP TABLE IF EXISTS invite_codes;
DROP TABLE IF EXISTS allowlist;
DROP TABLE IF EXISTS lists;
DROP TABLE IF EXISTS users;

-- One row per DJ. Auth is a personal API key; only its hash is stored.
CREATE TABLE users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT,
  api_key_hash    TEXT NOT NULL UNIQUE,
  active_crate_id INTEGER REFERENCES crates(id),
  is_admin        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Phase 2: invite codes for onboarding the DJ group.
CREATE TABLE invite_codes (
  code       TEXT PRIMARY KEY,
  created_by INTEGER REFERENCES users(id),
  used_by    INTEGER REFERENCES users(id),
  expires_at TEXT NOT NULL
);

-- Crates are the user's named song lists.
CREATE TABLE crates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (user_id, name)
);

-- Raw input as received from the Shortcut or the app, before identification.
CREATE TABLE captures (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  raw_text    TEXT,
  raw_url     TEXT,
  source_type TEXT,  -- text | link | photo | shazam, when known
  status      TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'failed')),
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Identified songs. needs_review flags items the app asks about on screen.
CREATE TABLE songs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  crate_id      INTEGER REFERENCES crates(id),
  title         TEXT NOT NULL,
  artist        TEXT,
  version       TEXT,
  norm_key      TEXT NOT NULL,  -- normalized title|artist|version for duplicates
  source_type   TEXT CHECK (source_type IN ('text', 'link', 'photo', 'shazam')),
  source_url    TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'downloaded')),
  needs_review  INTEGER NOT NULL DEFAULT 0,
  review_reason TEXT CHECK (review_reason IN ('low_confidence', 'multiple', 'duplicate', 'no_match')),
  confidence    REAL,           -- 0..1 from identification
  capture_id    INTEGER REFERENCES captures(id),
  added_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  downloaded_at TEXT
);

CREATE INDEX idx_songs_user_crate_status ON songs (user_id, crate_id, status);
CREATE INDEX idx_songs_user_norm_key     ON songs (user_id, norm_key);
CREATE INDEX idx_songs_user_needs_review ON songs (user_id, needs_review);
CREATE INDEX idx_captures_user_created   ON captures (user_id, created_at);
