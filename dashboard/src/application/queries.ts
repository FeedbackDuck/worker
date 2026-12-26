import { queryOptions } from "@tanstack/react-query";
import { toApiParams } from "@/domain/query";
import type {
  AppRecord,
  AuthMode,
  ChannelRecord,
  ConnectionRecord,
  Principal,
  ProductRecord,
  SavedView,
  SettingsData,
  StatsData,
} from "@/domain/types";
import { api } from "@/infrastructure/api";

export type AuthState = {
  authenticated: boolean;
  mode: AuthMode;
  principal: Principal | null;
  setupRequired: boolean;
};

export async function fetchAuthState(): Promise<AuthState> {
  const me = await api.authMe();
  if (me.ok) {
    return {
      authenticated: true,
      mode: me.authMode,
      principal: me.principal,
      setupRequired: false,
    };
  }
  return {
    authenticated: false,
    mode: me.authMode,
    principal: null,
    setupRequired: me.authMode === "setup_required",
  };
}

export const authQueryOptions = queryOptions({
  queryKey: ["auth", "me"],
  queryFn: fetchAuthState,
  staleTime: 0,
  retry: false,
});

export type ConsoleData = {
  apps: AppRecord[];
  products: ProductRecord[];
  views: SavedView[];
  stats: StatsData | null;
};

export const consoleQueryOptions = queryOptions({
  queryKey: ["console"],
  queryFn: async (): Promise<ConsoleData> => {
    const [apps, products, views, stats] = await Promise.all([
      api.listApps(),
      api.listProducts(),
      api.listViews(),
      api.getStats(),
    ]);
    return {
      apps: apps.apps,
      products: products.products,
      views: views.views,
      stats: stats.stats,
    };
  },
  staleTime: 15_000,
});

export const settingsQueryOptions = queryOptions({
  queryKey: ["settings"],
  queryFn: async (): Promise<SettingsData> => (await api.getSettings()).settings,
});

export const connectionsQueryOptions = queryOptions({
  queryKey: ["connections"],
  queryFn: async (): Promise<ConnectionRecord[]> => (await api.listConnections()).connections,
});

export const appChannelsQueryOptions = (appId: string) =>
  queryOptions({
    queryKey: ["apps", appId, "channels"],
    queryFn: async (): Promise<ChannelRecord[]> => (await api.listAppChannels(appId)).channels,
  });

export const reportListQueryOptions = (query: string, scope: Record<string, string>) =>
  queryOptions({
    queryKey: ["reports", "list", query, scope],
    queryFn: () => api.listReports(toApiParams(query, scope)),
  });

export const reportQueryOptions = (ref: string) =>
  queryOptions({
    queryKey: ["reports", "detail", ref],
    queryFn: () => api.getReport(ref),
  });

export const similarQueryOptions = (id: string, revision: number) =>
  queryOptions({
    queryKey: ["reports", "similar", id, revision],
    queryFn: async () => (await api.listSimilar(id)).similar,
  });

export const deliveriesQueryOptions = (state: "all" | "failed") =>
  queryOptions({
    queryKey: ["deliveries", state],
    queryFn: () => api.listDeliveries(state, null),
  });

export const routingQueryOptions = (scopeKey: string, id: string) =>
  queryOptions({
    queryKey: ["routing", scopeKey, id],
    queryFn: async () => {
      const scope = scopeKey === "apps" ? { appId: id } : { productId: id };
      const [routing, channels] = await Promise.all([
        api.getRouting(scope),
        scopeKey === "apps" ? api.listAppChannels(id).then((res) => res.channels) : [],
      ]);
      return { routing, channels };
    },
  });
