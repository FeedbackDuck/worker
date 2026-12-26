import { useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { duration } from "@/domain/format";
import type { ReportItem } from "@/domain/types";
import { useI18n } from "@/i18n/provider";

export function MediaBlock({ media }: { media: ReportItem["media"] }) {
  const { t } = useI18n();
  const [gone, setGone] = useState<Record<string, boolean>>({});
  const lost = (kind: string) => () => setGone((now) => ({ ...now, [kind]: true }));
  const expired = (label: string) => (
    <p className="text-xs text-muted-foreground">{t("common.notAvailable", { label })}</p>
  );
  const { screenshot, audio, video } = media;
  if (screenshot === null && audio === null && video === null) return null;
  return (
    <div className="space-y-3">
      {screenshot !== null &&
        (screenshot.url === null || gone.screenshot === true ? (
          expired(t("report.screenshot"))
        ) : (
          <Dialog>
            <DialogTrigger asChild>
              <button
                type="button"
                className="block max-w-full overflow-hidden rounded-md border border-line"
                aria-label={t("report.openScreenshot")}
                data-testid="screenshot-preview"
              >
                <img
                  src={screenshot.url}
                  alt={t("report.screenshot")}
                  className="max-h-96 w-auto"
                  onError={lost("screenshot")}
                />
              </button>
            </DialogTrigger>
            <DialogContent className="max-w-4xl">
              <DialogTitle className="sr-only">{t("report.screenshot")}</DialogTitle>
              <img
                src={screenshot.url}
                alt={t("report.screenshot")}
                className="max-h-[80vh] w-full object-contain"
              />
            </DialogContent>
          </Dialog>
        ))}
      {video !== null &&
        (video.url === null || gone.video === true ? (
          expired(t("report.video"))
        ) : (
          <video
            controls
            preload="metadata"
            src={video.url}
            className="max-w-full rounded-md border border-line"
            onError={lost("video")}
          >
            <track kind="captions" />
          </video>
        ))}
      {audio !== null &&
        (audio.url === null || gone.audio === true ? (
          expired(t("report.voice"))
        ) : (
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">
              {t("report.voiceNote", { duration: duration(audio.seconds) })}
            </span>
            <audio controls preload="metadata" src={audio.url} onError={lost("audio")}>
              <track kind="captions" />
            </audio>
          </div>
        ))}
    </div>
  );
}
