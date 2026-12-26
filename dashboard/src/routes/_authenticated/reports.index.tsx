import { createFileRoute } from "@tanstack/react-router";
import { querySearchSchema } from "@/application/search";
import { AllReportsPage } from "@/features/reports";

export const Route = createFileRoute("/_authenticated/reports/")({
  validateSearch: (search) => querySearchSchema.parse(search),
  component: AllReportsRoute,
});

function AllReportsRoute() {
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = q ?? "is:open";
  return (
    <AllReportsPage
      rawQuery={q ?? ""}
      query={query}
      setQuery={(next) =>
        void navigate({ search: { q: next === "is:open" ? undefined : next }, replace: true })
      }
    />
  );
}
