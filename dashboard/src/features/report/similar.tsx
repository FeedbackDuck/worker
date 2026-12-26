import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useConsole } from "@/application/console";
import { similarQueryOptions } from "@/application/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reportTitle, statusLabel } from "@/domain/format";
import type { ReportLink } from "@/domain/types";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import type { PartProps } from "./index";

export function Similar({ data, busy, act }: PartProps) {
  const { t } = useI18n();
  const { appName } = useConsole();
  const { report, duplicates, original } = data;
  const similar = useQuery(similarQueryOptions(report.id, duplicates.length));
  const [number, setNumber] = useState("");
  const list = original === null ? (similar.data ?? []) : [];

  const item = (row: ReportLink) => (
    <div key={row.id}>
      <Link
        to="/reports/$number"
        params={{ number: String(row.number) }}
        className="text-sm hover:underline"
        dir="auto"
      >
        {reportTitle(row.title, t)}
      </Link>
      <div className="text-xs text-muted-foreground">
        <span dir="ltr">#{row.number}</span> · {appName(row.appId)} · {statusLabel(t, row.status)}
      </div>
    </div>
  );

  const link = (row: ReportLink) =>
    act(() =>
      row.number < report.number
        ? api.linkReport(report.id, row.number)
        : api.linkReport(row.id, report.number),
    );

  return (
    <>
      {duplicates.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">{t("report.sameReports")}</h2>
          {duplicates.map(item)}
        </div>
      )}
      {original === null && (
        <div className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">{t("report.similar")}</h2>
          {list.length === 0 && (
            <div className="text-sm text-muted-foreground">{t("report.noSimilar")}</div>
          )}
          {list.map((row) => (
            <div key={row.id} className="space-y-1.5">
              {item(row)}
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid={`link-${row.number}`}
                disabled={busy}
                title={t("report.linkTitle", {
                  max: Math.max(row.number, report.number),
                  min: Math.min(row.number, report.number),
                })}
                onClick={() => link(row)}
              >
                {t("report.linkSame")}
              </Button>
            </div>
          ))}
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (number === "") return;
              void act(() => api.linkReport(report.id, Number(number))).then((ok) => {
                if (ok) setNumber("");
              });
            }}
          >
            <Input
              className="h-8 w-28"
              inputMode="numeric"
              pattern="[0-9]+"
              placeholder={t("report.linkInputPlaceholder")}
              aria-label={t("report.linkInputAria")}
              data-testid="link-number-input"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={busy || number === ""}
              data-testid="link-number-submit"
            >
              {t("report.linkSubmit")}
            </Button>
          </form>
        </div>
      )}
    </>
  );
}
