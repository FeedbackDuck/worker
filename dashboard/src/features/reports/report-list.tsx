import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  type RowSelectionState,
  useReactTable,
} from "@tanstack/react-table";
import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "@/application/console";
import { reportListQueryOptions } from "@/application/queries";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState, ErrorNote } from "@/components/page-head";
import { DeliveryStateText, MediaIcons, StatusIcon, TypeLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorText } from "@/domain/errors";
import {
  countText,
  platformLabel,
  reportTitle,
  statusLabel,
  TYPE_KEYS,
  timeAgo,
  typeLabel,
  versionText,
} from "@/domain/format";
import { parseQuery, type QueryKey, setFilter, toApiParams } from "@/domain/query";
import type { ReportItem, ReportStatus } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";

const POLL_MS = 1500;
const POLL_LIMIT = 20;
const ALL = "__all";

function FilterSelect({
  filterKey,
  label,
  value,
  options,
  onChange,
}: {
  filterKey: QueryKey;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Select
      value={value === "" ? ALL : value}
      onValueChange={(next) => onChange(next === ALL ? "" : next)}
    >
      <SelectTrigger
        className="h-8 w-auto min-w-24 text-xs"
        aria-label={t("reports.filterAria", { label })}
        data-testid={`filter-${filterKey}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ReportList({
  query,
  setQuery,
  appId,
}: {
  query: string;
  setQuery: (next: string) => void;
  appId?: string;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { apps, products, appName, refresh } = useConsole();
  const scope = useMemo<Record<string, string>>(() => {
    const own: Record<string, string> = {};
    if (appId !== undefined) own.appId = appId;
    return own;
  }, [appId]);
  const listQuery = useQuery(reportListQueryOptions(query, scope));
  const [text, setText] = useState(query);
  const [extra, setExtra] = useState<ReportItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [dialog, setDialog] = useState<"delete" | "save" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);
  const [saveName, setSaveName] = useState("");
  const busyLoad = useAction();
  const { busy, error: actionError, run } = useAction();
  const setQueryRef = useRef(setQuery);
  setQueryRef.current = setQuery;
  const liveKey = useRef(query);
  liveKey.current = query;

  useEffect(() => setText(query), [query]);

  useEffect(() => {
    if (text === query) return;
    const timer = setTimeout(() => {
      if (text !== query) setQueryRef.current(text);
    }, 300);
    return () => clearTimeout(timer);
  }, [text, query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset state when the query changes
  useEffect(() => {
    setRowSelection({});
    setNotice(null);
    setPolls(0);
  }, [query]);

  useEffect(() => {
    const data = listQuery.data;
    setExtra([]);
    setCursor(data?.nextCursor ?? null);
    if (data === undefined) return;
    const visible = new Set(data.reports.map((report) => report.id));
    setRowSelection((now) => {
      const next: RowSelectionState = {};
      let changed = false;
      for (const [id, on] of Object.entries(now)) {
        if (on === true && visible.has(id)) next[id] = true;
        else changed = true;
      }
      return changed ? next : now;
    });
  }, [listQuery.data]);

  const reports = [...(listQuery.data?.reports ?? []), ...extra];
  const selectedIds = Object.entries(rowSelection)
    .filter(([, on]) => on === true)
    .map(([id]) => id);
  const sending = reports.some((report) => report.deliverySummary.state === "sending");

  useEffect(() => {
    if (!sending || polls >= POLL_LIMIT) return;
    const timer = setTimeout(() => {
      setPolls((now) => now + 1);
      void listQuery.refetch();
      void refresh();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [sending, polls, listQuery, refresh]);

  const afterChange = async () => {
    setRowSelection({});
    setPolls(0);
    await Promise.all([
      listQuery.refetch(),
      refresh(),
      queryClient.invalidateQueries({ queryKey: ["reports"] }),
      queryClient.invalidateQueries({ queryKey: ["deliveries"] }),
    ]);
  };

  const setFilterValue = (key: QueryKey, value: string) => {
    const next = setFilter(query, key, value);
    if (next === query) return;
    setText(next);
    setQuery(next);
  };

  const bulk = (action: "status" | "send" | "delete", status?: ReportStatus) =>
    run(async () => {
      const result = await api.bulkReports(selectedIds, action, status).finally(afterChange);
      const notes = [
        result.noDestination > 0 &&
          t("reports.noticeNoDestination", {
            count: countText(t, result.noDestination, {
              one: "common.reportCountOne",
              many: "common.reportCountMany",
            }),
          }),
        result.skipped > 0 &&
          t("reports.noticeSkipped", {
            count: countText(t, result.skipped, {
              one: "common.reportCountOne",
              many: "common.reportCountMany",
            }),
          }),
        result.unchanged > 0 &&
          t("reports.noticeUnchanged", {
            count: countText(t, result.unchanged, {
              one: "common.reportCountOne",
              many: "common.reportCountMany",
            }),
          }),
      ].filter((value): value is string => typeof value === "string" && value.length > 0);
      setNotice(notes.length > 0 ? notes.join(" ") : null);
    });

  const columns = useMemo<ColumnDef<ReportItem>[]>(
    () => [
      {
        id: "select",
        header: () => <span className="sr-only">{t("reports.selectAll")}</span>,
        cell: ({ row }) => (
          <Checkbox
            aria-label={t("reports.selectRow", { number: row.original.number })}
            data-testid={`select-report-${row.original.number}`}
            checked={row.getIsSelected()}
            onCheckedChange={(checked) => row.toggleSelected(checked === true)}
          />
        ),
        size: 28,
      },
      {
        id: "report",
        header: () => <span className="sr-only">{t("nav.reports")}</span>,
        cell: ({ row }) => {
          const report = row.original;
          const facts = [
            `#${report.number}`,
            `${appName(report.appId)} ${versionText(report, t)}`.trim(),
            timeAgo(t, report.createdAt, undefined, locale),
          ];
          if (report.status !== "new") facts.push(statusLabel(t, report.status));
          if (report.duplicateOf !== null) facts.push(t("reports.linked"));
          if (report.duplicateCount > 0) {
            facts.push(
              countText(t, report.duplicateCount + 1, {
                one: "common.reportCountOne",
                many: "common.reportCountMany",
              }),
            );
          }
          return (
            <div className="flex min-w-0 items-start gap-2.5 py-0.5">
              <span className="mt-0.5">
                <StatusIcon status={report.status} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link
                    to="/reports/$number"
                    params={{ number: String(report.number) }}
                    className="font-medium hover:underline"
                    dir="auto"
                    data-testid={`report-link-${report.number}`}
                  >
                    {reportTitle(report.title, t)}
                  </Link>
                  <TypeLabel type={report.type} />
                  <MediaIcons media={report.media} />
                </div>
                <div className="num mt-0.5 text-xs text-muted-foreground" dir="ltr">
                  {facts.join(" · ")}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: "destination",
        header: () => <span className="sr-only">{t("reports.filterDelivery")}</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <DeliveryStateText summary={row.original.deliverySummary} />
          </div>
        ),
      },
    ],
    [appName, locale, t],
  );

  const table = useReactTable({
    data: reports,
    columns,
    getRowId: (row) => row.id,
    state: { rowSelection },
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
  });

  const { filters } = parseQuery(query);
  const counts = listQuery.data?.counts;
  const exportHref = (format: string) =>
    `/api/reports/export?${toApiParams(query, { ...scope, format }).toString()}`;
  const viewQuery = appId === undefined ? query : setFilter(query, "app", appId);
  const emptyText =
    listQuery.data === null || listQuery.data === undefined
      ? listQuery.error === null
        ? t("reports.emptyLoading")
        : t("reports.emptyError")
      : apps.length === 0
        ? t("reports.emptyNoApps")
        : t("reports.emptyNoMatch");

  const productOptions = products.map((product) => ({ value: product.id, label: product.name }));
  const appOptions = apps.map((app) => ({ value: app.id, label: appName(app.id) }));
  const typeOptions = (Object.keys(TYPE_KEYS) as (keyof typeof TYPE_KEYS)[]).map((value) => ({
    value,
    label: typeLabel(t, value),
  }));
  const platformOptions = ["ios", "android", "web", "macos", "windows", "linux", "cli"].map(
    (value) => ({ value, label: platformLabel(t, value) }),
  );
  const deliveryOptions = [
    { value: "sent", label: t("reports.deliverySent") },
    { value: "held", label: t("reports.deliveryHeld") },
    { value: "failed", label: t("reports.deliveryFailed") },
    { value: "inbox", label: t("reports.deliveryInbox") },
  ];

  const tabs = (value: "open" | "closed", labelKey: "reports.tabOpen" | "reports.tabClosed") => (
    <Button
      key={value}
      type="button"
      size="sm"
      variant={filters.is === value ? "default" : "ghost"}
      className="h-8 tabular-nums"
      data-testid={`tab-${value}`}
      onClick={() => filters.is !== value && setFilterValue("is", value)}
    >
      {counts?.[value] ?? 0} {t(labelKey)}
    </Button>
  );

  const saveView = async (event: React.FormEvent) => {
    event.preventDefault();
    const saved = await run(async () => {
      const { view } = await api.createView(saveName.trim(), viewQuery);
      await refresh();
      setDialog(null);
      setSaveName("");
      void navigate({ to: "/reports", search: { q: view.query } });
    });
    if (!saved) return;
  };

  return (
    <div data-testid="inbox-view">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          className="min-w-52 flex-1"
          aria-label={t("reports.searchAria")}
          placeholder={t("reports.searchAria")}
          data-testid="inbox-search"
          spellCheck={false}
          dir="ltr"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              setQuery(text);
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={viewQuery.trim() === ""}
          data-testid="save-view-btn"
          onClick={() => setDialog("save")}
        >
          {t("reports.saveView")}
        </Button>
      </div>
      <ErrorNote
        text={actionError ?? (listQuery.error === null ? null : errorText(listQuery.error, t))}
      />
      {notice !== null && (
        <p role="status" className="mb-3 text-sm text-[var(--fd-warn)]">
          {notice}
        </p>
      )}
      <div className="overflow-hidden rounded-md border border-line">
        <div
          className="flex flex-wrap items-center gap-2 border-b border-line-2 bg-inset px-3 py-2"
          data-testid={selectedIds.length > 0 ? "bulk-bar" : undefined}
        >
          <Checkbox
            aria-label={t("reports.selectAll")}
            data-testid="select-all-reports"
            checked={
              table.getIsAllRowsSelected()
                ? true
                : table.getIsSomeRowsSelected()
                  ? "indeterminate"
                  : false
            }
            disabled={reports.length === 0}
            onCheckedChange={(checked) => table.toggleAllRowsSelected(checked === true)}
          />
          {selectedIds.length > 0 ? (
            <>
              <span className="num text-sm font-semibold">
                {t("reports.selectedCount", { count: selectedIds.length })}
              </span>
              <Button
                size="sm"
                disabled={busy}
                data-testid="bulk-send"
                onClick={() => bulk("send")}
              >
                {t("reports.bulkSend")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                data-testid="bulk-resolve"
                onClick={() => bulk("status", "resolved")}
              >
                {t("reports.bulkResolve")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                data-testid="bulk-spam"
                onClick={() => bulk("status", "spam")}
              >
                {t("reports.bulkSpam")}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                data-testid="bulk-delete"
                onClick={() => setDialog("delete")}
              >
                {t("reports.bulkDelete")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                data-testid="bulk-clear"
                onClick={() => setRowSelection({})}
              >
                {t("reports.clear")}
              </Button>
            </>
          ) : (
            <>
              {tabs("open", "reports.tabOpen")}
              {tabs("closed", "reports.tabClosed")}
              <span className="flex-1" />
              {appId === undefined && products.length > 0 && (
                <FilterSelect
                  filterKey="product"
                  label={t("reports.filterProduct")}
                  value={filters.product ?? ""}
                  options={productOptions}
                  onChange={(value) => setFilterValue("product", value)}
                />
              )}
              {appId === undefined && (
                <FilterSelect
                  filterKey="app"
                  label={t("reports.filterApp")}
                  value={filters.app ?? ""}
                  options={appOptions}
                  onChange={(value) => setFilterValue("app", value)}
                />
              )}
              <FilterSelect
                filterKey="type"
                label={t("reports.filterType")}
                value={filters.type ?? ""}
                options={typeOptions}
                onChange={(value) => setFilterValue("type", value)}
              />
              <FilterSelect
                filterKey="platform"
                label={t("reports.filterPlatform")}
                value={filters.platform ?? ""}
                options={platformOptions}
                onChange={(value) => setFilterValue("platform", value)}
              />
              <FilterSelect
                filterKey="sent"
                label={t("reports.filterDelivery")}
                value={filters.sent ?? ""}
                options={deliveryOptions}
                onChange={(value) => setFilterValue("sent", value)}
              />
            </>
          )}
        </div>
        <Table data-testid="reports-table">
          <TableHeader className="sr-only">
            <TableRow>
              <TableHead>{t("reports.searchAria")}</TableHead>
              <TableHead>{t("nav.reports")}</TableHead>
              <TableHead>{t("reports.filterDelivery")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} data-testid={`report-row-${row.original.number}`}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id} className="px-3 py-2 align-top">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {reports.length === 0 && <EmptyState testId="reports-empty">{emptyText}</EmptyState>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        {cursor !== null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyLoad.busy}
            data-testid="load-more-reports"
            onClick={() =>
              void busyLoad.run(async () => {
                const current = query;
                const page = await api.listReports(toApiParams(current, { ...scope, cursor }));
                if (liveKey.current !== current) return;
                setExtra((now) => [...now, ...page.reports]);
                setCursor(page.nextCursor);
              })
            }
          >
            <RefreshCw className="size-3.5" />
            {t("common.loadMore")}
          </Button>
        )}
        <ErrorNote text={busyLoad.error} />
        <span className="flex-1" />
        <a className="hover:underline" href={exportHref("csv")} data-testid="export-csv">
          {t("reports.exportCsv")}
        </a>
        <a className="hover:underline" href={exportHref("json")} data-testid="export-json">
          {t("reports.exportJson")}
        </a>
      </div>

      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => setDialog(open ? "delete" : null)}
        title={t("reports.deleteTitle", {
          count: countText(t, selectedIds.length, {
            one: "common.reportCountOne",
            many: "common.reportCountMany",
          }),
        })}
        desc={t("reports.deleteBody")}
        confirmLabel={t("reports.bulkDelete")}
        destructive
        onConfirm={async () => {
          await api.bulkReports(selectedIds, "delete").finally(afterChange);
        }}
      />

      <Dialog open={dialog === "save"} onOpenChange={(open) => setDialog(open ? "save" : null)}>
        <DialogContent data-testid="save-view-dialog">
          <form onSubmit={saveView} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t("reports.saveViewTitle")}</DialogTitle>
            </DialogHeader>
            <p className="mono rounded bg-inset px-2 py-1 text-xs" dir="ltr">
              {viewQuery}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="view-name">{t("reports.viewName")}</Label>
              <Input
                id="view-name"
                required
                maxLength={60}
                data-testid="view-name"
                value={saveName}
                onChange={(event) => setSaveName(event.target.value)}
              />
            </div>
            <ErrorNote text={actionError} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                data-testid="save-view-cancel"
                onClick={() => setDialog(null)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={busy} data-testid="save-view-submit">
                {t("reports.saveView")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
