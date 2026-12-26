import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { settingsQueryOptions } from "@/application/queries";
import { ErrorNote, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { errorText } from "@/domain/errors";
import type { AuthMode } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";

const AUTH_TEXT: Record<AuthMode, Parameters<ReturnType<typeof useI18n>["t"]>[0]> = {
  access: "authMode.access",
  password_env: "authMode.password_env",
  password_d1: "authMode.password_d1",
  setup_required: "authMode.setup_required",
};

export function SettingsPage() {
  const { t } = useI18n();
  const query = useQuery(settingsQueryOptions);
  const [days, setDays] = useState("0");
  const [saved, setSaved] = useState(false);
  const { busy, error: actionError, run } = useAction();

  useEffect(() => {
    if (query.data !== undefined) setDays(String(query.data.retentionDays));
  }, [query.data]);

  if (query.data === undefined) {
    if (query.error !== null && !query.isPending) {
      return <ErrorNote text={errorText(query.error, t)} />;
    }
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  const data = query.data;
  const webhookUrl = `${location.origin}/v2/github/webhook`;

  return (
    <div data-testid="settings-view" className="max-w-3xl">
      <PageHead title={t("settings.title")} text={t("settings.subtitle")} />

      <section className="mb-8">
        <h2 className="mb-2 text-base font-semibold">{t("settings.status")}</h2>
        <div className="overflow-hidden rounded-md border border-line">
          <Table>
            <TableBody>
              <TableRow>
                <TableCell className="w-48 font-medium">{t("settings.signIn")}</TableCell>
                <TableCell>{t(AUTH_TEXT[data.authMode])}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">{t("settings.savedSecrets")}</TableCell>
                <TableCell>
                  {data.vaultConfigured ? (
                    <span className="text-[var(--fd-ok)]">{t("settings.encrypted")}</span>
                  ) : (
                    <span className="text-[var(--fd-bad)]">{t("settings.vaultOff")}</span>
                  )}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">{t("settings.githubSync")}</TableCell>
                <TableCell>
                  {data.githubWebhookConfigured ? (
                    <span className="text-[var(--fd-ok)]">{t("settings.on")}</span>
                  ) : (
                    <span className="text-[var(--fd-warn)]">{t("settings.off")}</span>
                  )}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">{t("settings.media")}</TableCell>
                <TableCell>
                  {t("settings.mediaKept", { days: data.r2MediaRetentionDays })}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="mb-2 text-base font-semibold">{t("settings.appearance")}</h2>
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
            <p className="text-sm text-muted-foreground">{t("settings.appearanceDesc")}</p>
            <Button asChild variant="outline" size="sm">
              <Link to="/appearance" data-testid="open-appearance">
                {t("settings.openAppearance")}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </section>

      <section className="mb-8">
        <h2 className="mb-2 text-base font-semibold">{t("settings.githubTitle")}</h2>
        <p className="mb-3 text-sm text-muted-foreground">{t("settings.githubDesc")}</p>
        {!data.githubWebhookConfigured && (
          <ol className="mb-3 list-decimal space-y-1 ps-5 text-sm">
            <li>{t("settings.githubSteps1")}</li>
            <li>{t("settings.githubSteps2")}</li>
            <li>{t("settings.githubSteps3")}</li>
            <li>{t("settings.githubSteps4")}</li>
          </ol>
        )}
        <code className="mono block rounded-md border border-line bg-inset px-3 py-2" dir="ltr">
          {webhookUrl}
        </code>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">{t("settings.retentionTitle")}</h2>
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await run(async () => {
              await api.updateSettings(Number(days));
              await query.refetch();
            });
            setSaved(done);
          }}
        >
          <div className="max-w-xs space-y-1.5">
            <Label htmlFor="retention">{t("settings.retentionLabel")}</Label>
            <Input
              id="retention"
              type="number"
              min={0}
              max={3650}
              step={1}
              required
              data-testid="retention-input"
              value={days}
              onChange={(event) => {
                setDays(event.target.value);
                setSaved(false);
              }}
            />
            <p className="text-xs text-muted-foreground">{t("settings.retentionHint")}</p>
          </div>
          <ErrorNote text={actionError} />
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" disabled={busy} data-testid="save-settings-btn">
              {t("common.save")}
            </Button>
            {saved && (
              <span
                role="status"
                className="text-sm text-[var(--fd-ok)]"
                data-testid="settings-saved"
              >
                {t("common.saved")}
              </span>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
