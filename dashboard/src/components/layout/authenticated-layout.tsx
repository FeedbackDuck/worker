import { useQuery } from "@tanstack/react-query";
import { Outlet } from "@tanstack/react-router";
import { useEffect } from "react";
import { type AuthState, consoleQueryOptions } from "@/application/queries";
import { logoutSupported } from "@/application/session";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { Header } from "@/components/layout/header";
import { ErrorNote } from "@/components/page-head";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { LayoutProvider } from "@/context/layout-provider";
import { SearchProvider } from "@/context/search-provider";
import { errorText } from "@/domain/errors";
import { useI18n } from "@/i18n/provider";
import { getCookie } from "@/lib/cookies";
import { useAuthStore } from "@/stores/auth-store";

export function AuthenticatedLayout({ auth, onLogout }: { auth: AuthState; onLogout: () => void }) {
  const { t } = useI18n();
  const consoleQuery = useQuery(consoleQueryOptions);
  const setPrincipal = useAuthStore((state) => state.setPrincipal);
  const defaultOpen = getCookie("sidebar_state") !== "false";
  const email = auth.principal?.email ?? null;

  useEffect(() => {
    setPrincipal(auth.principal, auth.mode);
  }, [auth.principal, auth.mode, setPrincipal]);

  const handleLogout = logoutSupported(auth.mode) ? onLogout : null;

  return (
    <SearchProvider>
      <LayoutProvider>
        <SidebarProvider defaultOpen={defaultOpen}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:rounded focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow"
          >
            {t("common.skipToMain")}
          </a>
          <AppSidebar email={email} onLogout={handleLogout} />
          <SidebarInset className="@container/content">
            <Header onLogout={handleLogout} email={email} />
            <main id="main-content" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6">
              {consoleQuery.isPending ? (
                <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
              ) : consoleQuery.error !== null ? (
                <div className="space-y-3">
                  <ErrorNote text={errorText(consoleQuery.error, t)} />
                  <button
                    type="button"
                    className="text-sm underline"
                    data-testid="console-retry"
                    onClick={() => void consoleQuery.refetch()}
                  >
                    {t("common.retry")}
                  </button>
                </div>
              ) : (
                <Outlet />
              )}
            </main>
          </SidebarInset>
        </SidebarProvider>
      </LayoutProvider>
    </SearchProvider>
  );
}
