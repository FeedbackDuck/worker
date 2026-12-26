import { Link } from "@tanstack/react-router";
import { CirclePause, CircleX, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { failureText, isFailed, reportTitle } from "@/domain/format";
import type { ReportDelivery } from "@/domain/types";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import type { PartProps } from "./index";

export function Banner({ data, busy, act }: PartProps) {
  const { t } = useI18n();
  const { report, deliveries, original } = data;
  const names = (rows: ReportDelivery[]) => rows.map((row) => row.channelName).join(", ");

  if (original !== null) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-line bg-inset px-4 py-3 text-sm">
        <Link2 className="size-4 text-muted-foreground" aria-hidden="true" />
        <div className="flex-1">
          {t("report.sameProblem")}{" "}
          <Link
            to="/reports/$number"
            params={{ number: String(original.number) }}
            className="font-medium hover:underline"
          >
            #{original.number} {reportTitle(original.title, t)}
          </Link>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          data-testid="unlink-report"
          onClick={() => act(() => api.unlinkReport(report.id))}
        >
          {t("report.unlink")}
        </Button>
      </div>
    );
  }

  const held = deliveries.filter((row) => row.status === "held");
  const failed = deliveries.filter((row) => isFailed(row));
  if (failed.length > 0) {
    const first = failed[0];
    return (
      <div
        className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-[var(--fd-bad)]/40 bg-[var(--fd-bad)]/10 px-4 py-3 text-sm"
        data-testid="failed-banner"
      >
        <CircleX className="size-4 text-[var(--fd-bad)]" aria-hidden="true" />
        <div className="flex-1">
          <b>{t("report.failedBanner", { channels: names(failed) })}</b>
          <div className="text-xs text-muted-foreground">
            {t("report.failedBody", { reason: first === undefined ? "" : failureText(first, t) })}
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={busy}
          data-testid="retry-banner"
          onClick={() => act(() => Promise.all(failed.map((row) => api.retryDelivery(row.id))))}
        >
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  if (held.length > 0) {
    return (
      <div
        className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-[var(--fd-warn)]/40 bg-[var(--fd-warn)]/10 px-4 py-3 text-sm"
        data-testid="approval-banner"
      >
        <CirclePause className="size-4 text-[var(--fd-warn)]" aria-hidden="true" />
        <div className="flex-1">
          <b>{t("report.approvalBanner")}</b>
          <div className="text-xs text-muted-foreground">
            {t("report.approvalBody", { channels: names(held) })}
          </div>
        </div>
        {report.status !== "archived" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="archive-report"
            onClick={() => act(() => api.updateReportStatus(report.id, "archived"))}
          >
            {t("report.archive")}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          data-testid="approve-send"
          disabled={busy}
          onClick={() => act(() => api.sendReport(report.id))}
        >
          {t("report.approveSend")}
        </Button>
      </div>
    );
  }
  return null;
}
