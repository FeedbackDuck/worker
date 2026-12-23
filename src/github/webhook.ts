// GitHub "issues" webhook. A closed issue closes its report. A reopened issue opens it.
// The Worker never logs the payload and reads only the issue URL, action, and reason.

import { isPlainObject } from "../api/shared";
import { decodeText, readCappedBody } from "../body";
import type { Env } from "../env";
import { errorJson, json } from "../http";
import { insertEvent } from "../routing/store";

// GitHub caps an issue body at 65,536 characters. Labels and users add more.
const WEBHOOK_MAX_BYTES = 1024 * 1024;
const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// `crypto.subtle.verify` compares in constant time.
export async function verifyGitHubSignature(
  secret: string,
  header: string | null,
  body: Uint8Array,
): Promise<boolean> {
  if (header === null || !header.startsWith("sha256=")) {
    return false;
  }
  const signature = hexToBytes(header.slice("sha256=".length));
  if (signature === null) {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, signature, body);
}

type StatusChange = { status: "resolved" | "archived" | "triaged"; from: string };

function readChange(action: unknown, reason: unknown): StatusChange | null {
  if (action === "closed") {
    const dropped = reason === "not_planned" || reason === "duplicate";
    return {
      status: dropped ? "archived" : "resolved",
      from: "'new', 'triaged', 'in_progress'",
    };
  }
  // A linked duplicate or a spam report stays closed.
  return action === "reopened" ? { status: "triaged", from: "'resolved', 'archived'" } : null;
}

// GitHub sends the time in whole seconds. A missing time counts as now.
function issueTime(value: unknown): number {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? Date.now() : Math.min(time, Date.now());
}

export async function handleGitHubWebhook(request: Request, env: Env): Promise<Response> {
  const secret = env.GITHUB_WEBHOOK_SECRET?.trim() ?? "";
  if (env.DB === undefined || secret.length === 0) {
    return errorJson(503, "webhook_not_configured");
  }
  const body = await readCappedBody(request, WEBHOOK_MAX_BYTES);
  if (body === "too_large") {
    return errorJson(413, "payload_too_large");
  }
  if (body === "unreadable") {
    return errorJson(400, "unreadable_body");
  }
  if (!(await verifyGitHubSignature(secret, request.headers.get("x-hub-signature-256"), body))) {
    return errorJson(401, "invalid_signature");
  }
  if (request.headers.get("x-github-event") !== "issues") {
    return json(200, { ok: true, updated: 0 });
  }

  let payload: unknown = null;
  try {
    payload = JSON.parse(decodeText(body) ?? "");
  } catch {
    return errorJson(400, "invalid_json");
  }
  const issue = isPlainObject(payload) ? payload.issue : null;
  if (!isPlainObject(payload) || !isPlainObject(issue) || typeof issue.html_url !== "string") {
    return errorJson(400, "invalid_body");
  }
  const change = readChange(payload.action, issue.state_reason);
  if (change === null) {
    return json(200, { ok: true, updated: 0 });
  }

  const db = env.DB;
  const changedMs = issueTime(issue.updated_at);
  const changedAt = new Date(changedMs).toISOString();
  // GitHub can send an old event again. A later status change on either side wins.
  const newerThan = new Date(changedMs + 999).toISOString();
  const updated = await db
    .prepare(
      `UPDATE reports SET status = ?, updated_at = ?
       WHERE status IN (${change.from})
         AND duplicate_of IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM report_events e
           WHERE e.report_id = reports.id AND e.kind IN ('status', 'unlinked') AND e.created_at > ?
         )
         AND id IN (
           SELECT report_id FROM report_deliveries
           WHERE external_url = ? AND channel_kind = 'github' AND status = 'delivered'
         )
       RETURNING id`,
    )
    .bind(change.status, new Date().toISOString(), newerThan, issue.html_url)
    .all<{ id: string }>();
  if (updated.results.length > 0) {
    await db.batch(
      updated.results.map((row) =>
        insertEvent(db, row.id, "status", "GitHub", { status: change.status }, changedAt),
      ),
    );
  }
  return json(200, { ok: true, updated: updated.results.length });
}
