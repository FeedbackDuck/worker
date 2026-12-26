import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { connectionsQueryOptions } from "@/application/queries";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorNote } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { kindLabel, TYPE_KEYS, typeLabel } from "@/domain/format";
import { TARGET_FIELDS } from "@/domain/services";
import type { ChannelRecord, ConnectionRecord, ReportType } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { useI18n } from "@/i18n/provider";
import { api } from "@/infrastructure/api";

const ALL_TYPES: ReportType[] = ["bug", "idea", "other"];

export function Destinations({
  appId,
  channels,
  busy,
  change,
}: {
  appId: string;
  channels: ChannelRecord[];
  busy: boolean;
  change: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ChannelRecord | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const { error, run } = useAction();

  return (
    <section className="mt-6" data-testid="destinations-section">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-base font-semibold tracking-tight">{t("routing.destinationsTitle")}</h2>
        <span className="flex-1" />
        {!adding && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="add-destination"
            onClick={() => setAdding(true)}
          >
            {t("routing.addDestination")}
          </Button>
        )}
      </div>
      {adding && (
        <DestinationForm
          appId={appId}
          onClose={() => setAdding(false)}
          onSaved={() => void change(() => Promise.resolve())}
        />
      )}
      <ErrorNote text={error} />
      <div className="mt-3 overflow-hidden rounded-md border border-line">
        {channels.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            {t("routing.emptyDestinations")}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("routing.colName")}</TableHead>
                <TableHead>{t("routing.colSendsTo")}</TableHead>
                <TableHead>{t("routing.colAccepts")}</TableHead>
                <TableHead>{t("routing.colActive")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("common.test")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {channels.map((channel) => {
                const result = tests[channel.id];
                return (
                  <TableRow key={channel.id} data-testid={`channel-row-${channel.id}`}>
                    <TableCell>
                      <b>{channel.name}</b>
                      <div className="text-xs text-muted-foreground">{channel.connectionName}</div>
                    </TableCell>
                    <TableCell>
                      {kindLabel(t, channel.connectionKind)}
                      <div className="mono text-xs text-muted-foreground" dir="ltr">
                        {Object.values(channel.target)
                          .find((value) => typeof value === "string" && value.length > 0)
                          ?.toString() ?? ""}
                      </div>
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
                    <TableCell className="text-xs">
                      {channel.filterTypes.map((type) => typeLabel(t, type)).join(", ")}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={channel.enabled}
                        aria-label={t("routing.destToggle", { name: channel.name })}
                        data-testid={`toggle-channel-${channel.id}`}
                        disabled={busy}
                        onCheckedChange={() =>
                          void change(() =>
                            api.updateChannel(channel.id, { enabled: !channel.enabled }),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-testid={`test-channel-${channel.id}`}
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const { result: next } = await api.testChannel(channel.id);
                              setTests((now) => ({ ...now, [channel.id]: next }));
                            })
                          }
                        >
                          {t("common.test")}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          data-testid={`delete-channel-${channel.id}`}
                          disabled={busy}
                          onClick={() => setDeleting(channel)}
                        >
                          {t("common.delete")}
                        </Button>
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
          title={t("routing.deleteDestTitle", { name: deleting.name })}
          desc={t("routing.deleteDestBody", {
            service: kindLabel(t, deleting.connectionKind),
          })}
          confirmLabel={t("routing.deleteDestAction")}
          destructive
          onConfirm={async () => {
            await api.deleteChannel(deleting.id);
            await change(() => Promise.resolve());
          }}
        />
      )}
    </section>
  );
}

function DestinationForm({
  appId,
  onClose,
  onSaved,
}: {
  appId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const connectionsQuery = useQuery(connectionsQueryOptions);
  const [connectionId, setConnectionId] = useState("");
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [types, setTypes] = useState<ReportType[]>(ALL_TYPES);
  const { busy, error, run } = useAction();
  const connections = connectionsQuery.data ?? [];
  const connection: ConnectionRecord | undefined =
    connections.find((item) => item.id === connectionId) ?? connections[0];
  const fields = connection === undefined ? [] : (TARGET_FIELDS[connection.kind] ?? []);

  if (connectionsQuery.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (connection === undefined) {
    return (
      <div className="mb-3 rounded-md border border-line bg-inset px-4 py-3 text-sm">
        {t("routing.destAddConnectionFirst")}{" "}
        <Link to="/connections" className="font-medium underline">
          {t("nav.connections")}
        </Link>
      </div>
    );
  }

  return (
    <form
      className="mb-3 space-y-4 rounded-md border border-line p-4"
      data-testid="destination-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const target: Record<string, unknown> = {};
        for (const field of fields) {
          const value = (values[field.key] ?? "").trim();
          if (value === "") continue;
          target[field.key] =
            field.key === "labelIds" ? value.split(/[\s,]+/).filter(Boolean) : value;
        }
        const saved = await run(() =>
          api.createAppChannel(appId, {
            connectionId: connection.id,
            name: name.trim(),
            target,
            filterTypes: types,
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
          <Label htmlFor="dest-connection">{t("routing.destFormConnection")}</Label>
          <Select
            value={connection.id}
            onValueChange={(value) => {
              setConnectionId(value);
              setValues({});
            }}
          >
            <SelectTrigger id="dest-connection" data-testid="dest-connection" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {connections.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name} ({kindLabel(t, item.kind)})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dest-name">{t("routing.destFormName")}</Label>
          <Input
            id="dest-name"
            required
            maxLength={100}
            placeholder={t("routing.destFormNamePlaceholder")}
            data-testid="dest-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {fields.map((field) => (
          <div className="space-y-1.5" key={field.key}>
            <Label htmlFor={`dest-${field.key}`}>
              {t(field.label)}
              {field.optional === true && (
                <span className="font-normal text-muted-foreground"> {t("common.optional")}</span>
              )}
            </Label>
            <Input
              id={`dest-${field.key}`}
              required={field.optional !== true}
              placeholder={field.placeholder === undefined ? undefined : t(field.placeholder)}
              data-testid={`dest-${field.key}`}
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
        <div className="text-sm font-medium">{t("routing.destFormAccepts")}</div>
        <div className="flex flex-wrap gap-3">
          {(Object.keys(TYPE_KEYS) as ReportType[]).map((type) => (
            <label
              key={type}
              htmlFor={`dest-type-${type}`}
              className="flex items-center gap-1.5 text-sm"
            >
              <Checkbox
                id={`dest-type-${type}`}
                data-testid={`dest-type-${type}`}
                checked={types.includes(type)}
                onCheckedChange={() =>
                  setTypes((now) =>
                    now.includes(type) ? now.filter((item) => item !== type) : [...now, type],
                  )
                }
              />
              <span>{typeLabel(t, type)}</span>
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("routing.destFormAcceptHint")}</p>
      </div>
      <ErrorNote text={error} />
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={busy || types.length === 0}
          data-testid="dest-submit"
        >
          {t("routing.destFormAdd")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="dest-cancel"
          onClick={onClose}
        >
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
