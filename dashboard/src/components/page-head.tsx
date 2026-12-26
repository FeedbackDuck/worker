import type { ReactNode } from "react";

export function PageHead({
  title,
  text,
  children,
}: {
  title: ReactNode;
  text?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {text !== undefined && <p className="mt-1 text-sm text-muted-foreground">{text}</p>}
      </div>
      {children !== undefined && (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      )}
    </div>
  );
}

export function ErrorNote({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <p
      role="alert"
      className="mb-3 rounded-md border border-[var(--fd-bad)]/40 bg-[var(--fd-bad)]/10 px-3 py-2 text-sm text-[var(--fd-bad)]"
    >
      {text}
    </p>
  );
}

export function EmptyState({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div
      className="px-4 py-10 text-center text-sm text-muted-foreground"
      data-testid={testId ?? "empty-state"}
    >
      {children}
    </div>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-2 text-base font-semibold tracking-tight">{children}</h2>;
}
