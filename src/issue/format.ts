// Build the GitHub issue title, labels, and body from a validated report.
// installId never leaves this module: it is a rate-limit key only.

import type { FeedbackType, FeedbackV1 } from "../contract";
import { sanitizeMarkdown, sanitizeTitle } from "./sanitize";

export const TITLE_MAX = 120;
export const MESSAGE_TITLE_MAX = 80;
export const BODY_MAX = 65000;

const ELLIPSIS = "\u2026";

const TYPE_LABEL: Record<FeedbackType, string> = {
  bug: "bug",
  idea: "enhancement",
  other: "feedback",
};

const TYPE_NAME: Record<FeedbackType, string> = {
  bug: "Bug",
  idea: "Idea",
  other: "Other",
};

export type IssueDraft = {
  title: string;
  body: string;
  labels: string[];
};

// Cut by code points, so no surrogate pair is split.
function cut(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) {
    return text;
  }
  return `${chars.slice(0, max - 1).join("")}${ELLIPSIS}`;
}

function singleLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

function firstNonEmptyLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return text.trim();
}

function titleFor(report: FeedbackV1): string {
  if (report.title !== undefined) {
    const fromTitle = cut(singleLine(sanitizeTitle(report.title)), TITLE_MAX);
    if (fromTitle.length > 0) {
      return fromTitle;
    }
  }

  const summary = cut(
    singleLine(sanitizeTitle(firstNonEmptyLine(report.message))),
    MESSAGE_TITLE_MAX,
  );
  return cut(`${TYPE_NAME[report.type]}: ${summary}`, TITLE_MAX);
}

// A table cell is one line. Pipes break the table, so escape them.
function cell(text: string): string {
  return sanitizeMarkdown(text)
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\|/g, "\\|");
}

function labelsFor(report: FeedbackV1): string[] {
  return [TYPE_LABEL[report.type], "from-app", `platform:${report.diagnostics.platform}`];
}

function tableFor(report: FeedbackV1): string {
  const { platform, osVersion, appVersion, build, locale } = report.diagnostics;
  return [
    "| Platform | OS | App | Build | Locale |",
    "| --- | --- | --- | --- | --- |",
    `| ${cell(platform)} | ${cell(osVersion)} | ${cell(appVersion)} | ${cell(build)} | ${cell(locale)} |`,
  ].join("\n");
}

export function formatIssue(
  report: FeedbackV1,
  opts: {
    isPrivate: boolean;
    screenshotUrl?: string | undefined;
    screenshotUnavailable?: boolean | undefined;
  },
): IssueDraft {
  // Live v1 issue-body marker. Keep the legacy prefix so existing triage tools stay compatible.
  const header = `<!-- feedback-relay report:${report.reportId} v1 -->`;
  // A code span keeps the address inert. EMAIL_PATTERN allows no backticks.
  const contactLine =
    opts.isPrivate && report.email !== undefined ? `\nContact: \`${report.email}\`\n` : "";
  let screenshotBlock = "";
  if (opts.screenshotUrl !== undefined) {
    screenshotBlock = `\n\n**Screenshot**\n\n![Screenshot](${opts.screenshotUrl})`;
  } else if (opts.screenshotUnavailable === true) {
    screenshotBlock =
      "\n\n**Screenshot**\n\n_The app sent a screenshot, but it could not be stored._";
  }
  const suffix = `${screenshotBlock}\n\n---\n\n${tableFor(report)}\n${contactLine}`;
  const prefix = `${header}\n\n`;
  const message = sanitizeMarkdown(report.message);

  const budget = BODY_MAX - prefix.length - suffix.length;
  const bodyMessage =
    message.length <= budget ? message : `${message.slice(0, Math.max(0, budget - 1))}${ELLIPSIS}`;

  return {
    title: titleFor(report),
    body: `${prefix}${bodyMessage}${suffix}`,
    labels: labelsFor(report),
  };
}
