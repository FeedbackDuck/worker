import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./app";
import { app, connection, defaultHandler, mockFetch, product, report } from "./fixtures";

describe("Triage and reports", () => {
  it("renders the Triage list, export links, and bulk actions", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/reports/bulk") {
        return { body: { ok: true, noDestination: 0, skipped: 0, unchanged: 0 } };
      }
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/");
    await screen.findByTestId("inbox-view");
    expect(await screen.findByTestId("report-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("report-link-1")).toHaveTextContent("Login button does nothing");
    expect(screen.getByTestId("export-csv")).toHaveAttribute(
      "href",
      expect.stringContaining("format=csv"),
    );
    expect(screen.getByTestId("inbox-search")).toHaveValue("is:open status:new");

    fireEvent.click(screen.getByTestId("select-report-1"));
    expect(await screen.findByTestId("bulk-bar")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("bulk-send"));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes("/api/reports/bulk")),
      ).toBe(true);
    });
    expect(router.state.location.pathname).toBe("/");
  });

  it("selects all rows from the toolbar checkbox", async () => {
    mockFetch();
    renderApp("/");
    await screen.findByTestId("report-row-1");
    fireEvent.click(screen.getByTestId("select-all-reports"));
    expect(await screen.findByTestId("bulk-bar")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("bulk-clear"));
    await waitFor(() => expect(screen.queryByTestId("bulk-bar")).toBeNull());
  });

  it("opens a saved view from the command menu", async () => {
    mockFetch();
    const { router } = renderApp("/");
    await screen.findByTestId("inbox-view");
    fireEvent.click(screen.getByTestId("command-menu-trigger"));
    fireEvent.click(await screen.findByTestId("command-view-view-1"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/reports"));
    expect(router.state.location.search).toMatchObject({ q: "is:open sent:held" });
    expect(await screen.findByRole("heading", { name: "Needs approval" })).toBeInTheDocument();
  });

  it("coerces a numeric q search param to text", async () => {
    mockFetch();
    renderApp("/reports?q=42");
    expect(await screen.findByTestId("inbox-search")).toHaveValue("42");
  });

  it("navigates to reports after deleting a report without refetching the deleted detail", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/reports/rpt-1" && init.method === "DELETE") {
        return { body: { ok: true } };
      }
      if (url.pathname === "/api/reports/rpt-1" && init.method === "GET") {
        return { body: { ok: true, ...reportDetailFixture() } };
      }
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/reports/1");
    await screen.findByTestId("report-detail");
    fireEvent.click(screen.getByTestId("detail-delete"));
    fireEvent.click(await screen.findByTestId("confirm-action"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/reports"));
    const calls = fetchMock.mock.calls.map(([input, init]) => ({
      url: String(input),
      method: init?.method ?? "GET",
    }));
    const deleteIndex = calls.findIndex((call) => call.method === "DELETE");
    expect(deleteIndex).toBeGreaterThanOrEqual(0);
    expect(
      calls
        .slice(deleteIndex + 1)
        .some((call) => call.method === "GET" && call.url.endsWith("/api/reports/rpt-1")),
    ).toBe(false);
  });

  it("writes the search query to the route search when the filter tab changes", async () => {
    mockFetch();
    const { router } = renderApp("/reports");
    await screen.findByTestId("reports-view".replace("reports-view", "inbox-view"));
    fireEvent.click(screen.getByTestId("tab-closed"));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ q: "is:closed" }));
  });

  it("shows the saved view title and delete control", async () => {
    mockFetch();
    renderApp("/reports?q=is:open+sent:held");
    expect(await screen.findByTestId("delete-view-btn")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Needs approval" })).toBeInTheDocument();
  });

  it("renders a report detail with approval banner, timeline, and note form", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/reports/rpt-1/notes" && init.method === "POST") {
        return {
          body: {
            ok: true,
            note: {
              id: "note-2",
              reportId: "rpt-1",
              author: "owner",
              body: "Second note",
              createdAt: "2026-12-20T12:00:00.000Z",
            },
          },
        };
      }
      if (url.pathname === "/api/reports/rpt-1" && init.method === "GET") {
        return { body: { ok: true, ...reportDetailFixture() } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/reports/1");
    await screen.findByTestId("report-detail");
    expect(screen.getByText("Login button does nothing")).toBeInTheDocument();
    expect(screen.getByTestId("approval-banner")).toBeInTheDocument();
    expect(screen.getByTestId("report-timeline")).toBeInTheDocument();
    expect(screen.getByTestId("detail-status-select")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("note-input"), { target: { value: "Second note" } });
    fireEvent.click(screen.getByTestId("note-submit"));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input]) => String(input).includes("/notes"));
      expect(call).toBeDefined();
      expect(String(call?.[1]?.body)).toContain("Second note");
    });
  });
});

