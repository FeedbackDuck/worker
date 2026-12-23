import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  api,
  type ReportDelivery,
  type ReportDetail,
  type ReportEvent,
  type ReportItem,
  type ReportLink,
  type ReportNote,
  type ReportStatus,
} from "../api";
import { useConsole } from "../console";
import { navigate, scopePath } from "../router";
import {
  duration,
  failureText,
  isFailed,
  PLATFORM_TEXT,
  reportTitle,
  STATUS_TEXT,
  timeAgo,
  versionText,
} from "../text";
import {
  ConfirmDialog,
  ErrorNote,
  Icon,
  type IconName,
  Link,
  Loading,
  StatusLabel,
  TypeLabel,
  useAction,
  useLoad,
} from "../ui";

const POLL_MS = 1500;
const POLL_LIMIT = 6;

export function ReportView({ number }: { number: string }) {
  const { appName, refresh } = useConsole();
  const { data, error, reload } = useLoad(() => api.getReport(number), [number]);
  const { busy, error: actionError, run } = useAction();
  const [deleting, setDeleting] = useState(false);
  const [polls, setPolls] = useState(0);

  const sending = data?.report.deliverySummary.state === "sending";
  useEffect(() => {
    if (!sending || polls >= POLL_LIMIT) return;
    const timer = setTimeout(() => {
      setPolls((now) => now + 1);
      void reload();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [sending, polls, reload]);

  if (data === null) return <Loading error={error} />;
  const { report } = data;

  // Every action reloads the report, because other parts of the page depend on it.
  const act = (action: () => Promise<unknown>) =>
    run(async () => {
      try {
        await action();
      } finally {
        setPolls(0);
        await Promise.all([reload(), refresh()]);
      }
    });

  return (
    <div data-testid="report-detail">
      <div class="head">
        <div>
          <h1>
            {reportTitle(report.title)} <span class="mut plain">#{report.number}</span>
          </h1>
          <div class="byline small mut">
            <StatusLabel status={report.status} />
            <span title={new Date(report.createdAt).toLocaleString()}>
              {timeAgo(report.createdAt)} from{" "}
              <Link href={scopePath("apps", report.appId)}>{appName(report.appId)}</Link>{" "}
              {versionText(report)}
            </span>
          </div>
        </div>
      </div>
      <ErrorNote text={actionError ?? error} />
      <Banner data={data} busy={busy} act={act} />
      <div class="two">
        <div>
          <article class="cmt">
            <header>
              <b>{report.email ?? "Anonymous user"}</b> sent this{" "}
              {new Date(report.createdAt).toLocaleString()}
            </header>
            <div>
              {report.message.trim() === "" ? (
                <span class="mut">No message.</span>
              ) : (
                <div class="msg">{report.message}</div>
              )}
              <Media media={report.media} />
            </div>
          </article>
          <Timeline data={data} busy={busy} act={act} />
          <NoteForm report={report} busy={busy} act={act} />
        </div>
        <aside class="side-meta" aria-label="Report details">
          <div>
            <h2>
              <label for="report-status">Status</label>
            </h2>
            <select
              id="report-status"
              class="in"
              data-testid="detail-status-select"
              value={report.status}
              disabled={busy}
              onChange={(event) => {
                const status = event.currentTarget.value as ReportStatus;
                void act(() => api.updateReportStatus(report.id, status));
              }}
            >
              {Object.entries(STATUS_TEXT).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </div>
          <div>
            <h2>Type</h2>
            <TypeLabel type={report.type} />
          </div>
          <Destinations data={data} busy={busy} act={act} />
          <div>
            <h2>Device</h2>
            {PLATFORM_TEXT[report.diagnostics.platform] ?? report.diagnostics.platform}{" "}
            {report.diagnostics.osVersion}
            {versionText(report) !== "" && <div>App {versionText(report)}</div>}
            {report.diagnostics.locale && <div>{report.diagnostics.locale}</div>}
          </div>
          <Similar data={data} busy={busy} act={act} />
          <div>
            <h2>Report ID</h2>
            <span class="mono mut">{report.id}</span>
          </div>
          <div>
            <button
              type="button"
              class="btn danger"
              data-testid="detail-delete"
              onClick={() => setDeleting(true)}
            >
              Delete report
            </button>
          </div>
        </aside>
      </div>
      {deleting && (
        <ConfirmDialog
          title={`Delete report #${report.number}?`}
          action="Delete report"
          danger
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api.deleteReport(report.id);
            await refresh();
            navigate("/reports");
          }}
        >
          This also deletes its notes and history. You cannot undo it. Issues in other tools stay.
        </ConfirmDialog>
      )}
    </div>
  );
}

type PartProps = {
  data: ReportDetail;
  busy: boolean;
  act: (action: () => Promise<unknown>) => Promise<boolean>;
};

function Banner({ data, busy, act }: PartProps) {
  const { report, deliveries, original } = data;
  const names = (rows: ReportDelivery[]) => rows.map((row) => row.channelName).join(", ");
  if (original !== null) {
    return (
      <div class="hold info">
        <Icon name="link" class="mut" />
        <div>
          Same problem as{" "}
          <Link class="lk" href={`/reports/${original.number}`}>
            #{original.number} {reportTitle(original.title)}
          </Link>
        </div>
        <button
          type="button"
          class="btn"
          disabled={busy}
          onClick={() => act(() => api.unlinkReport(report.id))}
        >
          Unlink
        </button>
      </div>
    );
  }
  const held = deliveries.filter((row) => row.status === "held");
  const failed = deliveries.filter((row) => isFailed(row.status, row.updatedAt));
  const send = () => act(() => api.sendReport(report.id));
  if (failed.length > 0) {
    const [first] = failed;
    return (
      <div class="hold bad" data-testid="failed-banner">
        <Icon name="x" class="bad" />
        <div>
          <b>This report did not reach {names(failed)}</b>
          <div class="mut small">
            {first && failureText(first)}. The report is safe in the inbox.
          </div>
        </div>
        <button
          type="button"
          class="btn pri"
          disabled={busy}
          onClick={() => act(() => Promise.all(failed.map((row) => api.retryDelivery(row.id))))}
        >
          Retry
        </button>
      </div>
    );
  }
  if (held.length > 0) {
    return (
      <div class="hold" data-testid="approval-banner">
        <Icon name="pause" class="warn" />
        <div>
          <b>This report needs approval</b>
          <div class="mut small">Approval sends it to {names(held)}.</div>
        </div>
        {report.status !== "archived" && (
          <button
            type="button"
            class="btn"
            disabled={busy}
            onClick={() => act(() => api.updateReportStatus(report.id, "archived"))}
          >
            Archive
          </button>
        )}
        <button
          type="button"
          class="btn pri"
          data-testid="approve-send"
          disabled={busy}
          onClick={send}
        >
          Approve and send
        </button>
      </div>
    );
  }
  return null;
}

function Media({ media }: { media: ReportItem["media"] }) {
  const [gone, setGone] = useState<Record<string, boolean>>({});
  const dialog = useRef<HTMLDialogElement>(null);
  const lost = (kind: string) => () => setGone((now) => ({ ...now, [kind]: true }));
  const expired = (label: string) => (
    <p class="mut small">{label} is not available now. Media expires after 90 days.</p>
  );
  const { screenshot, audio, video } = media;
  if (screenshot === null && audio === null && video === null) return null;
  return (
    <div class="media">
      {screenshot !== null &&
        (screenshot.url === null || gone.screenshot ? (
          expired("The screenshot")
        ) : (
          <>
            <button
              type="button"
              class="shot"
              aria-label="Open the screenshot"
              onClick={() => dialog.current?.showModal()}
            >
              <img src={screenshot.url} alt="Screenshot" onError={lost("screenshot")} />
            </button>
            <dialog ref={dialog} class="wide" aria-label="Screenshot">
              <form method="dialog" class="line end">
                <button type="submit" class="btn">
                  Close
                </button>
              </form>
              <img src={screenshot.url} alt="Screenshot in full size" />
            </dialog>
          </>
        ))}
      {video !== null &&
        (video.url === null || gone.video ? (
          expired("The screen video")
        ) : (
          <video controls preload="metadata" src={video.url} onError={lost("video")}>
            <track kind="captions" />
          </video>
        ))}
      {audio !== null &&
        (audio.url === null || gone.audio ? (
          expired("The voice note")
        ) : (
          <div class="stack">
            <span class="small mut">Voice note {duration(audio.seconds)}</span>
            <audio controls preload="metadata" src={audio.url} onError={lost("audio")}>
              <track kind="captions" />
            </audio>
          </div>
        ))}
    </div>
  );
}

const RESULT_TEXT: Record<string, string> = {
  send: "sent it",
  hold: "held it for approval",
  inbox: "kept it in the inbox",
  spam: "marked it as spam",
};

function eventLine(event: ReportEvent): [IconName, ComponentChildren] {
  const { data } = event;
  const report = (value: unknown) => <Link href={`/reports/${value}`}>#{String(value)}</Link>;
  switch (event.kind) {
    case "routed":
      return [
        "route",
        <>
          Rule <b>{String(data.ruleName ?? "")}</b> matched and{" "}
          {RESULT_TEXT[String(data.action)] ?? "decided"}
        </>,
      ];
    case "approved":
      return [
        "check",
        <>
          <b>{event.actor}</b> approved the send
        </>,
      ];
    case "status":
      return [
        "dot",
        <>
          <b>{event.actor}</b> changed the status to{" "}
          <b>{STATUS_TEXT[data.status as ReportStatus] ?? String(data.status)}</b>
        </>,
      ];
    case "linked":
      return [
        "link",
        data.originalNumber === undefined ? (
          <>
            <b>{event.actor}</b> linked {report(data.duplicateNumber)} as the same problem
          </>
        ) : (
          <>
            <b>{event.actor}</b> linked this report to {report(data.originalNumber)}
          </>
        ),
      ];
    case "unlinked":
      return [
        "link",
        <>
          <b>{event.actor}</b> removed the link
        </>,
      ];
  }
}

function Timeline({ data, busy, act }: PartProps) {
  const items: {
    at: string;
    key: string;
    icon: IconName;
    tone?: string;
    body: ComponentChildren;
  }[] = [];
  for (const event of data.events) {
    const [icon, body] = eventLine(event);
    items.push({ at: event.createdAt, key: event.id, icon, body: <span>{body}</span> });
  }
  for (const row of data.deliveries) {
    if (row.status === "held") continue;
    const failed = isFailed(row.status, row.updatedAt);
    const attempts = row.attemptCount > 1 ? ` on attempt ${row.attemptCount}` : "";
    let line: ComponentChildren = (
      <>
        Sending to <b>{row.channelName}</b>
      </>
    );
    if (row.status === "delivered") {
      line = (
        <>
          Sent to <b>{row.channelName}</b>{" "}
          {row.externalUrl === null ? (
            <b>{row.externalId}</b>
          ) : (
            <a href={row.externalUrl} target="_blank" rel="noreferrer">
              {row.externalId ?? "Open"}
            </a>
          )}
        </>
      );
    } else if (row.status === "skipped" || failed) {
      line = (
        <>
          {failed ? "Send to" : "Not sent to"} <b>{row.channelName}</b>
          {failed ? " failed" : ""}. {failureText(row)}
          {failed ? attempts : ""}.
          {row.nextRetryAt !== null && failed
            ? ` The next try is after ${new Date(row.nextRetryAt).toLocaleTimeString()}.`
            : ""}
        </>
      );
    }
    items.push({
      at: row.updatedAt,
      key: row.id,
      icon: failed ? "x" : row.status === "delivered" ? "check" : "clock",
      tone: failed ? "bad" : row.status === "delivered" ? "ok" : "",
      body: (
        <>
          <span>{line}</span>
          {failed && (
            <button
              type="button"
              class="btn"
              disabled={busy}
              onClick={() => act(() => api.retryDelivery(row.id))}
            >
              Retry
            </button>
          )}
        </>
      ),
    });
  }
  for (const note of data.notes) {
    items.push({
      at: note.createdAt,
      key: note.id,
      icon: "note",
      body: <NoteLine note={note} busy={busy} act={act} />,
    });
  }
  items.sort((a, b) => a.at.localeCompare(b.at));
  return (
    <div>
      {items.map((item) => (
        <div class="ev" key={item.key} title={new Date(item.at).toLocaleString()}>
          <Icon name={item.icon} class={item.tone ?? ""} />
          {item.body}
          <span class="mut num">{timeAgo(item.at)}</span>
        </div>
      ))}
    </div>
  );
}

function NoteLine({ note, busy, act }: { note: ReportNote } & Omit<PartProps, "data">) {
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <span>
        <b>{note.author}</b> added a note
        <span class="msg">{note.body}</span>
      </span>
      <button type="button" class="btn" disabled={busy} onClick={() => setRemoving(true)}>
        Delete note
      </button>
      {removing && (
        <ConfirmDialog
          title="Delete this note?"
          action="Delete note"
          danger
          onClose={() => setRemoving(false)}
          onConfirm={() => act(() => api.deleteNote(note.reportId, note.id))}
        >
          You cannot undo this.
        </ConfirmDialog>
      )}
    </>
  );
}

function NoteForm({ report, busy, act }: { report: ReportItem } & Omit<PartProps, "data">) {
  const [body, setBody] = useState("");
  const subject = encodeURIComponent(`Re: ${report.title}`);
  return (
    <form
      class="stack"
      style={{ marginTop: "12px" }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (await act(() => api.addNote(report.id, body.trim()))) setBody("");
      }}
    >
      <textarea
        class="in"
        aria-label="Internal note"
        placeholder="Add an internal note"
        maxLength={5000}
        data-testid="note-input"
        value={body}
        onInput={(event) => setBody(event.currentTarget.value)}
      />
      <div class="line end">
        {report.email !== null && (
          <a
            class="btn"
            data-testid="detail-mailto"
            href={`mailto:${encodeURIComponent(report.email)}?subject=${subject}`}
          >
            Reply by email
          </a>
        )}
        <button
          type="submit"
          class="btn"
          data-testid="note-submit"
          disabled={busy || body.trim() === ""}
        >
          Add note
        </button>
      </div>
    </form>
  );
}

