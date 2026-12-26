import { createFileRoute } from "@tanstack/react-router";
import { RuleEditorPage } from "@/features/routing/rule-editor";

export const Route = createFileRoute("/_authenticated/products/$id/routing/new")({
  component: ProductNewRuleRoute,
});

function ProductNewRuleRoute() {
  const { id } = Route.useParams();
  return <RuleEditorPage scope="products" id={id} ruleId={null} />;
}
