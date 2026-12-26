import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/provider";

export function NotFoundError() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-6xl font-bold tracking-tight">404</p>
      <h1 className="text-lg font-semibold">{t("errors.notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t("errors.notFoundBody")}</p>
      <Button asChild className="mt-2">
        <Link to="/" data-testid="error-home">
          {t("errors.goHome")}
        </Link>
      </Button>
    </div>
  );
}
