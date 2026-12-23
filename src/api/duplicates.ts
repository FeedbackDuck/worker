// Linked duplicates: several reports of one problem count on one original report,
// and the GitHub issue of the original gets a comment for each new link.

import { commentOnGitHubIssue } from "../channels/github";
import { decryptSecret } from "../crypto/vault";
import { ADAPTER_CRASHED, LINKED_DUPLICATE } from "../delivery/dispatch";
import type { Env } from "../env";
import { errorJson, json } from "../http";
import { insertEvent } from "../routing/store";
import { resolveReportId } from "./reports";
import { parseJsonSafe, readJsonBody } from "./shared";

const MAX_SIMILAR = 5;
const SIMILAR_POOL = 30;
const MAX_TERMS = 8;
const STOP_WORDS = new Set(
  "about after again also because before cannot could does from have into just like more only other please should some that their them then there they this very want when where which will with would your".split(
    " ",
  ),
);

// Words that carry meaning. Letters and digits of every script count.
export function significantTerms(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = words.filter((word) => {
    const isNumber = /^\d{2,}$/.test(word);
    return isNumber || (word.length >= 3 && !STOP_WORDS.has(word));
  });
  return [...new Set(terms)].slice(0, MAX_TERMS);
}

type SourceRow = {
  id: string;
  number: number;
  app_id: string;
  product_id: string | null;
  title: string;
  message: string;
  duplicate_of: string | null;
};

type SimilarRow = SourceRow & { status: string };

const SAME_GROUP_SQL = "(r.app_id = ? OR a.product_id = ?)";

function readSource(db: D1Database, reportId: string): Promise<SourceRow | null> {
  return db
    .prepare(
      `SELECT r.id, r.number, r.app_id, a.product_id, r.title, r.message, r.duplicate_of
       FROM reports r JOIN apps a ON a.id = r.app_id WHERE r.id = ?`,
    )
    .bind(reportId)
    .first<SourceRow>();
}

// Candidates come from the search index. Two shared words, or all words of a short
// title, make a report similar.
export async function listSimilar(reportId: string, db: D1Database): Promise<Response> {
  const source = await readSource(db, reportId);
  if (source === null) {
    return errorJson(404, "not_found");
  }
  const terms = significantTerms(source.message.trim().length === 0 ? "" : source.title);
  if (terms.length === 0) {
    return json(200, { ok: true, similar: [] });
  }
  const rows = await db
    .prepare(
      `SELECT r.id, r.number, r.app_id, a.product_id, r.title, r.message, r.duplicate_of, r.status
       FROM reports_fts fts
       JOIN reports r ON r.rowid = fts.rowid
       JOIN apps a ON a.id = r.app_id
       WHERE reports_fts MATCH ?
         AND ${SAME_GROUP_SQL}
         AND r.id <> ? AND r.duplicate_of IS NULL AND r.status <> 'spam'
       ORDER BY bm25(reports_fts) ASC
       LIMIT ?`,
    )
    .bind(
      terms.map((term) => `"${term}"`).join(" OR "),
      source.app_id,
      source.product_id,
      reportId,
      SIMILAR_POOL,
    )
    .all<SimilarRow>();

  const needed = Math.min(2, terms.length);
  const similar = rows.results
    .filter((row) => {
      const words = new Set(`${row.title} ${row.message}`.toLowerCase().match(/[\p{L}\p{N}]+/gu));
      return terms.filter((term) => words.has(term)).length >= needed;
    })
    .slice(0, MAX_SIMILAR)
    .map((row) => ({
      id: row.id,
      number: row.number,
      title: row.title,
      appId: row.app_id,
      status: row.status,
    }));
  return json(200, { ok: true, similar });
}

export async function linkReport(
  reportId: string,
  request: Request,
  actor: string,
  env: Env,
  db: D1Database,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const raw = typeof body.target === "number" ? String(body.target) : body.target;
  const targetId = typeof raw === "string" ? await resolveReportId(raw, db) : null;
  const [source, named] = await Promise.all([
    readSource(db, reportId),
    targetId === null ? null : readSource(db, targetId),
  ]);
  if (source === null || named === null) {
    return errorJson(404, "not_found");
  }
  // A link always points to the original, never to another duplicate.
  const original =
    named.duplicate_of === null ? named : ((await readSource(db, named.duplicate_of)) ?? named);
  if (original.id === source.id) {
    return errorJson(409, "same_report");
  }
  const sameGroup =
    original.app_id === source.app_id ||
    (source.product_id !== null && source.product_id === original.product_id);
  if (!sameGroup) {
    return errorJson(409, "different_product");
  }
  if (source.duplicate_of === original.id) {
    return json(200, { ok: true, originalNumber: original.number, commented: false });
  }

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "UPDATE reports SET duplicate_of = ?, status = 'archived', updated_at = ? WHERE id = ?",
      )
      .bind(original.id, now, source.id),
    // Reports that repeated the source now repeat the original.
    db
      .prepare("UPDATE reports SET duplicate_of = ?, updated_at = ? WHERE duplicate_of = ?")
      .bind(original.id, now, source.id),
    // Stop each send that did not happen yet. The original already covers the problem.
    db
      .prepare(
        `UPDATE report_deliveries SET status = 'skipped', next_retry_at = NULL, last_error = ?, updated_at = ?
         WHERE report_id = ? AND status IN ('held', 'pending', 'retry_pending', 'failed')
           AND last_error IS NOT ?`,
      )
      .bind(LINKED_DUPLICATE, now, source.id, ADAPTER_CRASHED),
    insertEvent(db, source.id, "linked", actor, { originalNumber: original.number }, now),
    insertEvent(db, original.id, "linked", actor, { duplicateNumber: source.number }, now),
  ]);

  const commented = await commentOnOriginal(db, original.id, source.id, env, fetchImpl);
  return json(200, { ok: true, originalNumber: original.number, commented });
}

