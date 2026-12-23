import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, type ReportItem, type ReportStatus } from "../api";
import { useConsole } from "../console";
import { parseQuery, type QueryKey, reportsUrl, setFilter, toApiParams } from "../query";
import { navigate, useLocation } from "../router";
import {
  countText,
  PLATFORM_TEXT,
  reportTitle,
  STATUS_TEXT,
  TYPE_TEXT,
  timeAgo,
  versionText,
} from "../text";
import {
  ConfirmDialog,
  DeliveryStateText,
  ErrorNote,
  Icon,
  Link,
  MediaIcons,
  PageHead,
  StatusIcon,
  TypeLabel,
  useAction,
  useLoad,
} from "../ui";

const DELIVERY_OPTIONS = {
  sent: "Sent",
  held: "Needs approval",
  failed: "Failed",
  inbox: "Inbox only",
};
// Sends run in the background. Each refresh also starts the next ones in the queue.
const POLL_MS = 1500;
const POLL_LIMIT = 20;

export function TriageView() {
  return (
    <>
      <PageHead
        title="Triage"
        text="New reports from every app. Approve, link, or close each one."
      />
      <ReportList path="/" initialQuery="is:open status:new" />
    </>
  );
}

export function AllReportsView() {
  const { views, refresh } = useConsole();
  const { search } = useLocation();
  const [removing, setRemoving] = useState(false);
  const view = views.find((item) => item.query === search.get("q"));
  return (
    <>
      <PageHead
        title={view?.name ?? "Reports"}
        text={view === undefined ? "Every report from every app." : "Saved view"}
      >
        {view !== undefined && (
          <button type="button" class="btn" onClick={() => setRemoving(true)}>
            Delete view
          </button>
        )}
      </PageHead>
      <ReportList path="/reports" initialQuery="is:open" />
      {removing && view !== undefined && (
        <ConfirmDialog
          title={`Delete the view "${view.name}"?`}
          action="Delete view"
          danger
          onClose={() => setRemoving(false)}
          onConfirm={async () => {
            await api.deleteView(view.id);
            await refresh();
            navigate("/reports");
          }}
        >
          The reports stay.
        </ConfirmDialog>
      )}
    </>
  );
}

type Props = {
  // The page that owns the list. The query is in its URL.
  path: string;
  initialQuery: string;
  appId?: string;
};

