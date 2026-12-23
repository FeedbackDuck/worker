import { useState } from "preact/hooks";
import {
  api,
  type ChannelRecord,
  type DefaultAction,
  type ReportType,
  type RoutingData,
  type RuleRecord,
  type RuleScope,
} from "../api";
import { useConsole } from "../console";
import { type Scope, scopePath } from "../router";
import { ACTION_TEXT, conditionText, countText, KIND_TEXT, TYPE_TEXT, targetText } from "../text";
import {
  ConfirmDialog,
  ErrorNote,
  Icon,
  Link,
  Loading,
  PageHead,
  Switch,
  useAction,
  useLoad,
} from "../ui";

export const ruleScope = (scope: Scope, id: string): RuleScope =>
  scope === "apps" ? { appId: id } : { productId: id };

const loadChannels = (scope: Scope, id: string) =>
  scope === "apps" ? api.listAppChannels(id).then((res) => res.channels) : Promise.resolve([]);

export function RoutingView({ scope, id }: { scope: Scope; id: string }) {
  const { apps, productOf, refresh } = useConsole();
  const { data, error, reload } = useLoad(
    () =>
      Promise.all([api.getRouting(ruleScope(scope, id)), loadChannels(scope, id)]).then(
        ([routing, channels]) => ({ routing, channels }),
      ),
    [scope, id],
  );
  const { busy, error: actionError, run } = useAction();
  if (data === null) return <Loading error={error} />;

  const { routing, channels } = data;
  const app = scope === "apps" ? apps.find((item) => item.id === id) : undefined;
  const product = productOf(app);
  const sharedBy = apps.filter((item) => item.productId === (product?.id ?? id)).length;
  const own = routing.rules.filter((rule) => (scope === "apps") === (rule.scope === "app"));
  const active = channels.filter((channel) => channel.enabled);
  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      try {
        await action();
      } finally {
        await reload();
      }
    });
  function move(rule: RuleRecord, step: number) {
    const ids = own.map((item) => item.id);
    const from = ids.indexOf(rule.id);
    ids.splice(from, 1);
    ids.splice(from + step, 0, rule.id);
    void change(() => api.reorderRules(ruleScope(scope, id), ids));
  }
  const { sampleSize } = routing.preview;

  return (
    <div data-testid="routing-view">
      <PageHead
        title={scope === "apps" ? "Routing rules" : "Shared rules"}
        text={
          scope === "apps"
            ? "Rules run from top to bottom. The first rule that matches decides."
            : `These rules run first for ${countText(sharedBy, "app")} of this product.`
        }
      >
        <Link class="btn pri" href={scopePath(scope, id, "/routing/new")} data-testid="new-rule">
          New rule
        </Link>
      </PageHead>
      <ErrorNote text={actionError ?? error} />
      {scope === "apps" && active.length === 0 && (
        <div class="hold info">
          <Icon name="inbox" class="mut" />
          <div>
            <b>This app has no active destination</b>
            <div class="mut small">Reports stay in the inbox until you add one below.</div>
          </div>
        </div>
      )}
      <div class="box sect">
        {routing.rules.map((rule, index) => {
          const position = own.indexOf(rule);
          return (
            <RuleRow
              key={rule.id}
              rule={rule}
              number={index + 1}
              href={
                rule.scope === "app" || scope === "products"
                  ? scopePath(scope, id, `/routing/${rule.id}`)
                  : scopePath("products", product?.id ?? "", `/routing/${rule.id}`)
              }
              shared={
                scope === "apps" && rule.scope === "product"
                  ? `shared by all ${product?.name ?? ""} apps`
                  : null
              }
              channels={channels}
              preview={routing.preview}
              busy={busy}
              onToggle={() => change(() => api.updateRule(rule.id, { enabled: !rule.enabled }))}
              onUp={position > 0 ? () => move(rule, -1) : null}
              onDown={position >= 0 && position < own.length - 1 ? () => move(rule, 1) : null}
            />
          );
        })}
        <div class="rule rest">
          <span />
          <div>
            <h3>Everything else</h3>
            {scope === "products" ? (
              <div class="s">The rules of each app decide.</div>
            ) : (
              <div class="s">
                <select
                  class="in"
                  style={{ maxWidth: "260px" }}
                  aria-label="Action for everything else"
                  data-testid="default-action"
                  value={routing.defaultAction}
                  disabled={busy}
                  onChange={(event) => {
                    const defaultAction = event.currentTarget.value as DefaultAction;
                    void change(async () => {
                      await api.updateApp(id, { defaultAction });
                      await refresh();
                    });
                  }}
                >
                  {(["send", "hold", "inbox"] as const).map((action) => (
                    <option key={action} value={action}>
                      {ACTION_TEXT[action]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div class="meta num">
              {sampleSize === 0
                ? "No reports yet"
                : `Matches ${routing.preview.unmatched} of the last ${countText(sampleSize, "report")}`}
            </div>
          </div>
          <span />
        </div>
      </div>
      {scope === "apps" && (
        <Destinations appId={id} channels={channels} busy={busy} change={change} />
      )}
    </div>
  );
}

function RuleRow(props: {
  rule: RuleRecord;
  number: number;
  href: string;
  shared: string | null;
  channels: ChannelRecord[];
  preview: RoutingData["preview"];
  busy: boolean;
  onToggle: () => void;
  onUp: (() => void) | null;
  onDown: (() => void) | null;
}) {
  const { rule, preview, channels } = props;
  const names = rule.channelIds?.map(
    (channelId) => channels.find((item) => item.id === channelId)?.name ?? null,
  );
  const lost =
    names?.every((name) => name === null) === true ||
    (names !== undefined &&
      rule.channelIds?.every(
        (channelId) => channels.find((item) => item.id === channelId)?.enabled !== true,
      ));
  return (
    <div class={`rule ${rule.enabled ? "" : "off"}`} data-testid={`rule-${rule.id}`}>
      <span class="mut num">{props.number}</span>
      <div>
        <h3>
          <Link class="lk" href={props.href}>
            {rule.name}
          </Link>
          {props.shared !== null && <span class="mut plain"> · {props.shared}</span>}
        </h3>
        <div class="s">
          {rule.conditions.length === 0 ? (
            "For every report"
          ) : (
            <>
              When{" "}
              {rule.conditions.map((condition, index) => (
                <span key={`${condition.field}-${condition.op}-${condition.value ?? ""}`}>
                  {index > 0 && " and "}
                  <span class="tok">{conditionText(condition)}</span>
                </span>
              ))}
            </>
          )}
        </div>
        <div class="s">
          {ACTION_TEXT[rule.action]}
          {names !== undefined && (
            <>
              : <b>{names.map((name) => name ?? "deleted destination").join(", ")}</b>
            </>
          )}
        </div>
        {lost && (
          <div class="s warn">
            No active destination is left in this rule. Reports stay in the inbox.
          </div>
        )}
        <div class="meta num">
          {!rule.enabled
            ? "Off"
            : preview.sampleSize === 0
              ? "No reports yet"
              : `Matches ${preview.byRule[rule.id] ?? 0} of the last ${countText(preview.sampleSize, "report")}`}
        </div>
      </div>
      <div class="line">
        {(props.onUp !== null || props.onDown !== null) && (
          <>
            <button
              type="button"
              class="btn icon"
              aria-label={`Move ${rule.name} up`}
              disabled={props.busy || props.onUp === null}
              onClick={() => props.onUp?.()}
            >
              <Icon name="up" />
            </button>
            <button
              type="button"
              class="btn icon"
              aria-label={`Move ${rule.name} down`}
              disabled={props.busy || props.onDown === null}
              onClick={() => props.onDown?.()}
            >
              <Icon name="down" />
            </button>
          </>
        )}
        <Switch
          on={rule.enabled}
          label={rule.name}
          disabled={props.busy}
          onToggle={props.onToggle}
        />
      </div>
    </div>
  );
}

function Destinations(props: {
  appId: string;
  channels: ChannelRecord[];
  busy: boolean;
  change: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { refresh } = useConsole();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ChannelRecord | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const { appId, channels, busy, change } = props;
  return (
    <section class="sect">
      <div class="line">
        <h2>Destinations</h2>
        <span class="sp" />
        {!adding && (
          <button
            type="button"
            class="btn"
            data-testid="add-destination"
            onClick={() => setAdding(true)}
          >
            Add destination
          </button>
        )}
      </div>
      {adding && (
        <DestinationForm
          appId={appId}
          onClose={() => setAdding(false)}
          onSaved={() => change(refresh)}
        />
      )}
      <div class="box scroll">
        {channels.length === 0 ? (
          <div class="empty">No destination. Reports stay in the inbox.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Sends to</th>
                <th>Accepts</th>
                <th>Active</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {channels.map((channel) => {
                const result = tests[channel.id];
                return (
                  <tr key={channel.id}>
                    <td>
                      <b>{channel.name}</b>
                      <div class="mut">{channel.connectionName}</div>
                    </td>
                    <td>
                      {KIND_TEXT[channel.connectionKind]}
                      <div class="mono">{targetText(channel.target)}</div>
                      {result !== undefined && (
                        <div class={result.ok ? "ok" : "bad"} role="status">
                          {result.ok ? "Works" : "Failed"}: {result.detail}
                        </div>
                      )}
                    </td>
                    <td>{channel.filterTypes.map((type) => TYPE_TEXT[type]).join(", ")}</td>
                    <td>
                      <Switch
                        on={channel.enabled}
                        label={`Send to ${channel.name}`}
                        disabled={busy}
                        onToggle={() =>
                          change(() => api.updateChannel(channel.id, { enabled: !channel.enabled }))
                        }
                      />
                    </td>
                    <td>
                      <div class="line end">
                        <button
                          type="button"
                          class="btn"
                          disabled={busy}
                          onClick={() =>
                            change(async () => {
                              const { result: next } = await api.testChannel(channel.id);
                              setTests((now) => ({ ...now, [channel.id]: next }));
                            })
                          }
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          class="btn danger"
                          disabled={busy}
                          onClick={() => setDeleting(channel)}
                        >
                          Delete
                        </button>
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
          title={`Delete the destination ${deleting.name}?`}
          action="Delete destination"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api.deleteChannel(deleting.id);
            await change(refresh);
          }}
        >
          New reports stop going there. Issues that exist stay in{" "}
          {KIND_TEXT[deleting.connectionKind]}.
        </ConfirmDialog>
      )}
    </section>
  );
}

type TargetField = { key: string; label: string; placeholder: string; optional?: boolean };
const TARGET_FIELDS: Record<string, TargetField[]> = {
  github: [{ key: "repo", label: "Repository", placeholder: "owner/repository" }],
  linear: [
    { key: "teamId", label: "Team ID", placeholder: "Team UUID" },
    {
      key: "labelIds",
      label: "Label IDs, with commas between them",
      placeholder: "",
      optional: true,
    },
  ],
  jira: [
    { key: "projectKey", label: "Project key", placeholder: "APP" },
    { key: "issueType", label: "Issue type", placeholder: "Bug", optional: true },
  ],
  gitlab: [{ key: "projectId", label: "Project ID or path", placeholder: "group/project" }],
  webhook: [
    {
      key: "url",
      label: "URL. Leave it empty to use the URL of the connection",
      placeholder: "https://example.com/hook",
      optional: true,
    },
  ],
};
const ALL_TYPES: ReportType[] = ["bug", "idea", "other"];

function DestinationForm(props: { appId: string; onClose: () => void; onSaved: () => void }) {
  const connections = useLoad(() => api.listConnections().then((res) => res.connections), []);
  const [connectionId, setConnectionId] = useState("");
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [types, setTypes] = useState<ReportType[]>(ALL_TYPES);
  const { busy, error, run } = useAction();
  const connection =
    connections.data?.find((item) => item.id === connectionId) ?? connections.data?.[0];
  const fields = connection === undefined ? [] : (TARGET_FIELDS[connection.kind] ?? []);
  if (connections.data === null) return <Loading error={connections.error} />;
  if (connection === undefined) {
    return (
      <p class="small mut">
        Add a connection first. Open <Link href="/connections">Connections</Link>.
      </p>
    );
  }
  return (
    <form
      class="form box pad sect"
      data-testid="destination-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const target: Record<string, unknown> = {};
        for (const field of fields) {
          const value = (values[field.key] ?? "").trim();
          if (value === "") continue;
          target[field.key] =
            field.key === "labelIds" ? value.split(/[\s,]+/).filter(Boolean) : value;
        }
        const saved = await run(() =>
          api.createAppChannel(props.appId, {
            connectionId: connection.id,
            name: name.trim(),
            target,
            filterTypes: types,
          }),
        );
        if (saved) {
          props.onSaved();
          props.onClose();
        }
      }}
    >
      <div class="field">
        <label for="dest-connection">Connection</label>
        <select
          id="dest-connection"
          class="in"
          value={connection.id}
          onChange={(event) => {
            setConnectionId(event.currentTarget.value);
            setValues({});
          }}
        >
          {connections.data.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({KIND_TEXT[item.kind]})
            </option>
          ))}
        </select>
      </div>
      <div class="field">
        <label for="dest-name">Name</label>
        <input
          id="dest-name"
          class="in"
          required
          maxLength={100}
          placeholder="iOS issues"
          value={name}
          onInput={(event) => setName(event.currentTarget.value)}
        />
      </div>
      {fields.map((field) => (
        <div class="field" key={field.key}>
          <label for={`dest-${field.key}`}>
            {field.label}
            {field.optional && <span class="mut plain"> (optional)</span>}
          </label>
          <input
            id={`dest-${field.key}`}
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
      <fieldset class="field">
        <legend class="label">Accepts</legend>
        {ALL_TYPES.map((type) => (
          <label class="check plain" key={type}>
            <input
              type="checkbox"
              checked={types.includes(type)}
              onChange={() =>
                setTypes((now) =>
                  now.includes(type) ? now.filter((item) => item !== type) : [...now, type],
                )
              }
            />
            {TYPE_TEXT[type]}
          </label>
        ))}
        <p>A rule that names this destination ignores this list.</p>
      </fieldset>
      <ErrorNote text={error} />
      <div class="line">
        <button type="submit" class="btn pri" disabled={busy || types.length === 0}>
          Add destination
        </button>
        <button type="button" class="btn" onClick={props.onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
