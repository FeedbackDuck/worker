import { createFileRoute } from "@tanstack/react-router";
import { querySearchSchema } from "@/application/search";
import { TriagePage } from "@/features/reports";

export const Route = createFileRoute("/_authenticated/")({
  validateSearch: (search) => querySearchSchema.parse(search),
  component: TriageRoute,
});

function TriageRoute() {
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = q ?? "is:open status:new";
  return (
    <TriagePage
      query={query}
      setQuery={(next) =>
        void navigate({
          search: { q: next === "is:open status:new" ? undefined : next },
          replace: true,
        })
      }
    />
  );
}
