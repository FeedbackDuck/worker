import { createFileRoute } from "@tanstack/react-router";
import { ReportPage } from "@/features/report";

export const Route = createFileRoute("/_authenticated/reports/$number")({
  component: ReportRoute,
});

function ReportRoute() {
  const { number } = Route.useParams();
  return <ReportPage key={number} number={number} />;
}
