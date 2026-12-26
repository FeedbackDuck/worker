import { Link, useLocation } from "@tanstack/react-router";
import {
  Boxes,
  ChevronRight,
  Inbox,
  List,
  LogOut,
  Plug,
  Plus,
  Send,
  Settings,
  View,
} from "lucide-react";
import { useConsole } from "@/application/console";
import { DuckMark } from "@/components/brand";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { useLayout } from "@/context/layout-provider";
import { shortAppName } from "@/domain/format";
import type { AppRecord, ProductRecord } from "@/domain/types";
import { useI18n } from "@/i18n/provider";

const HELD_QUERY = "is:open sent:held";

type NavCount = { value: number | string; tone?: "bad" };

function CountBadge({ count }: { count: NavCount | undefined }) {
  if (count === undefined || count.value === "" || count.value === 0) return null;
  return (
    <span
      className={`ms-auto shrink-0 text-[11px] tabular-nums ${
        count.tone === "bad" ? "text-[var(--fd-bad)]" : "text-muted-foreground"
      }`}
    >
      {count.value}
    </span>
  );
}

export function AppSidebar({
  email,
  onLogout,
}: {
  email: string | null;
  onLogout: (() => void) | null;
}) {
  const { t } = useI18n();
  const { variant, collapsible } = useLayout();
  const { apps, products, views, stats } = useConsole();
  const location = useLocation();
  const pathname = location.pathname;
  const search = location.search as { q?: string };
  const query = typeof search.q === "string" ? search.q : "";
  const failed = stats?.failedDeliveries ?? 0;

  const isScope = (scope: "apps" | "products", id: string) =>
    pathname === `/${scope}/${encodeURIComponent(id)}` ||
    pathname.startsWith(`/${scope}/${encodeURIComponent(id)}/`);

  const appItem = (app: AppRecord, nested: boolean, product?: ProductRecord) => {
    const label = product === undefined ? app.name : shortAppName(app, product);
    const active = isScope("apps", app.id);
    if (nested) {
      return (
        <SidebarMenuSubItem key={app.id}>
          <SidebarMenuSubButton asChild isActive={active}>
            <Link to="/apps/$id" params={{ id: app.id }} data-testid={`nav-app-${app.id}`}>
              <span className="truncate">{label}</span>
              <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                {app.openCount}
              </span>
            </Link>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      );
    }
    return (
      <SidebarMenuItem key={app.id}>
        <SidebarMenuButton asChild isActive={active} tooltip={label}>
          <Link to="/apps/$id" params={{ id: app.id }} data-testid={`nav-app-${app.id}`}>
            <Boxes className="size-4" />
            <span className="truncate">{label}</span>
            <CountBadge count={{ value: app.openCount }} />
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  const knownProductIds = new Set(products.map((product) => product.id));
  const standalone = apps.filter(
    (app) => app.productId === null || !knownProductIds.has(app.productId),
  );
  const activeView =
    pathname === "/reports" ? views.find((view) => view.query === query) : undefined;

  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="/" data-testid="nav-brand">
                <DuckMark className="size-7" />
                <div className="grid flex-1 text-start text-sm leading-tight">
                  <span className="truncate font-semibold">{t("app.name")}</span>
                  <span className="truncate text-xs text-muted-foreground">{t("app.tagline")}</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{t("nav.general")}</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/"} tooltip={t("nav.triage")}>
                <Link to="/" data-testid="nav-triage">
                  <Inbox className="size-4" />
                  <span>{t("nav.triage")}</span>
                  <CountBadge count={{ value: stats?.newCount ?? 0 }} />
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={
                  pathname.startsWith("/reports/") ||
                  (pathname === "/reports" && activeView === undefined)
                }
                tooltip={t("nav.reports")}
              >
                <Link to="/reports" data-testid="nav-reports">
                  <List className="size-4" />
                  <span>{t("nav.reports")}</span>
                  <CountBadge count={{ value: stats?.openCount ?? 0 }} />
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={pathname === "/deliveries"}
                tooltip={t("nav.deliveries")}
              >
                <Link to="/deliveries" data-testid="nav-deliveries">
                  <Send className="size-4" />
                  <span>{t("nav.deliveries")}</span>
                  <CountBadge
                    count={
                      failed > 0
                        ? { value: t("nav.failedBadge", { count: failed }), tone: "bad" }
                        : undefined
                    }
                  />
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        {views.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>{t("nav.savedViews")}</SidebarGroupLabel>
            <SidebarMenu>
              {views.map((view) => (
                <SidebarMenuItem key={view.id}>
                  <SidebarMenuButton
                    asChild
                    isActive={view.id === activeView?.id}
                    tooltip={view.name}
                  >
                    <Link to="/reports" search={{ q: view.query }}>
                      <View className="size-4" />
                      <span className="truncate">{view.name}</span>
                      {view.query === HELD_QUERY && (
                        <CountBadge count={{ value: stats?.heldReports ?? 0 }} />
                      )}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )}

        <SidebarGroup>
          <SidebarGroupLabel>{t("nav.products")}</SidebarGroupLabel>
          <SidebarMenu>
            {products.map((product) => {
              const own = apps.filter((app) => app.productId === product.id);
              return (
                <SidebarMenuItem key={product.id}>
                  <SidebarMenuButton
                    asChild
                    isActive={isScope("products", product.id)}
                    tooltip={product.name}
                  >
                    <Link
                      to="/products/$id"
                      params={{ id: product.id }}
                      data-testid={`nav-product-${product.id}`}
                    >
                      <Boxes className="size-4" />
                      <span className="truncate">{product.name}</span>
                      <CountBadge
                        count={{
                          value: own.reduce((sum, app) => sum + app.openCount, 0),
                        }}
                      />
                    </Link>
                  </SidebarMenuButton>
                  {own.length > 0 && (
                    <SidebarMenuSub>{own.map((app) => appItem(app, true, product))}</SidebarMenuSub>
                  )}
                </SidebarMenuItem>
              );
            })}
            {standalone.map((app) => appItem(app, false))}
            <SidebarMenuItem>
              <SidebarMenuButton asChild tooltip={t("nav.newProduct")}>
                <Link to="/new/product" data-testid="nav-new-product">
                  <Plus className="size-4" />
                  <span>{t("nav.newProduct")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton asChild tooltip={t("nav.newApp")}>
                <Link to="/new/app" data-testid="nav-new-app">
                  <Plus className="size-4" />
                  <span>{t("nav.newApp")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>{t("nav.instance")}</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={pathname === "/connections"}
                tooltip={t("nav.connections")}
              >
                <Link to="/connections" data-testid="nav-connections">
                  <Plug className="size-4" />
                  <span>{t("nav.connections")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={pathname === "/settings" || pathname === "/appearance"}
                tooltip={t("nav.settings")}
              >
                <Link to="/settings" data-testid="nav-settings">
                  <Settings className="size-4" />
                  <span>{t("nav.settings")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" data-testid="nav-user-trigger">
                  <span className="flex size-8 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
                    FD
                  </span>
                  <span className="truncate text-sm">{email ?? t("common.owner")}</span>
                  <ChevronRight className="ms-auto size-4 rtl:rotate-180" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-56">
                <DropdownMenuLabel className="truncate text-xs text-muted-foreground">
                  {email ?? t("common.owner")}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/settings">
                    <Settings className="size-4" />
                    {t("nav.settings")}
                  </Link>
                </DropdownMenuItem>
                {onLogout !== null && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      data-testid="nav-logout-btn"
                      onClick={onLogout}
                    >
                      <LogOut className="size-4" />
                      {t("common.signOut")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
