import { createFileRoute } from "@tanstack/react-router";
import { useConsole } from "@/application/console";
import { ProductAppsPage } from "@/features/scope";

export const Route = createFileRoute("/_authenticated/products/$id/")({
  component: ProductAppsRoute,
});

function ProductAppsRoute() {
  const { id } = Route.useParams();
  const { products } = useConsole();
  const product = products.find((item) => item.id === id);
  if (product === undefined) return null;
  return <ProductAppsPage product={product} />;
}
