import { createFileRoute } from "@tanstack/react-router";
import { RoutingPage } from "@/features/routing";

export const Route = createFileRoute("/_authenticated/apps/$id/routing/")({
  component: AppRoutingRoute,
});

function AppRoutingRoute() {
  const { id } = Route.useParams();
  return <RoutingPage scope="apps" id={id} />;
}
