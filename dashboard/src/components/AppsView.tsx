import { useState } from "preact/hooks";
import { ApiError, type AppRecord, api } from "../api";

type Props = {
  apps: AppRecord[];
  onRefresh: () => Promise<void>;
};

export function AppsView({ apps, onRefresh }: Props) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [originsText, setOriginsText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function createApp(event: Event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const origins = originsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      await api.createApp({ id: id.trim(), name: name.trim(), origins });
      setId("");
      setName("");
      setOriginsText("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `Error: ${err.code}` : "Failed to create app.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleApp(app: AppRecord) {
    await api.updateApp(app.id, { enabled: !app.enabled });
    await onRefresh();
  }

  async function removeApp(appId: string) {
    await api.deleteApp(appId);
    await onRefresh();
  }

  function copySnippet(appId: string) {
    const endpoint = `${window.location.origin}/v2/feedback`;
    const snippet = `FeedbackDuckConfig(endpoint: "${endpoint}", appId: "${appId}")`;
    navigator.clipboard?.writeText(snippet);
    setCopiedId(appId);
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div class="max-w-5xl mx-auto p-5 space-y-6 w-full" data-testid="apps-view">
      <form
        onSubmit={createApp}
        class="border rounded-[3px] p-4 space-y-3"
        style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-inset)" }}
      >
        <h2 class="text-sm font-extrabold">Register App</h2>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-semibold mb-1" for="app-id">
              appId (public slug)
            </label>
            <input
              id="app-id"
              data-testid="app-id-input"
              class="fd-input fd-mono"
              placeholder="folderpush-ios"
              required
              value={id}
              onInput={(e) => setId((e.currentTarget as HTMLInputElement).value)}
            />
          </div>
          <div>
            <label class="block text-xs font-semibold mb-1" for="app-name">
              Display Name
            </label>
            <input
              id="app-name"
              data-testid="app-name-input"
              class="fd-input"
              placeholder="FolderPush iOS"
              required
              value={name}
              onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
            />
          </div>
          <div>
            <label class="block text-xs font-semibold mb-1" for="app-origins">
              Allowed Browser Origins (optional, CSV)
            </label>
            <input
              id="app-origins"
              class="fd-input fd-mono"
              placeholder="https://app.example.com"
              value={originsText}
              onInput={(e) => setOriginsText((e.currentTarget as HTMLInputElement).value)}
            />
          </div>
        </div>
        {error && (
          <p class="text-xs font-semibold" style={{ color: "var(--fd-danger)" }}>
            {error}
          </p>
        )}
        <button
          type="submit"
          class="fd-btn fd-btn-primary"
          disabled={busy}
          data-testid="create-app-btn"
        >
          {busy ? "Saving..." : "+ Register App"}
        </button>
      </form>

      <div class="overflow-x-auto border rounded-[3px]" style={{ borderColor: "var(--fd-border)" }}>
        <table class="w-full text-xs border-collapse">
          <thead>
            <tr
              class="border-b text-left"
              style={{ backgroundColor: "var(--fd-inset)", borderColor: "var(--fd-border)" }}
            >
              <th class="p-2.5 font-bold uppercase text-[10.5px]">App</th>
              <th class="p-2.5 font-bold uppercase text-[10.5px]">Origins</th>
              <th class="p-2.5 font-bold uppercase text-[10.5px]">Channels</th>
              <th class="p-2.5 font-bold uppercase text-[10.5px]">Reports</th>
              <th class="p-2.5 font-bold uppercase text-[10.5px]">Kill Switch</th>
              <th class="p-2.5 font-bold uppercase text-[10.5px]">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y" style={{ borderColor: "var(--fd-border)" }}>
            {apps.length === 0 ? (
              <tr>
                <td colSpan={6} class="p-6 text-center" style={{ color: "var(--fd-muted)" }}>
                  No apps registered yet. Create one above or run `bun run migrate:apps-json`.
                </td>
              </tr>
            ) : (
              apps.map((app) => (
                <tr key={app.id}>
                  <td class="p-2.5">
                    <div class="font-bold">{app.name}</div>
                    <div class="fd-mono" style={{ color: "var(--fd-muted)" }}>
                      {app.id}
                    </div>
                  </td>
                  <td class="p-2.5 fd-mono" style={{ color: "var(--fd-muted)" }}>
                    {app.origins.length > 0 ? app.origins.join(", ") : "Native only"}
                  </td>
                  <td class="p-2.5 fd-num">{app.channelCount}</td>
                  <td class="p-2.5 fd-num">{app.reportCount}</td>
                  <td class="p-2.5">
                    <button
                      type="button"
                      class="fd-btn py-1 px-2 text-xs"
                      style={{ color: app.enabled ? "var(--fd-ok)" : "var(--fd-bill)" }}
                      onClick={() => toggleApp(app)}
                    >
                      {app.enabled ? "Enabled" : "Disabled"}
                    </button>
                  </td>
                  <td class="p-2.5">
                    <div class="flex gap-1.5">
                      <button
                        type="button"
                        class="fd-btn py-1 px-2 text-xs"
                        onClick={() => copySnippet(app.id)}
                      >
                        {copiedId === app.id ? "Copied" : "Copy SDK"}
                      </button>
                      <button
                        type="button"
                        class="fd-btn fd-btn-danger py-1 px-2 text-xs"
                        onClick={() => removeApp(app.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
