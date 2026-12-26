import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/domain/errors";
import { api, setUnauthorizedHandler } from "@/infrastructure/api";
import { mockFetch } from "./fixtures";

describe("API client", () => {
  afterEach(() => {
    setUnauthorizedHandler(null);
  });

  it("sends JSON mutations with credentials", async () => {
    const fetchMock = mockFetch(() => ({ body: { ok: true } }));
    await api.updateSettings(30);
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.credentials).toBe("include");
    expect(init?.method).toBe("PATCH");
    const headers = init?.headers;
    expect(headers).toBeInstanceOf(Headers);
    expect(headers instanceof Headers ? headers.get("content-type") : null).toBe(
      "application/json",
    );
  });

  it("calls the unauthorized handler on 401 for a protected route", async () => {
    mockFetch(() => ({ status: 401, body: { ok: false, error: "unauthorized" } }));
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    await expect(api.listApps()).rejects.toEqual(new ApiError(401, "unauthorized"));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not call the unauthorized handler on a 401 login failure", async () => {
    mockFetch(() => ({ status: 401, body: { ok: false, error: "invalid_credentials" } }));
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    await expect(api.login("wrong")).rejects.toMatchObject({ status: 401 });
    expect(handler).not.toHaveBeenCalled();
  });
});
