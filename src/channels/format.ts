// Shared report formatting helpers built on top of the sanitized issue formatter.

import type { FeedbackV2 } from "../contract";
import { formatIssue, type IssueDraft } from "../issue/format";
import type { StoredReportRecord } from "./types";

const ALLOWED_PLATFORMS = new Set(["ios", "android", "web", "macos", "windows", "linux", "cli"]);

export function normalizePlatform(
  raw: string,
): "ios" | "android" | "web" | "macos" | "windows" | "linux" | "cli" {
  return ALLOWED_PLATFORMS.has(raw)
    ? (raw as "ios" | "android" | "web" | "macos" | "windows" | "linux" | "cli")
    : "web";
}

function toFeedbackV2(report: StoredReportRecord): FeedbackV2 {
  const base: FeedbackV2 = {
    v: 2,
    appId: report.appId,
    reportId: report.id,
    installId: "0000000000000000",
    type: report.type,
    title: report.title,
    message: report.message,
    diagnostics: {
      platform: report.diagnostics.platform,
      osVersion: report.diagnostics.osVersion,
      appVersion: report.diagnostics.appVersion,
      build: report.diagnostics.build,
      locale: report.diagnostics.locale,
    },
  };
  if (report.email !== null && report.email.length > 0) {
    base.email = report.email;
  }
  return base;
}

export function deriveStoredTitle(
  report: FeedbackV2,
  audioSeconds?: number,
  videoSeconds?: number,
): string {
  return formatIssue(report, {
    isPrivate: true,
    audioSeconds,
    videoSeconds,
  }).title;
}

export function formatReportMarkdown(
  report: StoredReportRecord,
  options: { isPrivate: boolean; now?: Date },
): IssueDraft {
  const now = options.now ?? new Date(report.createdAt);
  return formatIssue(toFeedbackV2(report), {
    isPrivate: options.isPrivate,
    screenshotUrl: options.isPrivate ? report.media.screenshotUrl : undefined,
    audioUrl: options.isPrivate ? report.media.audioUrl : undefined,
    audioSeconds: options.isPrivate ? report.media.audioSeconds : undefined,
    videoUrl: options.isPrivate ? report.media.videoUrl : undefined,
    videoSeconds: options.isPrivate ? report.media.videoSeconds : undefined,
    now: Number.isNaN(now.getTime()) ? new Date() : now,
  });
}
