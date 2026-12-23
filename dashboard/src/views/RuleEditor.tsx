import { useEffect, useState } from "preact/hooks";
import {
  api,
  type ChannelRecord,
  type RuleAction,
  type RuleCondition,
  type RuleInput,
} from "../api";
import { useConsole } from "../console";
import { navigate, type Scope, scopePath } from "../router";
import { ACTION_TEXT, countText, needsValue, RULE_FIELDS, reportTitle } from "../text";
import {
  ConfirmDialog,
  ErrorNote,
  Icon,
  Link,
  Loading,
  NotFound,
  PageHead,
  useAction,
  useLoad,
} from "../ui";
import { ruleScope } from "./Routing";

const MAX_CONDITIONS = 10;
const ACTION_HELP: Record<RuleAction, string> = {
  send: "Create an issue immediately.",
  hold: "Wait in Triage until you approve it.",
  inbox: "Store the report. Send nothing.",
  spam: "Close the report as spam. Send nothing.",
};

const EMPTY: RuleInput = {
  name: "",
  enabled: true,
  conditions: [{ field: "type", op: "is", value: "bug" }],
  action: "send",
  channelIds: null,
};

export function RuleEditorView(props: { scope: Scope; id: string; ruleId: string | null }) {
  const { scope, id, ruleId } = props;
  const { data, error } = useLoad(
    () =>
      Promise.all([
        ruleId === null ? null : api.getRouting(ruleScope(scope, id)),
        scope === "apps" ? api.listAppChannels(id).then((res) => res.channels) : [],
      ]).then(([routing, channels]) => ({
        rule: routing?.rules.find((rule) => rule.id === ruleId),
        channels,
      })),
    [scope, id, ruleId],
  );
  if (data === null) return <Loading error={error} />;
  if (ruleId !== null && data.rule === undefined) return <NotFound />;
  return <Editor {...props} initial={data.rule ?? EMPTY} channels={data.channels} />;
}

type Draft = RuleCondition & { key: number };
let nextKey = 0;
const withKey = (condition: RuleCondition): Draft => {
  nextKey += 1;
  return { ...condition, key: nextKey };
};

function firstCondition(field: string): RuleCondition {
  const spec = RULE_FIELDS[field];
  const op = Object.keys(spec?.ops ?? {})[0] ?? "is";
  const value = Object.keys(spec?.values ?? {})[0];
  return value === undefined ? { field, op } : { field, op, value };
}

function clean(drafts: Draft[]): RuleCondition[] {
  return drafts.map(({ field, op, value }) => {
    if (!needsValue(op)) return { field, op };
    if (field === "videoSeconds") {
      return { field, op, value: value === undefined || value === "" ? "" : Number(value) };
    }
    return { field, op, value: value ?? "" };
  });
}

