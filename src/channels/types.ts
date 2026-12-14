// Shared plugin contract for Feedback Duck v5 integration channels.

import type { ChannelKind, ReportType } from "../api/shared";
import type { Env } from "../env";
import type { WaitUntil } from "../github/app-auth";

export type StoredReportMedia = {
  screenshotUrl?: string | undefined;
  audioUrl?: string | undefined;
  audioSeconds?: number | undefined;
  videoUrl?: string | undefined;
  videoSeconds?: number | undefined;
};

export type StoredReportRecord = {
  id: string;
  appId: string;
  type: ReportType;
  title: string;
  message: string;
  email: string | null;
  diagnostics: {
    platform: "ios" | "android" | "web" | "macos" | "windows" | "linux" | "cli";
    osVersion: string;
    appVersion: string;
    build: string;
    locale: string;
  };
  media: StoredReportMedia;
  createdAt: string;
};

export type ResolvedConnection = {
  id: string;
  kind: ChannelKind;
  name: string;
  config: Record<string, unknown>;
  secret: string | null;
  isEnvDefault: boolean;
};

export type ResolvedChannel = {
  id: string;
  appId: string;
  name: string;
  target: Record<string, unknown>;
};

export type DeliveryInput = {
  report: StoredReportRecord;
  connection: ResolvedConnection;
  channel: ResolvedChannel;
  env: Env;
  fetchImpl: typeof fetch;
  waitUntil?: WaitUntil | undefined;
};

export type DeliverySuccess = {
  ok: true;
  externalId?: string | undefined;
  externalUrl?: string | undefined;
  httpStatus?: number | undefined;
};

export type DeliveryFailure = {
  ok: false;
  error: string;
  httpStatus?: number | undefined;
  retryable: boolean;
  skipped?: boolean | undefined;
};

export type DeliveryResult = DeliverySuccess | DeliveryFailure;

export type TestConnectionInput = {
  connection: ResolvedConnection;
  target?: Record<string, unknown> | undefined;
  env: Env;
  fetchImpl: typeof fetch;
  waitUntil?: WaitUntil | undefined;
};

export type TestResult = {
  ok: boolean;
  detail: string;
  httpStatus?: number | undefined;
};

export interface ChannelAdapter {
  readonly kind: ChannelKind;
  deliver(input: DeliveryInput): Promise<DeliveryResult>;
  test(input: TestConnectionInput): Promise<TestResult>;
}
