// Shared building blocks: icons, labels, links, dialogs, and data loading.

import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { DeliveryState, ReportItem, ReportStatus, ReportType } from "./api";
import { navigate } from "./router";
import { errorText, STATUS_TEXT, TYPE_TEXT } from "./text";

const circle = <circle cx="8" cy="8" r="6.2" />;
const ICONS = {
  dot: (
    <>
      {circle}
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  half: (
    <>
      {circle}
      <path d="M8 1.8a6.2 6.2 0 0 1 0 12.4z" fill="currentColor" stroke="none" />
    </>
  ),
  check: (
    <>
      {circle}
      <path d="m5.4 8.2 1.8 1.8 3.4-3.8" />
    </>
  ),
  no: (
    <>
      {circle}
      <path d="m3.7 3.7 8.6 8.6" />
    </>
  ),
  pause: (
    <>
      {circle}
      <path d="M6.4 5.8v4.4M9.6 5.8v4.4" />
    </>
  ),
  x: (
    <>
      {circle}
      <path d="m5.9 5.9 4.2 4.2M10.1 5.9l-4.2 4.2" />
    </>
  ),
  clock: (
    <>
      {circle}
      <path d="M8 4.6V8l2.3 1.5" />
    </>
  ),
  inbox: <path d="M2 9.5 3.6 3h8.8L14 9.5V13H2zM2 9.5h3.5l1 1.7h3l1-1.7H14" />,
  list: <path d="M5.5 4H14M5.5 8H14M5.5 12H14M2.2 4h.1M2.2 8h.1M2.2 12h.1" />,
  send: <path d="M14 2 7.2 8.8M14 2 9.8 14l-2.6-5.2L2 6.2z" />,
  box: <path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5zM2.7 5.1 8 8.1l5.3-3M8 8.1v6" />,
  plug: <path d="M6 1.8v3M10 1.8v3M4 4.8h8v2.6a4 4 0 0 1-8 0zM8 11.4v2.8" />,
  view: <path d="M2 3.5h12M4.2 8h7.6M6.4 12.5h3.2" />,
  route: (
    <>
      <circle cx="3.6" cy="12.4" r="1.7" />
      <circle cx="12.4" cy="3.6" r="1.7" />
      <path d="M5.3 12.4h4a2.2 2.2 0 0 0 0-4.4H6.7a2.2 2.2 0 0 1 0-4.4h4" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.6" />
      <path d="m10.5 10.5 3.3 3.3" />
    </>
  ),
  screenshot: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="m2.5 11.5 3.3-3.3 2.4 2.4 2-2 3.3 3.1" />
    </>
  ),
  voice: (
    <>
      <rect x="6" y="1.8" width="4" height="7.4" rx="2" />
      <path d="M3.6 7.6a4.4 4.4 0 0 0 8.8 0M8 12v2.2" />
    </>
  ),
  video: (
    <>
      <rect x="1.8" y="4" width="8.6" height="8" rx="1.5" />
      <path d="m10.4 7 3.8-2v6l-3.8-2" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.6v1.2M8 13.2v1.2M1.6 8h1.2M13.2 8h1.2M3.5 3.5l.8.8M11.7 11.7l.8.8M12.5 3.5l-.8.8M4.3 11.7l-.8.8" />
    </>
  ),
  note: <path d="M2.5 3h11v8H8l-3 2.6V11H2.5z" />,
  link: (
    <path d="M6.6 9.4 9.4 6.6M7 4.6l1-1a3 3 0 0 1 4.3 4.3l-1 1M9 11.4l-1 1A3 3 0 0 1 3.7 8l1-1" />
  ),
  gear: <path d="M2 4.5h7M12.5 4.5H14M2 11.5h1.5M7 11.5h7M9 2.8v3.4h3V2.8zM3.7 9.8v3.4h3V9.8z" />,
  plus: <path d="M8 3v10M3 8h10" />,
  up: <path d="M8 13V3M4 7l4-4 4 4" />,
  down: <path d="M8 3v10M4 9l4 4 4-4" />,
};
export type IconName = keyof typeof ICONS;

export function Icon({ name, class: tone = "" }: { name: IconName; class?: string }) {
  return (
    <svg viewBox="0 0 16 16" class={tone} aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

export function Duck() {
  return (
    <svg class="duck" viewBox="0 0 512 512" aria-hidden="true">
      <rect x="328" y="112" width="148" height="66" rx="33" fill="#E66024" />
      <path
        fill="#F5B722"
        d="M276 54A84 84 0 0 1 360 138V296A92 92 0 0 1 268 388H184L104 440Q92 447 95 434L114 385A90 90 0 0 1 56 300A90 90 0 0 1 146 210H192V138A84 84 0 0 1 276 54Z"
      />
      <circle cx="292" cy="126" r="26" fill="#1B2028" />
      <path
        d="M134 268Q186 334 274 294"
        stroke="#1B2028"
        stroke-width="30"
        stroke-linecap="round"
      />
    </svg>
  );
}

// A real link. The browser handles new tabs, and the router handles a plain click.
export function Link({ href, ...props }: JSX.IntrinsicElements["a"] & { href: string }) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        navigate(href);
      }}
    />
  );
}

const STATUS_ICON: Record<ReportStatus, [IconName, string]> = {
  new: ["dot", "ok"],
  triaged: ["dot", "ok"],
  in_progress: ["half", "warn"],
  resolved: ["check", "mut"],
  spam: ["no", "mut"],
  archived: ["no", "mut"],
};