describe("Deliveries, connections, and settings", () => {
  it("renders deliveries and toggles the failed filter in the URL", async () => {
    const fetchMock = mockFetch();
    const { router } = renderApp("/deliveries");
    await screen.findByTestId("deliveries-view");
    expect(screen.getByTestId("delivery-row-del-2")).toBeInTheDocument();
    expect(screen.getByTestId("retry-failed")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("deliveries-tab-failed"));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ state: "failed" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([input]) => String(input).includes("state=failed"))).toBe(
        true,
      ),
    );
  });

  it("renders connections and opens the masked connection form", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/connections" && init.method === "POST") {
        return { body: { ok: true, connection } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/connections");
    await screen.findByTestId("connection-row-conn-1");
    fireEvent.click(screen.getByTestId("new-connection"));
    const form = await screen.findByTestId("connection-form");
    expect(form).toBeInTheDocument();
    const secret = screen.getByTestId("conn-secret-input");
    expect(secret).toHaveClass("secret-masked");
    expect(secret).toHaveAttribute("autocomplete", "off");
    expect(secret).toHaveAttribute("spellcheck", "false");
    fireEvent.change(screen.getByTestId("conn-name-input"), { target: { value: "GitHub App" } });
    fireEvent.change(screen.getByTestId("conn-secret-input"), { target: { value: "ghp_secret" } });
    fireEvent.click(screen.getByTestId("create-conn-btn"));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes("/api/connections")),
      ).toBe(true);
    });
  });

  it("loads settings and saves report retention", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/settings" && init.method === "PATCH") {
        return {
          body: {
            ok: true,
            settings: {
              authMode: "password_env",
              retentionDays: 30,
              vaultConfigured: true,
              githubWebhookConfigured: true,
              r2MediaRetentionDays: 90,
            },
          },
        };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/settings");
    await screen.findByTestId("settings-view");
    const input = screen.getByTestId("retention-input");
    expect(input).toHaveValue(0);
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.click(screen.getByTestId("save-settings-btn"));
    expect(await screen.findByTestId("settings-saved")).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(String(patch?.[1]?.body)).toContain("30");
  });
});

