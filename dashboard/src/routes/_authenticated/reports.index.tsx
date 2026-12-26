import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AllReportsPage } from "@/features/reports";

const searchSchema = z.object({
  q: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/reports/")({
  validateSearch: (search) => searchSchema.parse(search),
  component: AllReportsRoute,
});

function AllReportsRoute() {
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = q ?? "is:open";
  return (
    <AllReportsPage
      query={query}
      setQuery={(next) =>
        void navigate({ search: { q: next === "is:open" ? undefined : next }, replace: true })
      }
    />
  );
}
