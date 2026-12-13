import { beforeEach, describe, expect, it } from "vitest";
import { escapeCsvCell } from "../../src/api/reports";
import { handleApiRequest } from "../../src/api/router";
import type { Env } from "../../src/env";
import { makeDashboardEnv, resetDatabase, testDb } from "../helpers/d1";

async function loginCookie(env: Env): Promise<string> {
  const res = await handleApiRequest(
    new Request("https://feedback.example.com/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: env.DASHBOARD_PASSWORD }),
    }),
    env,
  );
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

async function seedReports(db: D1Database) {
  const now = "2026-12-14T00:00:00.000Z";
  await db.batch([
    db
      .prepare(
        "INSERT INTO apps (id, name, enabled, origins_json, created_at, updated_at) VALUES (?, ?, 1, '[]', ?, ?)",
      )
      .bind("folderpush-ios", "FolderPush iOS", now, now),
    db
      .prepare(
        `INSERT INTO reports
          (id, app_id, type, title, message, email, status, platform, os_version, app_version, build, locale, screenshot_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        "rep-1",
        "folderpush-ios",
        "bug",
        "SMB reconnect stalls on Wi-Fi switch",
        "Progress freezes at 64 percent after switching to 2.4 GHz.",
        "alex@example.com",
        "new",
        "ios",
        "26.2",
        "1.13.2",
        "42",
        "en-US",
        "shots/0123456789abcdef0123456789abcdef.jpg",
        "2026-12-14T00:01:00.000Z",
        "2026-12-14T00:01:00.000Z",
      ),
    db
      .prepare(
        `INSERT INTO reports
          (id, app_id, type, title, message, email, status, platform, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        "rep-2",
        "folderpush-ios",
        "idea",
        "=SUM(A1:A5) custom folder date format",
        "Allow YYYY/MM folder hierarchy in backup settings.",
        null,
        "triaged",
        "ios",
        "2026-12-14T00:02:00.000Z",
        "2026-12-14T00:02:00.000Z",
      ),
  ]);
}

describe("Dashboard Reports Inbox, FTS5 search, notes, bulk, and export", () => {
  beforeEach(async () => {
    const db = await resetDatabase();
    await seedReports(db);
  });

  it("supports FTS5 search (including punctuation), cursor pagination, triage status, and notes", async () => {
    const env = makeDashboardEnv();
    const cookie = await loginCookie(env);

    // FTS5 search matches message text
    const searchRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports?q=freezes+SMB", {
        headers: { cookie },
      }),
      env,
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      reports: { id: string; media: { screenshot: { url: string } | null } }[];
    };
    expect(searchJson.reports.map((r) => r.id)).toEqual(["rep-1"]);
    expect(searchJson.reports[0]?.media.screenshot?.url).toBe(
      "https://feedback.example.com/v2/s/0123456789abcdef0123456789abcdef.jpg",
    );

    // Hostile/punctuation FTS5 input must not throw 500
    const punctRes = await handleApiRequest(
      new Request(
        `https://feedback.example.com/api/reports?q=${encodeURIComponent('C++ "unclosed:foo')}`,
        {
          headers: { cookie },
        },
      ),
      env,
    );
    expect(punctRes.status).toBe(200);

    // Cursor pagination with limit=1 walks newest -> oldest cleanly
    const page1 = (await (
      await handleApiRequest(
        new Request("https://feedback.example.com/api/reports?limit=1", { headers: { cookie } }),
        env,
      )
    ).json()) as { reports: { id: string }[]; nextCursor: string | null };
    expect(page1.reports.map((r) => r.id)).toEqual(["rep-2"]);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = (await (
      await handleApiRequest(
        new Request(
          `https://feedback.example.com/api/reports?limit=1&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
          { headers: { cookie } },
        ),
        env,
      )
    ).json()) as { reports: { id: string }[]; nextCursor: string | null };
    expect(page2.reports.map((r) => r.id)).toEqual(["rep-1"]);
    expect(page2.nextCursor).toBeNull();

    // Update status + add note + read detail + delete note
    const patchRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports/rep-1", {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ status: "in_progress" }),
      }),
      env,
    );
    expect(patchRes.status).toBe(200);

    const addNoteRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports/rep-1/notes", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ body: "Reproduced on iPhone 16 Pro." }),
      }),
      env,
    );
    expect(addNoteRes.status).toBe(201);
    const noteJson = (await addNoteRes.json()) as { note: { id: string } };

    const detail = (await (
      await handleApiRequest(
        new Request("https://feedback.example.com/api/reports/rep-1", { headers: { cookie } }),
        env,
      )
    ).json()) as { report: { status: string }; notes: { id: string; body: string }[] };
    expect(detail.report.status).toBe("in_progress");
    expect(detail.notes).toHaveLength(1);

    const delNote = await handleApiRequest(
      new Request(`https://feedback.example.com/api/reports/rep-1/notes/${noteJson.note.id}`, {
        method: "DELETE",
        headers: { cookie },
      }),
      env,
    );
    expect(delNote.status).toBe(200);
  });

  it("supports bulk status/delete and neutralizes CSV formulas on export", async () => {
    const env = makeDashboardEnv();
    const cookie = await loginCookie(env);

    // CSV export neutralizes leading `=` formula cell
    const csvRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports/export?format=csv", {
        headers: { cookie },
      }),
      env,
    );
    expect(csvRes.status).toBe(200);
    const csv = await csvRes.text();
    expect(csv).toContain("'=SUM(A1:A5) custom folder date format");
    expect(escapeCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");

    // Bulk status update
    const bulkStatus = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports/bulk", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ ids: ["rep-1", "rep-2"], action: "status", status: "resolved" }),
      }),
      env,
    );
    expect(bulkStatus.status).toBe(200);
    expect(await bulkStatus.json()).toMatchObject({ ok: true, affected: 2, status: "resolved" });

    // Bulk delete
    const bulkDelete = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports/bulk", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ ids: ["rep-2"], action: "delete" }),
      }),
      env,
    );
    expect(bulkDelete.status).toBe(200);
    const remaining = await testDb()
      .prepare("SELECT COUNT(*) AS count FROM reports")
      .first<{ count: number }>();
    expect(remaining?.count).toBe(1);
  });
});
