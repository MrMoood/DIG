-- DIG initial schema (product definition, section 4.4)
-- Timestamps are ISO-8601 UTC text. Booleans are 0/1 integers.

CREATE TABLE users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_number      TEXT NOT NULL UNIQUE,
  name           TEXT,
  active_list_id INTEGER REFERENCES lists(id),
  is_admin       INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE allowlist (
  wa_number  TEXT PRIMARY KEY,
  invited_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE invite_codes (
  code       TEXT PRIMARY KEY,
  created_by INTEGER REFERENCES users(id),
  used_by    INTEGER REFERENCES users(id),
  expires_at TEXT NOT NULL
);

CREATE TABLE lists (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (user_id, name)
);

CREATE TABLE songs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  list_id       INTEGER REFERENCES lists(id),
  title         TEXT NOT NULL,
  artist        TEXT,
  version       TEXT,
  norm_key      TEXT NOT NULL,  -- normalized title|artist|version for duplicates
  source_type   TEXT NOT NULL CHECK (source_type IN ('text', 'link', 'photo', 'shazam')),
  source_url    TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'downloaded')),
  added_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  downloaded_at TEXT
);

CREATE TABLE pending_confirmations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  payload_json TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);

CREATE TABLE processed_messages (
  wa_message_id TEXT PRIMARY KEY,
  processed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE web_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_at    TEXT
);

CREATE INDEX idx_songs_user_list_status ON songs (user_id, list_id, status);
CREATE INDEX idx_songs_user_norm_key    ON songs (user_id, norm_key);
