import { createFileRoute, Outlet } from "@tanstack/react-router";
import { z } from "zod";

const searchSchema = z.object({
  q: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/reports")({
  validateSearch: (search) => searchSchema.parse(search),
  component: () => <Outlet />,
});