describe("Routing, scope, and create forms", () => {
  it("renders routing rules and destinations, and toggles a rule", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/rules/rule-1" && init.method === "PATCH") {
        return { body: { ok: true } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/apps/demo-ios/routing");
    await screen.findByTestId("routing-view");
    expect(screen.getByTestId("rule-rule-1")).toBeInTheDocument();
    expect(screen.getByTestId("channel-row-chan-1")).toBeInTheDocument();
    expect(screen.getByTestId("new-rule")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("toggle-rule-rule-1"));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/rules/rule-1") && init?.method === "PATCH",
        ),
      ).toBe(true);
    });
  });

  it("renders the product app list and product settings", async () => {
    mockFetch((url, init) => {
      if (url.pathname === "/api/products/demo" && init.method === "PATCH") {
        return { body: { ok: true, product } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/products/demo");
    await screen.findByTestId("product-app-row-demo-ios");
    expect(screen.getByTestId("product-view-reports")).toBeInTheDocument();
  });

  it("creates an app and opens its routing tab", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/apps" && init.method === "POST") {
        return { body: { ok: true, app } };
      }
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/new/app?product=demo");
    await screen.findByTestId("new-app-form");
    fireEvent.change(screen.getByTestId("app-name-input"), { target: { value: "Demo iOS" } });
    fireEvent.change(screen.getByTestId("app-id-input"), { target: { value: "demo-ios" } });
    fireEvent.click(screen.getByTestId("create-app-btn"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/apps/demo-ios/routing"));
    const post = fetchMock.mock.calls.find(
      ([input, init]) => String(input).includes("/api/apps") && init?.method === "POST",
    );
    expect(String(post?.[1]?.body)).toContain('"id":"demo-ios"');
  });

  it("creates a product from the new product form", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/products" && init.method === "POST") {
        return { body: { ok: true, product } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/new/product");
    await screen.findByTestId("new-product-form");
    fireEvent.change(screen.getByTestId("product-name-input"), { target: { value: "Demo" } });
    fireEvent.click(screen.getByTestId("create-product-btn"));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) => String(input).includes("/api/products") && init?.method === "POST",
        ),
      ).toBe(true);
    });
  });

  it("resets app settings state when the app changes", async () => {
    mockFetch();
    const { router } = renderApp("/apps/demo-ios/settings");
    await screen.findByTestId("app-settings");
    const input = screen.getByTestId("app-name-input");
    expect(input).toHaveValue("Demo iOS");
    fireEvent.change(input, { target: { value: "Changed name" } });
    await act(async () => {
      await router.navigate({ to: "/apps/$id/settings", params: { id: "demo-android" } });
    });
    await waitFor(() => expect(screen.getByTestId("app-name-input")).toHaveValue("Demo Android"));
  });

  it("invalidates the routing cache after a rule save", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/rules/rule-1" && init.method === "PATCH") {
        return { body: { ok: true } };
      }
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/apps/demo-ios/routing/rule-1");
    await screen.findByTestId("rule-editor");
    fireEvent.change(screen.getByTestId("rule-name"), { target: { value: "Bugs wait again" } });
    fireEvent.click(screen.getByTestId("save-rule"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/apps/demo-ios/routing"));
    const routingGets = fetchMock.mock.calls.filter(
      ([input, init]) =>
        String(input).includes("/api/routing") && (init?.method ?? "GET") === "GET",
    );
    expect(routingGets.length).toBeGreaterThanOrEqual(2);
  });

  it("resets rule editor state when the rule changes", async () => {
    mockFetch();
    const { router } = renderApp("/apps/demo-ios/routing/rule-1");
    await screen.findByTestId("rule-editor");
    expect(screen.getByTestId("rule-name")).toHaveValue("Bugs wait");
    fireEvent.change(screen.getByTestId("rule-name"), { target: { value: "Edited" } });
    await act(async () => {
      await router.navigate({
        to: "/apps/$id/routing/$ruleId",
        params: { id: "demo-ios", ruleId: "rule-2" },
      });
    });
    await waitFor(() => expect(screen.getByTestId("rule-name")).toHaveValue("Ideas wait"));
  });

  it("requires the app ID before deleting an app", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/apps/demo-ios" && init.method === "DELETE") {
        return { body: { ok: true } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/apps/demo-ios/settings");
    await screen.findByTestId("app-settings");
    expect(screen.getByTestId("app-name-input")).toHaveValue("Demo iOS");
    fireEvent.click(screen.getByTestId("delete-app"));
    const action = await screen.findByTestId("confirm-action");
    expect(action).toBeDisabled();
    fireEvent.change(screen.getByTestId("confirm-typed"), { target: { value: "demo-ios" } });
    expect(action).toBeEnabled();
    fireEvent.click(action);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/apps/demo-ios?confirm=demo-ios") &&
            init?.method === "DELETE",
        ),
      ).toBe(true);
    });
  });

  it("switches locale and direction to Arabic from the config drawer", async () => {
    mockFetch();
    renderApp("/");
    await screen.findByTestId("inbox-view");
    fireEvent.click(screen.getByTestId("config-open"));
    await screen.findByTestId("config-drawer");
    fireEvent.click(screen.getByTestId("config-language-ar"));
    await waitFor(() => expect(document.documentElement.getAttribute("dir")).toBe("rtl"));
    expect(document.documentElement.getAttribute("lang")).toBe("ar");
  });
});

function reportDetailFixture() {
  return {
    report,
    notes: [],
    deliveries: [],
    events: [],
    original: null,
    duplicates: [],
  };
}

void report;
