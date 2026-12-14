// HMAC-SHA256 signed Generic Webhook adapter with strict SSRF protection.

import { assertSafeHttpsUrl, fetchSafeOutbound, SsrfError } from "./ssrf";
import type {
  ChannelAdapter,
  DeliveryInput,
  DeliveryResult,
  TestConnectionInput,
  TestResult,
} from "./types";

const encoder = new TextEncoder();

export async function signWebhookPayload(
  secret: string,
  timestampSec: string,
  rawBody: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestampSec}.${rawBody}`));
  const bytes = new Uint8Array(sig);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return `sha256=${hex}`;
}

function resolveWebhookUrl(
  target: Record<string, unknown> | undefined,
  config: Record<string, unknown>,
): string | null {
  const fromTarget = typeof target?.url === "string" ? target.url.trim() : "";
  if (fromTarget.length > 0) return fromTarget;
  const fromConfig = typeof config.url === "string" ? config.url.trim() : "";
  return fromConfig.length > 0 ? fromConfig : null;
}

export const webhookAdapter: ChannelAdapter = {
  kind: "webhook",

  async deliver(input: DeliveryInput): Promise<DeliveryResult> {
    const rawUrl = resolveWebhookUrl(input.channel.target, input.connection.config);
    if (rawUrl === null) {
      return { ok: false, error: "webhook_url_missing", retryable: false };
    }
    try {
      assertSafeHttpsUrl(rawUrl);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof SsrfError ? error.message : "invalid_webhook_url",
        retryable: false,
      };
    }

    const timestampSec = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({
      v: 1,
      event: "feedback.created",
      timestamp: timestampSec,
      report: input.report,
    });

    const headers: Record<string, string> = {
      "content-type": "application/json",
      "user-agent": "FeedbackDuck-Webhook/5.0",
      "x-feedback-duck-event": "feedback.created",
      "x-feedback-duck-timestamp": timestampSec,
    };

    const secret = input.connection.secret?.trim() ?? "";
    if (secret.length > 0) {
      headers["x-feedback-duck-signature-256"] = await signWebhookPayload(
        secret,
        timestampSec,
        rawBody,
      );
    }

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, rawUrl, {
        method: "POST",
        headers,
        body: rawBody,
      });

      if (!response.ok) {
        return {
          ok: false,
          error: `webhook_http_${response.status}`,
          httpStatus: response.status,
          retryable: response.status === 429 || response.status >= 500,
        };
      }

      return {
        ok: true,
        externalId: `http-${response.status}`,
        httpStatus: response.status,
      };
    } catch (error) {
      if (error instanceof SsrfError) {
        return { ok: false, error: error.message, retryable: false };
      }
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 300) : "webhook_network_error",
        retryable: true,
      };
    }
  },

  async test(input: TestConnectionInput): Promise<TestResult> {
    const rawUrl = resolveWebhookUrl(input.target, input.connection.config);
    if (rawUrl === null) {
      return { ok: false, detail: "Webhook URL is required." };
    }
    try {
      assertSafeHttpsUrl(rawUrl);
    } catch (error) {
      return {
        ok: false,
        detail:
          error instanceof SsrfError ? `Blocked URL: ${error.message}` : "Invalid webhook URL.",
      };
    }

    const timestampSec = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({
      v: 1,
      event: "feedback.test",
      timestamp: timestampSec,
    });
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "user-agent": "FeedbackDuck-Webhook/5.0",
      "x-feedback-duck-event": "feedback.test",
      "x-feedback-duck-timestamp": timestampSec,
    };
    const secret = input.connection.secret?.trim() ?? "";
    if (secret.length > 0) {
      headers["x-feedback-duck-signature-256"] = await signWebhookPayload(
        secret,
        timestampSec,
        rawBody,
      );
    }

    try {
      const response = await fetchSafeOutbound(input.fetchImpl, rawUrl, {
        method: "POST",
        headers,
        body: rawBody,
      });
      return {
        ok: response.ok,
        detail: response.ok
          ? `Webhook accepted test event (HTTP ${response.status}).`
          : `Webhook returned HTTP ${response.status}.`,
        httpStatus: response.status,
      };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message.slice(0, 250) : "Webhook test failed.",
      };
    }
  },
};
