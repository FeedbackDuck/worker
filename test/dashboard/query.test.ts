import { describe, expect, it } from "vitest";
import { parseQuery, setFilter, toApiParams } from "../../dashboard/src/query";
import { matchRoute } from "../../dashboard/src/routes";

describe("search query", () => {
  it("splits filters from words", () => {
    expect(parseQuery("is:open type:bug progress  bar")).toEqual({
      filters: { is: "open", type: "bug" },
      text: "progress bar",
    });
  });

  it("keeps unknown keys as words and ignores a filter without a value", () => {
    expect(parseQuery("http://x.example foo:bar type:")).toEqual({
      filters: {},
      text: "http://x.example foo:bar",
    });
  });

  it("changes one filter and keeps the rest", () => {
    expect(setFilter("is:open type:bug crash", "type", "idea")).toBe("is:open crash type:idea");
    expect(setFilter("is:open type:bug crash", "type", "")).toBe("is:open crash");
  });

  it("drops the status when the tab changes", () => {
    expect(setFilter("is:open status:new app:a", "is", "closed")).toBe("is:closed app:a");
  });

  it("uses the API names, and the page scope wins", () => {
    expect(toApiParams("app:a product:p sent:held hi", { appId: "b" }).toString()).toBe(
      "q=hi&productId=p&appId=b&sent=held",
    );
  });
});

describe("routes", () => {
  it("opens each page from its address", () => {
    expect(matchRoute("/")).toEqual({ view: "triage" });
    expect(matchRoute("/reports/148")).toEqual({ view: "report", number: "148" });
    expect(matchRoute("/apps/a%20b/settings")).toEqual({
      view: "scope",
      scope: "apps",
      id: "a b",
      tab: "settings",
    });
    expect(matchRoute("/products/p/routing/new")).toEqual({
      view: "rule",
      scope: "products",
      id: "p",
      ruleId: null,
    });
    expect(matchRoute("/new/app")).toEqual({ view: "newApp" });
    expect(matchRoute("/apps/a/other")).toEqual({ view: "missing" });
    expect(matchRoute("/apps/%E0%A4%A")).toMatchObject({ view: "scope" });
  });
});
