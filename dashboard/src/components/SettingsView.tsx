import { useEffect, useState } from "preact/hooks";
import { api, type SettingsData } from "../api";

export function SettingsView() {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [retentionInput, setRetentionInput] = useState("0");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getSettings().then((res) => {
      setSettings(res.settings);
      setRetentionInput(String(res.settings.retentionDays));
    });
  }, []);

  async function save(event: Event) {
    event.preventDefault();
    setSavedMsg(null);
    const days = Number(retentionInput);
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      setSavedMsg("Enter a whole number between 0 and 3650.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.updateSettings(days);
      setSettings(res.settings);
      setSavedMsg("Retention setting saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="max-w-3xl mx-auto p-5 space-y-6 w-full" data-testid="settings-view">
      <div
        class="border rounded-[3px] p-4 space-y-2"
        style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-inset)" }}
      >
        <h2 class="text-sm font-extrabold">Instance Health</h2>
        <dl class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <div>
            <dt style={{ color: "var(--fd-muted)" }}>Auth Mode</dt>
            <dd class="font-bold fd-mono mt-0.5">{settings?.authMode ?? "..."}</dd>
          </div>
          <div>
            <dt style={{ color: "var(--fd-muted)" }}>AES-GCM Vault</dt>
            <dd
              class="font-bold fd-mono mt-0.5"
              style={{ color: settings?.vaultConfigured ? "var(--fd-ok)" : "var(--fd-bill)" }}
            >
              {settings?.vaultConfigured ? "Configured" : "ENCRYPTION_KEY missing"}
            </dd>
          </div>
          <div>
            <dt style={{ color: "var(--fd-muted)" }}>R2 Media Lifecycle</dt>
            <dd class="font-bold fd-mono mt-0.5">{settings?.r2MediaRetentionDays ?? 90} days</dd>
          </div>
        </dl>
      </div>

      <form
        onSubmit={save}
        class="border rounded-[3px] p-4 space-y-3"
        style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-surface)" }}
      >
        <h2 class="text-sm font-extrabold">D1 Report Retention</h2>
        <p class="text-xs" style={{ color: "var(--fd-muted)" }}>
          Set to 0 to keep D1 reports forever. Set 1 to 3650 days to purge old reports during the
          5-minute Cron run.
        </p>
        <div class="flex items-center gap-3 max-w-xs">
          <input
            type="number"
            min={0}
            max={3650}
            class="fd-input fd-mono"
            value={retentionInput}
            onInput={(e) => setRetentionInput((e.currentTarget as HTMLInputElement).value)}
            data-testid="retention-input"
          />
          <button
            type="submit"
            class="fd-btn fd-btn-primary"
            disabled={busy}
            data-testid="save-settings-btn"
          >
            Save
          </button>
        </div>
        {savedMsg && (
          <p class="text-xs font-semibold" style={{ color: "var(--fd-ok)" }}>
            {savedMsg}
          </p>
        )}
      </form>
    </div>
  );
}
