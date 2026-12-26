import { createFileRoute } from "@tanstack/react-router";
import { useConsole } from "@/application/console";
import { AppSettingsPage } from "@/features/scope";

export const Route = createFileRoute("/_authenticated/apps/$id/settings")({
  component: AppSettingsRoute,
});

function AppSettingsRoute() {
  const { id } = Route.useParams();
  const { apps } = useConsole();
  const app = apps.find((item) => item.id === id);
  if (app === undefined) return null;
  return <AppSettingsPage key={app.id} app={app} />;
}
