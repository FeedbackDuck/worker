// AES-256-GCM secret vault backed by WebCrypto.
// Format: "v1:<iv_base64>:<ciphertext_base64>".

const VAULT_VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class VaultError extends Error {
  readonly code: "missing_key" | "invalid_key" | "invalid_ciphertext" | "decrypt_failed";

  constructor(
    code: "missing_key" | "invalid_key" | "invalid_ciphertext" | "decrypt_failed",
    message: string,
  ) {
    super(message);
    this.name = "VaultError";
    this.code = code;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function base64ToBytes(encoded: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw new VaultError("invalid_ciphertext", "Invalid base64 encoding.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importMasterKey(masterKeyB64: string | undefined): Promise<CryptoKey> {
  if (typeof masterKeyB64 !== "string" || masterKeyB64.trim().length === 0) {
    throw new VaultError("missing_key", "ENCRYPTION_KEY is not configured.");
  }
  let raw: Uint8Array;
  try {
    raw = base64ToBytes(masterKeyB64.trim());
  } catch {
    throw new VaultError("invalid_key", "ENCRYPTION_KEY must be valid base64.");
  }
  if (raw.byteLength !== KEY_BYTES) {
    throw new VaultError("invalid_key", "ENCRYPTION_KEY must decode to exactly 32 bytes.");
  }
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(
  plaintext: string,
  masterKeyB64: string | undefined,
): Promise<string> {
  const key = await importMasterKey(masterKeyB64);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  );
  return `${VAULT_VERSION}:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(encrypted))}`;
}

export async function decryptSecret(
  encoded: string,
  masterKeyB64: string | undefined,
): Promise<string> {
  const key = await importMasterKey(masterKeyB64);
  const parts = encoded.split(":");
  if (parts.length !== 3 || parts[0] !== VAULT_VERSION) {
    throw new VaultError("invalid_ciphertext", "Unsupported ciphertext format.");
  }
  const iv = base64ToBytes(parts[1] ?? "");
  const ciphertext = base64ToBytes(parts[2] ?? "");
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength === 0) {
    throw new VaultError("invalid_ciphertext", "Malformed ciphertext payload.");
  }
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return decoder.decode(plain);
  } catch {
    throw new VaultError("decrypt_failed", "Failed to decrypt secret.");
  }
}

// Masked preview safe to return to the Dashboard UI. Never exposes full tokens.
export function maskSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (trimmed.length <= 8) {
    return "••••";
  }
  const tail = trimmed.slice(-4);
  const prefixMatch = /^([a-zA-Z0-9]{2,8}_)/.exec(trimmed);
  if (prefixMatch?.[1] !== undefined && trimmed.length >= prefixMatch[1].length + 8) {
    return `${prefixMatch[1]}••••${tail}`;
  }
  return `••••${tail}`;
}
