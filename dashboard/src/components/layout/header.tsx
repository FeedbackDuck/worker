import { Link, useLocation } from "@tanstack/react-router";
import { Fragment } from "react";
import { useConsole } from "@/application/console";
import { DuckMark } from "@/components/brand";
import { ConfigDrawer } from "@/components/config-drawer";
import { SearchButton } from "@/components/search-button";
import { ThemeSwitch } from "@/components/theme-switch";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { shortAppName } from "@/domain/format";
import { useI18n } from "@/i18n/provider";

type Crumb = { label: string; to?: string };

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function useBreadcrumbs(): Crumb[] {
  const { t } = useI18n();
  const { apps, products, appName } = useConsole();
  const pathname = useLocation().pathname;
  const parts = pathname.split("/").filter(Boolean).map(decode);
  const crumbs: Crumb[] = [{ label: t("app.name"), to: "/" }];
  const [first, second] = parts;
  if (first === "reports" && second !== undefined) {
    crumbs.push({ label: t("nav.reports"), to: "/reports" });
    crumbs.push({ label: `#${second}` });
    return crumbs;
  }
  if ((first === "apps" || first === "products") && second !== undefined) {
    if (first === "apps") {
      const app = apps.find((item) => item.id === second);
      const product = products.find((item) => item.id === app?.productId);
      if (product !== undefined) {
        crumbs.push({ label: product.name, to: `/products/${encodeURIComponent(product.id)}` });
      }
      crumbs.push({ label: app === undefined ? appName(second) : shortAppName(app, product) });
    } else {
      const product = products.find((item) => item.id === second);
      crumbs.push({ label: product?.name ?? second });
    }
  }
  return crumbs;
}

export function Header({
  onLogout,
  email,
}: {
  onLogout: (() => void) | null;
  email: string | null;
}) {
  const { t } = useI18n();
  const crumbs = useBreadcrumbs();
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b border-line-2 bg-inset px-4">
      <SidebarTrigger
        aria-label={t("common.toggleSidebar")}
        data-testid="sidebar-trigger"
        className="max-md:scale-110"
      />
      <Separator orientation="vertical" className="mx-1 h-5" />
      <nav aria-label={t("common.breadcrumb")} className="min-w-0">
        <ol className="flex items-center gap-1.5 text-sm">
          {crumbs.map((crumb, index) => (
            <Fragment key={`${crumb.to ?? "here"}:${crumb.label}`}>
              {index > 0 && <li className="text-muted-foreground">/</li>}
              <li className="truncate">
                {crumb.to === undefined ? (
                  <span className="font-medium">{crumb.label}</span>
                ) : (
                  <Link
                    to={crumb.to as never}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    {index === 0 ? (
                      <span className="inline-flex items-center gap-1.5">
                        <DuckMark className="size-5" />
                        <span className="font-semibold text-foreground">{crumb.label}</span>
                      </span>
                    ) : (
                      crumb.label
                    )}
                  </Link>
                )}
              </li>
            </Fragment>
          ))}
        </ol>
      </nav>
      <div className="ms-auto flex items-center gap-1.5">
        <SearchButton />
        <ConfigDrawer />
        <ThemeSwitch />
        {email !== null && (
          <span
            className="hidden text-xs text-muted-foreground lg:inline"
            data-testid="header-email"
          >
            {email}
          </span>
        )}
        {onLogout !== null && (
          <Button
            variant="outline"
            size="sm"
            className="hidden sm:inline-flex"
            data-testid="logout-btn"
            onClick={onLogout}
          >
            {t("common.signOut")}
          </Button>
        )}
      </div>
    </header>
  );
}
