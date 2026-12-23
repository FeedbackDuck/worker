import type { JSX } from "preact";
import { useState } from "preact/hooks";
import { type AppRecord, api, type ProductRecord } from "../api";
import { useConsole } from "../console";
import { reportsUrl } from "../query";
import { navigate, type Scope, type ScopeTab, scopePath } from "../router";
import { countText, targetText } from "../text";
import {
  ConfirmDialog,
  ErrorNote,
  Icon,
  type IconName,
  Link,
  NotFound,
  PageHead,
  Switch,
  useAction,
  useLoad,
} from "../ui";
import { ReportList } from "./ReportList";
import { RoutingView } from "./Routing";

export function ScopeView({ scope, id, tab }: { scope: Scope; id: string; tab: ScopeTab }) {
  const { apps, products } = useConsole();
  const app = scope === "apps" ? apps.find((item) => item.id === id) : undefined;
  const product = scope === "products" ? products.find((item) => item.id === id) : undefined;
  if (app === undefined && product === undefined) return <NotFound />;

  const link = (target: ScopeTab, label: string, icon: IconName) => (
    <Link
      href={scopePath(scope, id, target === "main" ? "" : `/${target}`)}
      aria-current={tab === target ? "page" : undefined}
      data-testid={`tab-${target}`}
    >
      <Icon name={icon} />
      {label}
    </Link>
  );
  return (
    <>
      <nav class="tabs" aria-label={app?.name ?? product?.name}>
        {app === undefined ? link("main", "Apps", "box") : link("main", "Reports", "list")}
        {link("routing", app === undefined ? "Shared rules" : "Routing", "route")}
        {link("settings", "Settings", "gear")}
      </nav>
      {app !== undefined && tab === "main" && (
        <ReportList path={scopePath("apps", id)} initialQuery="is:open" appId={id} />
      )}
      {product !== undefined && tab === "main" && <ProductApps product={product} />}
      {tab === "routing" && <RoutingView scope={scope} id={id} />}
      {app !== undefined && tab === "settings" && <AppSettings app={app} />}
      {product !== undefined && tab === "settings" && <ProductSettings product={product} />}
    </>
  );
}

