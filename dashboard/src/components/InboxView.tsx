import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  type AppRecord,
  api,
  type ChannelRecord,
  type ReportDelivery,
  type ReportItem,
  type ReportNote,
  type ReportStatus,
  type ReportType,
  type StatsData,
} from "../api";

const STATUSES: ReportStatus[] = ["new", "triaged", "in_progress", "resolved", "spam", "archived"];
const TYPES: ReportType[] = ["bug", "idea", "other"];

function relativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function durationText(sec: number | null): string {
  if (sec === null || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

type Props = {
  apps: AppRecord[];
};

export function InboxView({ apps }: Props) {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Filters
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [appFilter, setAppFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // Selection & Detail
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    report: ReportItem;
    notes: ReportNote[];
    deliveries: ReportDelivery[];
  } | null>(null);
  const [appChannels, setAppChannels] = useState<ChannelRecord[]>([]);
  const [pushChannelId, setPushChannelId] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expiredMedia, setExpiredMedia] = useState<{
    screenshot?: boolean;
    audio?: boolean;
    video?: boolean;
  }>({});
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const buildParams = useCallback(
    (cursor?: string | null) => {
      const params = new URLSearchParams();
      if (debouncedQ) params.set("q", debouncedQ);
      if (appFilter) params.set("appId", appFilter);
      if (typeFilter) params.set("type", typeFilter);
      if (statusFilter) params.set("status", statusFilter);
      if (cursor) params.set("cursor", cursor);
      return params;
    },
    [debouncedQ, appFilter, typeFilter, statusFilter],
  );

  const loadList = useCallback(
    async (appendCursor?: string | null) => {
      setLoading(true);
      try {
        const [listRes, statsRes] = await Promise.all([
          api.listReports(buildParams(appendCursor)),
          appendCursor ? Promise.resolve(null) : api.getStats(),
        ]);
        if (statsRes !== null) setStats(statsRes.stats);
        setReports((prev) => (appendCursor ? [...prev, ...listRes.reports] : listRes.reports));
        setNextCursor(listRes.nextCursor);
        if (!appendCursor && listRes.reports.length > 0) {
          setActiveId((cur) =>
            cur && listRes.reports.some((r) => r.id === cur)
              ? cur
              : (listRes.reports[0]?.id ?? null),
          );
        } else if (!appendCursor && listRes.reports.length === 0) {
          setActiveId(null);
          setDetail(null);
        }
      } finally {
        setLoading(false);
      }
    },
    [buildParams],
  );

  useEffect(() => {
    void loadList(null);
  }, [loadList]);

  const loadDetail = useCallback(async (reportId: string) => {
    setExpiredMedia({});
    const res = await api.getReport(reportId);
    setDetail({ report: res.report, notes: res.notes, deliveries: res.deliveries });
    try {
      const chRes = await api.listAppChannels(res.report.appId);
      setAppChannels(chRes.channels.filter((c) => c.enabled));
      setPushChannelId(chRes.channels.find((c) => c.enabled)?.id ?? "");
    } catch {
      setAppChannels([]);
      setPushChannelId("");
    }
  }, []);

  useEffect(() => {
    if (activeId !== null) {
      void loadDetail(activeId);
    }
  }, [activeId, loadDetail]);

  async function changeStatus(reportId: string, status: ReportStatus) {
    setBusyAction("status");
    try {
      await api.updateReportStatus(reportId, status);
      await Promise.all([loadList(null), loadDetail(reportId)]);
    } finally {
      setBusyAction(null);
    }
  }

  async function deleteOne(reportId: string) {
    setBusyAction("delete");
    try {
      await api.deleteReport(reportId);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(reportId);
        return next;
      });
      await loadList(null);
    } finally {
      setBusyAction(null);
    }
  }

  async function runBulk(action: "status" | "delete", status?: ReportStatus) {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBusyAction("bulk");
    try {
      await api.bulkReports(ids, action, status);
      setSelectedIds(new Set());
      await loadList(null);
      if (activeId && !ids.includes(activeId)) {
        await loadDetail(activeId);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function submitNote(event: Event) {
    event.preventDefault();
    if (!detail || !noteBody.trim()) return;
    setBusyAction("note");
    try {
      await api.addNote(detail.report.id, noteBody.trim());
      setNoteBody("");
      await loadDetail(detail.report.id);
    } finally {
      setBusyAction(null);
    }
  }

  async function removeNote(noteId: string) {
    if (!detail) return;
    await api.deleteNote(detail.report.id, noteId);
    await loadDetail(detail.report.id);
  }

  async function retryDelivery(deliveryId: string) {
    if (!detail) return;
    setBusyAction(`retry:${deliveryId}`);
    try {
      await api.retryDelivery(deliveryId);
      await Promise.all([loadDetail(detail.report.id), loadList(null)]);
    } finally {
      setBusyAction(null);
    }
  }

  async function pushToChannel() {
    if (!detail || !pushChannelId) return;
    setBusyAction("push");
    try {
      await api.pushReportToChannel(detail.report.id, pushChannelId);
      await Promise.all([loadDetail(detail.report.id), loadList(null)]);
    } finally {
      setBusyAction(null);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const exportQuery = buildParams(null).toString();

  return (
    <div class="flex flex-col flex-1 min-h-0" data-testid="inbox-view">
      {/* Compact 4-metric hairline Stats Strip */}
      <div
        class="grid grid-cols-2 lg:grid-cols-4 border-b"
        style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-surface)" }}
      >
        <div class="px-4 py-2.5 border-e" style={{ borderColor: "var(--fd-border)" }}>
          <div
            class="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: "var(--fd-muted)" }}
          >
            7d Reports
          </div>
          <div class="text-xl font-extrabold fd-num" data-testid="stat-7d">
            {stats?.last7d ?? 0}
          </div>
        </div>
        <div class="px-4 py-2.5 lg:border-e" style={{ borderColor: "var(--fd-border)" }}>
          <div
            class="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: "var(--fd-muted)" }}
          >
            New
          </div>
          <div class="text-xl font-extrabold fd-num" data-testid="stat-new">
            {stats?.newCount ?? 0}
          </div>
        </div>
        <div
          class="px-4 py-2.5 border-t lg:border-t-0 border-e"
          style={{ borderColor: "var(--fd-border)" }}
        >
          <div
            class="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: "var(--fd-muted)" }}
          >
            Resolved
          </div>
          <div class="text-xl font-extrabold fd-num" style={{ color: "var(--fd-ok)" }}>
            {stats?.resolvedCount ?? 0}
          </div>
        </div>
        <div class="px-4 py-2.5 border-t lg:border-t-0" style={{ borderColor: "var(--fd-border)" }}>
          <div
            class="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: "var(--fd-muted)" }}
          >
            Failed Deliveries
          </div>
          <div
            class="text-xl font-extrabold fd-num"
            style={{
              color: (stats?.failedDeliveries ?? 0) > 0 ? "var(--fd-bill)" : "var(--fd-ink)",
            }}
          >
            {stats?.failedDeliveries ?? 0}
          </div>
        </div>
      </div>

      {/* Split Inbox Grid */}
      <div class="grid grid-cols-1 lg:grid-cols-[360px_1fr] flex-1 min-h-0">
        {/* Left List Rail */}
        <aside
          class="border-b lg:border-b-0 lg:border-e flex flex-col"
          style={{ backgroundColor: "var(--fd-inset)", borderColor: "var(--fd-border)" }}
        >
          <div class="p-3 border-b space-y-2" style={{ borderColor: "var(--fd-border)" }}>
            <input
              type="search"
              class="fd-input"
              placeholder="Search reports (FTS5)..."
              value={q}
              onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)}
              data-testid="inbox-search"
            />
            <div class="grid grid-cols-3 gap-1.5">
              <select
                class="fd-input text-xs py-1 px-1.5"
                value={appFilter}
                onChange={(e) => setAppFilter((e.currentTarget as HTMLSelectElement).value)}
                data-testid="filter-app"
              >
                <option value="">All apps</option>
                {apps.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.id}
                  </option>
                ))}
              </select>
              <select
                class="fd-input text-xs py-1 px-1.5"
                value={typeFilter}
                onChange={(e) => setTypeFilter((e.currentTarget as HTMLSelectElement).value)}
                data-testid="filter-type"
              >
                <option value="">All types</option>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                class="fd-input text-xs py-1 px-1.5"
                value={statusFilter}
                onChange={(e) => setStatusFilter((e.currentTarget as HTMLSelectElement).value)}
                data-testid="filter-status"
              >
                <option value="">All status</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div class="flex items-center justify-between text-xs pt-0.5">
              <span style={{ color: "var(--fd-muted)" }} class="fd-num">
                {reports.length} shown
              </span>
              <div class="flex gap-2">
                <a
                  href={`/api/reports/export?format=csv${exportQuery ? `&${exportQuery}` : ""}`}
                  class="underline font-semibold"
                  data-testid="export-csv"
                >
                  CSV
                </a>
                <a
                  href={`/api/reports/export?format=json${exportQuery ? `&${exportQuery}` : ""}`}
                  class="underline font-semibold"
                  data-testid="export-json"
                >
                  JSON
                </a>
              </div>
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div
              class="p-2 border-b flex items-center justify-between gap-2 text-xs"
              style={{ backgroundColor: "var(--fd-surface)", borderColor: "var(--fd-rule)" }}
              data-testid="bulk-bar"
            >
              <span class="font-bold fd-num">{selectedIds.size} selected</span>
              <div class="flex gap-1.5">
                <button
                  type="button"
                  class="fd-btn py-1 px-2 text-xs"
                  onClick={() => runBulk("status", "resolved")}
                  disabled={busyAction === "bulk"}
                >
                  Resolve
                </button>
                <button
                  type="button"
                  class="fd-btn fd-btn-danger py-1 px-2 text-xs"
                  onClick={() => runBulk("delete")}
                  disabled={busyAction === "bulk"}
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          <div class="divide-y overflow-y-auto" style={{ borderColor: "var(--fd-border)" }}>
            {loading && reports.length === 0 ? (
              <div class="p-6 text-center text-xs" style={{ color: "var(--fd-muted)" }}>
                Loading reports...
              </div>
            ) : reports.length === 0 ? (
              <div class="p-6 text-center text-xs" style={{ color: "var(--fd-muted)" }}>
                No reports match these filters.
              </div>
            ) : (
              reports.map((item) => {
                const selected = item.id === activeId;
                const ds = item.deliverySummary;
                return (
                  <div
                    key={item.id}
                    class="flex items-start gap-2 p-3"
                    style={{
                      backgroundColor: selected ? "var(--fd-surface)" : "transparent",
                      borderInlineStart: selected
                        ? "3px solid var(--fd-accent)"
                        : "3px solid transparent",
                    }}
                    data-testid={`report-row-${item.id}`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.has(item.id)}
                      onChange={() => toggleSelect(item.id)}
                      aria-label={`Select ${item.title}`}
                      class="mt-1"
                    />
                    <button
                      type="button"
                      class="min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                      onClick={() => setActiveId(item.id)}
                    >
                      <div class="flex items-center justify-between gap-2 mb-1">
                        <span
                          class={`fd-tag ${
                            item.type === "bug"
                              ? "fd-tag-bug"
                              : item.type === "idea"
                                ? "fd-tag-idea"
                                : ""
                          }`}
                        >
                          {item.type}
                        </span>
                        <span class="text-[11px] fd-mono" style={{ color: "var(--fd-muted)" }}>
                          {relativeTime(item.createdAt)}
                        </span>
                      </div>
                      <div class="font-semibold text-[13px] truncate">{item.title}</div>
                      <div
                        class="flex items-center justify-between text-[11px] mt-1"
                        style={{ color: "var(--fd-muted)" }}
                      >
                        <span class="fd-mono truncate">{item.appId}</span>
                        <span
                          class="font-semibold"
                          style={{
                            color:
                              ds.failed > 0
                                ? "var(--fd-bill)"
                                : ds.total > 0
                                  ? "var(--fd-ok)"
                                  : "var(--fd-muted)",
                          }}
                        >
                          {ds.total === 0 ? "Inbox only" : `${ds.delivered}/${ds.total} sent`}
                        </span>
                      </div>
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {nextCursor && (
            <div class="p-3 border-t" style={{ borderColor: "var(--fd-border)" }}>
              <button
                type="button"
                class="fd-btn w-full"
                onClick={() => loadList(nextCursor)}
                disabled={loading}
              >
                {loading ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </aside>

        {/* Right Detail Pane */}
        <main class="p-5 overflow-y-auto" style={{ backgroundColor: "var(--fd-surface)" }}>
          {!detail ? (
            <div class="py-12 text-center text-sm" style={{ color: "var(--fd-muted)" }}>
              Select a report to inspect details, media, deliveries, and notes.
            </div>
          ) : (
            <div class="max-w-3xl space-y-6" data-testid="report-detail">
              {/* Header */}
              <div
                class="pb-4 border-b flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"
                style={{ borderColor: "var(--fd-border)" }}
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-2 mb-1.5">
                    <span
                      class={`fd-tag ${
                        detail.report.type === "bug"
                          ? "fd-tag-bug"
                          : detail.report.type === "idea"
                            ? "fd-tag-idea"
                            : ""
                      }`}
                    >
                      {detail.report.type}
                    </span>
                    <span class="text-xs fd-mono" style={{ color: "var(--fd-muted)" }}>
                      {detail.report.id}
                    </span>
                  </div>
                  <h2 class="text-xl font-extrabold tracking-tight">{detail.report.title}</h2>
                  <div
                    class="flex flex-wrap gap-x-3 gap-y-1 text-xs mt-1.5 fd-mono"
                    style={{ color: "var(--fd-muted)" }}
                  >
                    <span>{detail.report.appId}</span>
                    <span>{new Date(detail.report.createdAt).toLocaleString()}</span>
                    {detail.report.email && <span>{detail.report.email}</span>}
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <select
                    class="fd-input w-auto py-1.5 text-xs font-semibold"
                    value={detail.report.status}
                    disabled={busyAction === "status"}
                    onChange={(e) =>
                      changeStatus(
                        detail.report.id,
                        (e.currentTarget as HTMLSelectElement).value as ReportStatus,
                      )
                    }
                    data-testid="detail-status-select"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        Status: {s}
                      </option>
                    ))}
                  </select>
                  {detail.report.email && (
                    <a
                      href={`mailto:${encodeURIComponent(detail.report.email)}?subject=${encodeURIComponent(`Re: ${detail.report.title}`)}`}
                      class="fd-btn"
                      data-testid="detail-mailto"
                    >
                      Reply (mailto)
                    </a>
                  )}
                  <button
                    type="button"
                    class="fd-btn fd-btn-danger"
                    onClick={() => deleteOne(detail.report.id)}
                    disabled={busyAction === "delete"}
                    data-testid="detail-delete"
                  >
                    Delete
                  </button>
                </div>
              </div>

              {/* Message Body */}
              <div
                class="text-[15px] whitespace-pre-wrap leading-relaxed"
                style={{ color: "var(--fd-ink-2)" }}
              >
                {detail.report.message || "(No text message attached)"}
              </div>

              {/* Diagnostics Grid */}
              <div>
                <h3
                  class="text-[11px] font-bold uppercase tracking-wider mb-2"
                  style={{ color: "var(--fd-muted)" }}
                >
                  Diagnostics
                </h3>
                <div
                  class="grid grid-cols-2 sm:grid-cols-5 border rounded-[3px] overflow-hidden"
                  style={{ borderColor: "var(--fd-border)", backgroundColor: "var(--fd-inset)" }}
                >
                  {[
                    ["Platform", detail.report.diagnostics.platform],
                    ["OS", detail.report.diagnostics.osVersion ?? "-"],
                    ["App", detail.report.diagnostics.appVersion ?? "-"],
                    ["Build", detail.report.diagnostics.build ?? "-"],
                    ["Locale", detail.report.diagnostics.locale ?? "-"],
                  ].map(([k, v]) => (
                    <div
                      key={k}
                      class="p-2.5 border-e border-b sm:border-b-0 last:border-e-0"
                      style={{ borderColor: "var(--fd-border)" }}
                    >
                      <div class="text-[10px] uppercase" style={{ color: "var(--fd-muted)" }}>
                        {k}
                      </div>
                      <div class="text-xs font-semibold fd-mono truncate">{v}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Media Strip */}
              {(detail.report.media.screenshot ||
                detail.report.media.audio ||
                detail.report.media.video) && (
                <div>
                  <h3
                    class="text-[11px] font-bold uppercase tracking-wider mb-2"
                    style={{ color: "var(--fd-muted)" }}
                  >
                    Media (R2 · 90-day retention)
                  </h3>
                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {detail.report.media.screenshot?.url && (
                      <div
                        class="border rounded-[3px] p-2.5"
                        style={{
                          borderColor: "var(--fd-border)",
                          backgroundColor: "var(--fd-inset)",
                          borderStyle: expiredMedia.screenshot ? "dashed" : "solid",
                        }}
                      >
                        <div class="text-xs font-bold mb-1.5">Screenshot (.jpg)</div>
                        {expiredMedia.screenshot ? (
                          <div class="text-xs" style={{ color: "var(--fd-muted)" }}>
                            Media expired (90-day retention)
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              class="block w-full p-0 border-0 bg-transparent cursor-pointer"
                              onClick={() => dialogRef.current?.showModal()}
                              aria-label="Zoom screenshot"
                            >
                              <img
                                src={detail.report.media.screenshot.url}
                                alt="Report screenshot"
                                class="w-full h-36 object-cover border rounded-[2px]"
                                style={{ borderColor: "var(--fd-border)" }}
                                onError={() =>
                                  setExpiredMedia((prev) => ({ ...prev, screenshot: true }))
                                }
                              />
                            </button>
                            <dialog
                              ref={dialogRef}
                              class="p-4 border rounded-[4px] max-w-3xl w-full"
                              style={{
                                backgroundColor: "var(--fd-surface)",
                                borderColor: "var(--fd-rule)",
                                color: "var(--fd-ink)",
                              }}
                              onClick={(e) => {
                                if (e.target === dialogRef.current) dialogRef.current?.close();
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") dialogRef.current?.close();
                              }}
                            >
                              <div class="flex justify-between items-center mb-3">
                                <span class="text-xs font-bold uppercase">Screenshot</span>
                                <button
                                  type="button"
                                  class="fd-btn py-1 px-2 text-xs"
                                  onClick={() => dialogRef.current?.close()}
                                >
                                  Close
                                </button>
                              </div>
                              <img
                                src={detail.report.media.screenshot.url}
                                alt="Full screenshot"
                                class="w-full h-auto"
                              />
                            </dialog>
                          </>
                        )}
                      </div>
                    )}

                    {detail.report.media.audio?.url && (
                      <div
                        class="border rounded-[3px] p-2.5"
                        style={{
                          borderColor: "var(--fd-border)",
                          backgroundColor: "var(--fd-inset)",
                          borderStyle: expiredMedia.audio ? "dashed" : "solid",
                        }}
                      >
                        <div class="text-xs font-bold mb-1.5 fd-mono">
                          Voice Note {durationText(detail.report.media.audio.seconds)}
                        </div>
                        {expiredMedia.audio ? (
                          <div class="text-xs" style={{ color: "var(--fd-muted)" }}>
                            Media expired (90-day retention)
                          </div>
                        ) : (
                          <audio
                            controls
                            preload="metadata"
                            class="w-full"
                            src={detail.report.media.audio.url}
                            onError={() => setExpiredMedia((prev) => ({ ...prev, audio: true }))}
                          >
                            <track kind="captions" />
                          </audio>
                        )}
                      </div>
                    )}

                    {detail.report.media.video?.url && (
                      <div
                        class="border rounded-[3px] p-2.5"
                        style={{
                          borderColor: "var(--fd-border)",
                          backgroundColor: "var(--fd-inset)",
                          borderStyle: expiredMedia.video ? "dashed" : "solid",
                        }}
                      >
                        <div class="text-xs font-bold mb-1.5 fd-mono">
                          Screen Video {durationText(detail.report.media.video.seconds)}
                        </div>
                        {expiredMedia.video ? (
                          <div class="text-xs" style={{ color: "var(--fd-muted)" }}>
                            Media expired (90-day retention)
                          </div>
                        ) : (
                          <video
                            controls
                            preload="metadata"
                            class="w-full max-h-44 rounded-[2px]"
                            src={detail.report.media.video.url}
                            onError={() => setExpiredMedia((prev) => ({ ...prev, video: true }))}
                          >
                            <track kind="captions" />
                          </video>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Channel Deliveries Table */}
              <div>
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h3
                    class="text-[11px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--fd-muted)" }}
                  >
                    Channel Deliveries (One-Way Outbox)
                  </h3>
                  {appChannels.length > 0 && (
                    <div class="flex items-center gap-1.5">
                      <select
                        class="fd-input w-auto py-1 text-xs"
                        value={pushChannelId}
                        onChange={(e) =>
                          setPushChannelId((e.currentTarget as HTMLSelectElement).value)
                        }
                        data-testid="push-channel-select"
                      >
                        {appChannels.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.name} ({ch.connectionKind})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        class="fd-btn fd-btn-primary py-1 text-xs"
                        disabled={busyAction === "push" || !pushChannelId}
                        onClick={pushToChannel}
                        data-testid="push-channel-btn"
                      >
                        {busyAction === "push" ? "Sending..." : "+ Push to channel"}
                      </button>
                    </div>
                  )}
                </div>

                {detail.deliveries.length === 0 ? (
                  <div
                    class="border rounded-[3px] p-3 text-xs"
                    style={{ borderColor: "var(--fd-border)", color: "var(--fd-muted)" }}
                  >
                    Stored in D1 inbox only. No channel deliveries recorded yet.
                  </div>
                ) : (
                  <div
                    class="overflow-x-auto border rounded-[3px]"
                    style={{ borderColor: "var(--fd-border)" }}
                  >
                    <table class="w-full text-xs border-collapse">
                      <thead>
                        <tr
                          class="border-b text-left"
                          style={{
                            backgroundColor: "var(--fd-inset)",
                            borderColor: "var(--fd-border)",
                          }}
                        >
                          <th class="p-2 font-bold uppercase text-[10.5px]">Channel</th>
                          <th class="p-2 font-bold uppercase text-[10.5px]">Status</th>
                          <th class="p-2 font-bold uppercase text-[10.5px]">External</th>
                          <th class="p-2 font-bold uppercase text-[10.5px]">Action</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y" style={{ borderColor: "var(--fd-border)" }}>
                        {detail.deliveries.map((d) => (
                          <tr key={d.id}>
                            <td class="p-2">
                              <div class="font-semibold">{d.channelName}</div>
                              <div class="fd-mono text-[11px]" style={{ color: "var(--fd-muted)" }}>
                                {d.channelKind} · attempt {d.attemptCount}
                              </div>
                            </td>
                            <td class="p-2">
                              <span
                                class="font-semibold"
                                style={{
                                  color:
                                    d.status === "delivered"
                                      ? "var(--fd-ok)"
                                      : d.status === "failed" || d.status === "retry_pending"
                                        ? "var(--fd-bill)"
                                        : "var(--fd-muted)",
                                }}
                              >
                                {d.status}
                              </span>
                              {d.lastError && (
                                <div
                                  class="text-[11px] fd-mono"
                                  style={{ color: "var(--fd-danger)" }}
                                >
                                  {d.lastError}
                                </div>
                              )}
                            </td>
                            <td class="p-2 fd-mono">
                              {d.externalUrl ? (
                                <a
                                  href={d.externalUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  class="underline font-semibold"
                                >
                                  {d.externalId ?? "Open"}
                                </a>
                              ) : (
                                (d.externalId ?? "-")
                              )}
                            </td>
                            <td class="p-2">
                              {d.status !== "delivered" && (
                                <button
                                  type="button"
                                  class="fd-btn py-1 px-2 text-xs"
                                  disabled={busyAction === `retry:${d.id}`}
                                  onClick={() => retryDelivery(d.id)}
                                >
                                  Retry now
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Internal Notes */}
              <div>
                <h3
                  class="text-[11px] font-bold uppercase tracking-wider mb-2"
                  style={{ color: "var(--fd-muted)" }}
                >
                  Internal Notes (Private to Dashboard)
                </h3>
                <div class="space-y-2 mb-3">
                  {detail.notes.map((n) => (
                    <div
                      key={n.id}
                      class="border rounded-[3px] p-2.5 flex justify-between gap-2"
                      style={{
                        borderColor: "var(--fd-border)",
                        backgroundColor: "var(--fd-inset)",
                      }}
                    >
                      <div class="min-w-0">
                        <div class="text-[11px] fd-mono mb-1" style={{ color: "var(--fd-muted)" }}>
                          {n.author} · {new Date(n.createdAt).toLocaleString()}
                        </div>
                        <div class="text-xs whitespace-pre-wrap">{n.body}</div>
                      </div>
                      <button
                        type="button"
                        class="fd-btn py-0.5 px-2 text-[11px] self-start"
                        onClick={() => removeNote(n.id)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
                <form class="flex gap-2" onSubmit={submitNote}>
                  <input
                    type="text"
                    class="fd-input flex-1"
                    placeholder="Add a private triage note..."
                    value={noteBody}
                    onInput={(e) => setNoteBody((e.currentTarget as HTMLInputElement).value)}
                    data-testid="note-input"
                  />
                  <button
                    type="submit"
                    class="fd-btn fd-btn-primary"
                    disabled={busyAction === "note" || !noteBody.trim()}
                    data-testid="note-submit"
                  >
                    Add Note
                  </button>
                </form>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
