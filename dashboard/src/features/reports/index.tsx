import { useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useConsole } from "@/application/console";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { ReportList } from "./report-list";

export function TriagePage({
  query,
  setQuery,
}: {
  query: string;
  setQuery: (next: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <PageHead title={t("triage.title")} text={t("triage.subtitle")} />
      <ReportList query={query} setQuery={setQuery} />
    </>
  );
}

export function AllReportsPage({
  query,
  setQuery,
}: {
  query: string;
  setQuery: (next: string) => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { views, refresh } = useConsole();
  const location = useLocation();
  const searchQuery = new URLSearchParams(location.searchStr).get("q") ?? "";
  const view = views.find((item) => item.query === searchQuery);
  const [removing, setRemoving] = useState(false);
  const title: string = view?.name ?? t("reports.titleDefault");
  const subtitle: string =
    view === undefined ? t("reports.subtitleAll") : t("reports.subtitleSaved");
  return (
    <>
      <PageHead title={title} text={subtitle}>
        {view !== undefined && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="delete-view-btn"
            onClick={() => setRemoving(true)}
          >
            {t("reports.deleteView")}
          </Button>
        )}
      </PageHead>
      <ReportList query={query} setQuery={setQuery} />
      {view !== undefined && (
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={t("reports.deleteViewTitle", { name: view.name })}
          desc={t("reports.deleteViewBody")}
          confirmLabel={t("reports.deleteViewAction")}
          destructive
          onConfirm={async () => {
            await api.deleteView(view.id);
            await refresh();
            void navigate({ to: "/reports", replace: true });
          }}
        />
      )}
    </>
  );
}