export function StatusIcon({ status }: { status: ReportStatus }) {
  const [name, tone] = STATUS_ICON[status];
  return (
    <>
      <Icon name={name} class={tone} />
      <span class="sr">{STATUS_TEXT[status]}</span>
    </>
  );
}

export function StatusLabel({ status }: { status: ReportStatus }) {
  const [name, tone] = STATUS_ICON[status];
  return (
    <span class={`state ${tone}`}>
      <Icon name={name} />
      {STATUS_TEXT[status]}
    </span>
  );
}

export function TypeLabel({ type }: { type: ReportType }) {
  return <span class={`lab ${type}`}>{TYPE_TEXT[type]}</span>;
}

export function MediaIcons({ media }: { media: ReportItem["media"] }) {
  const kinds: [IconName, string, boolean][] = [
    ["screenshot", "Screenshot", media.screenshot !== null],
    ["voice", "Voice note", media.audio !== null],
    ["video", "Screen video", media.video !== null],
  ];
  const present = kinds.filter((kind) => kind[2]);
  if (present.length === 0) return null;
  return (
    <span class="med">
      {present.map(([name, label]) => (
        <span key={name} title={label}>
          <Icon name={name} />
          <span class="sr">{label}</span>
        </span>
      ))}
    </span>
  );
}

const DELIVERY: Record<Exclude<DeliveryState, "sent" | "inbox">, [IconName, string, string]> = {
  held: ["pause", "warn", "Needs approval"],
  failed: ["x", "bad", "Send failed"],
  sending: ["clock", "mut", "Sending"],
};

export function DeliveryStateText({ summary }: { summary: ReportItem["deliverySummary"] }) {
  if (summary.state === "inbox") return <span class="mut">Inbox only</span>;
  if (summary.state === "sent") {
    const text = `${summary.channelName ?? ""} ${summary.externalId ?? ""}`.trim() || "Sent";
    return (
      <>
        <Icon name="check" class="ok" />
        {summary.externalUrl === null ? (
          <span class="mono">{text}</span>
        ) : (
          <a class="mono" href={summary.externalUrl} target="_blank" rel="noreferrer">
            {text}
          </a>
        )}
      </>
    );
  }
  const [name, tone, text] = DELIVERY[summary.state];
  return (
    <>
      <Icon name={name} class={tone} />
      <span class={tone}>{text}</span>
    </>
  );
}

export function Switch(props: {
  on: boolean;
  label: string;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      class="sw"
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onToggle}
    />
  );
}

export function PageHead({
  title,
  text,
  children,
}: {
  title: ComponentChildren;
  text?: ComponentChildren;
  children?: ComponentChildren;
}) {
  return (
    <div class="head">
      <div>
        <h1>{title}</h1>
        {text !== undefined && <p>{text}</p>}
      </div>
      {children !== undefined && (
        <>
          <span class="sp" />
          <div class="line">{children}</div>
        </>
      )}
    </div>
  );
}

export function ErrorNote({ text }: { text: string | null }) {
  return text === null ? null : (
    <p class="err" role="alert">
      {text}
    </p>
  );
}

// Loads data, ignores old answers, and keeps the last data while it loads again.
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  });
  const turn = useRef(0);
  const reload = useCallback(async () => {
    turn.current += 1;
    const mine = turn.current;
    setState((now) => ({ ...now, loading: true }));
    try {
      const data = await load();
      if (turn.current === mine) setState({ data, error: null, loading: false });
    } catch (error) {
      if (turn.current === mine)
        setState((now) => ({ ...now, error: errorText(error), loading: false }));
    }
  }, deps);
  useEffect(() => {
    void reload();
    return () => {
      turn.current += 1;
    };
  }, [reload]);
  return { ...state, reload };
}

// Runs one action at a time and shows its error.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (caught) {
      setError(errorText(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

export function Loading({ error }: { error: string | null }) {
  return error === null ? <p class="mut">Loading.</p> : <ErrorNote text={error} />;
}

// A native modal dialog. "typed" asks the person to repeat a text before the action.
export function ConfirmDialog(props: {
  title: string;
  children: ComponentChildren;
  action: string;
  danger?: boolean;
  typed?: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useAction();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={props.onClose} aria-labelledby="confirm-title">
      <form
        class="stack"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await run(props.onConfirm)) props.onClose();
        }}
      >
        <h2 id="confirm-title">{props.title}</h2>
        <div class="small">{props.children}</div>
        {props.typed !== undefined && (
          <label class="small">
            Type <b class="mono">{props.typed}</b> to confirm
            <input
              class="in"
              value={typed}
              autoComplete="off"
              data-testid="confirm-typed"
              onInput={(event) => setTyped(event.currentTarget.value)}
            />
          </label>
        )}
        <ErrorNote text={error} />
        <div class="line end">
          <button type="button" class="btn" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button
            type="submit"
            class={`btn ${props.danger ? "danger" : "pri"}`}
            data-testid="confirm-action"
            disabled={busy || (props.typed !== undefined && typed !== props.typed)}
          >
            {props.action}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function NotFound() {
  return (
    <PageHead title="This page does not exist" text="The link is old, or the item was deleted.">
      <Link class="btn" href="/">
        Open Triage
      </Link>
    </PageHead>
  );
}
