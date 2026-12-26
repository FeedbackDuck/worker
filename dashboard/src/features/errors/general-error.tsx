import { useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/provider";

export function GeneralError() {
  const { t } = useI18n();
  const { history } = useRouter();
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-6xl font-bold tracking-tight">500</p>
      <h1 className="text-lg font-semibold">{t("errors.generalTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t("errors.generalBody")}</p>
      <div className="mt-2 flex gap-2">
        <Button variant="outline" data-testid="error-back" onClick={() => history.go(-1)}>
          {t("errors.goBack")}
        </Button>
        <Button data-testid="error-reload" onClick={() => window.location.reload()}>
          {t("errors.reload")}
        </Button>
      </div>
    </div>
  );
}
