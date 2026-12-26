import { createFileRoute } from "@tanstack/react-router";
import { RuleEditorPage } from "@/features/routing/rule-editor";

export const Route = createFileRoute("/_authenticated/products/$id/routing/$ruleId")({
  component: ProductEditRuleRoute,
});

function ProductEditRuleRoute() {
  const { id, ruleId } = Route.useParams();
  return <RuleEditorPage scope="products" id={id} ruleId={ruleId} />;
}