export function ReportList({ path, initialQuery, appId }: Props) {
  const { apps, products, appName, refresh } = useConsole();
  const { search } = useLocation();
  const query = search.get("q") ?? initialQuery;
  const [text, setText] = useState(query);
  const [extra, setExtra] = useState<ReportItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<"delete" | "save" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);
  const { busy, error: actionError, run } = useAction();

  const scope: Record<string, string> = useMemo(() => {
    const own: Record<string, string> = {};
    if (appId !== undefined) own.appId = appId;
    return own;
  }, [appId]);
  const list = useLoad(() => api.listReports(toApiParams(query, scope)), [query, scope]);

  function setQuery(next: string) {
    if (next !== query) navigate(`${path}?q=${encodeURIComponent(next)}`, { replace: true });
  }
  // The address can change without typing: a saved view, or the back button.
  useEffect(() => setText(query), [query]);
  useEffect(() => {
    if (text === query) return;
    const timer = setTimeout(() => setQuery(text), 300);
    return () => clearTimeout(timer);
  });
  // A new query starts a new selection.
  useEffect(() => {
    setSelected(new Set());
    setNotice(null);
  }, [query]);
  useEffect(() => {
    const { reports: first = [], nextCursor = null } = list.data ?? {};
    setExtra([]);
    setCursor(nextCursor);
    // A row that left the list must not stay selected.
    setSelected((now) => new Set(first.map((item) => item.id).filter((id) => now.has(id))));
  }, [list.data]);

  const reports = [...(list.data?.reports ?? []), ...extra];
  const sending = reports.some((report) => report.deliverySummary.state === "sending");
  useEffect(() => {
    if (!sending || polls >= POLL_LIMIT) return;
    const timer = setTimeout(() => {
      setPolls((now) => now + 1);
      void Promise.all([list.reload(), refresh()]);
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [sending, polls, list.reload, refresh]);

  // The list that the page shows now. A late answer for another list does not count.
  const listKey = JSON.stringify([query, scope]);
  const liveKey = useRef(listKey);
  liveKey.current = listKey;

  const { filters } = parseQuery(query);
  const counts = list.data?.counts;

  async function afterChange() {
    setSelected(new Set());
    setPolls(0);
    await Promise.all([list.reload(), refresh()]);
  }
  function bulk(action: "status" | "send" | "delete", status?: ReportStatus) {
    return run(async () => {
      // Some reports can change before a failure, so the list always loads again.
      const { noDestination, skipped, unchanged } = await api
        .bulkReports([...selected], action, status)
        .finally(afterChange);
      const notes = [
        noDestination > 0 &&
          `${countText(noDestination, "report")} did not go out, because the app has no active destination.`,
        skipped > 0 &&
          `${countText(skipped, "report")} did not go out, because of spam or a linked original.`,
        unchanged > 0 &&
          `${countText(unchanged, "report")} did not go out again. Look for earlier sends in Deliveries.`,
      ].filter(Boolean);
      setNotice(notes.length > 0 ? notes.join(" ") : null);
    });
  }
  function toggle(id: string) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  }

  const filterMenu = (key: QueryKey, label: string, options: Record<string, string>) => (
    <select
      class={`fl ${filters[key] === undefined ? "" : "on"}`}
      aria-label={`Filter by ${label.toLowerCase()}`}
      data-testid={`filter-${key}`}
      value={filters[key] ?? ""}
      onChange={(event) => setQuery(setFilter(query, key, event.currentTarget.value))}
    >
      <option value="">{label}</option>
      {Object.entries(options).map(([value, name]) => (
        <option key={value} value={value}>
          {name}
        </option>
      ))}
    </select>
  );
  const stateTab = (value: "open" | "closed", label: string) => (
    <button
      type="button"
      class="seg num"
      aria-pressed={filters.is === value}
      data-testid={`tab-${value}`}
      onClick={() => filters.is !== value && setQuery(setFilter(query, "is", value))}
    >
      {counts?.[value] ?? 0} {label}
    </button>
  );
  const exportHref = (format: string) =>
    `/api/reports/export?${toApiParams(query, { ...scope, format }).toString()}`;
  const allSelected = reports.length > 0 && reports.every((report) => selected.has(report.id));
  const viewQuery = appId === undefined ? query : setFilter(query, "app", appId);

  return (
    <div data-testid="inbox-view">
      <form
        class="q"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(text);
        }}
      >
        <label>
          <Icon name="search" />
          <input
            class="in"
            aria-label="Search and filter reports"
            data-testid="inbox-search"
            spellcheck={false}
            value={text}
            onInput={(event) => setText(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          class="btn"
          disabled={viewQuery.trim() === ""}
          onClick={() => setDialog("save")}
        >
          Save view
        </button>
      </form>
      <ErrorNote text={actionError ?? list.error} />
      {notice !== null && (
        <p class="warn small" role="status">
          {notice}
        </p>
      )}
      <div class="box">
        <div class="bh" data-testid={selected.size > 0 ? "bulk-bar" : undefined}>
          <input
            type="checkbox"
            aria-label="Select all reports on this page"
            checked={allSelected}
            disabled={reports.length === 0}
            onChange={() =>
              setSelected(allSelected ? new Set() : new Set(reports.map((report) => report.id)))
            }
          />
          {selected.size > 0 ? (
            <>
              <b class="num">{selected.size} selected</b>
              <button
                type="button"
                class="btn pri"
                data-testid="bulk-send"
                disabled={busy}
                onClick={() => bulk("send")}
              >
                Approve and send
              </button>
              <button
                type="button"
                class="btn"
                disabled={busy}
                onClick={() => bulk("status", "resolved")}
              >
                Resolve
              </button>
              <button
                type="button"
                class="btn"
                disabled={busy}
                onClick={() => bulk("status", "spam")}
              >
                Spam
              </button>
              <button
                type="button"
                class="btn danger"
                disabled={busy}
                onClick={() => setDialog("delete")}
              >
                Delete
              </button>
              <button type="button" class="btn" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            </>
          ) : (
            <>
              {stateTab("open", "Open")}
              {stateTab("closed", "Closed")}
              <span class="sp" />
              {appId === undefined && products.length > 0
                ? filterMenu(
                    "product",
                    "Product",
                    Object.fromEntries(products.map((product) => [product.id, product.name])),
                  )
                : null}
              {appId === undefined
                ? filterMenu(
                    "app",
                    "App",
                    Object.fromEntries(apps.map((app) => [app.id, appName(app.id)])),
                  )
                : null}
              {filterMenu("type", "Type", TYPE_TEXT)}
              {filterMenu("platform", "Platform", PLATFORM_TEXT)}
              {filterMenu("sent", "Delivery", DELIVERY_OPTIONS)}
            </>
          )}
        </div>
        {reports.map((report) => (
          <ReportRow
            key={report.id}
            report={report}
            selected={selected.has(report.id)}
            onToggle={() => toggle(report.id)}
          />
        ))}
        {reports.length === 0 && (
          <div class="empty">
            {list.data === null
              ? list.error === null
                ? "Loading reports."
                : "The reports did not load."
              : apps.length === 0
                ? "No app sends reports yet. Add your first app."
                : "No reports match this search. Remove a filter to see more."}
          </div>
        )}
      </div>
      <div class="foot">
        {cursor !== null && (
          <button
            type="button"
            class="btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const params = toApiParams(query, { ...scope, cursor });
                const page = await api.listReports(params);
                if (liveKey.current !== listKey) return;
                setExtra((now) => [...now, ...page.reports]);
                setCursor(page.nextCursor);
              })
            }
          >
            Load more
          </button>
        )}
        <span class="sp" />
        <a href={exportHref("csv")} data-testid="export-csv">
          Export CSV
        </a>
        <a href={exportHref("json")} data-testid="export-json">
          Export JSON
        </a>
      </div>
      {dialog === "delete" && (
        <ConfirmDialog
          title={`Delete ${countText(selected.size, "report")}?`}
          action="Delete"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api.bulkReports([...selected], "delete").finally(afterChange);
          }}
        >
          This also deletes their notes and history. You cannot undo it. Issues in other tools stay.
        </ConfirmDialog>
      )}
      {dialog === "save" && <SaveView query={viewQuery} onClose={() => setDialog(null)} />}
    </div>
  );
}

