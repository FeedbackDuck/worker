import { createFileRoute } from "@tanstack/react-router";
import { RoutingPage } from "@/features/routing";

export const Route = createFileRoute("/_authenticated/products/$id/routing/")({
  component: ProductRoutingRoute,
});

function ProductRoutingRoute() {
  const { id } = Route.useParams();
  return <RoutingPage scope="products" id={id} />;
}
