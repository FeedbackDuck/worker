// Dashboard CRUD handlers for /api/products and /api/views.

import { errorJson, json } from "../http";
import { readJsonBody } from "./shared";

const MAX_PRODUCTS = 100;
const MAX_VIEWS = 50;

type ProductRow = { id: string; name: string; created_at: string; updated_at: string };
type ViewRow = { id: string; name: string; query: string; created_at: string };

function readName(value: unknown, max: number): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name.length > 0 && name.length <= max ? name : null;
}

// "FolderPush" becomes "folderpush". The result is part of the page URL.
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function serializeProduct(row: ProductRow) {
  return { id: row.id, name: row.name, createdAt: row.created_at, updatedAt: row.updated_at };
}

export async function listProducts(db: D1Database): Promise<Response> {
  const rows = await db
    .prepare("SELECT id, name, created_at, updated_at FROM products ORDER BY name ASC, id ASC")
    .all<ProductRow>();
  return json(200, { ok: true, products: rows.results.map(serializeProduct) });
}

export async function createProduct(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const name = readName(body.name, 100);
  if (name === null) {
    return errorJson(400, "invalid_name");
  }
  const appIds = body.appIds ?? [];
  if (
    !Array.isArray(appIds) ||
    appIds.length > 100 ||
    !appIds.every((item) => typeof item === "string")
  ) {
    return errorJson(400, "invalid_app_ids");
  }
  const existing = await db.prepare("SELECT id FROM products").all<{ id: string }>();
  if (existing.results.length >= MAX_PRODUCTS) {
    return errorJson(409, "product_limit_reached");
  }
  // "new" is a page route. A name without Latin letters gets a random ID.
  const base = slugify(name);
  const taken = new Set([...existing.results.map((row) => row.id), "new", ""]);
  const id = taken.has(base)
    ? `${base === "" ? "product" : base}-${crypto.randomUUID().slice(0, 6)}`
    : base;
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare("INSERT INTO products (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .bind(id, name, now, now),
    db
      .prepare(
        "UPDATE apps SET product_id = ?, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))",
      )
      .bind(id, now, JSON.stringify(appIds)),
  ]);
  return json(201, {
    ok: true,
    product: serializeProduct({ id, name, created_at: now, updated_at: now }),
  });
}

export async function updateProduct(
  productId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const name = readName(body.name, 100);
  if (name === null) {
    return errorJson(400, "invalid_name");
  }
  const row = await db
    .prepare(
      "UPDATE products SET name = ?, updated_at = ? WHERE id = ? RETURNING id, name, created_at, updated_at",
    )
    .bind(name, new Date().toISOString(), productId)
    .first<ProductRow>();
  return row === null
    ? errorJson(404, "not_found")
    : json(200, { ok: true, product: serializeProduct(row) });
}

// The apps and reports stay. Only the group and its shared rules go away.
export async function deleteProduct(productId: string, db: D1Database): Promise<Response> {
  const row = await db
    .prepare("DELETE FROM products WHERE id = ? RETURNING id")
    .bind(productId)
    .first();
  return row === null ? errorJson(404, "not_found") : json(200, { ok: true, id: productId });
}

export async function listViews(db: D1Database): Promise<Response> {
  const rows = await db
    .prepare("SELECT id, name, query, created_at FROM saved_views ORDER BY created_at ASC, id ASC")
    .all<ViewRow>();
  return json(200, {
    ok: true,
    views: rows.results.map((row) => ({ id: row.id, name: row.name, query: row.query })),
  });
}

export async function createView(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const name = readName(body.name, 60);
  if (name === null) {
    return errorJson(400, "invalid_name");
  }
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (query.length === 0 || query.length > 500) {
    return errorJson(400, "invalid_query");
  }
  const id = crypto.randomUUID();
  // One statement checks the cap and inserts, so two requests cannot pass it.
  const row = await db
    .prepare(
      `INSERT INTO saved_views (id, name, query, created_at)
       SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM saved_views) < ?
       RETURNING id`,
    )
    .bind(id, name, query, new Date().toISOString(), MAX_VIEWS)
    .first();
  return row === null
    ? errorJson(409, "view_limit_reached")
    : json(201, { ok: true, view: { id, name, query } });
}

export async function deleteView(viewId: string, db: D1Database): Promise<Response> {
  const row = await db
    .prepare("DELETE FROM saved_views WHERE id = ? RETURNING id")
    .bind(viewId)
    .first();
  return row === null ? errorJson(404, "not_found") : json(200, { ok: true, id: viewId });
}