function Editor(props: {
  scope: Scope;
  id: string;
  ruleId: string | null;
  initial: RuleInput;
  channels: ChannelRecord[];
}) {
  const { scope, id, ruleId, initial, channels } = props;
  const { appName, products } = useConsole();
  const [name, setName] = useState(initial.name);
  const [drafts, setDrafts] = useState<Draft[]>(() => initial.conditions.map(withKey));
  const [action, setAction] = useState<RuleAction>(initial.action);
  // A deleted destination cannot be saved again, so the editor starts without it.
  const [channelIds, setChannelIds] = useState(
    initial.channelIds?.filter((item) => channels.some((channel) => channel.id === item)) ?? null,
  );
  const [deleting, setDeleting] = useState(false);
  const { busy, error, run } = useAction();
  const back = scopePath(scope, id, "/routing");
  const owner =
    scope === "apps" ? appName(id) : (products.find((item) => item.id === id)?.name ?? id);
  const sends = action === "send" || action === "hold";
  const conditions = clean(drafts);

  function update(key: number, next: RuleCondition) {
    setDrafts((now) => now.map((item) => (item.key === key ? { ...next, key } : item)));
  }

  return (
    <div data-testid="rule-editor">
      <PageHead
        title={ruleId === null ? "New rule" : "Edit rule"}
        text={scope === "apps" ? `For ${owner}` : `For every app of ${owner}`}
      />
      <form
        class="form"
        onSubmit={async (event) => {
          event.preventDefault();
          const rule: RuleInput = {
            name: name.trim(),
            enabled: initial.enabled,
            conditions,
            action,
            channelIds: sends ? channelIds : null,
          };
          const saved = await run(() =>
            ruleId === null
              ? api.createRule(ruleScope(scope, id), rule)
              : api.updateRule(ruleId, rule),
          );
          if (saved) navigate(back);
        }}
      >
        <div class="field">
          <label for="rule-name">Name</label>
          <input
            id="rule-name"
            class="in"
            required
            maxLength={100}
            placeholder="Ideas wait for review"
            data-testid="rule-name"
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </div>
        <fieldset class="field">
          <legend class="label">When all of these are true</legend>
          {drafts.map((draft, index) => (
            <ConditionRow
              key={draft.key}
              number={index + 1}
              condition={draft}
              onChange={(next) => update(draft.key, next)}
              onRemove={() => setDrafts((now) => now.filter((item) => item.key !== draft.key))}
            />
          ))}
          {drafts.length === 0 && (
            <p style={{ marginBottom: "8px" }}>No condition. This rule matches every report.</p>
          )}
          {drafts.length < MAX_CONDITIONS && (
            <button
              type="button"
              class="btn"
              onClick={() => setDrafts((now) => [...now, withKey(firstCondition("type"))])}
            >
              <Icon name="plus" />
              Add condition
            </button>
          )}
        </fieldset>
        <Preview scope={scope} id={id} conditions={conditions} />
        <fieldset class="field">
          <legend class="label">Then</legend>
          {(Object.keys(ACTION_TEXT) as RuleAction[]).map((value) => (
            <label class="check plain" key={value}>
              <input
                type="radio"
                name="action"
                checked={action === value}
                data-testid={`action-${value}`}
                onChange={() => setAction(value)}
              />
              <span>
                {ACTION_TEXT[value]}
                <span class="mut small"> · {ACTION_HELP[value]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {sends && scope === "apps" && (
          <fieldset class="field">
            <legend class="label">Destinations</legend>
            <label class="check plain">
              <input
                type="radio"
                name="destinations"
                checked={channelIds === null}
                onChange={() => setChannelIds(null)}
              />
              Every active destination that accepts the report type
            </label>
            <label class="check plain">
              <input
                type="radio"
                name="destinations"
                checked={channelIds !== null}
                disabled={channels.length === 0}
                onChange={() => setChannelIds([])}
              />
              Only these
            </label>
            {channelIds !== null && (
              <div style={{ paddingInlineStart: "22px" }}>
                {channels.map((channel) => (
                  <label class="check plain" key={channel.id}>
                    <input
                      type="checkbox"
                      checked={channelIds.includes(channel.id)}
                      onChange={() =>
                        setChannelIds(
                          channelIds.includes(channel.id)
                            ? channelIds.filter((item) => item !== channel.id)
                            : [...channelIds, channel.id],
                        )
                      }
                    />
                    <span>
                      {channel.name}
                      {!channel.enabled && <span class="mut"> (off)</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )}
        {sends && scope === "products" && (
          <p class="small mut">Each app sends to its own active destinations.</p>
        )}
        <ErrorNote text={error} />
        <div class="line">
          <button
            type="submit"
            class="btn pri"
            data-testid="save-rule"
            disabled={busy || (sends && channelIds?.length === 0)}
          >
            Save rule
          </button>
          <Link class="btn" href={back}>
            Cancel
          </Link>
          <span class="sp" />
          {ruleId !== null && (
            <button type="button" class="btn danger" onClick={() => setDeleting(true)}>
              Delete rule
            </button>
          )}
        </div>
      </form>
      {deleting && ruleId !== null && (
        <ConfirmDialog
          title={`Delete the rule "${initial.name}"?`}
          action="Delete rule"
          danger
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api.deleteRule(ruleId);
            navigate(back);
          }}
        >
          New reports use the rules below it. Past reports do not change.
        </ConfirmDialog>
      )}
    </div>
  );
}

function ConditionRow(props: {
  number: number;
  condition: RuleCondition;
  onChange: (next: RuleCondition) => void;
  onRemove: () => void;
}) {
  const { condition, number, onChange } = props;
  const spec = RULE_FIELDS[condition.field];
  const label = (part: string) => `Condition ${number} ${part}`;
  return (
    <div class="cond">
      <select
        class="in"
        aria-label={label("field")}
        value={condition.field}
        onChange={(event) => onChange(firstCondition(event.currentTarget.value))}
      >
        {Object.entries(RULE_FIELDS).map(([field, item]) => (
          <option key={field} value={field}>
            {item.label}
          </option>
        ))}
      </select>
      <select
        class="in"
        aria-label={label("test")}
        value={condition.op}
        onChange={(event) => onChange({ ...condition, op: event.currentTarget.value })}
      >
        {Object.entries(spec?.ops ?? {}).map(([op, text]) => (
          <option key={op} value={op}>
            {text}
          </option>
        ))}
      </select>
      {!needsValue(condition.op) ? (
        <span />
      ) : spec?.values !== undefined ? (
        <select
          class="in"
          aria-label={label("value")}
          value={String(condition.value ?? "")}
          onChange={(event) => onChange({ ...condition, value: event.currentTarget.value })}
        >
          {Object.entries(spec.values).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      ) : (
        <input
          class="in"
          aria-label={label("value")}
          required
          {...(spec?.input?.type === "number"
            ? { type: "number", min: 0, max: 600 }
            : { maxLength: 200 })}
          placeholder={spec?.input?.placeholder}
          value={String(condition.value ?? "")}
          onInput={(event) => onChange({ ...condition, value: event.currentTarget.value })}
        />
      )}
      <button
        type="button"
        class="btn icon"
        aria-label={`Remove condition ${number}`}
        onClick={props.onRemove}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

function Preview(props: { scope: Scope; id: string; conditions: RuleCondition[] }) {
  const { scope, id } = props;
  const now = JSON.stringify(props.conditions);
  const [settled, setSettled] = useState(now);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(now), 300);
    return () => clearTimeout(timer);
  }, [now]);
  const conditions = JSON.parse(settled) as RuleCondition[];
  const complete = conditions.every((item) => !needsValue(item.op) || item.value !== "");
  const { data, error, loading } = useLoad(
    () => (complete ? api.previewRule(ruleScope(scope, id), conditions) : Promise.resolve(null)),
    [scope, id, settled],
  );
  return (
    <div class="hold info" style={{ marginBottom: 0 }} data-testid="rule-preview">
      <Icon name="search" class="mut" />
      <div class="small" aria-live="polite">
        {!complete ? (
          "Complete each condition to see the matches."
        ) : error !== null ? (
          <span class="err">{error}</span>
        ) : data === null || loading || settled !== now ? (
          "Loading matches."
        ) : data.sampleSize === 0 ? (
          "No past reports to compare."
        ) : (
          <>
            <b class="num">
              Matches {data.matched} of the last {countText(data.sampleSize, "report")}
            </b>
            {data.examples.map((item) => (
              <div key={item.number} class="mut">
                #{item.number} {reportTitle(item.title)}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
