import { createFileRoute } from "@tanstack/react-router";
import { ScopeLayout } from "@/features/scope";

export const Route = createFileRoute("/_authenticated/apps/$id")({
  component: AppScopeRoute,
});

function AppScopeRoute() {
  const { id } = Route.useParams();
  return <ScopeLayout scope="apps" id={id} />;
}
