import { beforeEach, describe, expect, it } from "vitest";
import { handleApiRequest } from "../../src/api/router";
import type { Env } from "../../src/env";
import { makeDashboardEnv, resetDatabase } from "../helpers/d1";

async function loginCookie(env: Env): Promise<string> {
  const res = await handleApiRequest(
    new Request("https://feedback.example.com/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: env.DASHBOARD_PASSWORD }),
    }),
    env,
  );
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

async function api(
  env: Env,
  cookie: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<Response> {
  return handleApiRequest(
    new Request(`https://feedback.example.com${path}`, {
      method,
      headers: {
        cookie,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : null,
    }),
    env,
  );
}

describe("Dashboard Apps, Connections, Channels, Stats, and Settings CRUD", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("creates, updates, lists, and deletes apps, connections (never leaking secrets), and channels", async () => {
    const env = makeDashboardEnv();
    const cookie = await loginCookie(env);

    // Create app
    const createAppRes = await api(env, cookie, "/api/apps", "POST", {
      id: "folderpush-ios",
      name: "FolderPush iOS",
      origins: ["https://folderpush.eslamx.com"],
    });
    expect(createAppRes.status).toBe(201);

    // Duplicate app returns 409
    const dupAppRes = await api(env, cookie, "/api/apps", "POST", {
      id: "folderpush-ios",
      name: "FolderPush Duplicate",
    });
    expect(dupAppRes.status).toBe(409);

    // Create connection with secret -> stored encrypted, never returned in plaintext
    const rawToken = "lin_api_supersecret1234567f2a";
    const createConnRes = await api(env, cookie, "/api/connections", "POST", {
      kind: "linear",
      name: "Engineering Linear",
      config: { workspace: "eslamx" },
      secret: rawToken,
    });
    expect(createConnRes.status).toBe(201);
    const connText = await createConnRes.text();
    expect(connText).not.toContain(rawToken);
    const connJson = JSON.parse(connText) as {
      connection: { id: string; secretHint: string; hasSecret: boolean };
    };
    expect(connJson.connection.hasSecret).toBe(true);
    expect(connJson.connection.secretHint).toBe("lin_••••7f2a");

    // List connections also never leaks secret_enc or plaintext
    const listConnsText = await (await api(env, cookie, "/api/connections")).text();
    expect(listConnsText).not.toContain(rawToken);
    expect(listConnsText).not.toContain("secret_enc");

    // Attach channel to app
    const createChRes = await api(env, cookie, "/api/apps/folderpush-ios/channels", "POST", {
      connectionId: connJson.connection.id,
      name: "ENG Bugs",
      target: { teamId: "team-123" },
      filterTypes: ["bug"],
    });
    expect(createChRes.status).toBe(201);
    const chJson = (await createChRes.json()) as {
      channel: { id: string; filterTypes: string[] };
    };
    expect(chJson.channel.filterTypes).toEqual(["bug"]);

    // Deleting a connection still referenced by a channel returns 409
    const delBusyConn = await api(
      env,
      cookie,
      `/api/connections/${connJson.connection.id}`,
      "DELETE",
    );
    expect(delBusyConn.status).toBe(409);

    // Patch channel + delete channel + delete connection
    const patchCh = await api(env, cookie, `/api/channels/${chJson.channel.id}`, "PATCH", {
      enabled: false,
      filterTypes: ["bug", "idea"],
    });
    expect(patchCh.status).toBe(200);
    expect((await api(env, cookie, `/api/channels/${chJson.channel.id}`, "DELETE")).status).toBe(
      200,
    );
    expect(
      (await api(env, cookie, `/api/connections/${connJson.connection.id}`, "DELETE")).status,
    ).toBe(200);

    // Update & read settings
    const patchSettings = await api(env, cookie, "/api/settings", "PATCH", { retentionDays: 180 });
    expect(patchSettings.status).toBe(200);
    expect(await patchSettings.json()).toMatchObject({
      ok: true,
      settings: { retentionDays: 180, vaultConfigured: true, r2MediaRetentionDays: 90 },
    });

    // Stats endpoint succeeds
    const statsRes = await api(env, cookie, "/api/stats");
    expect(statsRes.status).toBe(200);
    expect(await statsRes.json()).toMatchObject({
      ok: true,
      stats: { total: 0, failedDeliveries: 0 },
    });
  });
});
