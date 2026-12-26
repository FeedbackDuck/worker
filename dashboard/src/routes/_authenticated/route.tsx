import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { authQueryOptions } from "@/application/queries";
import { AuthenticatedLayout } from "@/components/layout/authenticated-layout";
import { api } from "@/infrastructure/api";
import { useAuthStore } from "@/stores/auth-store";

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async ({ context, location }) => {
    const auth = await context.queryClient.ensureQueryData(authQueryOptions).catch(() => null);
    if (!auth?.authenticated) {
      throw redirect({
        to: "/sign-in",
        search: { redirect: location.href },
      });
    }
    return { auth };
  },
  component: AuthenticatedRoute,
});

function AuthenticatedRoute() {
  const { auth } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      useAuthStore.getState().reset();
      queryClient.clear();
      await navigate({ to: "/sign-in", replace: true });
    }
  };

  return <AuthenticatedLayout auth={auth} onLogout={() => void handleLogout()} />;
}
