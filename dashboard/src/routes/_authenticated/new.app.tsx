import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { NewAppPage } from "@/features/scope";

const searchSchema = z.object({
  product: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/new/app")({
  validateSearch: (search) => searchSchema.parse(search),
  component: NewAppRoute,
});

function NewAppRoute() {
  const { product } = Route.useSearch();
  return <NewAppPage initialProductId={product} />;
}
