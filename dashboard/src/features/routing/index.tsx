import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, CircleAlert } from "lucide-react";
import { useConsole } from "@/application/console";
import { routingQueryOptions } from "@/application/queries";
import { ErrorNote, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { errorText } from "@/domain/errors";
import { ACTION_KEYS, countText } from "@/domain/format";
import { conditionText } from "@/domain/rules";
import type {
  ChannelRecord,
  DefaultAction,
  RoutingData,
  RuleRecord,
  RuleScope,
} from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { Destinations } from "./destinations";

export type ScopeKey = "apps" | "products";

export const ruleScope = (scope: ScopeKey, id: string): RuleScope =>
  scope === "apps" ? { appId: id } : { productId: id };

export function RoutingPage({ scope, id }: { scope: ScopeKey; id: string }) {
  const { t } = useI18n();
  const { apps, productOf, refresh } = useConsole();
  const query = useQuery(routingQueryOptions(scope, id));
  const { busy, error: actionError, run } = useAction();

  if (query.data === undefined) {
    if (query.error !== null && !query.isPending) {
      return <ErrorNote text={errorText(query.error, t)} />;
    }
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  const { routing, channels } = query.data;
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
        await query.refetch();
      }
    });

  const move = (rule: RuleRecord, step: number) => {
    const ids = own.map((item) => item.id);
    const from = ids.indexOf(rule.id);
    if (from < 0) return;
    ids.splice(from, 1);
    ids.splice(from + step, 0, rule.id);
    void change(() => api.reorderRules(ruleScope(scope, id), ids));
  };

  const routeBase =
    scope === "apps" ? `/apps/${encodeURIComponent(id)}` : `/products/${encodeURIComponent(id)}`;
  const { sampleSize } = routing.preview;
  const matchesText = (matched: number) =>
    sampleSize === 0
      ? t("routing.noReports")
      : t("routing.matches", {
          matched,
          reports: countText(t, sampleSize, {
            one: "common.reportCountOne",
            many: "common.reportCountMany",
          }),
        });

  return (
    <div data-testid="routing-view">
      <PageHead
        title={scope === "apps" ? t("routing.titleApps") : t("routing.titleProducts")}
        text={
          scope === "apps"
            ? t("routing.subtitleApps")
            : t("routing.subtitleProducts", {
                count: countText(t, sharedBy, {
                  one: "common.appCountOne",
                  many: "common.appCountMany",
                }),
              })
        }
      >
        <Button asChild size="sm">
          <Link to={`${routeBase}/routing/new` as never} data-testid="new-rule">
            {t("routing.newRule")}
          </Link>
        </Button>
      </PageHead>
      <ErrorNote text={actionError} />
      {scope === "apps" && active.length === 0 && (
        <div className="mb-4 flex items-start gap-3 rounded-md border border-line bg-inset px-4 py-3">
          <CircleAlert className="mt-0.5 size-4 text-muted-foreground" aria-hidden="true" />
          <div>
            <b className="text-sm">{t("routing.noDestinationTitle")}</b>
            <div className="text-xs text-muted-foreground">{t("routing.noDestinationBody")}</div>
          </div>
        </div>
      )}
      <div className="rounded-md border border-line">
        {routing.rules.map((rule, index) => {
          const position = own.indexOf(rule);
          const href =
            rule.scope === "app" || scope === "products"
              ? `${routeBase}/routing/${encodeURIComponent(rule.id)}`
              : `/products/${encodeURIComponent(product?.id ?? "")}/routing/${encodeURIComponent(rule.id)}`;
          const shared =
            scope === "apps" && rule.scope === "product"
              ? t("routing.sharedBy", { product: product?.name ?? "" })
              : null;
          return (
            <RuleRow
              key={rule.id}
              rule={rule}
              number={index + 1}
              href={href}
              shared={shared}
              channels={channels}
              preview={routing.preview}
              matchesText={matchesText(routing.preview.byRule[rule.id] ?? 0)}
              busy={busy}
              onToggle={() => change(() => api.updateRule(rule.id, { enabled: !rule.enabled }))}
              onUp={position > 0 ? () => move(rule, -1) : null}
              onDown={position >= 0 && position < own.length - 1 ? () => move(rule, 1) : null}
            />
          );
        })}
        <div className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <h3 className="font-medium">{t("routing.everythingElse")}</h3>
            {scope === "products" ? (
              <div className="mt-1 text-xs text-muted-foreground">{t("routing.productFooter")}</div>
            ) : (
              <Select
                value={routing.defaultAction}
                disabled={busy}
                onValueChange={(value) => {
                  const defaultAction = value as DefaultAction;
                  void change(async () => {
                    await api.updateApp(id, { defaultAction });
                    await refresh();
                  });
                }}
              >
                <SelectTrigger
                  className="mt-1.5 w-auto min-w-44"
                  aria-label={t("routing.defaultActionAria")}
                  data-testid="default-action"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(["send", "hold", "inbox"] as const).map((action) => (
                    <SelectItem key={action} value={action}>
                      {t(ACTION_KEYS[action])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <div className="num mt-1.5 text-xs text-muted-foreground">
              {matchesText(routing.preview.unmatched)}
            </div>
          </div>
        </div>
      </div>
      {scope === "apps" && (
        <Destinations key={id} appId={id} channels={channels} busy={busy} change={change} />
      )}
    </div>
  );
}

function RuleRow({
  rule,
  number,
  href,
  shared,
  channels,
  preview,
  matchesText,
  busy,
  onToggle,
  onUp,
  onDown,
}: {
  rule: RuleRecord;
  number: number;
  href: string;
  shared: string | null;
  channels: ChannelRecord[];
  preview: RoutingData["preview"];
  matchesText: string;
  busy: boolean;
  onToggle: () => void;
  onUp: (() => void) | null;
  onDown: (() => void) | null;
}) {
  const { t } = useI18n();
  const names = rule.channelIds?.map(
    (channelId) => channels.find((item) => item.id === channelId)?.name ?? null,
  );
  const lost =
    names?.every((name) => name === null) === true ||
    (names !== undefined &&
      rule.channelIds?.every(
        (channelId) => channels.find((item) => item.id === channelId)?.enabled !== true,
      ) === true);

  return (
    <div
      className={`flex flex-wrap items-start gap-3 border-b border-line-2 px-4 py-3 text-sm ${
        rule.enabled ? "" : "opacity-60"
      }`}
      data-testid={`rule-${rule.id}`}
    >
      <span className="num mt-0.5 text-xs text-muted-foreground">{number}</span>
      <div className="min-w-0 flex-1">
        <h3 className="font-medium">
          <Link to={href as never} className="hover:underline" data-testid={`rule-link-${rule.id}`}>
            {rule.name}
          </Link>
          {shared !== null && (
            <span className="font-normal text-muted-foreground"> · {shared}</span>
          )}
        </h3>
        <div className="mt-1 text-xs text-muted-foreground">
          {rule.conditions.length === 0 ? (
            t("routing.forEvery")
          ) : (
            <>
              {t("routing.when")}{" "}
              {rule.conditions.map((condition, index) => (
                <span key={`${condition.field}:${condition.op}:${String(condition.value ?? "")}`}>
                  {index > 0 && ` ${t("routing.and")} `}
                  <span className="mono rounded bg-inset px-1 py-0.5">
                    {conditionText(t, condition)}
                  </span>
                </span>
              ))}
            </>
          )}
        </div>
        <div className="mt-1 text-xs">
          {t(ACTION_KEYS[rule.action])}
          {names !== undefined && (
            <>
              {": "}
              <b>{names.map((name) => name ?? t("routing.deletedDestination")).join(", ")}</b>
            </>
          )}
        </div>
        {lost && (
          <div className="mt-1 text-xs text-[var(--fd-warn)]">{t("routing.lostDestination")}</div>
        )}
        <div className="num mt-1 text-xs text-muted-foreground">
          {!rule.enabled ? t("routing.off") : matchesText}
          {!rule.enabled && preview.sampleSize === 0 ? "" : ""}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {(onUp !== null || onDown !== null) && (
          <>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label={t("routing.moveUp", { name: rule.name })}
              data-testid={`move-up-${rule.id}`}
              disabled={busy || onUp === null}
              onClick={() => onUp?.()}
            >
              <ArrowUp className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label={t("routing.moveDown", { name: rule.name })}
              data-testid={`move-down-${rule.id}`}
              disabled={busy || onDown === null}
              onClick={() => onDown?.()}
            >
              <ArrowDown className="size-3.5" />
            </Button>
          </>
        )}
        <Switch
          checked={rule.enabled}
          aria-label={rule.name}
          data-testid={`toggle-rule-${rule.id}`}
          disabled={busy}
          onCheckedChange={onToggle}
        />
      </div>
    </div>
  );
}
