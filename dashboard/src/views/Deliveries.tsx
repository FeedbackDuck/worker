import { useEffect, useRef, useState } from "preact/hooks";
import { api, type DeliveryItem } from "../api";
import { useConsole } from "../console";
import { navigate, useLocation } from "../router";
import { countText, failureText, isFailed, reportTitle, timeAgo } from "../text";
import { ErrorNote, Icon, type IconName, Link, PageHead, useAction, useLoad } from "../ui";

function look(row: DeliveryItem): [IconName, string, string] {
  const attempt = `attempt ${row.attemptCount}`;
  if (isFailed(row)) return ["x", "bad", `${failureText(row)}, ${attempt}`];
  if (row.status === "delivered") return ["check", "ok", attempt];
  if (row.status === "skipped") return ["no", "mut", `Not sent. ${failureText(row)}`];
  return ["clock", "mut", "Sending"];
}

export function DeliveriesView() {
  const { stats, appName, refresh } = useConsole();
  const { search } = useLocation();
  const state = search.get("state") === "failed" ? "failed" : "all";
  const list = useLoad(() => api.listDeliveries(state, null), [state]);
  const [extra, setExtra] = useState<DeliveryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => {
    setExtra([]);
    setCursor(list.data?.nextCursor ?? null);
  }, [list.data]);
  // A late answer for the other tab does not count.
  const liveState = useRef(state);
  liveState.current = state;
  const rows = [...(list.data?.deliveries ?? []), ...extra];
  const failed = stats?.failedDeliveries ?? 0;
  const update = () => Promise.all([list.reload(), refresh()]);

  return (
    <div data-testid="deliveries-view">
      <PageHead title="Deliveries" text="Each attempt to send a report to another tool.">
        <button type="button" class="btn" disabled={busy} onClick={() => run(update)}>
          Refresh
        </button>
        {failed > 0 && (
          <button
            type="button"
            class="btn pri"
            data-testid="retry-failed"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { queued, needsCheck } = await api.retryFailed();
                const check =
                  needsCheck > 0
                    ? ` ${countText(needsCheck, "send")} stopped without an answer. Look in the other tool, then retry each one.`
                    : "";
                setNotice(
                  `${countText(queued, "send")} started again. Refresh to see the result.${check}`,
                );
                await update();
              })
            }
          >
            Retry all failed
          </button>
        )}
      </PageHead>
      <ErrorNote text={error ?? list.error} />
      {notice !== null && (
        <p class="small mut" role="status">
          {notice}
        </p>
      )}
      <div class="box">
        <div class="bh">
          {(["all", "failed"] as const).map((value) => (
            <button
              key={value}
              type="button"
              class="seg num"
              aria-pressed={state === value}
              onClick={() =>
                navigate(value === "all" ? "/deliveries" : "/deliveries?state=failed", {
                  replace: true,
                })
              }
            >
              {value === "all" ? "All" : `${failed} Failed`}
            </button>
          ))}
        </div>
        {rows.map((row) => {
          const [icon, tone, text] = look(row);
          return (
            <div class="row flat" key={row.id}>
              <Icon name={icon} class={tone} />
              <div>
                <Link class="tt" href={`/reports/${row.reportNumber}`}>
                  {reportTitle(row.reportTitle)}
                </Link>
                <div class="meta num">
                  #{row.reportNumber} · {appName(row.appId)} · to {row.channelName} ·{" "}
                  <span class={tone === "bad" ? "bad" : ""}>{text}</span>
                </div>
              </div>
              <div class="dest num mut">
                {row.externalUrl !== null && (
                  <a class="mono" href={row.externalUrl} target="_blank" rel="noreferrer">
                    {row.externalId ?? "Open"}
                  </a>
                )}
                {timeAgo(row.updatedAt)}
                {tone === "bad" && (
                  <button
                    type="button"
                    class="btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api.retryDelivery(row.id);
                        await update();
                      })
                    }
                  >
                    Retry
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {rows.length === 0 && (
          <div class="empty">
            {list.data === null
              ? "Loading deliveries."
              : state === "failed"
                ? "No failed deliveries."
                : "Nothing was sent yet. Add a destination in the Routing tab of an app."}
          </div>
        )}
      </div>
      {cursor !== null && (
        <div class="foot">
          <button
            type="button"
            class="btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const page = await api.listDeliveries(state, cursor);
                if (liveState.current !== state) return;
                setExtra((now) => [...now, ...page.deliveries]);
                setCursor(page.nextCursor);
              })
            }
          >
            Load more
          </button>
        </div>
      )}
    </div>
  );
}
