import {
  Circle,
  CircleCheck,
  CircleDot,
  CirclePause,
  CircleX,
  Clock,
  Image as ImageIcon,
  Mic,
  Video,
} from "lucide-react";
import { deliveryState } from "@/domain/delivery";
import { statusLabel, typeLabel } from "@/domain/format";
import type { ReportItem, ReportStatus, ReportType } from "@/domain/types";
import { useI18n } from "@/i18n/provider";

const STATUS_ICON: Record<ReportStatus, { icon: typeof Circle; className: string }> = {
  new: { icon: CircleDot, className: "text-[var(--fd-ok)]" },
  triaged: { icon: CircleDot, className: "text-[var(--fd-ok)]" },
  in_progress: { icon: Circle, className: "text-[var(--fd-warn)]" },
  resolved: { icon: CircleCheck, className: "text-muted-foreground" },
  spam: { icon: CircleX, className: "text-muted-foreground" },
  archived: { icon: CircleX, className: "text-muted-foreground" },
};

export function StatusIcon({ status }: { status: ReportStatus }) {
  const { t } = useI18n();
  const { icon: Icon, className } = STATUS_ICON[status];
  return (
    <span className="inline-flex shrink-0" title={statusLabel(t, status)}>
      <Icon className={`size-4 ${className}`} aria-hidden="true" />
      <span className="sr-only">{statusLabel(t, status)}</span>
    </span>
  );
}

export function StatusLabel({ status }: { status: ReportStatus }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <StatusIcon status={status} />
      {statusLabel(t, status)}
    </span>
  );
}

export function TypeLabel({ type }: { type: ReportType }) {
  const { t } = useI18n();
  const tone =
    type === "bug"
      ? "border-[var(--fd-bug)]/40 text-[var(--fd-bug)]"
      : type === "idea"
        ? "border-[var(--fd-idea)]/40 text-[var(--fd-idea)]"
        : "border-line text-muted-foreground";
  return (
    <span
      className={`inline-flex rounded-[3px] border px-1.5 py-0.5 text-[11px] font-medium ${tone}`}
      data-testid={`type-${type}`}
    >
      {typeLabel(t, type)}
    </span>
  );
}

export function MediaIcons({ media }: { media: ReportItem["media"] }) {
  const { t } = useI18n();
  const kinds = [
    { present: media.screenshot !== null, icon: ImageIcon, label: t("report.screenshot") },
    { present: media.audio !== null, icon: Mic, label: t("report.voice") },
    { present: media.video !== null, icon: Video, label: t("report.video") },
  ].filter((item) => item.present);
  if (kinds.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      {kinds.map(({ icon: Icon, label }) => (
        <span key={label} title={label} className="inline-flex">
          <Icon className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{label}</span>
        </span>
      ))}
    </span>
  );
}

export function DeliveryStateText({ summary }: { summary: ReportItem["deliverySummary"] }) {
  const { t } = useI18n();
  const state = deliveryState(summary);
  if (state === "inbox")
    return <span className="text-muted-foreground">{t("report.inboxOnly")}</span>;
  if (state === "sent") {
    const text =
      `${summary.channelName ?? ""} ${summary.externalId ?? ""}`.trim() ||
      t("reports.deliverySent");
    return (
      <span className="inline-flex items-center gap-1 text-xs">
        <CircleCheck className="size-4 text-[var(--fd-ok)]" aria-hidden="true" />
        {summary.externalUrl === null ? (
          <span className="mono">{text}</span>
        ) : (
          <a
            className="mono hover:underline"
            href={summary.externalUrl}
            target="_blank"
            rel="noreferrer"
            dir="ltr"
          >
            {text}
          </a>
        )}
      </span>
    );
  }
  if (state === "held") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-[var(--fd-warn)]">
        <CirclePause className="size-4" aria-hidden="true" />
        {t("reports.deliveryHeld")}
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-[var(--fd-bad)]">
        <CircleX className="size-4" aria-hidden="true" />
        {t("reports.deliveryFailed")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Clock className="size-4" aria-hidden="true" />
      {t("report.sending")}
    </span>
  );
}