export async function unlinkReport(
  reportId: string,
  actor: string,
  db: D1Database,
): Promise<Response> {
  const now = new Date().toISOString();
  const row = await db
    .prepare(
      `UPDATE reports SET duplicate_of = NULL, status = 'triaged', updated_at = ?
       WHERE id = ? AND duplicate_of IS NOT NULL RETURNING id`,
    )
    .bind(now, reportId)
    .first();
  if (row === null) {
    return errorJson(409, "not_linked");
  }
  await insertEvent(db, reportId, "unlinked", actor, {}, now).run();
  return json(200, { ok: true });
}

type OriginalIssueRow = {
  external_url: string;
  target_json: string;
  conn_id: string;
  conn_name: string;
  config_json: string;
  secret_enc: string | null;
  is_env_default: number;
};

type DuplicateFacts = {
  platform: string;
  os_version: string | null;
  app_version: string | null;
  total: number;
};

// Best effort. The comment holds device facts only. It never holds the message,
// the email, or media, so it is safe on a public repository.
async function commentOnOriginal(
  db: D1Database,
  originalId: string,
  duplicateId: string,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const [issueRes, factsRes] = await db.batch([
    db
      .prepare(
        `SELECT d.external_url, ac.target_json, c.id AS conn_id, c.name AS conn_name,
                c.config_json, c.secret_enc, c.is_env_default
         FROM report_deliveries d
         JOIN app_channels ac ON ac.id = d.channel_id
         JOIN connections c ON c.id = ac.connection_id
         WHERE d.report_id = ? AND d.status = 'delivered' AND d.channel_kind = 'github'
           AND d.external_url IS NOT NULL
         ORDER BY d.created_at ASC LIMIT 1`,
      )
      .bind(originalId),
    db
      .prepare(
        `SELECT platform, os_version, app_version,
                (SELECT COUNT(*) + 1 FROM reports WHERE duplicate_of = ?) AS total
         FROM reports WHERE id = ?`,
      )
      .bind(originalId, duplicateId),
  ]);
  const issue = issueRes?.results[0] as OriginalIssueRow | undefined;
  const facts = factsRes?.results[0] as DuplicateFacts | undefined;
  const target = parseJsonSafe<Record<string, unknown>>(issue?.target_json ?? "{}", {});
  // The destination can point to another repository now. Then the number is wrong.
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(
    issue?.external_url ?? "",
  );
  const sameRepo =
    typeof target.repo === "string" &&
    target.repo.trim().toLowerCase() === match?.[1]?.toLowerCase();
  if (issue === undefined || facts === undefined || match === null || !sameRepo) {
    return false;
  }

  let secret: string | null = null;
  if (issue.secret_enc !== null && issue.secret_enc.length > 0) {
    try {
      secret = await decryptSecret(issue.secret_enc, env.ENCRYPTION_KEY);
    } catch {
      return false;
    }
  }
  const clean = (value: string | null) => (value ?? "").replace(/[^\w.+ -]/g, "").slice(0, 40);
  const device = [clean(facts.platform), clean(facts.os_version)].filter(Boolean).join(" ");
  const version = clean(facts.app_version);
  return commentOnGitHubIssue({
    connection: {
      id: issue.conn_id,
      kind: "github",
      name: issue.conn_name,
      config: parseJsonSafe<Record<string, unknown>>(issue.config_json, {}),
      secret,
      isEnvDefault: issue.is_env_default === 1,
    },
    target,
    issueNumber: Number(match[2]),
    body: `Another user reported this problem${version ? ` on version ${version}` : ""}${device ? ` (${device})` : ""}.\n\nReports of this problem: **${facts.total}**`,
    env,
    fetchImpl,
  });
}
