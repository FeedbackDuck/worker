import { createFileRoute } from "@tanstack/react-router";
import { ScopeLayout } from "@/features/scope";

export const Route = createFileRoute("/_authenticated/products/$id")({
  component: ProductScopeRoute,
});

function ProductScopeRoute() {
  const { id } = Route.useParams();
  return <ScopeLayout scope="products" id={id} />;
}
