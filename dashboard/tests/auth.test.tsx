import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./app";
import { defaultHandler, mockFetch } from "./fixtures";

const unauthenticated =
  (authMode: string, setupRequired = false) =>
  () => ({
    status: 401,
    body: { ok: false, error: "unauthorized", authMode, setupRequired },
  });

describe("auth guard", () => {
  it("redirects an unauthenticated visit to sign-in with the original target", async () => {
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return unauthenticated("password_env")();
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/reports?q=is:open");
    await screen.findByTestId("login-password-input");
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(decodeURIComponent(String(router.state.location.search.redirect))).toBe(
      "/reports?q=is:open",
    );
  });

  it("shows the Cloudflare Access notice and no password form in access mode", async () => {
    mockFetch(() => unauthenticated("access")());
    renderApp("/sign-in");
    await screen.findByTestId("access-auth-notice");
    expect(screen.queryByTestId("login-password-input")).toBeNull();
    expect(screen.getByTestId("access-reload")).toBeInTheDocument();
  });

  it("rejects an empty password on sign-in", async () => {
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return unauthenticated("password_env")();
      return defaultHandler()(url, init);
    });
    renderApp("/sign-in");
    await screen.findByTestId("login-form");
    fireEvent.click(screen.getByTestId("login-submit"));
    expect(await screen.findByText("Password")).toBeInTheDocument();
  });

  it("shows the wrong-password error from the server", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return unauthenticated("password_env")();
      if (url.pathname === "/api/auth/login") {
        return { status: 401, body: { ok: false, error: "invalid_credentials" } };
      }
      return defaultHandler()(url, init);
    });
    renderApp("/sign-in");
    await screen.findByTestId("login-form");
    fireEvent.change(screen.getByTestId("login-password-input"), {
      target: { value: "wrong-password" },
    });
    fireEvent.click(screen.getByTestId("login-submit"));
    expect(await screen.findByTestId("login-error")).toHaveTextContent(
      "This password is not correct.",
    );
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/login"))).toBe(
      true,
    );
  });

  it("signs in and opens Triage", async () => {
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return unauthenticated("password_env")();
      if (url.pathname === "/api/auth/login") {
        return {
          status: 200,
          body: {
            ok: true,
            authMode: "password_env",
            principal: { sub: "owner", email: "owner@example.com", mode: "password_env" },
          },
        };
      }
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/sign-in");
    await screen.findByTestId("login-form");
    fireEvent.change(screen.getByTestId("login-password-input"), {
      target: { value: "super-secret-admin-pass" },
    });
    fireEvent.click(screen.getByTestId("login-submit"));
    await screen.findByTestId("inbox-view");
    expect(router.state.location.pathname).toBe("/");
  });

  it("validates setup password length, confirmation, and token", async () => {
    const fetchMock = mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return unauthenticated("setup_required", true)();
      if (url.pathname === "/api/setup/status") {
        return { body: { ok: true, setupRequired: true, tokenRequired: true } };
      }
      return undefined;
    });
    renderApp("/sign-in");
    await screen.findByTestId("setup-form");
    expect(await screen.findByTestId("setup-token-input")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("setup-password-input"), {
      target: { value: "short" },
    });
    fireEvent.change(screen.getByTestId("setup-confirm-input"), {
      target: { value: "short" },
    });
    fireEvent.click(screen.getByTestId("setup-submit"));
    expect(
      await screen.findByText("Use at least 12 characters for the admin password."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("setup-password-input"), {
      target: { value: "super-secret-admin-pass" },
    });
    fireEvent.change(screen.getByTestId("setup-confirm-input"), {
      target: { value: "another-secret-password" },
    });
    fireEvent.click(screen.getByTestId("setup-submit"));
    expect(await screen.findByText("Passwords do not match.")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) => String(input).endsWith("/api/setup") && init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("signs in and returns to a filtered URL after redirect", async () => {
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return unauthenticated("password_env")();
      if (url.pathname === "/api/auth/login") {
        return {
          status: 200,
          body: {
            ok: true,
            authMode: "password_env",
            principal: { sub: "owner", email: "owner@example.com", mode: "password_env" },
          },
        };
      }
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/reports?q=is:open");
    await screen.findByTestId("login-form");
    fireEvent.change(screen.getByTestId("login-password-input"), {
      target: { value: "super-secret-admin-pass" },
    });
    fireEvent.click(screen.getByTestId("login-submit"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/reports"));
    expect(router.state.location.search).toMatchObject({ q: "is:open" });
    expect(await screen.findByTestId("inbox-view")).toBeInTheDocument();
  });

  it("shows a retry action when /api/auth/me fails with 503", async () => {
    mockFetch(() => ({ status: 503, body: { ok: false, error: "db_not_configured" } }));
    renderApp("/sign-in");
    expect(await screen.findByTestId("auth-retry-btn")).toBeInTheDocument();
  });

  it("signs out from the authenticated shell", async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.pathname === "/api/auth/logout") return { body: { ok: true } };
      return defaultHandler()(url, init);
    });
    const { router } = renderApp("/");
    await screen.findByTestId("inbox-view");
    fireEvent.click(screen.getByTestId("logout-btn"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/logout"))).toBe(
      true,
    );
  });
});
