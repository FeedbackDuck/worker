import { cn } from "@/lib/utils";

export function DuckMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={cn("size-7 shrink-0", className)} aria-hidden="true">
      <rect x="328" y="112" width="148" height="66" rx="33" className="fill-[var(--fd-bug)]" />
      <path
        className="fill-[var(--fd-acc)]"
        d="M276 54A84 84 0 0 1 360 138V296A92 92 0 0 1 268 388H184L104 440Q92 447 95 434L114 385A90 90 0 0 1 56 300A90 90 0 0 1 146 210H192V138A84 84 0 0 1 276 54Z"
      />
      <circle cx="292" cy="126" r="26" className="fill-[var(--fd-ink)]" />
      <path
        d="M134 268Q186 334 274 294"
        className="stroke-[var(--fd-ink)]"
        strokeWidth="30"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
