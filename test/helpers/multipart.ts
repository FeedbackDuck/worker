// Build multipart/form-data request bodies for Vitest.

export type PartInput = {
  name: string;
  value: string | Uint8Array;
  filename?: string;
  contentType?: string;
};

const BOUNDARY = "----feedbackducktestboundary";

function concat(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function buildMultipart(parts: PartInput[]): {
  body: Uint8Array;
  contentType: string;
} {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const push = (text: string): void => {
    chunks.push(encoder.encode(text));
  };

  for (const part of parts) {
    push(`--${BOUNDARY}\r\n`);
    const filename = part.filename === undefined ? "" : `; filename="${part.filename}"`;
    push(`Content-Disposition: form-data; name="${part.name}"${filename}\r\n`);
    if (part.contentType !== undefined) {
      push(`Content-Type: ${part.contentType}\r\n`);
    }
    push("\r\n");
    chunks.push(typeof part.value === "string" ? encoder.encode(part.value) : part.value);
    push("\r\n");
  }
  push(`--${BOUNDARY}--\r\n`);

  return {
    body: concat(chunks),
    contentType: `multipart/form-data; boundary=${BOUNDARY}`,
  };
}

export function reportPart(report: unknown): PartInput {
  return { name: "report", value: JSON.stringify(report), contentType: "application/json" };
}

export function screenshotPart(bytes: Uint8Array, contentType = "image/jpeg"): PartInput {
  return { name: "screenshot", value: bytes, filename: "shot.jpg", contentType };
}

export function audioPart(bytes: Uint8Array, contentType = "audio/mp4"): PartInput {
  return { name: "audio", value: bytes, filename: "note.m4a", contentType };
}

export function videoPart(bytes: Uint8Array, contentType = "video/mp4"): PartInput {
  return { name: "video", value: bytes, filename: "clip.mp4", contentType };
}
