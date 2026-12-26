import { Link } from "@tanstack/react-router";
import { CircleCheck, CircleDot, CircleX, Clock, Link2, MessageSquare, Route } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { failureText, isFailed, statusLabel, timeAgo } from "@/domain/format";
import type { ReportEvent, ReportNote, ReportStatus } from "@/domain/types";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import type { ActFn, PartProps } from "./index";

type IconType = typeof Route;

function eventLine(t: ReturnType<typeof useI18n>["t"], event: ReportEvent): [IconType, ReactNode] {
  const data = event.data;
  const reportLink = (value: unknown) => (
    <Link
      to="/reports/$number"
      params={{ number: String(value) }}
      className="font-medium underline"
    >
      #{String(value)}
    </Link>
  );
  switch (event.kind) {
    case "routed": {
      const action = String(data.action);
      const key =
        action === "send"
          ? "report.resultSend"
          : action === "hold"
            ? "report.resultHold"
            : action === "inbox"
              ? "report.resultInbox"
              : "report.resultSpam";
      return [
        Route,
        t("report.eventRouted", { rule: String(data.ruleName ?? ""), result: t(key) }),
      ];
    }
    case "approved":
      return [CircleCheck, t("report.eventApproved", { actor: event.actor })];
    case "status":
      return [
        CircleDot,
        t("report.eventStatus", {
          actor: event.actor,
          status: statusLabel(t, data.status as ReportStatus),
        }),
      ];
    case "linked":
      return [
        Link2,
        data.originalNumber === undefined
          ? t("report.eventLinkedDup", {
              actor: event.actor,
              number: String(data.duplicateNumber),
            })
          : t("report.eventLinkedOriginal", {
              actor: event.actor,
              number: String(data.originalNumber),
            }),
      ];
    case "unlinked":
      return [Link2, t("report.eventUnlinked", { actor: event.actor })];
    default:
      return [CircleDot, reportLink(data.number)];
  }
}

export function Timeline({ data, busy, act }: PartProps) {
  const { t, locale } = useI18n();
  const items: {
    at: string;
    key: string;
    icon: IconType;
    tone?: string;
    body: ReactNode;
  }[] = [];

  for (const event of data.events) {
    const [icon, body] = eventLine(t, event);
    items.push({ at: event.createdAt, key: event.id, icon, body: <span>{body}</span> });
  }

  for (const row of data.deliveries) {
    if (row.status === "held") continue;
    const failed = isFailed(row);
    const attempts =
      row.attemptCount > 1 ? t("report.timelineAttempt", { count: row.attemptCount }) : "";
    let line: ReactNode = t("report.timelineSending", { channel: row.channelName });
    if (row.status === "delivered") {
      line = (
        <>
          {t("report.timelineSent", { channel: row.channelName, id: "" })}{" "}
          {row.externalUrl === null ? (
            <b className="mono" dir="ltr">
              {row.externalId}
            </b>
          ) : (
            <a href={row.externalUrl} target="_blank" rel="noreferrer" className="mono underline">
              {row.externalId ?? t("common.loading")}
            </a>
          )}
        </>
      );
    } else if (row.status === "skipped" || failed) {
      const reason = failureText(row, t);
      const next =
        row.nextRetryAt !== null && failed
          ? t("report.timelineNextRetry", {
              time: new Date(row.nextRetryAt).toLocaleTimeString(locale),
            })
          : "";
      line = failed
        ? `${t("report.timelineFailed", {
            channel: row.channelName,
            reason,
            attempts,
          })}${next}`
        : t("report.timelineNotSent", { channel: row.channelName, reason });
    }
    items.push({
      at: row.updatedAt,
      key: row.id,
      icon: failed ? CircleX : row.status === "delivered" ? CircleCheck : Clock,
      tone: failed
        ? "text-[var(--fd-bad)]"
        : row.status === "delivered"
          ? "text-[var(--fd-ok)]"
          : "text-muted-foreground",
      body: (
        <span className="flex flex-wrap items-center gap-2">
          <span>{line}</span>
          {failed && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              data-testid={`retry-delivery-${row.id}`}
              onClick={() => act(() => api.retryDelivery(row.id))}
            >
              {t("common.retry")}
            </Button>
          )}
        </span>
      ),
    });
  }

  for (const note of data.notes) {
    items.push({
      at: note.createdAt,
      key: note.id,
      icon: MessageSquare,
      body: <NoteLine note={note} busy={busy} act={act} />,
    });
  }
  items.sort((a, b) => a.at.localeCompare(b.at));

  return (
    <div className="mt-4 space-y-1" data-testid="report-timeline">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.key}
            className="flex items-start gap-2.5 rounded px-1 py-1.5 text-sm"
            title={new Date(item.at).toLocaleString()}
          >
            <Icon className={`mt-0.5 size-4 shrink-0 ${item.tone ?? "text-muted-foreground"}`} />
            <div className="min-w-0 flex-1" dir="auto">
              {item.body}
            </div>
            <span className="shrink-0 text-xs text-muted-foreground" dir="ltr">
              {timeAgo(t, item.at, undefined, locale)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function NoteLine({ note, busy, act }: { note: ReportNote; busy: boolean; act: ActFn }) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div>{t("report.noteAdded", { author: note.author })}</div>
          <div className="whitespace-pre-wrap text-muted-foreground">{note.body}</div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          data-testid={`delete-note-${note.id}`}
          onClick={() => setRemoving(true)}
        >
          {t("report.deleteNote")}
        </Button>
      </div>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("report.deleteNoteTitle")}
        desc={t("report.deleteNoteBody")}
        confirmLabel={t("report.deleteNoteAction")}
        destructive
        onConfirm={() => act(() => api.deleteNote(note.reportId, note.id))}
      />
    </>
  );
}
