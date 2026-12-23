// D1 test bootstrap helper for @cloudflare/vitest-plugin (Miniflare SQLite).

import { env as workerEnv } from "cloudflare:test";
import initSql from "../../migrations/0001_init.sql?raw";
import consoleSql from "../../migrations/0002_console.sql?raw";
import type { Env } from "../../src/env";

// Splits SQL migration files while keeping BEGIN ... END; trigger bodies intact.
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inTrigger = false;

  for (const rawLine of sql.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("--")) {
      continue;
    }
    current = current.length === 0 ? rawLine : `${current}\n${rawLine}`;
    if (/^CREATE\s+TRIGGER\b/i.test(trimmed)) {
      inTrigger = true;
    }
    if (inTrigger) {
      if (/\bEND\s*;$/i.test(trimmed)) {
        statements.push(current.trim());
        current = "";
        inTrigger = false;
      }
    } else if (trimmed.endsWith(";")) {
      statements.push(current.trim());
      current = "";
    }
  }
  if (current.trim().length > 0) {
    statements.push(current.trim());
  }
  return statements;
}

export function testDb(): D1Database {
  const db = (workerEnv as unknown as { DB: D1Database }).DB;
  if (db === undefined) {
    throw new Error("Miniflare D1 binding DB is missing.");
  }
  return db;
}

// "beforeConsole" adds v5 data between the two migrations.
export async function resetDatabase(
  db: D1Database = testDb(),
  options: { beforeConsole?: (db: D1Database) => Promise<void> } = {},
): Promise<D1Database> {
  await db.batch([
    db.prepare("PRAGMA foreign_keys = OFF"),
    db.prepare("DROP TRIGGER IF EXISTS reports_fts_ai"),
    db.prepare("DROP TRIGGER IF EXISTS reports_fts_ad"),
    db.prepare("DROP TRIGGER IF EXISTS reports_fts_au"),
    db.prepare("DROP TABLE IF EXISTS reports_fts"),
    db.prepare("DROP TRIGGER IF EXISTS reports_number_ai"),
    db.prepare("DROP TABLE IF EXISTS saved_views"),
    db.prepare("DROP TABLE IF EXISTS report_events"),
    db.prepare("DROP TABLE IF EXISTS routing_rules"),
    db.prepare("DROP TABLE IF EXISTS report_counter"),
    db.prepare("DROP TABLE IF EXISTS report_deliveries"),
    db.prepare("DROP TABLE IF EXISTS report_notes"),
    db.prepare("DROP TABLE IF EXISTS reports"),
    db.prepare("DROP TABLE IF EXISTS app_channels"),
    db.prepare("DROP TABLE IF EXISTS connections"),
    db.prepare("DROP TABLE IF EXISTS apps"),
    db.prepare("DROP TABLE IF EXISTS products"),
    db.prepare("DROP TABLE IF EXISTS settings"),
    db.prepare("PRAGMA foreign_keys = ON"),
  ]);

  if (options.beforeConsole !== undefined) {
    await applySql(db, initSql);
    await options.beforeConsole(db);
    await applySql(db, consoleSql);
    return db;
  }
  await applySql(db, initSql + consoleSql);
  return db;
}

async function applySql(db: D1Database, sql: string): Promise<void> {
  for (const stmt of splitSqlStatements(sql)) {
    await db.prepare(stmt).run();
  }
}

export const TEST_MASTER_KEY_B64 = btoa("0123456789abcdef0123456789abcdef");

export type DashboardEnvOverrides = {
  [K in keyof Env]?: Env[K] | undefined;
};

export function makeDashboardEnv(overrides: DashboardEnvOverrides = {}): Env {
  const base = workerEnv as unknown as Env;
  const merged: Record<string, unknown> = {
    ...base,
    DB: testDb(),
    MEDIA_BASE_URL: "https://feedback.example.com",
    R2_BUCKET_NAME: "feedback-duck-screenshots",
    GITHUB_APP_ID: "123456",
    GITHUB_APP_PRIVATE_KEY: "",
    ENCRYPTION_KEY: TEST_MASTER_KEY_B64,
    DASHBOARD_PASSWORD: "super-secret-admin-pass",
    RL_INSTALL: {
      limit: async () => ({ success: true }),
    } as unknown as RateLimit,
    RL_APP: {
      limit: async () => ({ success: true }),
    } as unknown as RateLimit,
    RL_UPLOAD: {
      limit: async () => ({ success: true }),
    } as unknown as RateLimit,
    RL_AUTH: {
      limit: async () => ({ success: true }),
    } as unknown as RateLimit,
  };
  delete merged.CF_ACCESS_TEAM_DOMAIN;
  delete merged.CF_ACCESS_AUD;
  delete merged.SETUP_TOKEN;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged as unknown as Env;
}
