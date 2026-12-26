import { useQuery, useQueryClient } from "@tanstack/react-query";
import { shortAppName } from "@/domain/format";
import type { AppRecord, ProductRecord } from "@/domain/types";
import type { ConsoleData } from "./queries";
import { consoleQueryOptions } from "./queries";

export function useConsole() {
  const { data } = useQuery(consoleQueryOptions);
  const queryClient = useQueryClient();
  const value: ConsoleData = data ?? { apps: [], products: [], views: [], stats: null };
  const productOf = (app: AppRecord | undefined): ProductRecord | undefined =>
    value.products.find((product) => product.id === app?.productId);
  const productById = (id: string | null): ProductRecord | undefined =>
    value.products.find((product) => product.id === id);
  return {
    ...value,
    productOf,
    productById,
    appName: (appId: string): string => {
      const app = value.apps.find((item) => item.id === appId);
      if (app === undefined) return appId;
      const product = productOf(app);
      return product === undefined || product.name === app.name
        ? app.name
        : `${product.name} ${shortAppName(app, product)}`;
    },
    refresh: () => queryClient.invalidateQueries({ queryKey: ["console"] }),
  };
}
