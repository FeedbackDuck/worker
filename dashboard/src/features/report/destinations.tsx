import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { appChannelsQueryOptions } from "@/application/queries";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import type { PartProps } from "./index";

export function Destinations({ data, busy, act }: PartProps) {
  const { t } = useI18n();
  const { report, deliveries } = data;
  const [target, setTarget] = useState("");
  const channels = useQuery(appChannelsQueryOptions(report.appId));
  const sent = deliveries.filter((row) => row.status === "delivered");
  const used = new Set(
    deliveries.filter((row) => row.status !== "skipped").map((row) => row.channelId),
  );
  const free = (channels.data ?? []).filter((item) => item.enabled && !used.has(item.id));
  const state = report.deliverySummary.state;

  return (
    <div className="space-y-2">
      <h2 className="text-xs font-semibold text-muted-foreground">{t("report.sentTo")}</h2>
      {sent.map((row) => (
        <div key={row.id} className="text-sm">
          {row.channelName}{" "}
          {row.externalUrl !== null && (
            <a
              className="mono underline"
              href={row.externalUrl}
              target="_blank"
              rel="noreferrer"
              dir="ltr"
            >
              {row.externalId ?? "#"}
            </a>
          )}
        </div>
      ))}
      {state === "held" && <div className="text-sm">{t("report.waitsApproval")}</div>}
      {state === "failed" && (
        <div className="text-sm text-[var(--fd-bad)]">{t("report.failed")}</div>
      )}
      {state === "sending" && <div className="text-sm">{t("report.sending")}</div>}
      {state === "inbox" && (
        <div className="text-sm text-muted-foreground">{t("report.inboxOnly")}</div>
      )}
      {free.length > 0 && data.original === null && (
        <form
          className="space-y-2 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (target === "") return;
            void act(async () => {
              await api.pushReportToChannel(report.id, target);
              setTarget("");
            });
          }}
        >
          <Select value={target === "" ? undefined : target} onValueChange={setTarget}>
            <SelectTrigger
              aria-label={t("report.destinationAria")}
              data-testid="push-channel-select"
              className="w-full"
            >
              <SelectValue placeholder={t("report.sendAnother")} />
            </SelectTrigger>
            <SelectContent>
              {free.map((channel) => (
                <SelectItem key={channel.id} value={channel.id}>
                  {channel.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {target !== "" && (
            <Button type="submit" size="sm" disabled={busy} data-testid="push-channel-btn">
              {t("report.sendNow")}
            </Button>
          )}
        </form>
      )}
    </div>
  );
}
