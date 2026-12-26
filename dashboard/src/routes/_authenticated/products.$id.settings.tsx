import { createFileRoute } from "@tanstack/react-router";
import { useConsole } from "@/application/console";
import { ProductSettingsPage } from "@/features/scope";

export const Route = createFileRoute("/_authenticated/products/$id/settings")({
  component: ProductSettingsRoute,
});

function ProductSettingsRoute() {
  const { id } = Route.useParams();
  const { products } = useConsole();
  const product = products.find((item) => item.id === id);
  if (product === undefined) return null;
  return <ProductSettingsPage key={product.id} product={product} />;
}
