// Idempotent migration logic turning legacy static apps.json into D1 apps,
// default GitHub App connection, and per-app GitHub channels.

import type { AppsMap } from "../apps";

export const ENV_DEFAULT_GITHUB_CONNECTION_ID = "env-default-github";

export type MigrationSummary = {
  appsProcessed: number;
  channelsProcessed: number;
  connectionId: string;
};

function channelIdFor(appId: string): string {
  return `ch-github-${appId}`;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

// Pure D1 executor used by Vitest and Worker-side migration hooks.
export async function importAppsMapToD1(
  db: D1Database,
  apps: AppsMap,
  nowIso = new Date().toISOString(),
): Promise<MigrationSummary> {
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO connections
          (id, kind, name, config_json, secret_enc, secret_hint, is_env_default, created_at, updated_at)
         VALUES (?, 'github', 'GitHub App (Env Default)', '{}', NULL, 'Worker secrets', 1, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(ENV_DEFAULT_GITHUB_CONNECTION_ID, nowIso, nowIso),
  ];

  let appsProcessed = 0;
  let channelsProcessed = 0;

  for (const [appId, entry] of Object.entries(apps)) {
    const originsJson = JSON.stringify(Array.isArray(entry.origins) ? entry.origins : []);
    const enabled = entry.enabled ? 1 : 0;

    statements.push(
      db
        .prepare(
          `INSERT INTO apps (id, name, enabled, origins_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             enabled = excluded.enabled,
             origins_json = excluded.origins_json,
             updated_at = excluded.updated_at`,
        )
        .bind(appId, appId, enabled, originsJson, nowIso, nowIso),
    );
    appsProcessed += 1;

    if (typeof entry.repo === "string" && entry.repo.trim().length > 0) {
      const targetJson = JSON.stringify({ repo: entry.repo.trim() });
      statements.push(
        db
          .prepare(
            `INSERT INTO app_channels
              (id, app_id, connection_id, name, enabled, target_json, filter_types_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, 1, ?, '["bug","idea","other"]', ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               target_json = excluded.target_json,
               updated_at = excluded.updated_at`,
          )
          .bind(
            channelIdFor(appId),
            appId,
            ENV_DEFAULT_GITHUB_CONNECTION_ID,
            `GitHub (${entry.repo.trim()})`,
            targetJson,
            nowIso,
            nowIso,
          ),
      );
      channelsProcessed += 1;
    }
  }

  await db.batch(statements);
  return {
    appsProcessed,
    channelsProcessed,
    connectionId: ENV_DEFAULT_GITHUB_CONNECTION_ID,
  };
}

// Deterministic SQL generator used by scripts/migrate-apps-json.ts with `wrangler d1 execute`.
export function buildAppsMigrationSql(apps: AppsMap, nowIso = new Date().toISOString()): string {
  const lines: string[] = [
    `INSERT INTO connections (id, kind, name, config_json, secret_enc, secret_hint, is_env_default, created_at, updated_at)`,
    `VALUES (${sqlLiteral(ENV_DEFAULT_GITHUB_CONNECTION_ID)}, 'github', 'GitHub App (Env Default)', '{}', NULL, 'Worker secrets', 1, ${sqlLiteral(nowIso)}, ${sqlLiteral(nowIso)})`,
    `ON CONFLICT(id) DO NOTHING;`,
  ];

  for (const [appId, entry] of Object.entries(apps)) {
    const originsJson = JSON.stringify(Array.isArray(entry.origins) ? entry.origins : []);
    const enabled = entry.enabled ? 1 : 0;
    lines.push(
      `INSERT INTO apps (id, name, enabled, origins_json, created_at, updated_at) ` +
        `VALUES (${sqlLiteral(appId)}, ${sqlLiteral(appId)}, ${enabled}, ${sqlLiteral(originsJson)}, ${sqlLiteral(nowIso)}, ${sqlLiteral(nowIso)}) ` +
        `ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, origins_json = excluded.origins_json, updated_at = excluded.updated_at;`,
    );
    if (typeof entry.repo === "string" && entry.repo.trim().length > 0) {
      const repo = entry.repo.trim();
      const targetJson = JSON.stringify({ repo });
      lines.push(
        `INSERT INTO app_channels (id, app_id, connection_id, name, enabled, target_json, filter_types_json, created_at, updated_at) ` +
          `VALUES (${sqlLiteral(channelIdFor(appId))}, ${sqlLiteral(appId)}, ${sqlLiteral(ENV_DEFAULT_GITHUB_CONNECTION_ID)}, ${sqlLiteral(`GitHub (${repo})`)}, 1, ${sqlLiteral(targetJson)}, '["bug","idea","other"]', ${sqlLiteral(nowIso)}, ${sqlLiteral(nowIso)}) ` +
          `ON CONFLICT(id) DO UPDATE SET target_json = excluded.target_json, updated_at = excluded.updated_at;`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}
