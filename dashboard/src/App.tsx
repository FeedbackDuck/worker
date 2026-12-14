import { useCallback, useEffect, useState } from "preact/hooks";
import { type AppRecord, type AuthMode, api, type Principal } from "./api";
import { AppsView } from "./components/AppsView";
import { AuthGate } from "./components/AuthGate";
import { ChannelsView } from "./components/ChannelsView";
import { InboxView } from "./components/InboxView";
import { SettingsView } from "./components/SettingsView";

type Tab = "inbox" | "apps" | "channels" | "settings";

function initialTheme(): "light" | "dark" {
  const saved = localStorage.getItem("fd-theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function App() {
  const [theme, setTheme] = useState<"light" | "dark">(initialTheme);
  const [authState, setAuthState] = useState<{
    loading: boolean;
    authMode: AuthMode;
    principal: Principal | null;
  }>({ loading: true, authMode: "password_env", principal: null });
  const [tab, setTab] = useState<Tab>("inbox");
  const [apps, setApps] = useState<AppRecord[]>([]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("fd-theme", theme);
  }, [theme]);

  const refreshApps = useCallback(async () => {
    const res = await api.listApps();
    setApps(res.apps);
  }, []);

  useEffect(() => {
    api
      .authMe()
      .then((res) => {
        if (res.ok) {
          setAuthState({ loading: false, authMode: res.authMode, principal: res.principal });
          void refreshApps();
        } else {
          setAuthState({ loading: false, authMode: res.authMode, principal: null });
        }
      })
      .catch(() => {
        setAuthState({ loading: false, authMode: "password_env", principal: null });
      });
  }, [refreshApps]);

  if (authState.loading) {
    return (
      <div class="min-h-screen grid place-items-center text-xs fd-mono">
        Loading Feedback Duck...
      </div>
    );
  }

  if (authState.principal === null) {
    return (
      <AuthGate
        authMode={authState.authMode}
        onAuthenticated={(mode, principal) => {
          setAuthState({ loading: false, authMode: mode, principal });
          void refreshApps();
        }}
      />
    );
  }

  return (
    <div class="min-h-screen flex flex-col">
      <header
        class="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b-2"
        style={{ backgroundColor: "var(--fd-surface)", borderColor: "var(--fd-rule)" }}
      >
        <div class="flex items-center gap-2.5">
          <span
            class="w-6 h-6 rounded-[3px] grid place-items-center font-black text-xs border"
            style={{
              backgroundColor: "var(--fd-accent)",
              color: "var(--fd-on-accent)",
              borderColor: "var(--fd-accent-block)",
            }}
          >
            D
          </span>
          <span class="font-extrabold tracking-tight text-sm">Feedback Duck</span>
          <span class="fd-tag fd-mono">v5.0</span>
        </div>

        <nav class="flex items-center gap-1" aria-label="Dashboard sections">
          {(
            [
              ["inbox", "Inbox"],
              ["apps", `Apps (${apps.length})`],
              ["channels", "Channels"],
              ["settings", "Settings"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              data-testid={`nav-${id}`}
              class="px-3 py-1 text-xs font-semibold rounded-[3px] border cursor-pointer"
              style={{
                backgroundColor: tab === id ? "var(--fd-inset)" : "transparent",
                color: tab === id ? "var(--fd-ink)" : "var(--fd-muted)",
                borderColor: tab === id ? "var(--fd-accent-block)" : "transparent",
              }}
            >
              {label}
            </button>
          ))}
        </nav>

        <div class="flex items-center gap-2">
          <span class="hidden md:inline text-xs fd-mono" style={{ color: "var(--fd-muted)" }}>
            {authState.principal.email ?? authState.principal.mode}
          </span>
          <button
            type="button"
            class="fd-btn py-1 px-2.5 text-xs"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            data-testid="theme-toggle"
          >
            {theme === "light" ? "Dark" : "Light"}
          </button>
          {authState.authMode !== "access" && (
            <button
              type="button"
              class="fd-btn py-1 px-2.5 text-xs"
              data-testid="logout-btn"
              onClick={async () => {
                await api.logout();
                setAuthState((prev) => ({ ...prev, principal: null }));
              }}
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      {tab === "inbox" && <InboxView apps={apps} />}
      {tab === "apps" && <AppsView apps={apps} onRefresh={refreshApps} />}
      {tab === "channels" && <ChannelsView apps={apps} onAppsRefresh={refreshApps} />}
      {tab === "settings" && <SettingsView />}
    </div>
  );
}
