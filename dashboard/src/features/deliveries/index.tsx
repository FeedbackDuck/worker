import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { CircleCheck, CircleSlash, CircleX, Clock, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "@/application/console";
import { deliveriesQueryOptions } from "@/application/queries";
import { EmptyState, ErrorNote, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorText } from "@/domain/errors";
import { countText, failureText, isFailed, reportTitle, timeAgo } from "@/domain/format";
import type { DeliveryItem } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";

type Look = { icon: typeof CircleCheck; tone: string; text: string };

export function DeliveriesPage({
  state,
  setState,
}: {
  state: "all" | "failed";
  setState: (next: "all" | "failed") => void;
}) {
  const { t, locale } = useI18n();
  const { stats, appName, refresh } = useConsole();
  const listQuery = useQuery(deliveriesQueryOptions(state));
  const [extra, setExtra] = useState<DeliveryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const loadMore = useAction();
  const liveState = useRef(state);
  liveState.current = state;

  useEffect(() => {
    setExtra([]);
    setCursor(listQuery.data?.nextCursor ?? null);
  }, [listQuery.data]);

  const rows = [...(listQuery.data?.deliveries ?? []), ...extra];
  const failed = stats?.failedDeliveries ?? 0;
  const update = useCallback(
    () => Promise.all([listQuery.refetch(), refresh()]),
    [listQuery, refresh],
  );

  const columns = useMemo<ColumnDef<DeliveryItem>[]>(
    () => [
      {
        id: "delivery",
        header: () => <span className="sr-only">{t("deliveries.title")}</span>,
        cell: ({ row }) => {
          const rowData = row.original;
          const look = rowLook(rowData, t);
          const Icon = look.icon;
          return (
            <div className="flex items-start gap-2.5 py-0.5">
              <Icon className={`mt-0.5 size-4 shrink-0 ${look.tone}`} aria-hidden="true" />
              <div className="min-w-0">
                <Link
                  to="/reports/$number"
                  params={{ number: String(rowData.reportNumber) }}
                  className="font-medium hover:underline"
                  dir="auto"
                >
                  {reportTitle(rowData.reportTitle, t)}
                </Link>
                <div className="num mt-0.5 text-xs text-muted-foreground" dir="ltr">
                  #{rowData.reportNumber} · {appName(rowData.appId)} ·{" "}
                  {t("deliveries.to", { channel: rowData.channelName })} ·{" "}
                  <span className={look.tone}>{look.text}</span>
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: "meta",
        header: () => <span className="sr-only">{t("common.retry")}</span>,
        cell: ({ row }) => {
          const rowData = row.original;
          const look = rowLook(rowData, t);
          const isBad = look.tone === "text-[var(--fd-bad)]";
          return (
            <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
              {rowData.externalUrl !== null && (
                <a
                  className="mono underline"
                  href={rowData.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  dir="ltr"
                >
                  {rowData.externalId ?? "#"}
                </a>
              )}
              <span title={new Date(rowData.updatedAt).toLocaleString()}>
                {timeAgo(t, rowData.updatedAt, undefined, locale)}
              </span>
              {isBad && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  data-testid={`retry-delivery-${rowData.id}`}
                  onClick={() =>
                    void run(async () => {
                      await api.retryDelivery(rowData.id);
                      await update();
                    })
                  }
                >
                  {t("common.retry")}
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [appName, busy, locale, run, t, update],
  );

  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
  });

  const emptyText = listQuery.isPending
    ? t("deliveries.emptyLoading")
    : state === "failed"
      ? t("deliveries.emptyFailed")
      : t("deliveries.emptyAll");

  return (
    <div data-testid="deliveries-view">
      <PageHead title={t("deliveries.title")} text={t("deliveries.subtitle")}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          data-testid="refresh-deliveries"
          onClick={() => void run(update)}
        >
          <RefreshCw className="size-3.5" />
          {t("common.refresh")}
        </Button>
        {failed > 0 && (
          <Button
            type="button"
            size="sm"
            data-testid="retry-failed"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { queued, needsCheck } = await api.retryFailed();
                const check =
                  needsCheck > 0
                    ? t("deliveries.retryCheck", {
                        count: countText(t, needsCheck, {
                          one: "common.sendCountOne",
                          many: "common.sendCountMany",
                        }),
                      })
                    : "";
                setNotice(t("deliveries.retryNotice", { queued, check }));
                await update();
              })
            }
          >
            {t("deliveries.retryAll")}
          </Button>
        )}
      </PageHead>
      <ErrorNote
        text={error ?? (listQuery.error === null ? null : errorText(listQuery.error, t))}
      />
      {notice !== null && (
        <p role="status" className="mb-3 text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      <div className="overflow-hidden rounded-md border border-line">
        <div className="flex items-center gap-1 border-b border-line-2 bg-inset px-3 py-2">
          {(["all", "failed"] as const).map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={state === value ? "default" : "ghost"}
              className="h-8 tabular-nums"
              data-testid={`deliveries-tab-${value}`}
              onClick={() => setState(value)}
            >
              {value === "all"
                ? t("deliveries.tabAll")
                : t("deliveries.tabFailed", { count: failed })}
            </Button>
          ))}
        </div>
        <Table data-testid="deliveries-table">
          <TableHeader className="sr-only">
            <TableRow>
              <TableHead>{t("deliveries.title")}</TableHead>
              <TableHead>{t("common.retry")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} data-testid={`delivery-row-${row.original.id}`}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id} className="px-3 py-2 align-top">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length === 0 && <EmptyState testId="deliveries-empty">{emptyText}</EmptyState>}
      </div>
      {cursor !== null && (
        <div className="mt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadMore.busy}
            data-testid="load-more-deliveries"
            onClick={() =>
              void loadMore.run(async () => {
                const current = state;
                const page = await api.listDeliveries(current, cursor);
                if (liveState.current !== current) return;
                setExtra((now) => [...now, ...page.deliveries]);
                setCursor(page.nextCursor);
              })
            }
          >
            {t("common.loadMore")}
          </Button>
          <ErrorNote text={loadMore.error} />
        </div>
      )}
    </div>
  );
}

function rowLook(row: DeliveryItem, t: ReturnType<typeof useI18n>["t"]): Look {
  const attempt = t("deliveries.attempt", { count: row.attemptCount });
  if (isFailed(row)) {
    return {
      icon: CircleX,
      tone: "text-[var(--fd-bad)]",
      text: `${failureText(row, t)}, ${attempt}`,
    };
  }
  if (row.status === "delivered") {
    return { icon: CircleCheck, tone: "text-[var(--fd-ok)]", text: attempt };
  }
  if (row.status === "skipped") {
    return {
      icon: CircleSlash,
      tone: "text-muted-foreground",
      text: t("deliveries.notSent", { reason: failureText(row, t) }),
    };
  }
  return { icon: Clock, tone: "text-muted-foreground", text: t("deliveries.unknown") };
}
