import { useCallback, useEffect, useState } from "preact/hooks";
import { type AppRecord, type AuthMode, api, type Principal } from "./api";
import { ConsoleContext, type ConsoleData, useConsole } from "./console";
import { reportsUrl } from "./query";
import { matchRoute, type Route, scopePath, useLocation } from "./router";
import { shortAppName } from "./text";
import { Duck, ErrorNote, Icon, type IconName, Link, NotFound, useAction } from "./ui";
import { AuthGate } from "./views/AuthGate";
import { ConnectionsView } from "./views/Connections";
import { DeliveriesView } from "./views/Deliveries";
import { NewAppView, NewProductView } from "./views/NewItems";
import { ReportView } from "./views/Report";
import { AllReportsView, TriageView } from "./views/ReportList";
import { RuleEditorView } from "./views/RuleEditor";
import { ScopeView } from "./views/Scope";
import { SettingsView } from "./views/Settings";

type Theme = "light" | "dark";

function initialTheme(): Theme {
  const saved = localStorage.getItem("fd-theme");
  if (saved === "light" || saved === "dark") return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

type Auth = { loading: boolean; mode: AuthMode; principal: Principal | null };

export function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [auth, setAuth] = useState<Auth>({
    loading: true,
    mode: "password_env",
    principal: null,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    api
      .authMe()
      .then((me) =>
        setAuth({ loading: false, mode: me.authMode, principal: me.ok ? me.principal : null }),
      )
      .catch(() => setAuth({ loading: false, mode: "password_env", principal: null }));
  }, []);

  if (auth.loading) return null;
  if (auth.principal === null) {
    return (
      <AuthGate
        authMode={auth.mode}
        onAuthenticated={(mode, principal) => setAuth({ loading: false, mode, principal })}
      />
    );
  }
  return (
    <Console
      principal={auth.principal}
      onTheme={() => {
        const next = theme === "light" ? "dark" : "light";
        localStorage.setItem("fd-theme", next);
        setTheme(next);
      }}
      onSignOut={
        auth.mode === "access" ? null : () => setAuth((now) => ({ ...now, principal: null }))
      }
    />
  );
}

