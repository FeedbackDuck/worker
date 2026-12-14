import { beforeEach, describe, expect, it } from "vitest";
import type { AppsMap } from "../../src/apps";
import {
  buildAppsMigrationSql,
  ENV_DEFAULT_GITHUB_CONNECTION_ID,
  importAppsMapToD1,
} from "../../src/db/migrate-apps";
import { resetDatabase, testDb } from "../helpers/d1";

const SAMPLE_APPS: AppsMap = {
  "folderpush-ios": {
    repo: "FolderPush/folderpush-ios",
    enabled: true,
    origins: [],
  },
  "feedback-duck-demo": {
    repo: "FeedbackDuck/demo",
    enabled: false,
    origins: ["https://demo.example.com"],
  },
};

describe("Idempotent apps.json D1 importer", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("imports apps, default GitHub connection, and channels idempotently on repeated runs", async () => {
    const db = testDb();
    const first = await importAppsMapToD1(db, SAMPLE_APPS, "2026-12-14T00:00:00.000Z");
    expect(first).toEqual({
      appsProcessed: 2,
      channelsProcessed: 2,
      connectionId: ENV_DEFAULT_GITHUB_CONNECTION_ID,
    });

    // Second run with updated toggle must produce zero duplicate rows.
    const updated: AppsMap = {
      ...SAMPLE_APPS,
      "feedback-duck-demo": {
        repo: "FeedbackDuck/demo",
        enabled: true,
        origins: ["https://demo.example.com"],
      },
    };
    await importAppsMapToD1(db, updated, "2026-12-14T00:05:00.000Z");

    const [appsCount, connsCount, channelsCount, demoApp] = await db.batch([
      db.prepare("SELECT COUNT(*) AS count FROM apps"),
      db.prepare("SELECT COUNT(*) AS count FROM connections"),
      db.prepare("SELECT COUNT(*) AS count FROM app_channels"),
      db.prepare("SELECT enabled, origins_json FROM apps WHERE id = 'feedback-duck-demo'"),
    ]);

    expect((appsCount?.results[0] as { count: number } | undefined)?.count).toBe(2);
    expect((connsCount?.results[0] as { count: number } | undefined)?.count).toBe(1);
    expect((channelsCount?.results[0] as { count: number } | undefined)?.count).toBe(2);
    expect(demoApp?.results[0]).toEqual({
      enabled: 1,
      origins_json: '["https://demo.example.com"]',
    });
  });

  it("generates valid idempotent SQL for wrangler d1 execute", () => {
    const sql = buildAppsMigrationSql(SAMPLE_APPS, "2026-12-14T00:00:00.000Z");
    expect(sql).toContain("ON CONFLICT(id) DO NOTHING");
    expect(sql).toContain("FolderPush/folderpush-ios");
    expect(sql).toContain("ch-github-folderpush-ios");
  });
});
