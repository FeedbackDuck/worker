// D1 access for routing: load the rules and destinations of an app, and plan deliveries.

import { parseJsonSafe, REPORT_TYPES, type ReportType } from "../api/shared";
import {
  type DefaultAction,
  decideRoute,
  isDefaultAction,
  type RoutingDecision,
  type RoutingRule,
  type RuleFacts,
  type RuleRow,
  ruleFromRow,
} from "./rules";

export const RULE_COLUMNS =
  "id, app_id, product_id, name, enabled, position, conditions_json, action, channel_ids_json, created_at, updated_at";

export type DestinationRow = {
  channel_id: string;
  channel_name: string;
  filter_types_json: string;
  connection_kind: string;
};

export type AppRouting = {
  rules: RoutingRule[];
  defaultAction: DefaultAction;
  destinations: DestinationRow[];
};

export type RoutePlan = RoutingDecision & { destinations: DestinationRow[] };

// Product rules come first, so a shared guard applies to every app.
export async function loadAppRouting(
  db: D1Database,
  appId: string,
  productId: string | null,
  defaultAction: string,
): Promise<AppRouting> {
  const [rulesRes, channelsRes] = await db.batch([
    db
      .prepare(
        `SELECT ${RULE_COLUMNS} FROM routing_rules
         WHERE app_id = ? OR product_id = ?
         ORDER BY (product_id IS NULL) ASC, position ASC, created_at ASC`,
      )
      .bind(appId, productId),
    db
      .prepare(
        `SELECT ac.id AS channel_id, ac.name AS channel_name, ac.filter_types_json,
                c.kind AS connection_kind
         FROM app_channels ac
         JOIN connections c ON c.id = ac.connection_id
         WHERE ac.app_id = ? AND ac.enabled = 1
         ORDER BY ac.created_at ASC`,
      )
      .bind(appId),
  ]);
  return {
    rules: ((rulesRes?.results ?? []) as RuleRow[]).map(ruleFromRow),
    defaultAction: isDefaultAction(defaultAction) ? defaultAction : "send",
    destinations: (channelsRes?.results ?? []) as DestinationRow[],
  };
}

// Destinations named in a rule receive every type. Otherwise the type filter applies.
export function pickDestinations(
  destinations: DestinationRow[],
  type: string,
  channelIds: string[] | null,
): DestinationRow[] {
  if (channelIds !== null) {
    return destinations.filter((item) => channelIds.includes(item.channel_id));
  }
  return destinations.filter((item) =>
    parseJsonSafe<string[]>(item.filter_types_json, [...REPORT_TYPES]).includes(type as ReportType),
  );
}

export function planRoute(routing: AppRouting, facts: RuleFacts): RoutePlan {
  const decision = decideRoute(routing.rules, routing.defaultAction, facts);
  const sends = decision.action === "send" || decision.action === "hold";
  return {
    ...decision,
    destinations: sends
      ? pickDestinations(routing.destinations, facts.type, decision.rule?.channelIds ?? null)
      : [],
  };
}

// Two requests for one report can plan the same send at the same time. Only the first
// insert counts, so the second request has no row to send.
export function insertDelivery(
  db: D1Database,
  input: {
    id: string;
    reportId: string;
    destination: DestinationRow;
    status: "pending" | "held";
    now: string;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO report_deliveries
        (id, report_id, channel_id, channel_kind, channel_name, status, attempt_count, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7
       WHERE NOT EXISTS (
         SELECT 1 FROM report_deliveries WHERE report_id = ?2 AND channel_id = ?3
       )`,
    )
    .bind(
      input.id,
      input.reportId,
      input.destination.channel_id,
      input.destination.connection_kind,
      input.destination.channel_name,
      input.status,
      input.now,
    );
}

export type EventKind = "routed" | "status" | "approved" | "linked" | "unlinked";

export function insertEvent(
  db: D1Database,
  reportId: string,
  kind: EventKind,
  actor: string,
  data: Record<string, unknown>,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO report_events (id, report_id, kind, actor, data_json, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE ?3 <> 'routed'
          OR NOT EXISTS (SELECT 1 FROM report_events WHERE report_id = ?2 AND kind = 'routed')`,
    )
    .bind(crypto.randomUUID(), reportId, kind, actor, JSON.stringify(data), now);
}
