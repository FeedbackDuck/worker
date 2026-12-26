import * as RadioGroup from "@radix-ui/react-radio-group";
import { CircleCheck, RotateCcw, Settings } from "lucide-react";
import type { SVGProps } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useSidebar } from "@/components/ui/sidebar";
import type { FontName } from "@/config/fonts";
import { type Direction, useDirection } from "@/context/direction-provider";
import { useFont } from "@/context/font-provider";
import { type Collapsible, useLayout } from "@/context/layout-provider";
import { useTheme } from "@/context/theme-provider";
import { DIRECTION, type Locale } from "@/i18n";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/lib/utils";

function OptionIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 76 52" fill="none" aria-hidden="true" {...props}>
      <rect x="1" y="1" width="74" height="50" rx="4" className="fill-inset stroke-line" />
      <rect x="6" y="6" width="18" height="40" rx="2" className="fill-primary" opacity="0.7" />
      <rect x="29" y="8" width="38" height="7" rx="2" className="fill-muted-foreground/40" />
      <rect x="29" y="21" width="38" height="5" rx="2" className="fill-muted-foreground/25" />
      <rect x="29" y="32" width="28" height="5" rx="2" className="fill-muted-foreground/25" />
    </svg>
  );
}

function DirectionIcon({ dir, ...props }: SVGProps<SVGSVGElement> & { dir: Direction }) {
  return (
    <svg viewBox="0 0 76 52" fill="none" aria-hidden="true" {...props}>
      <path
        d={dir === "rtl" ? "M12 26h40M42 16l10 10-10 10M60 26H8" : "M12 26h40M42 16l10 10-10 10"}
        className="stroke-muted-foreground"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RadioCard({
  value,
  label,
  testId,
  preview,
}: {
  value: string;
  label: string;
  testId: string;
  preview: React.ReactNode;
}) {
  return (
    <RadioGroup.Item
      value={value}
      data-testid={testId}
      className="group outline-none"
      aria-label={label}
    >
      <div className="relative rounded-md ring-1 ring-border group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-ring group-focus-visible:ring-2">
        <CircleCheck
          className="absolute -top-2 -right-2 size-5 fill-primary stroke-[var(--fd-bg)] group-data-[state=unchecked]:hidden"
          aria-hidden="true"
        />
        {preview}
      </div>
      <div className="mt-1 text-xs">{label}</div>
    </RadioGroup.Item>
  );
}

function SectionTitle({ title }: { title: string }) {
  return <div className="mb-2 text-sm font-semibold text-muted-foreground">{title}</div>;
}

function ThemeConfig() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  return (
    <div>
      <SectionTitle title={t("config.theme")} />
      <RadioGroup.Root
        value={theme}
        onValueChange={(value) => setTheme(value as "light" | "dark" | "system")}
        className="grid grid-cols-3 gap-4"
        aria-label={t("config.theme")}
      >
        {(["system", "light", "dark"] as const).map((value) => (
          <RadioCard
            key={value}
            value={value}
            testId={`config-theme-${value}`}
            label={t(
              value === "light"
                ? "command.light"
                : value === "dark"
                  ? "command.dark"
                  : "command.system",
            )}
            preview={<OptionIcon />}
          />
        ))}
      </RadioGroup.Root>
    </div>
  );
}

function DirectionConfig() {
  const { t } = useI18n();
  const { dir, setDir } = useDirection();
  return (
    <div>
      <SectionTitle title={t("config.direction")} />
      <RadioGroup.Root
        value={dir}
        onValueChange={(value) => setDir(value as Direction)}
        className="grid grid-cols-3 gap-4"
        aria-label={t("config.direction")}
      >
        {(["ltr", "rtl"] as const).map((value) => (
          <RadioCard
            key={value}
            value={value}
            testId={`config-direction-${value}`}
            label={t(value === "ltr" ? "config.ltr" : "config.rtl")}
            preview={<DirectionIcon dir={value} />}
          />
        ))}
      </RadioGroup.Root>
    </div>
  );
}

function LanguageConfig() {
  const { t, locale, setLocale } = useI18n();
  const { setDir } = useDirection();
  return (
    <div>
      <SectionTitle title={t("config.language")} />
      <RadioGroup.Root
        value={locale}
        onValueChange={(value) => {
          const next = value as Locale;
          setLocale(next);
          setDir(DIRECTION[next]);
        }}
        className="grid grid-cols-3 gap-4"
        aria-label={t("config.language")}
      >
        {(["en", "ar"] as const).map((value) => (
          <RadioCard
            key={value}
            value={value}
            testId={`config-language-${value}`}
            label={t(value === "en" ? "config.english" : "config.arabic")}
            preview={<OptionIcon />}
          />
        ))}
      </RadioGroup.Root>
    </div>
  );
}

function FontConfig() {
  const { t } = useI18n();
  const { font, setFont } = useFont();
  return (
    <div>
      <SectionTitle title={t("config.font")} />
      <RadioGroup.Root
        value={font}
        onValueChange={(value) => setFont(value as FontName)}
        className="grid grid-cols-3 gap-4"
        aria-label={t("config.font")}
      >
        {(["inter", "manrope", "system"] as const).map((value) => (
          <RadioCard
            key={value}
            value={value}
            testId={`config-font-${value}`}
            label={t(
              value === "inter"
                ? "config.fontInter"
                : value === "manrope"
                  ? "config.fontManrope"
                  : "config.fontSystem",
            )}
            preview={<OptionIcon />}
          />
        ))}
      </RadioGroup.Root>
    </div>
  );
}

function SidebarConfig() {
  const { t } = useI18n();
  const { variant, setVariant } = useLayout();
  return (
    <div className="max-md:hidden">
      <SectionTitle title={t("config.sidebar")} />
      <RadioGroup.Root
        value={variant}
        onValueChange={(value) => setVariant(value as "inset" | "sidebar" | "floating")}
        className="grid grid-cols-3 gap-4"
        aria-label={t("config.sidebar")}
      >
        {(["inset", "floating", "sidebar"] as const).map((value) => (
          <RadioCard
            key={value}
            value={value}
            testId={`config-sidebar-${value}`}
            label={t(
              value === "inset"
                ? "config.inset"
                : value === "floating"
                  ? "config.floating"
                  : "config.sidebarStyle",
            )}
            preview={<OptionIcon />}
          />
        ))}
      </RadioGroup.Root>
    </div>
  );
}

function LayoutConfig() {
  const { t } = useI18n();
  const { open, setOpen } = useSidebar();
  const { collapsible, setCollapsible } = useLayout();
  const radioState = open ? "default" : collapsible;
  return (
    <div className="max-md:hidden">
      <SectionTitle title={t("config.layout")} />
      <RadioGroup.Root
        value={radioState}
        onValueChange={(value) => {
          if (value === "default") {
            setOpen(true);
            return;
          }
          setOpen(false);
          setCollapsible(value as Collapsible);
        }}
        className="grid grid-cols-3 gap-4"
        aria-label={t("config.layout")}
      >
        {(["default", "icon", "offcanvas"] as const).map((value) => (
          <RadioCard
            key={value}
            value={value}
            testId={`config-layout-${value}`}
            label={t(
              value === "default"
                ? "config.default"
                : value === "icon"
                  ? "config.compact"
                  : "config.full",
            )}
            preview={<OptionIcon />}
          />
        ))}
      </RadioGroup.Root>
    </div>
  );
}

export function ConfigDrawer() {
  const { t, setLocale } = useI18n();
  const { setOpen } = useSidebar();
  const { resetDir, setDir } = useDirection();
  const { resetTheme } = useTheme();
  const { resetLayout } = useLayout();
  const { resetFont } = useFont();

  const handleReset = () => {
    setOpen(true);
    resetDir();
    resetTheme();
    resetLayout();
    resetFont();
    setLocale("en");
    setDir("ltr");
  };

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t("config.open")}
          data-testid="config-open"
          className="rounded-md"
        >
          <Settings aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col" data-testid="config-drawer">
        <SheetHeader className="pb-0 text-start">
          <SheetTitle>{t("config.title")}</SheetTitle>
          <SheetDescription>{t("config.desc")}</SheetDescription>
        </SheetHeader>
        <div className={cn("space-y-6 overflow-y-auto px-4")}>
          <ThemeConfig />
          <SidebarConfig />
          <LayoutConfig />
          <DirectionConfig />
          <LanguageConfig />
          <FontConfig />
        </div>
        <SheetFooter className="gap-2">
          <Button
            variant="destructive"
            onClick={handleReset}
            aria-label={t("config.resetLabel")}
            data-testid="config-reset"
          >
            <RotateCcw aria-hidden="true" />
            {t("config.reset")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
