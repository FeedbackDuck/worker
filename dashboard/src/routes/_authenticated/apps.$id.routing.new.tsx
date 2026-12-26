import { createFileRoute } from "@tanstack/react-router";
import { RuleEditorPage } from "@/features/routing/rule-editor";

export const Route = createFileRoute("/_authenticated/apps/$id/routing/new")({
  component: AppNewRuleRoute,
});

function AppNewRuleRoute() {
  const { id } = Route.useParams();
  return <RuleEditorPage scope="apps" id={id} ruleId={null} />;
}
