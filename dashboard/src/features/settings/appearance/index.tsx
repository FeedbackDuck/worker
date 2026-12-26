import { useState } from "react";
import { PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { FontName } from "@/config/fonts";
import { type Direction, useDirection } from "@/context/direction-provider";
import { useFont } from "@/context/font-provider";
import { useTheme } from "@/context/theme-provider";
import { DIRECTION, type Locale } from "@/i18n";
import { useI18n } from "@/i18n/provider";

export function SettingsAppearance() {
  const { t, locale, setLocale } = useI18n();
  const { dir, setDir } = useDirection();
  const { theme, setTheme } = useTheme();
  const { font, setFont } = useFont();
  const [saved, setSaved] = useState(false);

  return (
    <div data-testid="appearance-view">
      <PageHead title={t("appearance.title")} text={t("appearance.desc")} />
      <Card className="max-w-xl">
        <CardContent className="space-y-5 pt-6">
          <div className="grid gap-2">
            <Label htmlFor="appearance-theme">{t("appearance.theme")}</Label>
            <p className="text-xs text-muted-foreground">{t("appearance.themeDesc")}</p>
            <Select
              value={theme}
              onValueChange={(value) => {
                setTheme(value as "light" | "dark" | "system");
                setSaved(false);
              }}
            >
              <SelectTrigger id="appearance-theme" data-testid="appearance-theme-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">{t("command.light")}</SelectItem>
                <SelectItem value="dark">{t("command.dark")}</SelectItem>
                <SelectItem value="system">{t("command.system")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="appearance-font">{t("appearance.font")}</Label>
            <p className="text-xs text-muted-foreground">{t("appearance.fontDesc")}</p>
            <Select
              value={font}
              onValueChange={(value) => {
                setFont(value as FontName);
                setSaved(false);
              }}
            >
              <SelectTrigger id="appearance-font" data-testid="appearance-font-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inter">{t("config.fontInter")}</SelectItem>
                <SelectItem value="manrope">{t("config.fontManrope")}</SelectItem>
                <SelectItem value="system">{t("config.fontSystem")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="appearance-direction">{t("config.direction")}</Label>
            <Select
              value={dir}
              onValueChange={(value) => {
                setDir(value as Direction);
                setSaved(false);
              }}
            >
              <SelectTrigger id="appearance-direction" data-testid="appearance-direction-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ltr">{t("config.ltr")}</SelectItem>
                <SelectItem value="rtl">{t("config.rtl")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="appearance-language">{t("config.language")}</Label>
            <Select
              value={locale}
              onValueChange={(value) => {
                const next = value as Locale;
                setLocale(next);
                setDir(DIRECTION[next]);
                setSaved(false);
              }}
            >
              <SelectTrigger id="appearance-language" data-testid="appearance-language-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">{t("config.english")}</SelectItem>
                <SelectItem value="ar">{t("config.arabic")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-3">
            <Button type="button" data-testid="appearance-save" onClick={() => setSaved(true)}>
              {t("appearance.update")}
            </Button>
            {saved && (
              <span
                role="status"
                className="text-sm text-[var(--fd-ok)]"
                data-testid="appearance-saved"
              >
                {t("appearance.updated")}
              </span>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
