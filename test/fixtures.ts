import type { FeedbackV2 } from "../src/contract";

export const validReportId = "3f1a9c2e-7b4d-4e6a-9c1b-2d8f0a5b7c11";
export const validInstallId = "AbCdEfGh0123456789_-";

export const validBody: FeedbackV2 = {
  v: 2,
  appId: "my-app-ios",
  reportId: validReportId,
  installId: validInstallId,
  type: "bug",
  title: "Crash on open",
  message: "The app closes when I tap the first row.",
  email: "user@example.com",
  diagnostics: {
    platform: "ios",
    osVersion: "18.1",
    appVersion: "1.2.3",
    build: "45",
    locale: "en-US",
  },
};

// A mutable copy for tests. Every field is unknown so tests can pass bad types.
export type DraftBody = {
  v?: unknown;
  appId?: unknown;
  reportId?: unknown;
  installId?: unknown;
  type?: unknown;
  title?: unknown;
  message?: unknown;
  email?: unknown;
  dictated?: unknown;
  media?: Record<string, unknown>;
  diagnostics?: {
    platform?: unknown;
    osVersion?: unknown;
    appVersion?: unknown;
    build?: unknown;
    locale?: unknown;
  };
};

export function base(): DraftBody {
  return structuredClone(validBody) as unknown as DraftBody;
}

export function withField(key: keyof DraftBody, value: unknown): DraftBody {
  return { ...base(), [key]: value };
}

export function omit(key: keyof DraftBody): DraftBody {
  const body = base();
  delete body[key];
  return body;
}

export function withDiagnostics(patch: NonNullable<DraftBody["diagnostics"]>): DraftBody {
  const body = base();
  body.diagnostics = { ...body.diagnostics, ...patch };
  return body;
}
