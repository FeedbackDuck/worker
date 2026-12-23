-- Feedback Duck v6.0.0: products, routing rules, approval, linked duplicates, events, saved views.
-- The change is additive for a v5 Worker, so apply it before you deploy v6.

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE apps ADD COLUMN product_id TEXT REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE apps ADD COLUMN default_action TEXT NOT NULL DEFAULT 'send' CHECK (default_action IN ('send', 'hold', 'inbox'));

CREATE INDEX IF NOT EXISTS idx_apps_product ON apps(product_id);

-- Short report numbers. A deleted report never frees its number.
CREATE TABLE IF NOT EXISTS report_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last INTEGER NOT NULL
);

ALTER TABLE reports ADD COLUMN number INTEGER;
ALTER TABLE reports ADD COLUMN duplicate_of TEXT REFERENCES reports(id) ON DELETE SET NULL;

WITH ordered AS (SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, id) AS rn FROM reports)
UPDATE reports SET number = (SELECT rn FROM ordered WHERE ordered.id = reports.id);

INSERT OR REPLACE INTO report_counter (id, last) SELECT 1, COUNT(*) FROM reports;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_number ON reports(number);
CREATE INDEX IF NOT EXISTS idx_reports_duplicate ON reports(duplicate_of);

CREATE TRIGGER IF NOT EXISTS reports_number_ai AFTER INSERT ON reports WHEN new.number IS NULL BEGIN
  UPDATE report_counter SET last = last + 1 WHERE id = 1;
  UPDATE reports SET number = (SELECT last FROM report_counter WHERE id = 1) WHERE id = new.id;
END;

-- A rule belongs to one app, or to one product and then to all apps of that product.
CREATE TABLE IF NOT EXISTS routing_rules (
  id TEXT PRIMARY KEY,
  app_id TEXT REFERENCES apps(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  conditions_json TEXT NOT NULL DEFAULT '[]',
  action TEXT NOT NULL CHECK (action IN ('send', 'hold', 'inbox', 'spam')),
  channel_ids_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((app_id IS NULL) <> (product_id IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_rules_app ON routing_rules(app_id, position);
CREATE INDEX IF NOT EXISTS idx_rules_product ON routing_rules(product_id, position);

CREATE TABLE IF NOT EXISTS report_events (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_report_events_report ON report_events(report_id, created_at ASC);

CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO saved_views (id, name, query, created_at) VALUES ('view-needs-approval', 'Needs approval', 'is:open sent:held', '2026-12-23T00:00:00.000Z');
INSERT OR IGNORE INTO saved_views (id, name, query, created_at) VALUES ('view-has-video', 'Has video', 'has:video', '2026-12-23T00:00:01.000Z');

-- SQLite cannot change a CHECK, so rebuild the outbox to allow the 'held' status.
CREATE TABLE report_deliveries_v2 (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  channel_id TEXT REFERENCES app_channels(id) ON DELETE SET NULL,
  channel_kind TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'held', 'delivering', 'delivered', 'retry_pending', 'failed', 'skipped')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  external_id TEXT,
  external_url TEXT,
  last_http_status INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO report_deliveries_v2
  (id, report_id, channel_id, channel_kind, channel_name, status, attempt_count, next_retry_at,
   external_id, external_url, last_http_status, last_error, created_at, updated_at)
SELECT
  id, report_id, channel_id, channel_kind, channel_name, status, attempt_count, next_retry_at,
  external_id, external_url, last_http_status, last_error, created_at, updated_at
FROM report_deliveries;

DROP TABLE report_deliveries;
ALTER TABLE report_deliveries_v2 RENAME TO report_deliveries;

CREATE INDEX IF NOT EXISTS idx_deliveries_report ON report_deliveries(report_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_deliveries_retry ON report_deliveries(status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_created ON report_deliveries(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_deliveries_external ON report_deliveries(external_url);
