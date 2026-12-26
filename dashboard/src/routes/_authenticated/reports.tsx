import { createFileRoute, Outlet } from "@tanstack/react-router";
import { querySearchSchema } from "@/application/search";

export const Route = createFileRoute("/_authenticated/reports")({
  validateSearch: (search) => querySearchSchema.parse(search),
  component: () => <Outlet />,
});
