import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ReportList } from "@/features/reports/report-list";

const searchSchema = z.object({
  q: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/apps/$id/")({
  validateSearch: (search) => searchSchema.parse(search),
  component: AppReportsRoute,
});

function AppReportsRoute() {
  const { id } = Route.useParams();
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = q ?? "is:open";
  return (
    <ReportList
      query={query}
      appId={id}
      setQuery={(next) =>
        void navigate({ search: { q: next === "is:open" ? undefined : next }, replace: true })
      }
    />
  );
}
