import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { ErrorNote, Loading, PageHead, useAction, useLoad } from "../ui";

const AUTH_TEXT: Record<string, string> = {
  access: "Cloudflare Access",
  password_env: "Password from the Worker secret DASHBOARD_PASSWORD",
  password_d1: "Password from the first setup",
  setup_required: "Not set up",
};

export function SettingsView() {
  const { data, error, reload } = useLoad(() => api.getSettings().then((res) => res.settings), []);
  const [days, setDays] = useState("0");
  const [saved, setSaved] = useState(false);
  const { busy, error: actionError, run } = useAction();
  useEffect(() => {
    if (data !== null) setDays(String(data.retentionDays));
  }, [data]);
  if (data === null) return <Loading error={error} />;
  const webhookUrl = `${location.origin}/v2/github/webhook`;
  return (
    <div data-testid="settings-view">
      <PageHead title="Settings" text="These settings apply to this Feedback Duck instance." />
      <section class="sect">
        <h2>Status</h2>
        <div class="box scroll">
          <table>
            <tbody>
              <tr>
                <td>Sign-in</td>
                <td>{AUTH_TEXT[data.authMode]}</td>
              </tr>
              <tr>
                <td>Saved secrets</td>
                <td>
                  {data.vaultConfigured ? (
                    <span class="ok">Encrypted</span>
                  ) : (
                    <span class="bad">Off. Set the Worker secret ENCRYPTION_KEY.</span>
                  )}
                </td>
              </tr>
              <tr>
                <td>GitHub close sync</td>
                <td>
                  {data.githubWebhookConfigured ? (
                    <span class="ok">On</span>
                  ) : (
                    <span class="warn">Off</span>
                  )}
                </td>
              </tr>
              <tr>
                <td>Media</td>
                <td>Kept for {data.r2MediaRetentionDays} days</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section class="sect form">
        <h2>GitHub close sync</h2>
        <p class="small">
          When you close an issue on GitHub, its report closes here. When you open the issue again,
          the report opens again.
        </p>
        {!data.githubWebhookConfigured && (
          <ol class="small stack" style={{ paddingInlineStart: "20px" }}>
            <li>
              Make a random secret and save it as the Worker secret{" "}
              <span class="mono">GITHUB_WEBHOOK_SECRET</span>.
            </li>
            <li>In the settings of your GitHub App, make the webhook active.</li>
            <li>Paste the address below and the same secret.</li>
            <li>Subscribe the GitHub App to the "Issues" event.</li>
          </ol>
        )}
        <code class="code mono">{webhookUrl}</code>
      </section>
      <section class="sect">
        <h2>Report retention</h2>
        <form
          class="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await run(async () => {
              await api.updateSettings(Number(days));
              await reload();
            });
            setSaved(done);
          }}
        >
          <div class="field">
            <label for="retention">Delete reports after this number of days</label>
            <input
              id="retention"
              class="in"
              style={{ maxWidth: "140px" }}
              type="number"
              min={0}
              max={3650}
              step={1}
              required
              data-testid="retention-input"
              value={days}
              onInput={(event) => {
                setDays(event.currentTarget.value);
                setSaved(false);
              }}
            />
            <p>0 keeps every report.</p>
          </div>
          <ErrorNote text={actionError} />
          <div class="line">
            <button type="submit" class="btn pri" disabled={busy} data-testid="save-settings-btn">
              Save
            </button>
            {saved && (
              <span class="ok small" role="status">
                Saved
              </span>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
