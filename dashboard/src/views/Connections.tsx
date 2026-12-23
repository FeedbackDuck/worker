import { useState } from "preact/hooks";
import { api, type ChannelKind, type ConnectionRecord } from "../api";
import { countText, KIND_TEXT } from "../text";
import { ConfirmDialog, ErrorNote, Loading, PageHead, useAction, useLoad } from "../ui";

export function ConnectionsView() {
  const { data, error, reload } = useLoad(
    () => api.listConnections().then((res) => res.connections),
    [],
  );
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ConnectionRecord | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const { busy, error: actionError, run } = useAction();
  if (data === null) return <Loading error={error} />;
  return (
    <div data-testid="connections-view">
      <PageHead
        title="Connections"
        text="Accounts that destinations use. You set up each account one time."
      >
        {!adding && (
          <button
            type="button"
            class="btn pri"
            data-testid="new-connection"
            onClick={() => setAdding(true)}
          >
            New connection
          </button>
        )}
      </PageHead>
      <ErrorNote text={actionError ?? error} />
      {adding && <ConnectionForm onClose={() => setAdding(false)} onSaved={reload} />}
      <div class="box scroll">
        {data.length === 0 ? (
          <div class="empty">No connection. Add one to send reports to another tool.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Service</th>
                <th>Used by</th>
                <th>Access</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((connection) => {
                const result = tests[connection.id];
                return (
                  <tr key={connection.id}>
                    <td>
                      <b>{connection.name}</b>
                    </td>
                    <td>{KIND_TEXT[connection.kind]}</td>
                    <td class="num">{countText(connection.channelCount, "destination")}</td>
                    <td>
                      {connection.isEnvDefault ? (
                        "From the Worker settings"
                      ) : connection.hasSecret ? (
                        <span class="mono">{connection.secretHint ?? "Saved secret"}</span>
                      ) : (
                        <span class="mut">No secret</span>
                      )}
                      {result !== undefined && (
                        <div class={result.ok ? "ok" : "bad"} role="status">
                          {result.ok ? "Works" : "Failed"}: {result.detail}
                        </div>
                      )}
                    </td>
                    <td>
                      <div class="line end">
                        <button
                          type="button"
                          class="btn"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              const { result: next } = await api.testConnection(connection.id);
                              setTests((now) => ({ ...now, [connection.id]: next }));
                            })
                          }
                        >
                          Test
                        </button>
                        {!connection.isEnvDefault && (
                          <button
                            type="button"
                            class="btn danger"
                            disabled={busy}
                            onClick={() => setDeleting(connection)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {deleting !== null && (
        <ConfirmDialog
          title={`Delete the connection ${deleting.name}?`}
          action="Delete connection"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api.deleteConnection(deleting.id);
            await reload();
          }}
        >
          This deletes the saved secret. A connection that a destination uses cannot be deleted.
        </ConfirmDialog>
      )}
    </div>
  );
}

type ConfigField = { key: string; label: string; placeholder: string; optional?: boolean };
type Service = { secret: string; secretOptional?: boolean; fields: ConfigField[] };
const SERVICES: Record<ChannelKind, Service> = {
  github: {
    secret: "Access token, or the private key of a GitHub App",
    fields: [
      {
        key: "appId",
        label: "GitHub App ID. Leave it empty for an access token",
        placeholder: "123456",
        optional: true,
      },
    ],
  },
  linear: { secret: "API key", fields: [] },
  jira: {
    secret: "API token",
    fields: [
      { key: "siteUrl", label: "Site URL", placeholder: "https://your-site.atlassian.net" },
      { key: "email", label: "Account email", placeholder: "you@example.com" },
    ],
  },
  gitlab: {
    secret: "Access token",
    fields: [
      {
        key: "baseUrl",
        label: "Base URL. Leave it empty for gitlab.com",
        placeholder: "https://gitlab.example.com",
        optional: true,
      },
    ],
  },
  webhook: {
    secret: "Signing secret",
    secretOptional: true,
    fields: [{ key: "url", label: "URL", placeholder: "https://example.com/hook", optional: true }],
  },
};

function ConnectionForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<ChannelKind>("github");
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const service = SERVICES[kind];
  return (
    <form
      class="form box pad sect"
      data-testid="connection-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const config: Record<string, unknown> = {};
        for (const field of service.fields) {
          const value = (values[field.key] ?? "").trim();
          if (value !== "") config[field.key] = value;
        }
        if (kind === "github" && config.appId !== undefined) config.authType = "app";
        const saved = await run(() =>
          api.createConnection({
            kind,
            name: name.trim(),
            config,
            ...(secret.trim() === "" ? {} : { secret: secret.trim() }),
          }),
        );
        if (saved) {
          onSaved();
          onClose();
        }
      }}
    >
      <div class="field">
        <label for="conn-kind">Service</label>
        <select
          id="conn-kind"
          class="in"
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value as ChannelKind);
            setValues({});
          }}
        >
          {Object.keys(SERVICES).map((item) => (
            <option key={item} value={item}>
              {KIND_TEXT[item]}
            </option>
          ))}
        </select>
      </div>
      <div class="field">
        <label for="conn-name">Name</label>
        <input
          id="conn-name"
          class="in"
          required
          maxLength={100}
          data-testid="conn-name-input"
          value={name}
          onInput={(event) => setName(event.currentTarget.value)}
        />
      </div>
      {service.fields.map((field) => (
        <div class="field" key={field.key}>
          <label for={`conn-${field.key}`}>{field.label}</label>
          <input
            id={`conn-${field.key}`}
            class="in"
            required={!field.optional}
            placeholder={field.placeholder}
            value={values[field.key] ?? ""}
            onInput={(event) => {
              const { value } = event.currentTarget;
              setValues((now) => ({ ...now, [field.key]: value }));
            }}
          />
        </div>
      ))}
      <div class="field">
        <label for="conn-secret">
          {service.secret}
          {service.secretOptional && <span class="mut plain"> (optional)</span>}
        </label>
        <textarea
          id="conn-secret"
          class="in mono"
          required={!service.secretOptional}
          autoComplete="off"
          spellcheck={false}
          data-testid="conn-secret-input"
          style={{ WebkitTextSecurity: "disc" } as Record<string, string>}
          value={secret}
          onInput={(event) => setSecret(event.currentTarget.value)}
        />
        <p>The Worker encrypts it. The Dashboard never shows it again.</p>
      </div>
      <ErrorNote text={error} />
      <div class="line">
        <button type="submit" class="btn pri" disabled={busy} data-testid="create-conn-btn">
          Save connection
        </button>
        <button type="button" class="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
