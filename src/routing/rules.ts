// Routing rules: pure validation and evaluation. No I/O.
// Product rules run before app rules. The first enabled rule that matches decides.

import { isPlainObject, isReportType, parseJsonSafe, type ReportType } from "../api/shared";

export const RULE_ACTIONS = ["send", "hold", "inbox", "spam"] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];
export const DEFAULT_ACTIONS = ["send", "hold", "inbox"] as const;
export type DefaultAction = (typeof DEFAULT_ACTIONS)[number];

export const MAX_CONDITIONS = 10;
export const MAX_RULES_PER_SCOPE = 30;
const MAX_TEXT_VALUE = 200;

const PLATFORMS = ["ios", "android", "web", "macos", "windows", "linux", "cli"];
const MEDIA = ["screenshot", "voice", "video"];

export type RuleCondition =
  | { field: "type"; op: "is" | "is_not"; value: ReportType }
  | { field: "platform"; op: "is" | "is_not"; value: string }
  | { field: "message"; op: "is_empty" }
  | { field: "message"; op: "is_not_empty" }
  | { field: "message"; op: "contains" | "not_contains"; value: string }
  | { field: "email"; op: "is_empty" | "is_not_empty" }
  | { field: "media"; op: "has" | "has_not"; value: string }
  | { field: "videoSeconds"; op: "below" | "at_least"; value: number }
  | { field: "appVersion"; op: "is" | "below" | "at_least"; value: string };

// The report values that a rule can read.
export type RuleFacts = {
  type: string;
  title: string;
  message: string;
  email: string | null;
  platform: string;
  appVersion: string | null;
  hasScreenshot: boolean;
  hasVoice: boolean;
  hasVideo: boolean;
  videoSeconds: number | null;
};

export type RuleRow = {
  id: string;
  app_id: string | null;
  product_id: string | null;
  name: string;
  enabled: number;
  position: number;
  conditions_json: string;
  action: string;
  channel_ids_json: string | null;
  created_at: string;
  updated_at: string;
};

export type RoutingRule = {
  id: string;
  name: string;
  enabled: boolean;
  conditions: RuleCondition[];
  action: RuleAction;
  // Null means every destination that accepts the report type.
  channelIds: string[] | null;
};

export type RoutingDecision = {
  action: RuleAction;
  rule: RoutingRule | null;
};

export function isRuleAction(value: unknown): value is RuleAction {
  return typeof value === "string" && (RULE_ACTIONS as readonly string[]).includes(value);
}

export function isDefaultAction(value: unknown): value is DefaultAction {
  return typeof value === "string" && (DEFAULT_ACTIONS as readonly string[]).includes(value);
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_TEXT_VALUE ? trimmed : null;
}

function parseCondition(raw: unknown): RuleCondition | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const { field, op, value } = raw;
  switch (field) {
    case "type":
      return (op === "is" || op === "is_not") && isReportType(value) ? { field, op, value } : null;
    case "platform":
      return (op === "is" || op === "is_not") &&
        typeof value === "string" &&
        PLATFORMS.includes(value)
        ? { field, op, value }
        : null;
    case "message": {
      if (op === "is_empty" || op === "is_not_empty") {
        return { field, op };
      }
      const text = textValue(value);
      return (op === "contains" || op === "not_contains") && text !== null
        ? { field, op, value: text }
        : null;
    }
    case "email":
      return op === "is_empty" || op === "is_not_empty" ? { field, op } : null;
    case "media":
      return (op === "has" || op === "has_not") &&
        typeof value === "string" &&
        MEDIA.includes(value)
        ? { field, op, value }
        : null;
    case "videoSeconds":
      return (op === "below" || op === "at_least") &&
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 600
        ? { field, op, value }
        : null;
    case "appVersion": {
      const text = textValue(value);
      return (op === "is" || op === "below" || op === "at_least") &&
        text !== null &&
        /^\d+(\.\d+){0,3}$/.test(text)
        ? { field, op, value: text }
        : null;
    }
    default:
      return null;
  }
}

// Null when any condition is invalid. A rule without conditions matches every report.
export function parseConditions(raw: unknown): RuleCondition[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_CONDITIONS) {
    return null;
  }
  const out: RuleCondition[] = [];
  for (const item of raw) {
    const parsed = parseCondition(item);
    if (parsed === null) {
      return null;
    }
    out.push(parsed);
  }
  return out;
}

function versionParts(raw: string): number[] | null {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(raw.trim());
  return match?.[1] === undefined ? null : match[1].split(".").map(Number);
}

// Negative when a < b. Null when a value is not a dotted number.
export function compareVersions(a: string, b: string): number | null {
  const left = versionParts(a);
  const right = versionParts(b);
  if (left === null || right === null) {
    return null;
  }
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function hasMedia(facts: RuleFacts, kind: string): boolean {
  if (kind === "screenshot") return facts.hasScreenshot;
  return kind === "voice" ? facts.hasVoice : facts.hasVideo;
}

export function conditionMatches(condition: RuleCondition, facts: RuleFacts): boolean {
  switch (condition.field) {
    case "type":
      return (facts.type === condition.value) === (condition.op === "is");
    case "platform":
      return (facts.platform === condition.value) === (condition.op === "is");
    case "message": {
      if (condition.op === "is_empty") return facts.message.trim().length === 0;
      if (condition.op === "is_not_empty") return facts.message.trim().length > 0;
      const found = `${facts.title}\n${facts.message}`
        .toLowerCase()
        .includes(condition.value.toLowerCase());
      return found === (condition.op === "contains");
    }
    case "email": {
      const empty = facts.email === null || facts.email.trim().length === 0;
      return empty === (condition.op === "is_empty");
    }
    case "media":
      return hasMedia(facts, condition.value) === (condition.op === "has");
    case "videoSeconds": {
      if (!facts.hasVideo || facts.videoSeconds === null) return false;
      return condition.op === "below"
        ? facts.videoSeconds < condition.value
        : facts.videoSeconds >= condition.value;
    }
    case "appVersion": {
      const order = compareVersions(facts.appVersion ?? "", condition.value);
      if (order === null) return false;
      if (condition.op === "is") return order === 0;
      return condition.op === "below" ? order < 0 : order >= 0;
    }
  }
}

export function conditionsMatch(conditions: RuleCondition[], facts: RuleFacts): boolean {
  return conditions.every((condition) => conditionMatches(condition, facts));
}

export function decideRoute(
  rules: RoutingRule[],
  defaultAction: DefaultAction,
  facts: RuleFacts,
): RoutingDecision {
  const rule = rules.find((item) => item.enabled && conditionsMatch(item.conditions, facts));
  return rule === undefined ? { action: defaultAction, rule: null } : { action: rule.action, rule };
}

// A stored rule with unreadable conditions stays off, so it never catches every report.
export function ruleFromRow(row: RuleRow): RoutingRule {
  const conditions = parseConditions(parseJsonSafe<unknown>(row.conditions_json, null));
  const channelIds =
    row.channel_ids_json === null ? null : parseJsonSafe<string[]>(row.channel_ids_json, []);
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled === 1 && conditions !== null,
    conditions: conditions ?? [],
    action: isRuleAction(row.action) ? row.action : "inbox",
    channelIds,
  };
}
