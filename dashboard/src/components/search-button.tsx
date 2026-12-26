import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSearch } from "@/context/search-provider";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/lib/utils";

export function SearchButton({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const { setOpen } = useSearch();
  return (
    <Button
      variant="outline"
      data-testid="command-menu-trigger"
      className={cn(
        "group relative h-9 w-9 shrink-0 justify-center rounded-md bg-muted/25 p-0 text-sm font-normal text-muted-foreground shadow-none hover:bg-accent sm:h-8 sm:w-40 sm:justify-start sm:pe-12",
        className,
      )}
      aria-keyshortcuts="Meta+K Control+K"
      aria-label={t("command.open")}
      onClick={() => setOpen(true)}
    >
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none sm:absolute sm:inset-s-1.5 sm:top-1/2 sm:-translate-y-1/2"
        size={16}
      />
      <span className="ms-4 hidden sm:inline">{t("command.open")}</span>
      <kbd className="pointer-events-none absolute inset-e-[0.3rem] top-[0.3rem] hidden h-5 items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium opacity-100 select-none group-hover:bg-accent sm:flex">
        <span className="text-xs">⌘</span>K
      </kbd>
    </Button>
  );
}
