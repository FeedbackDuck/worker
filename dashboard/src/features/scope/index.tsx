import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { useState } from "react";
import { useConsole } from "@/application/console";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorNote, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/domain/errors";
import { countText, targetText } from "@/domain/format";
import type { AppRecord, ProductRecord } from "@/domain/types";
import type { ScopeKey } from "@/features/routing";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { cn, selectClass } from "@/lib/utils";

export function ScopeLayout({ scope, id }: { scope: ScopeKey; id: string }) {
  const { apps, products } = useConsole();
  const pathname = useLocation().pathname;
  const { t } = useI18n();
  const exists =
    scope === "apps"
      ? apps.some((item) => item.id === id)
      : products.some((item) => item.id === id);
  if (!exists) {
    return (
      <PageHead title={t("scope.notFound")} text={t("scope.notFoundBody")}>
        <Button asChild variant="outline" size="sm">
          <Link to="/" data-testid="scope-not-found-home">
            {t("scope.openTriage")}
          </Link>
        </Button>
      </PageHead>
    );
  }
  const base = `/${scope}/${encodeURIComponent(id)}`;
  const tab = (segment: string, label: string, testId: string) => {
    const active =
      segment === ""
        ? pathname === base || `${pathname}/` === `${base}/`
        : segment === "routing"
          ? pathname.startsWith(`${base}/routing`)
          : pathname === `${base}/settings`;
    return (
      <Link
        to={(segment === "" ? base : `${base}/${segment}`) as never}
        data-testid={testId}
        aria-current={active ? "page" : undefined}
        className={cn(
          "-mb-px border-b-2 px-1 py-2 text-sm font-medium",
          active
            ? "border-[var(--fd-accline)] text-foreground"
            : "border-transparent text-muted-foreground hover:text-foreground",
        )}
      >
        {label}
      </Link>
    );
  };
  return (
    <>
      <nav className="mb-4 flex gap-5 border-b border-line-2" aria-label={id}>
        {tab("", scope === "apps" ? t("scope.tabReports") : t("scope.tabApps"), "tab-main")}
        {tab(
          "routing",
          scope === "apps" ? t("scope.tabRouting") : t("scope.tabSharedRules"),
          "tab-routing",
        )}
        {tab("settings", t("scope.tabSettings"), "tab-settings")}
      </nav>
      <Outlet />
    </>
  );
}

