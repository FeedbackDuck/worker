-- Feedback Duck v5.0.0 initial D1 schema.
-- Covers settings, apps, encrypted connections, app channels, reports + FTS5, notes, and delivery outbox.

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  origins_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('github', 'linear', 'jira', 'gitlab', 'webhook')),
  name TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  secret_enc TEXT,
  secret_hint TEXT,
  is_env_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_channels (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  target_json TEXT NOT NULL,
  filter_types_json TEXT NOT NULL DEFAULT '["bug","idea","other"]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_channels_app ON app_channels(app_id, enabled);
CREATE INDEX IF NOT EXISTS idx_app_channels_conn ON app_channels(connection_id);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('bug', 'idea', 'other')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'triaged', 'in_progress', 'resolved', 'spam', 'archived')),
  platform TEXT NOT NULL,
  os_version TEXT,
  app_version TEXT,
  build TEXT,
  locale TEXT,
  screenshot_key TEXT,
  audio_key TEXT,
  audio_seconds INTEGER,
  video_key TEXT,
  video_seconds INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_inbox ON reports(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_reports_app ON reports(app_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_reports_type ON reports(type, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at DESC, id DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS reports_fts USING fts5(
  title,
  message,
  email,
  content='reports',
  content_rowid='rowid'
);

CREATE TRIGGER IF NOT EXISTS reports_fts_ai AFTER INSERT ON reports BEGIN
  INSERT INTO reports_fts(rowid, title, message, email)
  VALUES (new.rowid, new.title, new.message, COALESCE(new.email, ''));
END;

CREATE TRIGGER IF NOT EXISTS reports_fts_ad AFTER DELETE ON reports BEGIN
  INSERT INTO reports_fts(reports_fts, rowid, title, message, email)
  VALUES ('delete', old.rowid, old.title, old.message, COALESCE(old.email, ''));
END;

CREATE TRIGGER IF NOT EXISTS reports_fts_au AFTER UPDATE OF title, message, email ON reports BEGIN
  INSERT INTO reports_fts(reports_fts, rowid, title, message, email)
  VALUES ('delete', old.rowid, old.title, old.message, COALESCE(old.email, ''));
  INSERT INTO reports_fts(rowid, title, message, email)
  VALUES (new.rowid, new.title, new.message, COALESCE(new.email, ''));
END;

CREATE TABLE IF NOT EXISTS report_notes (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_report_notes_report ON report_notes(report_id, created_at ASC);

CREATE TABLE IF NOT EXISTS report_deliveries (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  channel_id TEXT REFERENCES app_channels(id) ON DELETE SET NULL,
  channel_kind TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'delivering', 'delivered', 'retry_pending', 'failed', 'skipped')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  external_id TEXT,
  external_url TEXT,
  last_http_status INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_deliveries_report ON report_deliveries(report_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_deliveries_retry ON report_deliveries(status, next_retry_at);
