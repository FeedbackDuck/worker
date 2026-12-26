import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { DeliveriesPage } from "@/features/deliveries";

const searchSchema = z.object({
  state: z.enum(["all", "failed"]).optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/deliveries")({
  validateSearch: (search) => searchSchema.parse(search),
  component: DeliveriesRoute,
});

function DeliveriesRoute() {
  const { state } = Route.useSearch();
  const navigate = Route.useNavigate();
  const value = state === "failed" ? "failed" : "all";
  return (
    <DeliveriesPage
      state={value}
      setState={(next) =>
        void navigate({
          search: { state: next === "failed" ? "failed" : undefined },
          replace: true,
        })
      }
    />
  );
}
