// Write-once presigned PUT URLs for direct R2 uploads.
// The media bytes never pass through the Worker, so a full report costs
// no body read time. The client sends the exact headers in the response.

import { AwsClient } from "aws4fetch";
import type { MediaKind } from "../contract";
import { mediaKey, specFor } from "../media/limits";

// A Cloudflare account ID is 32 lowercase hex. A typo must give 503, not a wrong host.
const ACCOUNT_ID_PATTERN = /^[0-9a-f]{32}$/;

export const UPLOAD_URL_TTL_SECONDS = 900;

export type PresignConfig = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export type PresignedUpload = {
  kind: MediaKind;
  id: string;
  key: string;
  url: string;
  method: "PUT";
  // Exactly the headers that the client must send. The host header is implicit.
  headers: Record<string, string>;
  expiresAt: string;
};

export type PresignInput = {
  kind: MediaKind;
  id: string;
  appId: string;
  reportId: string;
  size: number;
};

// The S3 endpoint, not the custom media domain. R2 signs the host header.
function objectUrl(config: PresignConfig, key: string): string {
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  return `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}/${encoded}?X-Amz-Expires=${UPLOAD_URL_TTL_SECONDS}`;
}

// `if-none-match: *` makes the PUT write-once: a second upload returns 412.
// The two meta headers bind the object to one app and one report, so the
// report route can reject a swapped or reused ID.
function signedHeaders(input: PresignInput): Record<string, string> {
  return {
    "content-type": specFor(input.kind).contentType,
    "content-length": String(input.size),
    "if-none-match": "*",
    "x-amz-meta-app-id": input.appId,
    "x-amz-meta-report-id": input.reportId,
  };
}

export async function presignUpload(
  config: PresignConfig,
  input: PresignInput,
  now: number = Date.now(),
): Promise<PresignedUpload> {
  const client = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });

  const key = mediaKey(input.kind, input.id);
  const headers = signedHeaders(input);
  const signed = await client.sign(
    new Request(objectUrl(config, key), { method: "PUT", headers }),
    { aws: { signQuery: true, allHeaders: true } },
  );

  return {
    kind: input.kind,
    id: input.id,
    key,
    url: signed.url.toString(),
    method: "PUT",
    headers,
    expiresAt: new Date(now + UPLOAD_URL_TTL_SECONDS * 1000).toISOString(),
  };
}

// Null when any of the four values is missing. There is no fallback path.
export function presignConfig(
  values: {
    R2_ACCOUNT_ID?: string | undefined;
    R2_BUCKET_NAME?: string | undefined;
    R2_ACCESS_KEY_ID?: string | undefined;
    R2_SECRET_ACCESS_KEY?: string | undefined;
  } | null,
): PresignConfig | null {
  if (values === null) {
    return null;
  }
  const accountId = values.R2_ACCOUNT_ID;
  const bucket = values.R2_BUCKET_NAME;
  const accessKeyId = values.R2_ACCESS_KEY_ID;
  const secretAccessKey = values.R2_SECRET_ACCESS_KEY;
  if (
    typeof accountId !== "string" ||
    !ACCOUNT_ID_PATTERN.test(accountId) ||
    typeof bucket !== "string" ||
    bucket.length === 0 ||
    typeof accessKeyId !== "string" ||
    accessKeyId.length === 0 ||
    typeof secretAccessKey !== "string" ||
    secretAccessKey.length === 0
  ) {
    return null;
  }
  return { accountId, bucket, accessKeyId, secretAccessKey };
}
