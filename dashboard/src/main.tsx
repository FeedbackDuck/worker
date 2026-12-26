import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { DirectionProvider } from "@/context/direction-provider";
import { FontProvider } from "@/context/font-provider";
import { ThemeProvider } from "@/context/theme-provider";
import { ApiError } from "@/domain/errors";
import { I18nProvider } from "@/i18n/provider";
import { setUnauthorizedHandler } from "@/infrastructure/api";
import { routeTree } from "@/routeTree.gen";
import { useAuthStore } from "@/stores/auth-store";
import "./styles/index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) =>
        !(error instanceof ApiError && (error.status === 401 || error.status === 403)) &&
        failureCount < 1,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
    mutations: {
      retry: 0,
    },
  },
});

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

setUnauthorizedHandler(() => {
  if (router.state.location.pathname === "/sign-in") return;
  queryClient.clear();
  useAuthStore.getState().reset();
  const href = router.state.location.href;
  void router.navigate({ to: "/sign-in", search: { redirect: href }, replace: true });
});

const rootElement = document.getElementById("root");
if (rootElement !== null && rootElement.innerHTML === "") {
  ReactDOM.createRoot(rootElement).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              <I18nProvider>
                <RouterProvider router={router} />
              </I18nProvider>
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
