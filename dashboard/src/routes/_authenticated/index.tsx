import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { TriagePage } from "@/features/reports";

const searchSchema = z.object({
  q: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/")({
  validateSearch: (search) => searchSchema.parse(search),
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
