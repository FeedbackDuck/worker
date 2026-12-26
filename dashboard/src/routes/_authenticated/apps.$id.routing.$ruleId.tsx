import { createFileRoute } from "@tanstack/react-router";
import { RuleEditorPage } from "@/features/routing/rule-editor";

export const Route = createFileRoute("/_authenticated/apps/$id/routing/$ruleId")({
  component: AppEditRuleRoute,
});

function AppEditRuleRoute() {
  const { id, ruleId } = Route.useParams();
  return <RuleEditorPage scope="apps" id={id} ruleId={ruleId} />;
}