function Destinations({ data, busy, act }: PartProps) {
  const { report, deliveries } = data;
  const [target, setTarget] = useState("");
  const channels = useLoad(() => api.listAppChannels(report.appId), [report.appId]);
  const sent = deliveries.filter((row) => row.status === "delivered");
  const used = new Set(
    deliveries.filter((row) => row.status !== "skipped").map((row) => row.channelId),
  );
  // A second send to the same place would make a second issue.
  const free = (channels.data?.channels ?? []).filter((item) => item.enabled && !used.has(item.id));
  const state = report.deliverySummary.state;
  return (
    <div class="stack">
      <h2>Sent to</h2>
      {sent.map((row) => (
        <div key={row.id}>
          {row.channelName}{" "}
          {row.externalUrl !== null && (
            <a class="mono" href={row.externalUrl} target="_blank" rel="noreferrer">
              {row.externalId ?? "Open"}
            </a>
          )}
        </div>
      ))}
      {state === "held" && <div>Waits for approval</div>}
      {state === "failed" && <div class="bad">Failed</div>}
      {state === "sending" && <div>Sending</div>}
      {state === "inbox" && <div>Inbox only</div>}
      {free.length > 0 && data.original === null && (
        <form
          class="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void act(async () => {
              await api.pushReportToChannel(report.id, target);
              setTarget("");
            });
          }}
        >
          <select
            class="in"
            aria-label="Destination"
            data-testid="push-channel-select"
            value={target}
            onChange={(event) => setTarget(event.currentTarget.value)}
          >
            <option value="">Send to another place</option>
            {free.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.name}
              </option>
            ))}
          </select>
          {target !== "" && (
            <button type="submit" class="btn" disabled={busy} data-testid="push-channel-btn">
              Send now
            </button>
          )}
        </form>
      )}
    </div>
  );
}

