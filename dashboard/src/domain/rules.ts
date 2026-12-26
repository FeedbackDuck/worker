import type { MessageKey, TranslateFn } from "@/i18n";
import type { RuleCondition } from "./types";

export type FieldSpec = {
  label: MessageKey;
  ops: Record<string, MessageKey>;
  values?: Record<string, MessageKey>;
  input?: { type: "text" | "number"; placeholder: MessageKey };
};

export const RULE_FIELDS: Record<string, FieldSpec> = {
  type: {
    label: "rule.field.type",
    ops: { is: "rule.op.is", is_not: "rule.op.is_not" },
    values: { bug: "type.bug", idea: "type.idea", other: "type.other" },
  },
  platform: {
    label: "rule.field.platform",
    ops: { is: "rule.op.is", is_not: "rule.op.is_not" },
    values: {
      ios: "platform.ios",
      android: "platform.android",
      web: "platform.web",
      macos: "platform.macos",
      windows: "platform.windows",
      linux: "platform.linux",
      cli: "platform.cli",
    },
  },
  message: {
    label: "rule.field.message",
    ops: {
      contains: "rule.op.contains",
      not_contains: "rule.op.not_contains",
      is_empty: "rule.op.is_empty",
      is_not_empty: "rule.op.is_not_empty",
    },
    input: { type: "text", placeholder: "rule.placeholder.message" },
  },
  email: {
    label: "rule.field.email",
    ops: {
      is_empty: "rule.op.email.is_empty",
      is_not_empty: "rule.op.email.is_not_empty",
    },
  },
  media: {
    label: "rule.field.media",
    ops: { has: "rule.op.has", has_not: "rule.op.has_not" },
    values: {
      screenshot: "rule.value.screenshot",
      voice: "rule.value.voice",
      video: "rule.value.video",
    },
  },
  videoSeconds: {
    label: "rule.field.videoSeconds",
    ops: { below: "rule.op.below", at_least: "rule.op.at_least" },
    input: { type: "number", placeholder: "rule.placeholder.seconds" },
  },
  appVersion: {
    label: "rule.field.appVersion",
    ops: {
      is: "rule.op.is",
      below: "rule.op.appVersion.below",
      at_least: "rule.op.at_least",
    },
    input: { type: "text", placeholder: "rule.placeholder.version" },
  },
};

export const needsValue = (op: string) => op !== "is_empty" && op !== "is_not_empty";

export function conditionText(t: TranslateFn, condition: RuleCondition): string {
  const spec = RULE_FIELDS[condition.field];
  if (spec === undefined) return condition.field;
  const op = spec.ops[condition.op];
  const parts = [t(spec.label).toLowerCase(), op === undefined ? condition.op : t(op)];
  if (needsValue(condition.op)) {
    const raw = String(condition.value ?? "");
    const valueKey = spec.values?.[raw];
    const value = valueKey === undefined ? raw : t(valueKey);
    parts.push(condition.field === "videoSeconds" ? `${value}${t("common.secondsSuffix")}` : value);
  }
  return parts.join(" ");
}

export function firstCondition(field: string): RuleCondition {
  const spec = RULE_FIELDS[field];
  const op = Object.keys(spec?.ops ?? {})[0] ?? "is";
  const value = Object.keys(spec?.values ?? {})[0];
  return value === undefined ? { field, op } : { field, op, value };
}
