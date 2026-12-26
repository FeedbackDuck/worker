import { createFileRoute } from "@tanstack/react-router";
import { NewProductPage } from "@/features/scope";

export const Route = createFileRoute("/_authenticated/new/product")({
  component: NewProductPage,
});
