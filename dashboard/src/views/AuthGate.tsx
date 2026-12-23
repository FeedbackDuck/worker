import { useEffect, useState } from "preact/hooks";
import { ApiError, type AuthMode, api, type Principal } from "../api";
import { Duck, ErrorNote } from "../ui";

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
        setError("This password is not correct.");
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
        setError("This setup token is not correct.");
      } else if (err instanceof ApiError && err.status === 404) {
        setError("The password is already set. Reload the page and sign in.");
      } else {
        setError("Setup failed. Make sure that the D1 migrations are applied.");
      }
    } finally {
      setBusy(false);
    }
  }

  const input = (props: {
    id: string;
    label: string;
    testId: string;
    value: string;
    onValue: (value: string) => void;
    minLength?: number;
    autoComplete: string;
  }) => (
    <div class="field">
      <label for={props.id}>{props.label}</label>
      <input
        id={props.id}
        class="in"
        type="password"
        required
        minLength={props.minLength}
        autoComplete={props.autoComplete}
        data-testid={props.testId}
        value={props.value}
        onInput={(event) => props.onValue(event.currentTarget.value)}
      />
    </div>
  );

  return (
    <main class="gate">
      <div class="stack">
        <div class="line">
          <Duck />
          <h1 style={{ fontSize: "18px" }}>Feedback Duck</h1>
        </div>
        {authMode === "access" ? (
          <div class="stack" data-testid="access-auth-notice">
            <p class="small">
              Cloudflare Access protects this instance. Sign in through your Access domain.
            </p>
            <button type="button" class="btn pri" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        ) : authMode === "setup_required" ? (
          <form class="form" onSubmit={submitSetup} data-testid="setup-form">
            <p class="small mut">
              Set the admin password. This page locks after you save the password.
            </p>
            {tokenRequired &&
              input({
                id: "setup-token",
                label: "Setup token",
                testId: "setup-token-input",
                value: setupToken,
                onValue: setSetupToken,
                autoComplete: "off",
              })}
            {input({
              id: "setup-password",
              label: "Password, 12 characters or more",
              testId: "setup-password-input",
              value: password,
              onValue: setPassword,
              minLength: 12,
              autoComplete: "new-password",
            })}
            {input({
              id: "setup-confirm",
              label: "Password again",
              testId: "setup-confirm-input",
              value: confirm,
              onValue: setConfirm,
              minLength: 12,
              autoComplete: "new-password",
            })}
            <ErrorNote text={error} />
            <button type="submit" class="btn pri" disabled={busy} data-testid="setup-submit">
              Save password
            </button>
          </form>
        ) : (
          <form class="form" onSubmit={submitLogin} data-testid="login-form">
            {input({
              id: "login-password",
              label: "Password",
              testId: "login-password-input",
              value: password,
              onValue: setPassword,
              autoComplete: "current-password",
            })}
            <ErrorNote text={error} />
            <button type="submit" class="btn pri" disabled={busy} data-testid="login-submit">
              Sign in
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
