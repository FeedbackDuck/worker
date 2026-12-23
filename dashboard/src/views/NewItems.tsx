import { useState } from "preact/hooks";
import { api } from "../api";
import { useConsole } from "../console";
import { navigate, scopePath, useLocation } from "../router";
import { ErrorNote, PageHead, useAction } from "../ui";
import { ProductSelect, splitOrigins } from "./Scope";

export function NewAppView() {
  const { refresh } = useConsole();
  const { search } = useLocation();
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [productId, setProductId] = useState(search.get("product") ?? "");
  const [origins, setOrigins] = useState("");
  const { busy, error, run } = useAction();
  return (
    <>
      <PageHead
        title="New app"
        text="Register one app for each platform, such as FolderPush iOS."
      />
      <form
        class="form"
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
            navigate(scopePath("apps", app.id, "/routing"));
          });
        }}
      >
        <div class="field">
          <label for="new-app-name">Name</label>
          <input
            id="new-app-name"
            class="in"
            required
            maxLength={100}
            data-testid="app-name-input"
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label for="new-app-id">App ID</label>
          <input
            id="new-app-id"
            class="in mono"
            required
            placeholder="folderpush-ios"
            data-testid="app-id-input"
            value={id}
            onInput={(event) => setId(event.currentTarget.value)}
          />
          <p>The SDK sends this ID. You cannot change it later.</p>
        </div>
        <div class="field">
          <label for="new-app-product">Product</label>
          <ProductSelect
            id="new-app-product"
            value={productId}
            onChange={(event) => setProductId(event.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label for="new-app-origins">
            Web origins <span class="mut plain">(optional)</span>
          </label>
          <textarea
            id="new-app-origins"
            class="in mono"
            placeholder="https://example.com"
            value={origins}
            onInput={(event) => setOrigins(event.currentTarget.value)}
          />
          <p>One for each line. Mobile apps leave it empty.</p>
        </div>
        <ErrorNote text={error} />
        <div>
          <button type="submit" class="btn pri" disabled={busy} data-testid="create-app-btn">
            Create app
          </button>
        </div>
      </form>
    </>
  );
}

export function NewProductView() {
  const { apps, products, refresh } = useConsole();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, error, run } = useAction();
  const free = apps.filter((app) => !products.some((product) => product.id === app.productId));
  return (
    <>
      <PageHead title="New product" text="A product groups its apps and gives them shared rules." />
      <form
        class="form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const { product } = await api.createProduct(name.trim(), chosen);
            await refresh();
            navigate(scopePath("products", product.id));
          });
        }}
      >
        <div class="field">
          <label for="new-product-name">Name</label>
          <input
            id="new-product-name"
            class="in"
            required
            maxLength={100}
            data-testid="product-name-input"
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </div>
        {free.length > 0 && (
          <fieldset class="field">
            <legend class="label">Apps in this product</legend>
            {free.map((app) => (
              <label class="check plain" key={app.id}>
                <input
                  type="checkbox"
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
                  {app.name} <span class="mono mut">{app.id}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <ErrorNote text={error} />
        <div>
          <button type="submit" class="btn pri" disabled={busy} data-testid="create-product-btn">
            Create product
          </button>
        </div>
      </form>
    </>
  );
}