function Similar({ data, busy, act }: PartProps) {
  const { appName } = useConsole();
  const { report, duplicates, original } = data;
  const similar = useLoad(() => api.listSimilar(report.id), [report.id, duplicates.length]);
  const [number, setNumber] = useState("");
  const list = original === null ? (similar.data?.similar ?? []) : [];
  const item = (row: ReportLink) => (
    <div>
      <Link class="lk plain" href={`/reports/${row.number}`}>
        {reportTitle(row.title)}
      </Link>
      <div class="mut">
        #{row.number} · {appName(row.appId)} · {STATUS_TEXT[row.status]}
      </div>
    </div>
  );
  // The older report stays as the original, because it usually has the first issue.
  const link = (row: ReportLink) =>
    act(() =>
      row.number < report.number
        ? api.linkReport(report.id, row.number)
        : api.linkReport(row.id, report.number),
    );
  return (
    <>
      {duplicates.length > 0 && (
        <div class="stack">
          <h2>Reports of the same problem</h2>
          {duplicates.map((row) => (
            <div key={row.id}>{item(row)}</div>
          ))}
        </div>
      )}
      {original === null && (
        <div class="stack">
          <h2>Similar reports</h2>
          {list.length === 0 && <div class="mut">No similar report found.</div>}
          {list.map((row) => (
            <div key={row.id} class="stack">
              {item(row)}
              <div>
                <button
                  type="button"
                  class="btn"
                  data-testid={`link-${row.number}`}
                  disabled={busy}
                  title={`Report #${Math.max(row.number, report.number)} closes. Report #${Math.min(row.number, report.number)} stays.`}
                  onClick={() => link(row)}
                >
                  Link as same problem
                </button>
              </div>
            </div>
          ))}
          <form
            class="line"
            onSubmit={(event) => {
              event.preventDefault();
              void act(() => api.linkReport(report.id, Number(number)));
            }}
          >
            <input
              class="in"
              style={{ width: "110px" }}
              inputMode="numeric"
              pattern="[0-9]+"
              placeholder="Report no."
              aria-label="Number of the original report"
              value={number}
              onInput={(event) => setNumber(event.currentTarget.value)}
            />
            <button type="submit" class="btn" disabled={busy || number === ""}>
              Link to it
            </button>
          </form>
        </div>
      )}
    </>
  );
}
