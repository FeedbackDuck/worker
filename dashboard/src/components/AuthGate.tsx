import { useEffect, useState } from "preact/hooks";
import { ApiError, type AuthMode, api, type Principal } from "../api";

type Props = {
  authMode: AuthMode;
  onAuthenticated: (mode: AuthMode, principal: Principal) => void;
};

export function AuthGate({ authMode, onAuthenticated }: Props) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [tokenRequired, setTokenRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (authMode === "setup_required") {
      api
        .setupStatus()
        .then((res) => setTokenRequired(res.tokenRequired))
        .catch(() => setTokenRequired(false));
    }
  }, [authMode]);

  async function submitLogin(event: Event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.login(password);
      onAuthenticated(res.authMode, res.principal);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError("Too many login attempts. Wait 60 seconds and try again.");
      } else {
        setError("Invalid password. Check DASHBOARD_PASSWORD or your saved setup password.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitSetup(event: Event) {
    event.preventDefault();
    setError(null);
    if (password.length < 12) {
      setError("Use at least 12 characters for the admin password.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.completeSetup(password, tokenRequired ? setupToken : undefined);
      onAuthenticated(res.authMode, res.principal);
    } catch (err) {
      if (err instanceof ApiError && err.code === "invalid_setup_token") {
        setError("Invalid SETUP_TOKEN.");
      } else if (err instanceof ApiError && err.status === 404) {
        setError("Setup is already locked. Reload to sign in.");
      } else {
        setError("Setup failed. Verify D1 migrations are applied.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      class="min-h-screen flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--fd-inset)" }}
    >
      <div
        class="w-full max-w-md border rounded-[4px] p-6"
        style={{
          backgroundColor: "var(--fd-surface)",
          borderColor: "var(--fd-rule)",
          borderTopWidth: "3px",
        }}
      >
        <div class="flex items-center gap-2.5 mb-4">
          <span
            class="w-7 h-7 rounded-[3px] grid place-items-center font-black text-sm border"
            style={{
              backgroundColor: "var(--fd-accent)",
              color: "var(--fd-on-accent)",
              borderColor: "var(--fd-accent-block)",
            }}
          >
            D
          </span>
          <div>
            <h1 class="text-base font-extrabold tracking-tight">Feedback Duck</h1>
            <p class="text-xs fd-mono" style={{ color: "var(--fd-muted)" }}>
              Triage Workbench v5.0
            </p>
          </div>
        </div>

        {authMode === "access" ? (
          <div class="space-y-3" data-testid="access-auth-notice">
            <p class="text-sm" style={{ color: "var(--fd-ink-2)" }}>
              Cloudflare Access protects this instance. Sign in through your Access domain to open
              the Dashboard.
            </p>
            <button
              type="button"
              class="fd-btn fd-btn-primary w-full"
              onClick={() => window.location.reload()}
            >
              Reload Session
            </button>
          </div>
        ) : authMode === "setup_required" ? (
          <form class="space-y-3" onSubmit={submitSetup} data-testid="setup-form">
            <p class="text-xs" style={{ color: "var(--fd-muted)" }}>
              First-run setup. Set an admin password (12+ characters). This setup route locks
              permanently once saved.
            </p>
            {tokenRequired && (
              <div>
                <label class="block text-xs font-semibold mb-1" for="setup-token">
                  Setup Token
                </label>
                <input
                  id="setup-token"
                  data-testid="setup-token-input"
                  class="fd-input fd-mono"
                  type="password"
                  required
                  value={setupToken}
                  onInput={(e) => setSetupToken((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
            )}
            <div>
              <label class="block text-xs font-semibold mb-1" for="setup-password">
                Admin Password
              </label>
              <input
                id="setup-password"
                data-testid="setup-password-input"
                class="fd-input"
                type="password"
                minLength={12}
                required
                value={password}
                onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
              />
            </div>
            <div>
              <label class="block text-xs font-semibold mb-1" for="setup-confirm">
                Confirm Password
              </label>
              <input
                id="setup-confirm"
                data-testid="setup-confirm-input"
                class="fd-input"
                type="password"
                minLength={12}
                required
                value={confirm}
                onInput={(e) => setConfirm((e.currentTarget as HTMLInputElement).value)}
              />
            </div>
            {error && (
              <p class="text-xs font-semibold" style={{ color: "var(--fd-danger)" }} role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              class="fd-btn fd-btn-primary w-full"
              disabled={busy}
              data-testid="setup-submit"
            >
              {busy ? "Saving..." : "Complete Setup"}
            </button>
          </form>
        ) : (
          <form class="space-y-3" onSubmit={submitLogin} data-testid="login-form">
            <div>
              <label class="block text-xs font-semibold mb-1" for="login-password">
                Admin Password
              </label>
              <input
                id="login-password"
                data-testid="login-password-input"
                class="fd-input"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
              />
            </div>
            {error && (
              <p class="text-xs font-semibold" style={{ color: "var(--fd-danger)" }} role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              class="fd-btn fd-btn-primary w-full"
              disabled={busy}
              data-testid="login-submit"
            >
              {busy ? "Signing in..." : "Sign In"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
