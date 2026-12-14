import { useCallback, useEffect, useState } from "preact/hooks";
import {
  ApiError,
  type AppRecord,
  api,
  type ChannelKind,
  type ChannelRecord,
  type ConnectionRecord,
  type ReportType,
} from "../api";

const KINDS: { kind: ChannelKind; label: string }[] = [
  { kind: "github", label: "GitHub Issues" },
  { kind: "linear", label: "Linear" },
  { kind: "jira", label: "Jira Cloud (v3 ADF)" },
  { kind: "gitlab", label: "GitLab Issues" },
  { kind: "webhook", label: "HMAC Generic Webhook" },
];

type Props = {
  apps: AppRecord[];
  onAppsRefresh: () => Promise<void>;
};

export function ChannelsView({ apps, onAppsRefresh }: Props) {
  const [connections, setConnections] = useState<ConnectionRecord[]>([]);
  const [selectedAppId, setSelectedAppId] = useState(apps[0]?.id ?? "");
  const [channels, setChannels] = useState<ChannelRecord[]>([]);
  const [testMessages, setTestMessages] = useState<Record<string, { ok: boolean; detail: string }>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);

  // New connection form
  const [connKind, setConnKind] = useState<ChannelKind>("linear");
  const [connName, setConnName] = useState("");
  const [connSecret, setConnSecret] = useState("");
  const [connExtra1, setConnExtra1] = useState("");
  const [connExtra2, setConnExtra2] = useState("");

  // New channel form
  const [chConnId, setChConnId] = useState("");
  const [chName, setChName] = useState("");
  const [chTarget1, setChTarget1] = useState("");
  const [chTarget2, setChTarget2] = useState("");
  const [chTypes, setChTypes] = useState<ReportType[]>(["bug", "idea", "other"]);

  const loadConnections = useCallback(async () => {
    const res = await api.listConnections();
    setConnections(res.connections);
    setChConnId((cur) =>
      cur && res.connections.some((c) => c.id === cur) ? cur : (res.connections[0]?.id ?? ""),
    );
  }, []);

  const loadChannels = useCallback(async (appId: string) => {
    if (!appId) {
      setChannels([]);
      return;
    }
    const res = await api.listAppChannels(appId);
    setChannels(res.channels);
  }, []);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  useEffect(() => {
    if (!selectedAppId && apps.length > 0) {
      setSelectedAppId(apps[0]?.id ?? "");
    }
  }, [apps, selectedAppId]);

  useEffect(() => {
    void loadChannels(selectedAppId);
  }, [selectedAppId, loadChannels]);

  async function createConnection(event: Event) {
    event.preventDefault();
    setError(null);
    const config: Record<string, unknown> = {};
    if (connKind === "github" && connExtra1.trim()) {
      config.authType = "app";
      config.appId = connExtra1.trim();
    } else if (connKind === "jira") {
      config.siteUrl = connExtra1.trim();
      config.email = connExtra2.trim();
    } else if (connKind === "gitlab" && connExtra1.trim()) {
      config.baseUrl = connExtra1.trim();
    } else if (connKind === "webhook" && connExtra1.trim()) {
      config.url = connExtra1.trim();
    }

    try {
      await api.createConnection({
        kind: connKind,
        name: connName.trim(),
        config,
        secret: connSecret.trim() || undefined,
      });
      setConnName("");
      setConnSecret("");
      setConnExtra1("");
      setConnExtra2("");
      await loadConnections();
    } catch (err) {
      setError(
        err instanceof ApiError ? `Connection error: ${err.code}` : "Failed to save connection.",
      );
    }
  }

  async function createChannel(event: Event) {
    event.preventDefault();
    setError(null);
    const conn = connections.find((c) => c.id === chConnId);
    if (!selectedAppId || !conn) return;

    const target: Record<string, unknown> = {};
    if (conn.kind === "github") target.repo = chTarget1.trim();
    else if (conn.kind === "linear") {
      target.teamId = chTarget1.trim();
      if (chTarget2.trim()) {
        target.labelIds = chTarget2
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
    } else if (conn.kind === "jira") {
      target.projectKey = chTarget1.trim();
      if (chTarget2.trim()) target.issueType = chTarget2.trim();
    } else if (conn.kind === "gitlab") {
      target.projectId = chTarget1.trim();
    } else if (conn.kind === "webhook") {
      if (chTarget1.trim()) target.url = chTarget1.trim();
    }

    try {
      await api.createAppChannel(selectedAppId, {
        connectionId: conn.id,
        name: chName.trim(),
        target,
        filterTypes: chTypes.length > 0 ? chTypes : ["bug", "idea", "other"],
      });
      setChName("");
      setChTarget1("");
      setChTarget2("");
      await Promise.all([loadChannels(selectedAppId), loadConnections(), onAppsRefresh()]);
    } catch (err) {
      setError(
        err instanceof ApiError ? `Channel error: ${err.code}` : "Failed to create channel.",
      );
    }
  }

  async function testConn(id: string) {
    const res = await api.testConnection(id);
    setTestMessages((prev) => ({ ...prev, [`conn:${id}`]: res.result }));
  }

  async function testCh(id: string) {
    const res = await api.testChannel(id);
    setTestMessages((prev) => ({ ...prev, [`ch:${id}`]: res.result }));
  }

  function toggleType(t: ReportType) {
    setChTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  }

  const selectedConn = connections.find((c) => c.id === chConnId);

  return (
    <div class="max-w-5xl mx-auto p-5 space-y-8 w-full" data-testid="channels-view">
      {error && (
        <div
          class="border rounded-[3px] p-3 text-xs font-semibold"
          style={{ borderColor: "var(--fd-danger)", color: "var(--fd-danger)" }}
        >
          {error}
        </div>
      )}

      {/* Section 1: Reusable Connections */}
      <section class="space-y-4">
        <div>
          <h2 class="text-base font-extrabold">1. Reusable Connections (AES-256-GCM Vault)</h2>
          <p class="text-xs" style={{ color: "var(--fd-muted)" }}>
            Store provider tokens once. Secrets are encrypted in D1 under ENCRYPTION_KEY and never
            returned in plaintext.
          </p>
        </div>

        <form
          onSubmit={createConnection}
          class="border rounded-[3px] p-4 space-y-3"
          style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-inset)" }}
        >
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-semibold mb-1" for="conn-kind">
                Provider
              </label>
              <select
                id="conn-kind"
                class="fd-input"
                value={connKind}
                onChange={(e) => {
                  setConnKind((e.currentTarget as HTMLSelectElement).value as ChannelKind);
                  setConnExtra1("");
                  setConnExtra2("");
                }}
              >
                {KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold mb-1" for="conn-name">
                Connection Name
              </label>
              <input
                id="conn-name"
                data-testid="conn-name-input"
                class="fd-input"
                placeholder="Engineering Linear"
                required
                value={connName}
                onInput={(e) => setConnName((e.currentTarget as HTMLInputElement).value)}
              />
            </div>
            <div>
              <label class="block text-xs font-semibold mb-1" for="conn-secret">
                {connKind === "webhook"
                  ? "HMAC Signing Secret (optional)"
                  : connKind === "github"
                    ? "PAT or GitHub App PEM"
                    : "API Key / Token"}
              </label>
              <input
                id="conn-secret"
                data-testid="conn-secret-input"
                class="fd-input fd-mono"
                type="password"
                required={connKind !== "webhook"}
                value={connSecret}
                onInput={(e) => setConnSecret((e.currentTarget as HTMLInputElement).value)}
              />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {connKind === "jira" && (
              <>
                <input
                  class="fd-input fd-mono"
                  placeholder="https://your-site.atlassian.net"
                  required
                  value={connExtra1}
                  onInput={(e) => setConnExtra1((e.currentTarget as HTMLInputElement).value)}
                />
                <input
                  class="fd-input fd-mono"
                  placeholder="Atlassian account email"
                  required
                  value={connExtra2}
                  onInput={(e) => setConnExtra2((e.currentTarget as HTMLInputElement).value)}
                />
              </>
            )}
            {connKind === "gitlab" && (
              <input
                class="fd-input fd-mono"
                placeholder="Base URL (optional, default https://gitlab.com)"
                value={connExtra1}
                onInput={(e) => setConnExtra1((e.currentTarget as HTMLInputElement).value)}
              />
            )}
            {connKind === "webhook" && (
              <input
                class="fd-input fd-mono"
                placeholder="Default HTTPS webhook URL (optional)"
                value={connExtra1}
                onInput={(e) => setConnExtra1((e.currentTarget as HTMLInputElement).value)}
              />
            )}
            {connKind === "github" && (
              <input
                class="fd-input fd-mono"
                placeholder="GitHub App ID (leave empty if using a PAT)"
                value={connExtra1}
                onInput={(e) => setConnExtra1((e.currentTarget as HTMLInputElement).value)}
              />
            )}
          </div>

          <button type="submit" class="fd-btn fd-btn-primary" data-testid="create-conn-btn">
            + Save Connection
          </button>
        </form>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {connections.map((c) => {
            const testMsg = testMessages[`conn:${c.id}`];
            return (
              <div
                key={c.id}
                class="border rounded-[3px] p-3.5 space-y-2"
                style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-surface)" }}
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-sm">{c.name}</span>
                  <span class="fd-tag">{c.kind}</span>
                </div>
                <div class="text-xs fd-mono" style={{ color: "var(--fd-muted)" }}>
                  {c.isEnvDefault
                    ? "Worker secrets (GITHUB_APP_*)"
                    : c.secretHint
                      ? `Secret: ${c.secretHint}`
                      : "No secret stored"}{" "}
                  · {c.channelCount} channels
                </div>
                {testMsg && (
                  <div
                    class="text-xs font-semibold"
                    style={{ color: testMsg.ok ? "var(--fd-ok)" : "var(--fd-danger)" }}
                  >
                    {testMsg.detail}
                  </div>
                )}
                <div class="flex gap-2 pt-1">
                  <button
                    type="button"
                    class="fd-btn py-1 px-2.5 text-xs"
                    onClick={() => testConn(c.id)}
                  >
                    Test
                  </button>
                  {!c.isEnvDefault && (
                    <button
                      type="button"
                      class="fd-btn fd-btn-danger py-1 px-2.5 text-xs"
                      onClick={async () => {
                        setError(null);
                        try {
                          await api.deleteConnection(c.id);
                          await loadConnections();
                        } catch (err) {
                          setError(
                            err instanceof ApiError
                              ? `Cannot delete: ${err.code}`
                              : "Delete failed",
                          );
                        }
                      }}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Per-App Channels */}
      <section class="space-y-4 pt-4 border-t-2" style={{ borderColor: "var(--fd-rule)" }}>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-extrabold">2. Per-App Channel Routing</h2>
            <p class="text-xs" style={{ color: "var(--fd-muted)" }}>
              Attach 0 to 10 channels to each app and filter by report type.
            </p>
          </div>
          <select
            class="fd-input w-auto font-semibold fd-mono"
            value={selectedAppId}
            onChange={(e) => setSelectedAppId((e.currentTarget as HTMLSelectElement).value)}
            data-testid="channel-app-select"
          >
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id}
              </option>
            ))}
          </select>
        </div>

        {selectedAppId && connections.length > 0 && (
          <form
            onSubmit={createChannel}
            class="border rounded-[3px] p-4 space-y-3"
            style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-inset)" }}
          >
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                class="fd-input"
                value={chConnId}
                onChange={(e) => {
                  setChConnId((e.currentTarget as HTMLSelectElement).value);
                  setChTarget1("");
                  setChTarget2("");
                }}
              >
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.kind})
                  </option>
                ))}
              </select>
              <input
                class="fd-input"
                placeholder="Channel label (e.g. ENG Bugs)"
                required
                value={chName}
                onInput={(e) => setChName((e.currentTarget as HTMLInputElement).value)}
              />
              <input
                class="fd-input fd-mono"
                required={selectedConn?.kind !== "webhook"}
                placeholder={
                  selectedConn?.kind === "github"
                    ? "owner/repo"
                    : selectedConn?.kind === "linear"
                      ? "Linear teamId"
                      : selectedConn?.kind === "jira"
                        ? "Jira projectKey (e.g. PROJ)"
                        : selectedConn?.kind === "gitlab"
                          ? "GitLab project ID or group/repo"
                          : "Webhook HTTPS URL override"
                }
                value={chTarget1}
                onInput={(e) => setChTarget1((e.currentTarget as HTMLInputElement).value)}
              />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex items-center gap-4 text-xs">
                <span class="font-semibold">Report types:</span>
                {(["bug", "idea", "other"] as ReportType[]).map((t) => (
                  <label key={t} class="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={chTypes.includes(t)}
                      onChange={() => toggleType(t)}
                    />
                    <span class="uppercase font-semibold">{t}</span>
                  </label>
                ))}
              </div>
              <button type="submit" class="fd-btn fd-btn-primary">
                + Attach Channel
              </button>
            </div>
          </form>
        )}

        <div class="space-y-2">
          {channels.map((ch) => {
            const testMsg = testMessages[`ch:${ch.id}`];
            return (
              <div
                key={ch.id}
                class="border rounded-[3px] p-3 flex flex-wrap items-center justify-between gap-3"
                style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-surface)" }}
              >
                <div class="space-y-1">
                  <div class="flex items-center gap-2">
                    <span class="font-bold text-sm">{ch.name}</span>
                    <span class="fd-tag">{ch.connectionKind}</span>
                    <span class="text-xs fd-mono" style={{ color: "var(--fd-muted)" }}>
                      {JSON.stringify(ch.target)}
                    </span>
                  </div>
                  <div class="text-xs" style={{ color: "var(--fd-muted)" }}>
                    Types: {ch.filterTypes.join(", ")} · Connection: {ch.connectionName}
                  </div>
                  {testMsg && (
                    <div
                      class="text-xs font-semibold"
                      style={{ color: testMsg.ok ? "var(--fd-ok)" : "var(--fd-danger)" }}
                    >
                      {testMsg.detail}
                    </div>
                  )}
                </div>
                <div class="flex gap-1.5">
                  <button
                    type="button"
                    class="fd-btn py-1 px-2 text-xs"
                    style={{ color: ch.enabled ? "var(--fd-ok)" : "var(--fd-bill)" }}
                    onClick={async () => {
                      await api.updateChannel(ch.id, { enabled: !ch.enabled });
                      await loadChannels(selectedAppId);
                    }}
                  >
                    {ch.enabled ? "Enabled" : "Paused"}
                  </button>
                  <button
                    type="button"
                    class="fd-btn py-1 px-2 text-xs"
                    onClick={() => testCh(ch.id)}
                  >
                    Test Channel
                  </button>
                  <button
                    type="button"
                    class="fd-btn fd-btn-danger py-1 px-2 text-xs"
                    onClick={async () => {
                      await api.deleteChannel(ch.id);
                      await Promise.all([
                        loadChannels(selectedAppId),
                        loadConnections(),
                        onAppsRefresh(),
                      ]);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
