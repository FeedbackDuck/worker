import { createFileRoute } from "@tanstack/react-router";
import { querySearchSchema } from "@/application/search";
import { ReportList } from "@/features/reports/report-list";

export const Route = createFileRoute("/_authenticated/apps/$id/")({
  validateSearch: (search) => querySearchSchema.parse(search),
  component: AppReportsRoute,
});

function AppReportsRoute() {
  const { id } = Route.useParams();
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = q ?? "is:open";
  return (
    <ReportList
      key={id}
      query={query}
      appId={id}
      setQuery={(next) =>
        void navigate({ search: { q: next === "is:open" ? undefined : next }, replace: true })
      }
    />
  );
}
