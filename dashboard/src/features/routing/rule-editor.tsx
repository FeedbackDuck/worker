import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useConsole } from "@/application/console";
import { routingQueryOptions } from "@/application/queries";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorNote, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText } from "@/domain/errors";
import { ACTION_KEYS, countText, reportTitle } from "@/domain/format";
import { firstCondition, needsValue, RULE_FIELDS } from "@/domain/rules";
import type { ChannelRecord, RuleAction, RuleCondition, RuleInput } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { selectClass } from "@/lib/utils";
import { ruleScope, type ScopeKey } from "./index";

const MAX_CONDITIONS = 10;

const EMPTY: RuleInput = {
  name: "",
  enabled: true,
  conditions: [{ field: "type", op: "is", value: "bug" }],
  action: "send",
  channelIds: null,
};

const ACTION_HELP: Record<RuleAction, Parameters<ReturnType<typeof useI18n>["t"]>[0]> = {
  send: "rule.actionHelp.send",
  hold: "rule.actionHelp.hold",
  inbox: "rule.actionHelp.inbox",
  spam: "rule.actionHelp.spam",
};

type Draft = RuleCondition & { key: number };
let nextKey = 0;
const withKey = (condition: RuleCondition): Draft => {
  nextKey += 1;
  return { ...condition, key: nextKey };
};

function clean(drafts: Draft[]): RuleCondition[] {
  return drafts.map(({ field, op, value }) => {
    if (!needsValue(op)) return { field, op };
    if (field === "videoSeconds") {
      return { field, op, value: value === undefined || value === "" ? "" : Number(value) };
    }
    return { field, op, value: value ?? "" };
  });
}

