import { describe, expect, it } from "vitest";
import {
  compareVersions,
  conditionMatches,
  decideRoute,
  parseConditions,
  type RoutingRule,
  type RuleCondition,
  type RuleFacts,
  ruleFromRow,
} from "../../src/routing/rules";

const facts: RuleFacts = {
  type: "bug",
  title: "Upload stalls",
  message: "The progress bar stops at 99%",
  email: null,
  platform: "ios",
  appVersion: "1.18.2",
  hasScreenshot: true,
  hasVoice: false,
  hasVideo: true,
  videoSeconds: 4,
};

const rule = (id: string, conditions: RuleCondition[], extra: Partial<RoutingRule> = {}) => ({
  id,
  name: id,
  enabled: true,
  conditions,
  action: "send" as const,
  channelIds: null,
  ...extra,
});

describe("routing conditions", () => {
  it.each<[RuleCondition, boolean]>([
    [{ field: "type", op: "is", value: "bug" }, true],
    [{ field: "type", op: "is_not", value: "bug" }, false],
    [{ field: "platform", op: "is", value: "android" }, false],
    [{ field: "message", op: "is_empty" }, false],
    [{ field: "message", op: "is_not_empty" }, true],
    [{ field: "message", op: "contains", value: "PROGRESS" }, true],
    [{ field: "message", op: "contains", value: "upload" }, true],
    [{ field: "message", op: "not_contains", value: "crash" }, true],
    [{ field: "email", op: "is_empty" }, true],
    [{ field: "media", op: "has", value: "video" }, true],
    [{ field: "media", op: "has_not", value: "voice" }, true],
    [{ field: "videoSeconds", op: "below", value: 5 }, true],
    [{ field: "videoSeconds", op: "at_least", value: 5 }, false],
    [{ field: "appVersion", op: "below", value: "1.18.10" }, true],
    [{ field: "appVersion", op: "at_least", value: "1.18" }, true],
    [{ field: "appVersion", op: "is", value: "1.18.2" }, true],
  ])("%j is %s", (condition, expected) => {
    expect(conditionMatches(condition, facts)).toBe(expected);
  });

  it("never matches a video length without a video or a version without a number", () => {
    expect(
      conditionMatches(
        { field: "videoSeconds", op: "below", value: 5 },
        { ...facts, hasVideo: false, videoSeconds: null },
      ),
    ).toBe(false);
    expect(
      conditionMatches(
        { field: "appVersion", op: "below", value: "2.0" },
        { ...facts, appVersion: "dev" },
      ),
    ).toBe(false);
  });

  it("compares versions by number, not by text", () => {
    expect(compareVersions("1.9", "1.10")).toBeLessThan(0);
    expect(compareVersions("1.2.0", "1.2")).toBe(0);
    expect(compareVersions("beta", "1")).toBeNull();
  });

  it("rejects unknown fields, operators, and values", () => {
    expect(parseConditions([{ field: "type", op: "is", value: "crash" }])).toBeNull();
    expect(parseConditions([{ field: "type", op: "contains", value: "bug" }])).toBeNull();
    expect(parseConditions([{ field: "ip", op: "is", value: "1" }])).toBeNull();
    expect(parseConditions([{ field: "message", op: "contains", value: "  " }])).toBeNull();
    expect(
      parseConditions(Array.from({ length: 11 }, () => ({ field: "email", op: "is_empty" }))),
    ).toBeNull();
    expect(parseConditions([])).toEqual([]);
  });
});

describe("decideRoute", () => {
  it("uses the first enabled rule that matches", () => {
    const rules = [
      rule("off", [], { enabled: false }),
      rule("idea", [{ field: "type", op: "is", value: "idea" }]),
      rule("first", [{ field: "type", op: "is", value: "bug" }], { action: "hold" }),
      rule("second", []),
    ];
    expect(decideRoute(rules, "inbox", facts)).toMatchObject({
      action: "hold",
      rule: { id: "first" },
    });
    expect(decideRoute(rules.slice(0, 2), "inbox", facts)).toEqual({ action: "inbox", rule: null });
  });

  it("keeps a rule with unreadable conditions off", () => {
    const row = {
      id: "r",
      app_id: "a",
      product_id: null,
      name: "Broken",
      enabled: 1,
      position: 1,
      conditions_json: "{oops",
      action: "spam",
      channel_ids_json: null,
      created_at: "",
      updated_at: "",
    };
    expect(ruleFromRow(row).enabled).toBe(false);
  });
});
