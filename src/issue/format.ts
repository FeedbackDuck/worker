// Build the GitHub issue title, labels, and body from a validated report.
// installId never leaves this module: it is a rate-limit key only.

import type { FeedbackType, FeedbackV2 } from "../contract";
import { sanitizeMarkdown, sanitizeTitle } from "./sanitize";

export const TITLE_MAX = 120;
export const MESSAGE_TITLE_MAX = 80;
export const BODY_MAX = 65000;
export const MEDIA_EXPIRY_DAYS = 90;

const DAY_MS = 86400000;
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

export type IssueOptions = {
  isPrivate: boolean;
  screenshotUrl?: string | undefined;
  screenshotUnavailable?: boolean | undefined;
  audioUrl?: string | undefined;
  audioUnavailable?: boolean | undefined;
  audioSeconds?: number | undefined;
  videoUrl?: string | undefined;
  videoUnavailable?: boolean | undefined;
  videoSeconds?: number | undefined;
  now?: Date | undefined;
};

// Cut by code points, so no surrogate pair is split.
function cut(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) {
    return text;
  }
  return `${chars.slice(0, max - 1).join("")}${ELLIPSIS}`;
}

// Cut by UTF-16 units for the body budget, but never split a surrogate pair.
function sliceUtf16Safe(text: string, max: number): string {
  let end = Math.min(max, text.length);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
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

// Whole seconds, rounded up. 65.2 seconds becomes 1:06.
export function durationLabel(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

// UTC calendar date 90 days after now.
export function mediaExpiryDate(now: Date): string {
  return new Date(now.getTime() + MEDIA_EXPIRY_DAYS * DAY_MS).toISOString().slice(0, 10);
}

function titleFor(
  report: FeedbackV2,
  audioSeconds: number | undefined,
  videoSeconds: number | undefined,
): string {
  if (report.title !== undefined) {
    const fromTitle = cut(singleLine(sanitizeTitle(report.title)), TITLE_MAX);
    if (fromTitle.length > 0) {
      return fromTitle;
    }
  }

  if (report.message.length === 0) {
    // The voice note wins when a report carries both media parts.
    let label = "Voice note";
    if (audioSeconds !== undefined) {
      label = `Voice note (${durationLabel(audioSeconds)})`;
    } else if (videoSeconds !== undefined) {
      label = `Screen video (${durationLabel(videoSeconds)})`;
    }
    return cut(`${TYPE_NAME[report.type]}: ${label}`, TITLE_MAX);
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

function labelsFor(report: FeedbackV2): string[] {
  return [TYPE_LABEL[report.type], "from-app", `platform:${report.diagnostics.platform}`];
}

function tableFor(report: FeedbackV2): string {
  const { platform, osVersion, appVersion, build, locale } = report.diagnostics;
  return [
    "| Platform | OS | App | Build | Locale |",
    "| --- | --- | --- | --- | --- |",
    `| ${cell(platform)} | ${cell(osVersion)} | ${cell(appVersion)} | ${cell(build)} | ${cell(locale)} |`,
  ].join("\n");
}

function audioBlockFor(opts: IssueOptions): string {
  if (opts.audioUrl !== undefined && opts.audioSeconds !== undefined) {
    const label = durationLabel(opts.audioSeconds);
    const expires = mediaExpiryDate(opts.now ?? new Date());
    return `\u{1F399} [Voice note (${label})](${opts.audioUrl}) \u2014 expires ${expires}`;
  }
  if (opts.audioUnavailable === true) {
    return "_The app sent a voice note, but it could not be stored._";
  }
  return "";
}

function videoBlockFor(opts: IssueOptions): string {
  if (opts.videoUrl !== undefined && opts.videoSeconds !== undefined) {
    const label = durationLabel(opts.videoSeconds);
    const expires = mediaExpiryDate(opts.now ?? new Date());
    return `\u{1F3AC} [Screen video (${label})](${opts.videoUrl}) \u2014 expires ${expires}`;
  }
  if (opts.videoUnavailable === true) {
    return "_The app sent a screen video, but it could not be stored._";
  }
  return "";
}

function screenshotBlockFor(opts: IssueOptions): string {
  if (opts.screenshotUrl !== undefined) {
    return `**Screenshot**\n\n![Screenshot](${opts.screenshotUrl})`;
  }
  if (opts.screenshotUnavailable === true) {
    return "**Screenshot**\n\n_The app sent a screenshot, but it could not be stored._";
  }
  return "";
}

export function formatIssue(report: FeedbackV2, opts: IssueOptions): IssueDraft {
  // Live issue-body marker. Keep the v1 prefix so triage tools stay compatible.
  const header = `<!-- feedback-relay report:${report.reportId} v1 -->`;
  const dictated = report.dictated === true ? "\n<!-- feedback-duck dictated -->" : "";
  const prefix = `${header}${dictated}\n\n`;
  // A code span keeps the address inert. EMAIL_PATTERN allows no backticks.
  const contactLine =
    opts.isPrivate && report.email !== undefined ? `\nContact: \`${report.email}\`\n` : "";

  const audioBlock = audioBlockFor(opts);
  const videoBlock = videoBlockFor(opts);
  const screenshotBlock = screenshotBlockFor(opts);
  const mediaBlocks = [audioBlock, videoBlock, screenshotBlock]
    .filter((block) => block.length > 0)
    .join("\n\n");

  const tail = `${mediaBlocks.length > 0 ? `${mediaBlocks}\n\n` : ""}---\n\n${tableFor(report)}\n${contactLine}`;
  const budget = BODY_MAX - prefix.length - tail.length - 2;
  const message = sanitizeMarkdown(report.message);
  let bodyMessage = "";
  if (message.length > 0 && budget > 0) {
    bodyMessage =
      message.length <= budget
        ? message
        : `${sliceUtf16Safe(message, Math.max(0, budget - 1))}${ELLIPSIS}`;
  }

  const blocks = [bodyMessage, audioBlock, videoBlock, screenshotBlock].filter(
    (block) => block.length > 0,
  );
  const middle = blocks.join("\n\n");
  const body = `${prefix}${middle}${middle.length > 0 ? "\n\n" : ""}---\n\n${tableFor(report)}\n${contactLine}`;

  return {
    title: titleFor(report, opts.audioSeconds, opts.videoSeconds),
    body,
    labels: labelsFor(report),
  };
}