function Console(props: {
  principal: Principal;
  onTheme: () => void;
  onSignOut: (() => void) | null;
}) {
  const { pathname } = useLocation();
  const [data, setData] = useState<ConsoleData | null>(null);
  const { error, run } = useAction();
  const { onSignOut } = props;

  const refresh = useCallback(async () => {
    await run(async () => {
      const [apps, products, views, stats] = await Promise.all([
        api.listApps(),
        api.listProducts(),
        api.listViews(),
        api.getStats(),
      ]);
      setData({
        apps: apps.apps,
        products: products.products,
        views: views.views,
        stats: stats.stats,
      });
    });
  }, [run]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (data === null) {
    return (
      <main class="main">
        <ErrorNote text={error} />
      </main>
    );
  }
  const route = matchRoute(pathname);
  return (
    <ConsoleContext.Provider value={{ ...data, refresh }}>
      <header class="top">
        <Duck />
        <Breadcrumb route={route} />
        <span class="sp" />
        <span class="mut small who">{props.principal.email}</span>
        <button
          type="button"
          class="btn icon"
          aria-label="Switch light and dark theme"
          data-testid="theme-toggle"
          onClick={props.onTheme}
        >
          <Icon name="sun" />
        </button>
        {onSignOut !== null && (
          <button
            type="button"
            class="btn"
            data-testid="logout-btn"
            onClick={() => run(api.logout).then((ok) => ok && onSignOut())}
          >
            Sign out
          </button>
        )}
      </header>
      <div class="body">
        <Sidebar route={route} />
        <main class="main">
          <ErrorNote text={error} />
          <View key={pathname} route={route} />
        </main>
      </div>
    </ConsoleContext.Provider>
  );
}

function View({ route }: { route: Route }) {
  switch (route.view) {
    case "triage":
      return <TriageView />;
    case "reports":
      return <AllReportsView />;
    case "report":
      return <ReportView number={route.number} />;
    case "deliveries":
      return <DeliveriesView />;
    case "scope":
      return <ScopeView scope={route.scope} id={route.id} tab={route.tab} />;
    case "rule":
      return <RuleEditorView scope={route.scope} id={route.id} ruleId={route.ruleId} />;
    case "newApp":
      return <NewAppView />;
    case "newProduct":
      return <NewProductView />;
    case "connections":
      return <ConnectionsView />;
    case "settings":
      return <SettingsView />;
    case "missing":
      return <NotFound />;
  }
}

function Breadcrumb({ route }: { route: Route }) {
  const { apps, products, productOf } = useConsole();
  const inScope = route.view === "scope" || route.view === "rule" ? route : null;
  const app = inScope?.scope === "apps" ? apps.find((item) => item.id === inScope.id) : undefined;
  const product =
    inScope?.scope === "products"
      ? products.find((item) => item.id === inScope.id)
      : productOf(app);
  return (
    <nav class="crumb" aria-label="Breadcrumb">
      <Link href="/">
        <b>Feedback Duck</b>
      </Link>
      {product !== undefined && (
        <>
          <span class="mut">/</span>
          <Link href={scopePath("products", product.id)}>
            {app === undefined ? <b>{product.name}</b> : product.name}
          </Link>
        </>
      )}
      {app !== undefined && (
        <>
          <span class="mut">/</span>
          <Link href={scopePath("apps", app.id)}>
            <b>{shortAppName(app, product)}</b>
          </Link>
        </>
      )}
    </nav>
  );
}

function NavLink(props: {
  href: string;
  label: string;
  icon?: IconName;
  current?: boolean;
  count?: number | string | undefined;
  tone?: string;
  class?: string;
  testId?: string;
}) {
  return (
    <Link
      class={`nav ${props.class ?? ""}`}
      href={props.href}
      aria-current={props.current ? "page" : undefined}
      data-testid={props.testId}
    >
      {props.icon !== undefined && <Icon name={props.icon} />}
      <span class="t">{props.label}</span>
      {props.count ? <span class={`c ${props.tone ?? ""}`}>{props.count}</span> : null}
    </Link>
  );
}

const HELD_QUERY = "is:open sent:held";

function Sidebar({ route }: { route: Route }) {
  const { apps, products, views, stats } = useConsole();
  const { search } = useLocation();
  const query = search.get("q") ?? "";
  const activeView = route.view === "reports" ? views.find((view) => view.query === query) : null;
  const failed = stats?.failedDeliveries ?? 0;
  const isScope = (scope: "apps" | "products", id: string) =>
    (route.view === "scope" || route.view === "rule") && route.scope === scope && route.id === id;
  const appLink = (app: AppRecord, label: string, nested: boolean) => (
    <NavLink
      key={app.id}
      href={scopePath("apps", app.id)}
      label={label}
      {...(nested ? { class: "sub" } : { icon: "box" as const })}
      current={isScope("apps", app.id)}
      count={app.openCount}
    />
  );
  const known = new Set(products.map((product) => product.id));
  return (
    <nav class="side" aria-label="Main">
      <NavLink
        href="/"
        label="Triage"
        icon="inbox"
        current={route.view === "triage"}
        count={stats?.newCount}
        testId="nav-triage"
      />
      <NavLink
        href="/reports"
        label="Reports"
        icon="list"
        current={route.view === "report" || (route.view === "reports" && !activeView)}
        count={stats?.openCount}
        testId="nav-reports"
      />
      <NavLink
        href="/deliveries"
        label="Deliveries"
        icon="send"
        current={route.view === "deliveries"}
        count={failed > 0 ? `${failed} failed` : undefined}
        tone="bad"
        testId="nav-deliveries"
      />
      {views.length > 0 && <h2>Saved views</h2>}
      {views.map((view) => (
        <NavLink
          key={view.id}
          href={reportsUrl(view.query)}
          label={view.name}
          icon="view"
          current={view.id === activeView?.id}
          count={view.query === HELD_QUERY ? stats?.heldReports : undefined}
        />
      ))}
      <h2>Products</h2>
      {products.map((product) => {
        const own = apps.filter((app) => app.productId === product.id);
        return (
          <div key={product.id} style={{ display: "contents" }}>
            <NavLink
              href={scopePath("products", product.id)}
              label={product.name}
              icon="box"
              current={isScope("products", product.id)}
              count={own.reduce((sum, app) => sum + app.openCount, 0)}
            />
            {own.map((app) => appLink(app, shortAppName(app, product), true))}
          </div>
        );
      })}
      {apps
        .filter((app) => app.productId === null || !known.has(app.productId))
        .map((app) => appLink(app, app.name, false))}
      <NavLink href="/new/product" label="New product" icon="plus" class="add" />
      <NavLink href="/new/app" label="New app" icon="plus" class="add" testId="nav-new-app" />
      <h2>Instance</h2>
      <NavLink
        href="/connections"
        label="Connections"
        icon="plug"
        current={route.view === "connections"}
        testId="nav-connections"
      />
      <NavLink
        href="/settings"
        label="Settings"
        icon="gear"
        current={route.view === "settings"}
        testId="nav-settings"
      />
    </nav>
  );
}
