// Deterministic Atlassian Document Format (ADF) v1 builder for Jira Cloud REST API v3.

import { durationLabel, mediaExpiryDate } from "../issue/format";
import type { StoredReportRecord } from "./types";

type AdfMark = { type: "strong" | "code" } | { type: "link"; attrs: { href: string } };

type AdfTextNode = {
  type: "text";
  text: string;
  marks?: AdfMark[];
};

type AdfNode =
  | { type: "paragraph"; content: AdfTextNode[] }
  | { type: "rule" }
  | {
      type: "table";
      attrs: { isNumberColumnEnabled: false; layout: "default" };
      content: {
        type: "tableRow";
        content: {
          type: "tableHeader" | "tableCell";
          content: [{ type: "paragraph"; content: AdfTextNode[] }];
        }[];
      }[];
    };

export type AdfDocument = {
  type: "doc";
  version: 1;
  content: AdfNode[];
};

function textNode(text: string, marks?: AdfMark[]): AdfTextNode {
  return marks === undefined || marks.length === 0
    ? { type: "text", text }
    : { type: "text", text, marks };
}

function paragraph(nodes: AdfTextNode[]): AdfNode {
  return { type: "paragraph", content: nodes };
}

function cell(type: "tableHeader" | "tableCell", text: string) {
  return {
    type,
    content: [
      {
        type: "paragraph" as const,
        content: [textNode(text.length > 0 ? text : "-")],
      },
    ] as [{ type: "paragraph"; content: AdfTextNode[] }],
  };
}

export function buildJiraAdf(report: StoredReportRecord, now?: Date): AdfDocument {
  const content: AdfNode[] = [];
  const created = now ?? new Date(report.createdAt);
  const expires = mediaExpiryDate(Number.isNaN(created.getTime()) ? new Date() : created);

  // Split user message into clean plain-text paragraphs (no raw HTML or ADF injection).
  const rawParagraphs = report.message
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (rawParagraphs.length === 0) {
    content.push(paragraph([textNode("Feedback report submitted without text message.")]));
  } else {
    for (const para of rawParagraphs) {
      content.push(paragraph([textNode(para.slice(0, 10_000))]));
    }
  }

  // Media attachment links
  if (report.media.screenshotUrl !== undefined) {
    content.push(
      paragraph([
        textNode("Screenshot: ", [{ type: "strong" }]),
        textNode(`View image (expires ${expires})`, [
          { type: "link", attrs: { href: report.media.screenshotUrl } },
        ]),
      ]),
    );
  }
  if (report.media.audioUrl !== undefined) {
    const dur =
      report.media.audioSeconds !== undefined
        ? ` (${durationLabel(report.media.audioSeconds)})`
        : "";
    content.push(
      paragraph([
        textNode("Voice note: ", [{ type: "strong" }]),
        textNode(`Play audio${dur} — expires ${expires}`, [
          { type: "link", attrs: { href: report.media.audioUrl } },
        ]),
      ]),
    );
  }
  if (report.media.videoUrl !== undefined) {
    const dur =
      report.media.videoSeconds !== undefined
        ? ` (${durationLabel(report.media.videoSeconds)})`
        : "";
    content.push(
      paragraph([
        textNode("Screen video: ", [{ type: "strong" }]),
        textNode(`Watch video${dur} — expires ${expires}`, [
          { type: "link", attrs: { href: report.media.videoUrl } },
        ]),
      ]),
    );
  }

  content.push({ type: "rule" });

  // Diagnostics table
  content.push({
    type: "table",
    attrs: { isNumberColumnEnabled: false, layout: "default" },
    content: [
      {
        type: "tableRow",
        content: [
          cell("tableHeader", "Platform"),
          cell("tableHeader", "OS"),
          cell("tableHeader", "App"),
          cell("tableHeader", "Build"),
          cell("tableHeader", "Locale"),
        ],
      },
      {
        type: "tableRow",
        content: [
          cell("tableCell", report.diagnostics.platform),
          cell("tableCell", report.diagnostics.osVersion),
          cell("tableCell", report.diagnostics.appVersion),
          cell("tableCell", report.diagnostics.build),
          cell("tableCell", report.diagnostics.locale),
        ],
      },
    ],
  });

  if (report.email !== null && report.email.length > 0) {
    content.push(
      paragraph([
        textNode("Contact: ", [{ type: "strong" }]),
        textNode(report.email, [{ type: "code" }]),
      ]),
    );
  }

  content.push(paragraph([textNode(`Feedback Duck report: ${report.id}`, [{ type: "code" }])]));

  return {
    type: "doc",
    version: 1,
    content,
  };
}
