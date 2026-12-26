import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { useConsole } from "@/application/console";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { useSearch } from "@/context/search-provider";
import { useTheme } from "@/context/theme-provider";
import { useI18n } from "@/i18n/provider";

export function CommandMenu() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { setTheme } = useTheme();
  const { open, setOpen } = useSearch();
  const { apps, products, views } = useConsole();

  const go = (url: string) => {
    setOpen(false);
    const [pathPart = "/", queryPart = ""] = url.split("?");
    const search = Object.fromEntries(new URLSearchParams(queryPart));
    void navigate({ to: pathPart as never, search: search as never });
  };

  const primary = [
    { label: t("nav.triage"), url: "/", testId: "command-nav-triage" },
    { label: t("nav.reports"), url: "/reports", testId: "command-nav-reports" },
    { label: t("nav.deliveries"), url: "/deliveries", testId: "command-nav-deliveries" },
    { label: t("nav.connections"), url: "/connections", testId: "command-nav-connections" },
    { label: t("nav.settings"), url: "/settings", testId: "command-nav-settings" },
    { label: t("nav.newApp"), url: "/new/app", testId: "command-nav-new-app" },
    { label: t("nav.newProduct"), url: "/new/product", testId: "command-nav-new-product" },
  ];

  return (
    <CommandDialog open={open} onOpenChange={setOpen} data-testid="command-menu">
      <CommandInput placeholder={t("command.placeholder")} data-testid="command-input" />
      <CommandList>
        <CommandEmpty>{t("command.empty")}</CommandEmpty>
        <CommandGroup heading={t("nav.general")}>
          {primary.map((item) => (
            <CommandItem key={item.testId} value={item.label} onSelect={() => go(item.url)}>
              <ArrowRight className="size-3 text-muted-foreground" />
              <span data-testid={item.testId}>{item.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        {views.length > 0 && (
          <CommandGroup heading={t("nav.savedViews")}>
            {views.map((view) => (
              <CommandItem
                key={view.id}
                value={view.name}
                data-testid={`command-view-${view.id}`}
                onSelect={() => go(`/reports?q=${encodeURIComponent(view.query)}`)}
              >
                <ArrowRight className="size-3 text-muted-foreground" />
                <span>{view.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {products.length > 0 && (
          <CommandGroup heading={t("nav.products")}>
            {products.map((product) => (
              <CommandItem
                key={product.id}
                value={product.name}
                onSelect={() => go(`/products/${encodeURIComponent(product.id)}`)}
              >
                <ArrowRight className="size-3 text-muted-foreground" />
                <span>{product.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {apps.length > 0 && (
          <CommandGroup heading={t("nav.reports")}>
            {apps.map((app) => (
              <CommandItem
                key={app.id}
                value={`${app.name} ${app.id}`}
                onSelect={() => go(`/apps/${encodeURIComponent(app.id)}`)}
              >
                <ArrowRight className="size-3 text-muted-foreground" />
                <span>{app.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandSeparator />
        <CommandGroup heading={t("command.theme")}>
          <CommandItem
            value={t("command.light")}
            onSelect={() => {
              setTheme("light");
              setOpen(false);
            }}
          >
            <Sun className="size-3" />
            <span data-testid="command-theme-light">{t("command.light")}</span>
          </CommandItem>
          <CommandItem
            value={t("command.dark")}
            onSelect={() => {
              setTheme("dark");
              setOpen(false);
            }}
          >
            <Moon className="size-3" />
            <span data-testid="command-theme-dark">{t("command.dark")}</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
