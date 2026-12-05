// Neutralize untrusted feedback text before it becomes a GitHub issue.
// Pure functions, no runtime dependencies. Line breaks stay intact.

const ZWJ = "\u200d";

// Escape HTML metacharacters. Ampersands go first, so entity-encoded tags
// such as `&lt;img&gt;` stay inert text too.
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Mentions and issue refs. Shared by the body and the plain-text title.
export function neutralizeRefs(text: string): string {
  return (
    text
      // Mentions: insert a zero-width joiner after `@`.
      .replace(/@(?=[A-Za-z0-9_-])/g, `@${ZWJ}`)
      // Issue refs: `#123` and `owner/repo#123`.
      .replace(/#(?=[0-9])/g, `#${ZWJ}`)
      // Jira-style refs: `GH-123`.
      .replace(/GH-(?=[0-9])/gi, (match) => `${match}${ZWJ}`)
  );
}

// Link-like tokens go into a code span. GitHub ignores zero-width characters
// and defanged URLs (`hxxps[:]//github[.]com/o/r/issues/1` still backlinks),
// but it never links, mentions, or cross-references inside a code span.
// Plain substring checks per whitespace token: linear time, no regex backtracking.
const LINK_MARKERS = [
  "://",
  "www.",
  "github.com",
  "/issues/",
  "/pull/",
  "/discussions/",
  "/commit/",
];

function isLinkish(token: string): boolean {
  const lower = token.toLowerCase();
  return LINK_MARKERS.some((marker) => lower.includes(marker));
}

function codeSpan(token: string): string {
  // A backtick would close the span early, so swap it for a quote.
  return `\`${token.replace(/`/g, "'")}\``;
}

// Plain prose: escape HTML, disable images and inline links, neutralize refs.
function sanitizeProse(text: string): string {
  const out = escapeHtml(text).replace(/!\[/g, "!\\[").replace(/\]\(/g, "]\\(");
  return neutralizeRefs(out);
}

export function sanitizeMarkdown(text: string): string {
  // Split keeps the whitespace runs, so line breaks and spacing survive.
  return text
    .split(/(\s+)/)
    .map((part) => {
      if (part.length === 0 || /^\s+$/.test(part)) {
        return part;
      }
      return isLinkish(part) ? codeSpan(part) : sanitizeProse(part);
    })
    .join("");
}

// Issue titles are plain text on GitHub: no HTML escaping, no markdown.
// Mentions and refs still resolve in titles, so neutralize those only.
export function sanitizeTitle(text: string): string {
  return neutralizeRefs(text);
}
