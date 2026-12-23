// Data that the sidebar and most views share.

import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { AppRecord, ProductRecord, SavedView, StatsData } from "./api";
import { shortAppName } from "./text";

export type ConsoleData = {
  apps: AppRecord[];
  products: ProductRecord[];
  views: SavedView[];
  stats: StatsData | null;
};
export type ConsoleValue = ConsoleData & { refresh: () => Promise<void> };

export const ConsoleContext = createContext<ConsoleValue>({
  apps: [],
  products: [],
  views: [],
  stats: null,
  refresh: async () => {},
});

export function useConsole() {
  const value = useContext(ConsoleContext);
  const productOf = (app: AppRecord | undefined) =>
    value.products.find((product) => product.id === app?.productId);
  return {
    ...value,
    productOf,
    // The full name, such as "FolderPush iOS".
    appName: (appId: string) => {
      const app = value.apps.find((item) => item.id === appId);
      if (app === undefined) return appId;
      const product = productOf(app);
      return product === undefined || product.name === app.name
        ? app.name
        : `${product.name} ${shortAppName(app, product)}`;
    },
  };
}
