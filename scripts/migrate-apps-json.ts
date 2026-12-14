#!/usr/bin/env bun
// Idempotent CLI importer: reads apps.json and applies it to local or remote D1.
// Usage:
//   bun run migrate:apps-json [--file apps.json] [--db feedback-duck] [--remote] [--dry-run]

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AppsMap } from "../src/apps";
import { buildAppsMigrationSql } from "../src/db/migrate-apps";

function parseArgs(argv: string[]) {
  let file = "apps.json";
  let db = "feedback-duck";
  let remote = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--file" && argv[i + 1] !== undefined) {
      file = argv[i + 1] ?? file;
      i += 1;
    } else if (arg === "--db" && argv[i + 1] !== undefined) {
      db = argv[i + 1] ?? db;
      i += 1;
    } else if (arg === "--remote") {
      remote = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    }
  }
  return { file, db, remote, dryRun };
}

function main() {
  const { file, db, remote, dryRun } = parseArgs(process.argv.slice(2));
  const fullPath = resolve(process.cwd(), file);
  const raw = readFileSync(fullPath, "utf8");
  const parsed = JSON.parse(raw) as AppsMap;
  const sql = buildAppsMigrationSql(parsed);

  if (dryRun) {
    process.stdout.write(sql);
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "fd-migrate-"));
  const sqlPath = join(dir, "migrate-apps.sql");
  try {
    writeFileSync(sqlPath, sql, "utf8");
    const targetFlag = remote ? "--remote" : "--local";
    execFileSync("bunx", ["wrangler", "d1", "execute", db, targetFlag, "--file", sqlPath], {
      stdio: "inherit",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main();