function SaveView({ query, onClose }: { query: string; onClose: () => void }) {
  const { refresh } = useConsole();
  const [name, setName] = useState("");
  return (
    <ConfirmDialog
      title="Save view"
      action="Save view"
      onClose={onClose}
      onConfirm={async () => {
        const { view } = await api.createView(name, query);
        await refresh();
        navigate(reportsUrl(view.query));
      }}
    >
      <p class="mono tok">{query}</p>
      <label>
        Name
        <input
          class="in"
          required
          maxLength={60}
          value={name}
          data-testid="view-name"
          onInput={(event) => setName(event.currentTarget.value)}
        />
      </label>
    </ConfirmDialog>
  );
}

function ReportRow(props: { report: ReportItem; selected: boolean; onToggle: () => void }) {
  const { report } = props;
  const { appName } = useConsole();
  const facts = [
    `#${report.number}`,
    `${appName(report.appId)} ${versionText(report)}`.trim(),
    timeAgo(report.createdAt),
  ];
  if (report.status !== "new") facts.push(STATUS_TEXT[report.status]);
  if (report.duplicateOf !== null) facts.push("Linked");
  if (report.duplicateCount > 0) facts.push(countText(report.duplicateCount + 1, "report"));
  return (
    <div class="row" data-testid={`report-row-${report.number}`}>
      <input
        type="checkbox"
        aria-label={`Select report ${report.number}`}
        checked={props.selected}
        onChange={props.onToggle}
      />
      <StatusIcon status={report.status} />
      <div>
        <Link class="tt" href={`/reports/${report.number}`}>
          {reportTitle(report.title)}
        </Link>
        <TypeLabel type={report.type} />
        <MediaIcons media={report.media} />
        <div class="meta num">{facts.join(" · ")}</div>
      </div>
      <div class="dest">
        <DeliveryStateText summary={report.deliverySummary} />
      </div>
    </div>
  );
}