function ProductApps({ product }: { product: ProductRecord }) {
  const { apps, appName } = useConsole();
  const own = apps.filter((app) => app.productId === product.id);
  const key = own.map((app) => app.id).join(",");
  const targets = useLoad(
    () => Promise.all(own.map((app) => api.listAppChannels(app.id).then((res) => res.channels))),
    [key],
  );
  return (
    <>
      <PageHead
        title={product.name}
        text={`${countText(own.length, "app")} in this product. Its shared rules run before the rules of each app.`}
      >
        <Link class="btn" href={reportsUrl(`is:open product:${product.id}`)}>
          View all reports
        </Link>
        <Link class="btn" href={`/new/app?product=${encodeURIComponent(product.id)}`}>
          New app
        </Link>
      </PageHead>
      <ErrorNote text={targets.error} />
      <div class="box scroll">
        {own.length === 0 ? (
          <div class="empty">
            No app is in this product. Add a new app, or select this product in the settings of an
            app.
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>App</th>
                <th class="n">New</th>
                <th class="n">Open</th>
                <th>Sends to</th>
                <th>Latest version seen</th>
              </tr>
            </thead>
            <tbody>
              {own.map((app, index) => (
                <tr key={app.id}>
                  <td>
                    <Link class="lk" href={scopePath("apps", app.id)}>
                      {appName(app.id)}
                    </Link>
                    <div class="mono mut">{app.id}</div>
                  </td>
                  <td class="n">{app.newCount}</td>
                  <td class="n">{app.openCount}</td>
                  <td class="mono">
                    {(targets.data?.[index] ?? [])
                      .filter((channel) => channel.enabled)
                      .map((channel) => (
                        <div key={channel.id}>{targetText(channel.target) || channel.name}</div>
                      ))}
                    {app.channelCount === 0 && <span class="mut">Inbox only</span>}
                  </td>
                  <td class="num">{app.latestVersion ?? <span class="mut">None yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function ProductSettings({ product }: { product: ProductRecord }) {
  const { refresh } = useConsole();
  const [name, setName] = useState(product.name);
  const [deleting, setDeleting] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <PageHead title="Product settings" />
      <form
        class="form sect"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await api.updateProduct(product.id, name);
            await refresh();
          });
        }}
      >
        <div class="field">
          <label for="product-name">Name</label>
          <input
            id="product-name"
            class="in"
            required
            maxLength={100}
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
          />
          <p>The page address keeps the ID {product.id}.</p>
        </div>
        <ErrorNote text={error} />
        <div>
          <button type="submit" class="btn pri" disabled={busy || name.trim() === product.name}>
            Save
          </button>
        </div>
      </form>
      <section class="sect form">
        <h2>Delete product</h2>
        <p class="small mut">
          The apps and their reports stay. The shared rules of this product go away.
        </p>
        <div>
          <button type="button" class="btn danger" onClick={() => setDeleting(true)}>
            Delete product
          </button>
        </div>
      </section>
      {deleting && (
        <ConfirmDialog
          title={`Delete the product ${product.name}?`}
          action="Delete product"
          danger
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api.deleteProduct(product.id);
            await refresh();
            navigate("/");
          }}
        >
          Its shared rules stop now. The apps and their reports stay.
        </ConfirmDialog>
      )}
    </>
  );
}

export function splitOrigins(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ProductSelect(props: JSX.IntrinsicElements["select"]) {
  const { products } = useConsole();
  return (
    <select class="in" {...props}>
      <option value="">No product</option>
      {products.map((product) => (
        <option key={product.id} value={product.id}>
          {product.name}
        </option>
      ))}
    </select>
  );
}

function AppSettings({ app }: { app: AppRecord }) {
  const { refresh } = useConsole();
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
      <PageHead title="App settings" />
      <form
        class="form sect"
        onInput={() => setSaved(false)}
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(async () => {
            await api.updateApp(app.id, {
              name,
              productId: productId === "" ? null : productId,
              origins: splitOrigins(origins),
            });
            await refresh();
          });
          setSaved(done);
        }}
      >
        <div class="field">
          <label for="app-name">Name</label>
          <input
            id="app-name"
            class="in"
            required
            maxLength={100}
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
          />
          <p>
            App ID: <span class="mono">{app.id}</span>
          </p>
        </div>
        <div class="field">
          <label for="app-product">Product</label>
          <ProductSelect
            id="app-product"
            value={productId}
            onChange={(event) => setProductId(event.currentTarget.value)}
          />
          <p>The shared rules of the product also run for this app.</p>
        </div>
        <div class="field">
          <label for="app-origins">Web origins</label>
          <textarea
            id="app-origins"
            class="in mono"
            placeholder="https://example.com"
            value={origins}
            onInput={(event) => setOrigins(event.currentTarget.value)}
          />
          <p>One for each line. Only web apps need this. Mobile apps leave it empty.</p>
        </div>
        <ErrorNote text={error} />
        <div class="line">
          <button type="submit" class="btn pri" disabled={busy}>
            Save
          </button>
          {saved && (
            <span class="ok small" role="status">
              Saved
            </span>
          )}
        </div>
      </form>
      <section class="sect form">
        <h2>Accept reports</h2>
        <div class="line">
          <Switch
            on={app.enabled}
            label="Accept reports from this app"
            disabled={busy}
            onToggle={() =>
              run(async () => {
                await api.updateApp(app.id, { enabled: !app.enabled });
                await refresh();
              })
            }
          />
          <span class="small">
            {app.enabled
              ? "This app can send reports."
              : "The Worker rejects new reports from this app."}
          </span>
        </div>
      </section>
      <section class="sect form">
        <h2>SDK setup</h2>
        <code class="code mono">{snippet}</code>
        <div>
          <button
            type="button"
            class="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(snippet);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </section>
      <section class="sect form">
        <h2>Delete app</h2>
        <p class="small mut">
          This deletes the app, its {countText(app.reportCount, "report")}, and its routing. To stop
          new reports and keep the old ones, switch off "Accept reports".
        </p>
        <div class="line">
          <a
            class="btn"
            href={`/api/reports/export?format=json&appId=${encodeURIComponent(app.id)}`}
          >
            Export reports first
          </a>
          <button
            type="button"
            class="btn danger"
            data-testid="delete-app"
            onClick={() => setDeleting(true)}
          >
            Delete app
          </button>
        </div>
      </section>
      {deleting && (
        <ConfirmDialog
          title={`Delete ${app.name}?`}
          action="Delete app"
          danger
          typed={app.id}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api.deleteApp(app.id);
            await refresh();
            navigate(app.productId === null ? "/" : scopePath("products", app.productId));
          }}
        >
          This deletes {countText(app.reportCount, "report")} with notes and history. You cannot
          undo it. Issues in other tools stay.
        </ConfirmDialog>
      )}
    </div>
  );
}
