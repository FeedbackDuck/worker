import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, maskSecret, VaultError } from "../../src/crypto/vault";
import { TEST_MASTER_KEY_B64 } from "../helpers/d1";

describe("AES-256-GCM secret vault", () => {
  it("encrypts and decrypts secrets with random IVs", async () => {
    const plain = "lin_api_9876543210abcdef";
    const c1 = await encryptSecret(plain, TEST_MASTER_KEY_B64);
    const c2 = await encryptSecret(plain, TEST_MASTER_KEY_B64);

    expect(c1.startsWith("v1:")).toBe(true);
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain(plain);
    expect(await decryptSecret(c1, TEST_MASTER_KEY_B64)).toBe(plain);
    expect(await decryptSecret(c2, TEST_MASTER_KEY_B64)).toBe(plain);
  });

  it("rejects wrong master key and tampered ciphertext", async () => {
    const encrypted = await encryptSecret("secret-token-value", TEST_MASTER_KEY_B64);
    const wrongKey = btoa("fedcba9876543210fedcba9876543210");

    await expect(decryptSecret(encrypted, wrongKey)).rejects.toThrow(VaultError);

    const parts = encrypted.split(":");
    const tampered = `${parts[0]}:${parts[1]}:AAAA${parts[2]?.slice(4)}`;
    await expect(decryptSecret(tampered, TEST_MASTER_KEY_B64)).rejects.toThrow(VaultError);
  });

  it("fails closed when ENCRYPTION_KEY is missing or wrong length", async () => {
    await expect(encryptSecret("abc", undefined)).rejects.toMatchObject({ code: "missing_key" });
    await expect(encryptSecret("abc", btoa("too-short"))).rejects.toMatchObject({
      code: "invalid_key",
    });
  });

  it("masks secrets without leaking full tokens", () => {
    expect(maskSecret("lin_api_12345678907f2a")).toBe("lin_••••7f2a");
    expect(maskSecret("ATATT3xFfGF09c1b")).toBe("••••9c1b");
    expect(maskSecret("short")).toBe("••••");
    expect(maskSecret("")).toBe("");
  });
});
