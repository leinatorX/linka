import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createVaultVerifier,
  decryptPayload,
  deriveLegacyRawKey,
  deriveVaultKey,
  importAesKey,
  unwrapDataKey,
  verifyLegacyVaultKey,
  verifyVaultKey,
  wrapDataKey
} from "../vaultCrypto";

/** 模拟 0.3.5 旧版服务端：直接使用十六进制 salt 字符串（UTF-8 编码）执行 PBKDF2，并生成 HMAC 校验值与密文 */
function encryptLikeLegacyServer035(masterPassword: string, saltHex: string, payload: Record<string, unknown>) {
  const legacyKey = crypto.pbkdf2Sync(masterPassword, saltHex, 100_000, 32, "sha256");
  const verifier = crypto.createHmac("sha256", legacyKey).update("LINKA_VAULT_MASTER_KEY_VERIFIER").digest("hex");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", legacyKey, iv);
  let encryptedPayload = cipher.update(JSON.stringify(payload), "utf8", "base64");
  encryptedPayload += cipher.final("base64");
  const authTag = cipher.getAuthTag().toString("base64");
  return {
    verifier,
    cipher: {
      encryptedPayload,
      iv: iv.toString("base64"),
      authTag
    }
  };
}

describe("vaultCrypto 历史兼容与迁移加解密", () => {
  it("应正确校验并解密 0.3.5 旧版服务端加密的历史凭据，并在迁移包装后继续解密", async () => {
    const masterPassword = "legacy-strong-password-123";
    const saltHex = crypto.randomBytes(16).toString("hex");
    const secretPayload = { apiKey: "sk-legacy-123456", notes: "从 0.3.5 升级保留" };
    const legacyRecord = encryptLikeLegacyServer035(masterPassword, saltHex, secretPayload);

    // 1. 历史密码验证（错误密码拦截、正确密码放行）
    const wrongRaw = await deriveLegacyRawKey("wrong-password", saltHex);
    expect(await verifyLegacyVaultKey(wrongRaw, legacyRecord.verifier)).toBe(false);

    const legacyRaw = await deriveLegacyRawKey(masterPassword, saltHex);
    expect(await verifyLegacyVaultKey(legacyRaw, legacyRecord.verifier)).toBe(true);

    // 2. 当前首次迁移解锁会话直接导入 legacyRaw 解密旧条目
    const sessionKey = await importAesKey(legacyRaw);
    expect(await decryptPayload(legacyRecord.cipher, sessionKey)).toEqual(secretPayload);

    // 3. 迁移后使用新版 masterKey 包装 legacyRaw，下次解锁解包后依然能解密旧条目
    const masterKey = await deriveVaultKey(masterPassword, saltHex);
    const newVerifier = await createVaultVerifier(masterKey);
    const wrapped = await wrapDataKey(legacyRaw, masterKey);
    expect(await verifyVaultKey(masterKey, newVerifier)).toBe(true);

    const unwrappedKey = await unwrapDataKey(wrapped, masterKey);
    expect(await decryptPayload(legacyRecord.cipher, unwrappedKey)).toEqual(secretPayload);
  });
});
