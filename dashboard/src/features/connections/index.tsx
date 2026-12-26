import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { connectionsQueryOptions } from "@/application/queries";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorNote, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/domain/errors";
import { countText, kindLabel } from "@/domain/format";
import { CHANNEL_KINDS, SERVICES } from "@/domain/services";
import type { ChannelKind, ConnectionRecord } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";
import { selectClass } from "@/lib/utils";

export function ConnectionsPage() {
  const { t } = useI18n();
  const query = useQuery(connectionsQueryOptions);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ConnectionRecord | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const { busy, error: actionError, run } = useAction();
  const data = query.data ?? [];

  return (
    <div data-testid="connections-view">
      <PageHead title={t("connections.title")} text={t("connections.subtitle")}>
        {!adding && (
          <Button
            type="button"
            size="sm"
            data-testid="new-connection"
            onClick={() => setAdding(true)}
          >
            {t("connections.new")}
          </Button>
        )}
      </PageHead>
      <ErrorNote text={actionError ?? (query.error === null ? null : errorText(query.error, t))} />
      {adding && (
        <ConnectionForm onClose={() => setAdding(false)} onSaved={() => void query.refetch()} />
      )}
      <div className="overflow-hidden rounded-md border border-line">
        {data.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-muted-foreground">
            {query.isPending ? t("common.loading") : t("connections.empty")}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("connections.colName")}</TableHead>
                <TableHead>{t("connections.colService")}</TableHead>
                <TableHead>{t("connections.colUsedBy")}</TableHead>
                <TableHead>{t("connections.colAccess")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("common.test")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((connection) => {
                const result = tests[connection.id];
                return (
                  <TableRow key={connection.id} data-testid={`connection-row-${connection.id}`}>
                    <TableCell>
                      <b>{connection.name}</b>
                    </TableCell>
                    <TableCell>{kindLabel(t, connection.kind)}</TableCell>
                    <TableCell className="num text-sm">
                      {countText(t, connection.channelCount, {
                        one: "common.destinationCountOne",
                        many: "common.destinationCountMany",
                      })}
                    </TableCell>
                    <TableCell>
                      {connection.isEnvDefault ? (
                        t("connections.fromWorker")
                      ) : connection.hasSecret ? (
                        <span className="mono" dir="ltr">
                          {connection.secretHint ?? t("connections.savedSecret")}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{t("connections.noSecret")}</span>
                      )}
                      {result !== undefined && (
                        <div
                          role="status"
                          className={
                            result.ok
                              ? "text-xs text-[var(--fd-ok)]"
                              : "text-xs text-[var(--fd-bad)]"
                          }
                        >
                          {result.ok
                            ? t("connections.testWorks", { detail: result.detail })
                            : t("connections.testFailed", { detail: result.detail })}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-testid={`test-connection-${connection.id}`}
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const { result: next } = await api.testConnection(connection.id);
                              setTests((now) => ({ ...now, [connection.id]: next }));
                            })
                          }
                        >
                          {t("common.test")}
                        </Button>
                        {!connection.isEnvDefault && (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            data-testid={`delete-connection-${connection.id}`}
                            disabled={busy}
                            onClick={() => setDeleting(connection)}
                          >
                            {t("common.delete")}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
      {deleting !== null && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("connections.deleteTitle", { name: deleting.name })}
          desc={t("connections.deleteBody")}
          confirmLabel={t("connections.deleteAction")}
          destructive
          onConfirm={async () => {
            await api.deleteConnection(deleting.id);
            await query.refetch();
          }}
        />
      )}
    </div>
  );
}

function ConnectionForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<ChannelKind>("github");
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const service = SERVICES[kind];

  return (
    <form
      className="mb-4 space-y-4 rounded-md border border-line p-4"
      data-testid="connection-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const config: Record<string, unknown> = {};
        for (const field of service.fields) {
          const value = (values[field.key] ?? "").trim();
          if (value !== "") config[field.key] = value;
        }
        if (kind === "github" && config.appId !== undefined) config.authType = "app";
        const saved = await run(() =>
          api.createConnection({
            kind,
            name: name.trim(),
            config,
            ...(secret.trim() === "" ? {} : { secret: secret.trim() }),
          }),
        );
        if (saved) {
          onSaved();
          onClose();
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="conn-kind">{t("connections.formService")}</Label>
          <select
            id="conn-kind"
            className={selectClass}
            data-testid="conn-kind"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as ChannelKind);
              setValues({});
            }}
          >
            {CHANNEL_KINDS.map((item) => (
              <option key={item} value={item}>
                {kindLabel(t, item)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="conn-name">{t("connections.formName")}</Label>
          <Input
            id="conn-name"
            required
            maxLength={100}
            data-testid="conn-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {service.fields.map((field) => (
          <div className="space-y-1.5" key={field.key}>
            <Label htmlFor={`conn-${field.key}`}>
              {t(field.label)}
              {field.optional === true && (
                <span className="font-normal text-muted-foreground"> {t("common.optional")}</span>
              )}
            </Label>
            <Input
              id={`conn-${field.key}`}
              required={field.optional !== true}
              placeholder={field.placeholder === undefined ? undefined : t(field.placeholder)}
              data-testid={`conn-${field.key}`}
              value={values[field.key] ?? ""}
              onChange={(event) => {
                const { value } = event.target;
                setValues((now) => ({ ...now, [field.key]: value }));
              }}
            />
          </div>
        ))}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="conn-secret">
          {t(service.secret)}
          {service.secretOptional === true && (
            <span className="font-normal text-muted-foreground"> {t("common.optional")}</span>
          )}
        </Label>
        <Textarea
          id="conn-secret"
          className="secret-masked mono"
          required={service.secretOptional !== true}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          dir="ltr"
          data-testid="conn-secret-input"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{t("connections.formSecretNote")}</p>
      </div>
      <ErrorNote text={error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy} data-testid="create-conn-btn">
          {t("connections.save")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="conn-cancel"
          onClick={onClose}
        >
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