export function ProductAppsPage({ product }: { product: ProductRecord }) {
  const { t } = useI18n();
  const { apps, appName } = useConsole();
  const own = apps.filter((app) => app.productId === product.id);
  const channelsQuery = useQuery({
    queryKey: ["product", product.id, "channels", own.map((app) => app.id).join(",")],
    queryFn: async () => {
      const entries = await Promise.all(
        own.map(async (app) => {
          const result = await api.listAppChannels(app.id);
          return [app.id, result.channels] as const;
        }),
      );
      return Object.fromEntries(entries);
    },
    enabled: own.length > 0,
  });
  const byApp = channelsQuery.data ?? {};

  return (
    <>
      <PageHead
        title={product.name}
        text={t("scope.productAppsSummary", {
          count: countText(t, own.length, {
            one: "common.appCountOne",
            many: "common.appCountMany",
          }),
        })}
      >
        <Button asChild variant="outline" size="sm">
          <Link
            to="/reports"
            search={{ q: `is:open product:${product.id}` }}
            data-testid="product-view-reports"
          >
            {t("scope.viewAllReports")}
          </Link>
        </Button>
        <Button asChild size="sm">
          <Link to="/new/app" search={{ product: product.id }} data-testid="product-new-app">
            {t("scope.newApp")}
          </Link>
        </Button>
      </PageHead>
      <ErrorNote text={channelsQuery.error === null ? null : errorText(channelsQuery.error, t)} />
      <div className="overflow-hidden rounded-md border border-line">
        {own.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-muted-foreground">
            {t("scope.emptyProductApps")}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("scope.colApp")}</TableHead>
                <TableHead className="text-end">{t("scope.colNew")}</TableHead>
                <TableHead className="text-end">{t("scope.colOpen")}</TableHead>
                <TableHead>{t("scope.colSendsTo")}</TableHead>
                <TableHead>{t("scope.colLatest")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {own.map((app) => (
                <TableRow key={app.id} data-testid={`product-app-row-${app.id}`}>
                  <TableCell>
                    <Link
                      to="/apps/$id"
                      params={{ id: app.id }}
                      className="font-medium hover:underline"
                    >
                      {appName(app.id)}
                    </Link>
                    <div className="mono text-xs text-muted-foreground" dir="ltr">
                      {app.id}
                    </div>
                  </TableCell>
                  <TableCell className="num text-end">{app.newCount}</TableCell>
                  <TableCell className="num text-end">{app.openCount}</TableCell>
                  <TableCell className="mono text-xs" dir="ltr">
                    {(byApp[app.id] ?? [])
                      .filter((channel) => channel.enabled)
                      .map((channel) => (
                        <div key={channel.id}>{targetText(channel.target) || channel.name}</div>
                      ))}
                    {app.channelCount === 0 && (
                      <span className="font-sans text-muted-foreground">
                        {t("scope.inboxOnly")}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="mono text-xs" dir="ltr">
                    {app.latestVersion ?? (
                      <span className="font-sans text-muted-foreground">{t("scope.noneYet")}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </>
  );
}

export function AppSettingsPage({ app }: { app: AppRecord }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { products, refresh } = useConsole();
  const [name, setName] = useState(app.name);
  const [productId, setProductId] = useState(app.productId ?? "");
  const [origins, setOrigins] = useState(app.origins.join("\n"));
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { busy, error, run } = useAction();
  const snippet = `FeedbackDuckConfig(endpoint: "${location.origin}/v2/feedback", appId: "${app.id}")`;

  return (
    <div data-testid="app-settings">
      <PageHead title={t("appSettings.title")} />
      <form
        className="max-w-2xl space-y-4"
        onInput={() => setSaved(false)}
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(async () => {
            await api.updateApp(app.id, {
              name: name.trim(),
              productId: productId === "" ? null : productId,
              origins: splitOrigins(origins),
            });
            await refresh();
          });
          setSaved(done);
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="app-name">{t("settings.name")}</Label>
          <Input
            id="app-name"
            required
            maxLength={100}
            data-testid="app-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            <span dir="ltr">{t("appSettings.appId", { id: app.id })}</span>
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="app-product">{t("newApp.product")}</Label>
          <select
            id="app-product"
            className={selectClass}
            data-testid="app-product-select"
            value={productId}
            onChange={(event) => setProductId(event.target.value)}
          >
            <option value="">{t("product.none")}</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{t("appSettings.productHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="app-origins">{t("newApp.origins")}</Label>
          <Textarea
            id="app-origins"
            className="mono"
            placeholder={t("newApp.originsPlaceholder")}
            data-testid="app-origins-input"
            value={origins}
            onChange={(event) => setOrigins(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t("appSettings.originsHint")}</p>
        </div>
        <ErrorNote text={error} />
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={busy} data-testid="app-save-btn">
            {t("common.save")}
          </Button>
          {saved && (
            <span role="status" className="text-sm text-[var(--fd-ok)]" data-testid="app-saved">
              {t("common.saved")}
            </span>
          )}
        </div>
      </form>

      <section className="mt-8 max-w-2xl border-t border-line-2 pt-6">
        <h2 className="mb-2 text-base font-semibold">{t("appSettings.acceptTitle")}</h2>
        <div className="flex items-center gap-3">
          <Switch
            checked={app.enabled}
            aria-label={t("appSettings.acceptToggle")}
            data-testid="app-accept-switch"
            disabled={busy}
            onCheckedChange={() =>
              void run(async () => {
                await api.updateApp(app.id, { enabled: !app.enabled });
                await refresh();
              })
            }
          />
          <span className="text-sm">
            {app.enabled ? t("appSettings.acceptOn") : t("appSettings.acceptOff")}
          </span>
        </div>
      </section>

      <section className="mt-8 max-w-2xl border-t border-line-2 pt-6">
        <h2 className="mb-2 text-base font-semibold">{t("appSettings.sdkTitle")}</h2>
        <code className="mono block rounded-md border border-line bg-inset px-3 py-2" dir="ltr">
          {snippet}
        </code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          data-testid="app-copy-sdk"
          onClick={async () => {
            await navigator.clipboard.writeText(snippet);
            setCopied(true);
          }}
        >
          <Copy className="size-3.5" />
          {copied ? t("common.copied") : t("common.copy")}
        </Button>
      </section>

      <section className="mt-8 max-w-2xl border-t border-line-2 pt-6">
        <h2 className="mb-2 text-base font-semibold">{t("appSettings.deleteTitle")}</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          {t("appSettings.deleteBody", {
            count: countText(t, app.reportCount, {
              one: "common.reportCountOne",
              many: "common.reportCountMany",
            }),
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <a
              href={`/api/reports/export?format=json&appId=${encodeURIComponent(app.id)}`}
              data-testid="app-export-first"
            >
              {t("appSettings.exportFirst")}
            </a>
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-testid="delete-app"
            onClick={() => setDeleting(true)}
          >
            {t("appSettings.deleteButton")}
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("appSettings.confirmTitle", { name: app.name })}
        desc={t("appSettings.confirmBody", {
          count: countText(t, app.reportCount, {
            one: "common.reportCountOne",
            many: "common.reportCountMany",
          }),
        })}
        confirmLabel={t("appSettings.confirmAction")}
        destructive
        typed={app.id}
        onConfirm={async () => {
          await api.deleteApp(app.id);
          await refresh();
          if (app.productId === null) void navigate({ to: "/" });
          else void navigate({ to: "/products/$id", params: { id: app.productId } });
        }}
      />
    </div>
  );
}

export function ProductSettingsPage({ product }: { product: ProductRecord }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { refresh } = useConsole();
  const [name, setName] = useState(product.name);
  const [deleting, setDeleting] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <PageHead title={t("productSettings.title")} />
      <form
        className="max-w-2xl space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await api.updateProduct(product.id, name.trim());
            await refresh();
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="product-name">{t("productSettings.name")}</Label>
          <Input
            id="product-name"
            required
            maxLength={100}
            data-testid="product-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("productSettings.idHint", { id: product.id })}
          </p>
        </div>
        <ErrorNote text={error} />
        <Button
          type="submit"
          size="sm"
          disabled={busy || name.trim() === product.name}
          data-testid="product-save-btn"
        >
          {t("common.save")}
        </Button>
      </form>
      <section className="mt-8 max-w-2xl border-t border-line-2 pt-6">
        <h2 className="mb-2 text-base font-semibold">{t("productSettings.deleteTitle")}</h2>
        <p className="mb-3 text-sm text-muted-foreground">{t("productSettings.deleteBody")}</p>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          data-testid="delete-product"
          onClick={() => setDeleting(true)}
        >
          {t("productSettings.deleteButton")}
        </Button>
      </section>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("productSettings.confirmTitle", { name: product.name })}
        desc={t("productSettings.confirmBody")}
        confirmLabel={t("productSettings.confirmAction")}
        destructive
        onConfirm={async () => {
          await api.deleteProduct(product.id);
          await refresh();
          void navigate({ to: "/" });
        }}
      />
    </>
  );
}

export function NewAppPage({ initialProductId }: { initialProductId?: string | undefined }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { products, refresh } = useConsole();
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [productId, setProductId] = useState(initialProductId ?? "");
  const [origins, setOrigins] = useState("");
  const { busy, error, run } = useAction();

  return (
    <>
      <PageHead title={t("newApp.title")} text={t("newApp.subtitle")} />
      <form
        className="max-w-2xl space-y-4"
        data-testid="new-app-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const { app } = await api.createApp({
              id: id.trim(),
              name: name.trim(),
              origins: splitOrigins(origins),
              productId: productId === "" ? null : productId,
            });
            await refresh();
            void navigate({
              to: "/apps/$id/routing",
              params: { id: app.id },
            });
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="new-app-name">{t("newApp.name")}</Label>
          <Input
            id="new-app-name"
            required
            maxLength={100}
            data-testid="app-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="new-app-id">{t("newApp.id")}</Label>
          <Input
            id="new-app-id"
            className="mono"
            required
            placeholder="folderpush-ios"
            data-testid="app-id-input"
            dir="ltr"
            value={id}
            onChange={(event) => setId(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t("newApp.idHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="new-app-product">{t("newApp.product")}</Label>
          <select
            id="new-app-product"
            className={selectClass}
            data-testid="app-product-select"
            value={productId}
            onChange={(event) => setProductId(event.target.value)}
          >
            <option value="">{t("product.none")}</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="new-app-origins">
            {t("newApp.origins")}
            <span className="font-normal text-muted-foreground"> {t("common.optional")}</span>
          </Label>
          <Textarea
            id="new-app-origins"
            className="mono"
            placeholder={t("newApp.originsPlaceholder")}
            data-testid="app-origins-input"
            value={origins}
            onChange={(event) => setOrigins(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t("newApp.originsHint")}</p>
        </div>
        <ErrorNote text={error} />
        <Button type="submit" size="sm" disabled={busy} data-testid="create-app-btn">
          {t("newApp.create")}
        </Button>
      </form>
    </>
  );
}

export function NewProductPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { apps, products, refresh } = useConsole();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, error, run } = useAction();
  const free = apps.filter((app) => !products.some((product) => product.id === app.productId));

  return (
    <>
      <PageHead title={t("newProduct.title")} text={t("newProduct.subtitle")} />
      <form
        className="max-w-2xl space-y-4"
        data-testid="new-product-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const { product } = await api.createProduct(name.trim(), chosen);
            await refresh();
            void navigate({ to: "/products/$id", params: { id: product.id } });
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="new-product-name">{t("newProduct.name")}</Label>
          <Input
            id="new-product-name"
            required
            maxLength={100}
            data-testid="product-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {free.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("newProduct.apps")}</legend>
            {free.map((app) => (
              <label key={app.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  data-testid={`product-app-${app.id}`}
                  checked={chosen.includes(app.id)}
                  onChange={() =>
                    setChosen((now) =>
                      now.includes(app.id)
                        ? now.filter((item) => item !== app.id)
                        : [...now, app.id],
                    )
                  }
                />
                <span>
                  {app.name} <span className="mono text-muted-foreground">{app.id}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <ErrorNote text={error} />
        <Button type="submit" size="sm" disabled={busy} data-testid="create-product-btn">
          {t("newProduct.create")}
        </Button>
      </form>
    </>
  );
}

export function splitOrigins(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}
