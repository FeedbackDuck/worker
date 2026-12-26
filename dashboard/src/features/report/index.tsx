import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useConsole } from "@/application/console";
import { reportQueryOptions } from "@/application/queries";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorNote } from "@/components/page-head";
import { StatusLabel, TypeLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/domain/errors";
import {
  platformLabel,
  reportTitle,
  STATUS_KEYS,
  statusLabel,
  timeAgo,
  versionText,
} from "@/domain/format";
import type { ReportDetail, ReportStatus } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { Banner } from "./banner";
import { Destinations } from "./destinations";
import { MediaBlock } from "./media";
import { Similar } from "./similar";
import { Timeline } from "./timeline";

const POLL_MS = 1500;
const POLL_LIMIT = 6;

export type ActFn = (action: () => Promise<unknown>) => Promise<boolean>;
export type PartProps = { data: ReportDetail; busy: boolean; act: ActFn };

export function ReportPage({ number }: { number: string }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { appName, refresh } = useConsole();
  const query = useQuery(reportQueryOptions(number));
  const { busy, error: actionError, run } = useAction();
  const [deleting, setDeleting] = useState(false);
  const [polls, setPolls] = useState(0);
  const data = query.data;
  const sending = data?.report.deliverySummary.state === "sending";

  useEffect(() => {
    if (!sending || polls >= POLL_LIMIT) return;
    const timer = setTimeout(() => {
      setPolls((now) => now + 1);
      void query.refetch();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [sending, polls, query]);

  if (data === undefined) {
    if (query.error !== null && !query.isPending) {
      return <ErrorNote text={errorText(query.error, t)} />;
    }
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }

  const { report } = data;
  const act: ActFn = (action) =>
    run(async () => {
      try {
        await action();
      } finally {
        setPolls(0);
        await Promise.all([
          query.refetch(),
          refresh(),
          queryClient.invalidateQueries({ queryKey: ["reports", "list"] }),
          queryClient.invalidateQueries({ queryKey: ["deliveries"] }),
        ]);
      }
    });

  const appHref = `/apps/${encodeURIComponent(report.appId)}`;

  return (
    <div data-testid="report-detail">
      <div className="mb-4">
        <h1 className="text-2xl font-semibold tracking-tight" dir="auto">
          {reportTitle(report.title, t)}{" "}
          <span className="font-normal text-muted-foreground">#{report.number}</span>
        </h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <StatusLabel status={report.status} />
          <span title={new Date(report.createdAt).toLocaleString()}>
            {timeAgo(t, report.createdAt, undefined, locale)} {t("report.from")}{" "}
            <Link to={appHref as never} className="font-medium hover:underline">
              {appName(report.appId)}
            </Link>{" "}
            <span className="mono" dir="ltr">
              {versionText(report, t)}
            </span>
          </span>
        </div>
      </div>
      <ErrorNote text={actionError ?? (query.error === null ? null : errorText(query.error, t))} />
      <Banner data={data} busy={busy} act={act} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <article className="rounded-md border border-line">
            <header className="border-b border-line-2 bg-inset px-4 py-2 text-xs text-muted-foreground">
              <b className="text-foreground">{report.email ?? t("common.anonymous")}</b>{" "}
              {t("report.sentThis")} {new Date(report.createdAt).toLocaleString()}
            </header>
            <div className="space-y-3 p-4">
              {report.message.trim() === "" ? (
                <span className="text-sm text-muted-foreground">{t("common.noMessage")}</span>
              ) : (
                <div className="whitespace-pre-wrap text-[15px] leading-relaxed" dir="auto">
                  {report.message}
                </div>
              )}
              <MediaBlock key={`media-${report.id}`} media={report.media} />
            </div>
          </article>
          <Timeline data={data} busy={busy} act={act} />
          <NoteForm key={`note-form-${report.id}`} report={report} act={act} busy={busy} />
        </div>
        <aside className="space-y-5" aria-label={t("report.reportId")}>
          <div className="space-y-1.5">
            <h2 className="text-xs font-semibold text-muted-foreground">
              {t("report.statusLabel")}
            </h2>
            <Select
              value={report.status}
              disabled={busy}
              onValueChange={(value) => {
                const status = value as ReportStatus;
                void act(() => api.updateReportStatus(report.id, status));
              }}
            >
              <SelectTrigger
                data-testid="detail-status-select"
                aria-label={t("report.statusLabel")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(STATUS_KEYS) as ReportStatus[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {statusLabel(t, value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xs font-semibold text-muted-foreground">{t("report.type")}</h2>
            <TypeLabel type={report.type} />
          </div>
          <Destinations key={`destinations-${report.id}`} data={data} busy={busy} act={act} />
          <div className="space-y-1">
            <h2 className="text-xs font-semibold text-muted-foreground">{t("report.device")}</h2>
            <div className="text-sm">
              {platformLabel(t, report.diagnostics.platform)} {report.diagnostics.osVersion ?? ""}
            </div>
            {versionText(report, t) !== "" && (
              <div className="text-sm">
                {t("report.appLine", { version: versionText(report, t) })}
              </div>
            )}
            {report.diagnostics.locale !== null && (
              <div className="mono text-muted-foreground" dir="ltr">
                {report.diagnostics.locale}
              </div>
            )}
          </div>
          <Similar key={`similar-${report.id}`} data={data} busy={busy} act={act} />
          <div className="space-y-1">
            <h2 className="text-xs font-semibold text-muted-foreground">{t("report.reportId")}</h2>
            <span className="mono text-muted-foreground" dir="ltr">
              {report.id}
            </span>
          </div>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-testid="detail-delete"
            onClick={() => setDeleting(true)}
          >
            {t("report.deleteReport")}
          </Button>
        </aside>
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("report.deleteTitle", { number: report.number })}
        desc={t("report.deleteBody")}
        confirmLabel={t("report.deleteReport")}
        destructive
        onConfirm={async () => {
          await api.deleteReport(report.id);
          queryClient.removeQueries({ queryKey: ["reports", "detail", number] });
          queryClient.removeQueries({ queryKey: ["reports", "similar", report.id] });
          await navigate({ to: "/reports" });
          await Promise.all([
            refresh(),
            queryClient.invalidateQueries({ queryKey: ["reports", "list"] }),
            queryClient.invalidateQueries({ queryKey: ["deliveries"] }),
          ]);
        }}
      />
    </div>
  );
}

function NoteForm({
  report,
  act,
  busy,
}: {
  report: ReportDetail["report"];
  act: ActFn;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [body, setBody] = useState("");
  const subject = encodeURIComponent(`Re: ${report.title}`);
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await act(() => api.addNote(report.id, body.trim()))) setBody("");
      }}
    >
      <Textarea
        aria-label={t("report.noteAria")}
        placeholder={t("report.notePlaceholder")}
        maxLength={5000}
        data-testid="note-input"
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <div className="flex items-center justify-end gap-2">
        {report.email !== null && (
          <Button asChild variant="outline" size="sm">
            <a
              data-testid="detail-mailto"
              href={`mailto:${encodeURIComponent(report.email)}?subject=${subject}`}
            >
              {t("report.replyEmail")}
            </a>
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          data-testid="note-submit"
          disabled={busy || body.trim() === ""}
        >
          {t("report.addNote")}
        </Button>
      </div>
    </form>
  );
}