export function RuleEditorPage({
  scope,
  id,
  ruleId,
}: {
  scope: ScopeKey;
  id: string;
  ruleId: string | null;
}) {
  const { t } = useI18n();
  const query = useQuery(routingQueryOptions(scope, id));
  if (query.data === undefined) {
    if (query.error !== null && !query.isPending) {
      return <ErrorNote text={errorText(query.error, t)} />;
    }
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  const { routing, channels } = query.data;
  const rule = ruleId === null ? undefined : routing.rules.find((item) => item.id === ruleId);
  if (ruleId !== null && rule === undefined) {
    return <ErrorNote text={t("error.not_found")} />;
  }
  return (
    <Editor
      key={`${scope}:${id}:${ruleId ?? "new"}`}
      scope={scope}
      id={id}
      ruleId={ruleId}
      initial={rule ?? EMPTY}
      channels={channels}
    />
  );
}

function Editor({
  scope,
  id,
  ruleId,
  initial,
  channels,
}: {
  scope: ScopeKey;
  id: string;
  ruleId: string | null;
  initial: RuleInput;
  channels: ChannelRecord[];
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { appName, products, refresh } = useConsole();
  const [name, setName] = useState(initial.name);
  const [drafts, setDrafts] = useState<Draft[]>(() => initial.conditions.map(withKey));
  const [action, setAction] = useState<RuleAction>(initial.action);
  const [channelIds, setChannelIds] = useState<string[] | null>(
    initial.channelIds?.filter((item) => channels.some((channel) => channel.id === item)) ?? null,
  );
  const [deleting, setDeleting] = useState(false);
  const { busy, error, run } = useAction();
  const routeBase =
    scope === "apps" ? `/apps/${encodeURIComponent(id)}` : `/products/${encodeURIComponent(id)}`;
  const back = `${routeBase}/routing`;
  const owner =
    scope === "apps" ? appName(id) : (products.find((item) => item.id === id)?.name ?? id);
  const sends = action === "send" || action === "hold";
  const conditions = clean(drafts);

  const update = (key: number, next: RuleCondition) => {
    setDrafts((now) => now.map((item) => (item.key === key ? { ...next, key } : item)));
  };

  return (
    <div data-testid="rule-editor">
      <PageHead
        title={ruleId === null ? t("rule.new") : t("rule.edit")}
        text={scope === "apps" ? t("rule.forOwner", { owner }) : t("rule.forEveryApp", { owner })}
      />
      <form
        className="max-w-3xl space-y-6"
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
          if (saved) {
            await queryClient.invalidateQueries({ queryKey: ["routing"] });
            void navigate({ to: back as never });
          }
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="rule-name">{t("rule.name")}</Label>
          <Input
            id="rule-name"
            required
            maxLength={100}
            placeholder={t("rule.namePlaceholder")}
            data-testid="rule-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-1 text-sm font-medium">{t("rule.whenAll")}</legend>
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
            <p className="text-sm text-muted-foreground">{t("rule.noConditions")}</p>
          )}
          {drafts.length < MAX_CONDITIONS && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="add-condition"
              onClick={() => setDrafts((now) => [...now, withKey(firstCondition("type"))])}
            >
              <Plus className="size-3.5" />
              {t("rule.addCondition")}
            </Button>
          )}
        </fieldset>

        <RulePreview scope={scope} id={id} conditions={conditions} />

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{t("rule.then")}</legend>
          {(Object.keys(ACTION_KEYS) as RuleAction[]).map((value) => (
            <label key={value} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="action"
                className="mt-1"
                checked={action === value}
                data-testid={`action-${value}`}
                onChange={() => setAction(value)}
              />
              <span>
                {t(ACTION_KEYS[value])}
                <span className="text-xs text-muted-foreground"> · {t(ACTION_HELP[value])}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {sends && scope === "apps" && (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">{t("rule.destinations")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="destinations"
                checked={channelIds === null}
                onChange={() => setChannelIds(null)}
              />
              {t("rule.everyActive")}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="destinations"
                checked={channelIds !== null}
                disabled={channels.length === 0}
                data-testid="dest-only-these"
                onChange={() => setChannelIds([])}
              />
              {t("rule.onlyThese")}
            </label>
            {channelIds !== null && (
              <div className="space-y-1.5 ps-5">
                {channels.map((channel) => (
                  <label
                    key={channel.id}
                    htmlFor={`rule-channel-${channel.id}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      id={`rule-channel-${channel.id}`}
                      data-testid={`rule-channel-${channel.id}`}
                      checked={channelIds.includes(channel.id)}
                      onCheckedChange={(checked) =>
                        setChannelIds(
                          checked === true
                            ? [...channelIds, channel.id]
                            : channelIds.filter((item) => item !== channel.id),
                        )
                      }
                    />
                    <span>
                      {channel.name}
                      {!channel.enabled && (
                        <span className="text-muted-foreground"> {t("rule.offSuffix")}</span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )}
        {sends && scope === "products" && (
          <p className="text-xs text-muted-foreground">{t("rule.productDestHint")}</p>
        )}

        <ErrorNote text={error} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            data-testid="save-rule"
            disabled={busy || (sends && channelIds?.length === 0)}
          >
            {t("rule.save")}
          </Button>
          <Button asChild variant="outline">
            <Link to={back as never} data-testid="cancel-rule">
              {t("common.cancel")}
            </Link>
          </Button>
          <span className="flex-1" />
          {ruleId !== null && (
            <Button
              type="button"
              variant="destructive"
              data-testid="delete-rule"
              onClick={() => setDeleting(true)}
            >
              {t("rule.delete")}
            </Button>
          )}
        </div>
      </form>
      {ruleId !== null && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={t("rule.deleteTitle", { name: initial.name })}
          desc={t("rule.deleteBody")}
          confirmLabel={t("rule.deleteAction")}
          destructive
          onConfirm={async () => {
            await api.deleteRule(ruleId);
            await Promise.all([
              refresh(),
              queryClient.invalidateQueries({ queryKey: ["routing"] }),
            ]);
            void navigate({ to: back as never });
          }}
        />
      )}
    </div>
  );
}

function ConditionRow({
  number,
  condition,
  onChange,
  onRemove,
}: {
  number: number;
  condition: RuleCondition;
  onChange: (next: RuleCondition) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const spec = RULE_FIELDS[condition.field];
  const label = (suffix: string) =>
    suffix === "field"
      ? t("rule.conditionField", { number })
      : suffix === "test"
        ? t("rule.conditionTest", { number })
        : t("rule.conditionValue", { number });
  const ops = Object.entries(spec?.ops ?? {});
  const values = Object.entries(spec?.values ?? {});
  const valueText = String(condition.value ?? "");

  return (
    <div className="flex flex-wrap items-start gap-2">
      <select
        className={`${selectClass} w-auto min-w-28`}
        aria-label={label("field")}
        data-testid={`condition-field-${number}`}
        value={condition.field}
        onChange={(event) => onChange(firstCondition(event.target.value))}
      >
        {Object.entries(RULE_FIELDS).map(([field, item]) => (
          <option key={field} value={field}>
            {t(item.label)}
          </option>
        ))}
      </select>
      <select
        className={`${selectClass} w-auto min-w-32`}
        aria-label={label("test")}
        data-testid={`condition-op-${number}`}
        value={condition.op}
        onChange={(event) => onChange({ ...condition, op: event.target.value })}
      >
        {ops.map(([op, key]) => (
          <option key={op} value={op}>
            {t(key)}
          </option>
        ))}
      </select>
      {!needsValue(condition.op) ? (
        <span className="hidden sm:block sm:w-40" />
      ) : spec?.values !== undefined ? (
        <select
          className={`${selectClass} w-auto min-w-36`}
          aria-label={label("value")}
          data-testid={`condition-value-${number}`}
          value={valueText}
          onChange={(event) => onChange({ ...condition, value: event.target.value })}
        >
          {values.map(([value, key]) => (
            <option key={value} value={value}>
              {t(key)}
            </option>
          ))}
        </select>
      ) : (
        <Input
          className="w-auto min-w-44 flex-1"
          aria-label={label("value")}
          required
          data-testid={`condition-value-${number}`}
          type={spec?.input?.type === "number" ? "number" : "text"}
          {...(spec?.input?.type === "number" ? { min: 0, max: 600 } : { maxLength: 200 })}
          placeholder={
            spec?.input?.placeholder === undefined ? undefined : t(spec.input.placeholder)
          }
          value={valueText}
          onChange={(event) => onChange({ ...condition, value: event.target.value })}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9"
        aria-label={t("rule.removeCondition", { number })}
        data-testid={`remove-condition-${number}`}
        onClick={onRemove}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}

function RulePreview({
  scope,
  id,
  conditions,
}: {
  scope: ScopeKey;
  id: string;
  conditions: RuleCondition[];
}) {
  const { t } = useI18n();
  const now = JSON.stringify(conditions);
  const [settled, setSettled] = useState(now);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(now), 300);
    return () => clearTimeout(timer);
  }, [now]);
  const parsed = JSON.parse(settled) as RuleCondition[];
  const complete = parsed.every((item) => !needsValue(item.op) || item.value !== "");
  const previewQuery = useQuery({
    queryKey: ["routing", "preview", scope, id, settled],
    queryFn: () => api.previewRule(ruleScope(scope, id), parsed),
    enabled: complete,
    retry: false,
  });
  const data = previewQuery.data;

  return (
    <div
      className="flex items-start gap-2.5 rounded-md border border-line bg-inset px-4 py-3"
      data-testid="rule-preview"
    >
      <Search className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="text-sm" aria-live="polite">
        {!complete ? (
          t("rule.previewIncomplete")
        ) : previewQuery.error !== null ? (
          <span className="text-[var(--fd-bad)]">{errorText(previewQuery.error, t)}</span>
        ) : data === undefined || previewQuery.isFetching || settled !== now ? (
          t("rule.previewLoading")
        ) : data.sampleSize === 0 ? (
          t("rule.previewNoReports")
        ) : (
          <>
            <b className="num">
              {t("rule.previewMatches", {
                matched: data.matched,
                reports: countText(t, data.sampleSize, {
                  one: "common.reportCountOne",
                  many: "common.reportCountMany",
                }),
              })}
            </b>
            {data.examples.map((item) => (
              <div key={item.number} className="text-xs text-muted-foreground">
                <span dir="ltr">#{item.number}</span> {reportTitle(item.title, t)}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
