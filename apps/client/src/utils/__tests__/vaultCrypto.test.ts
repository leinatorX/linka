import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeUnlockProof,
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

  it("解锁证明应符合服务端约定：PBKDF2 派生主密钥后对固定文本做 HMAC-SHA256", async () => {
    const masterPassword = "unlock-proof-spec-password";
    const saltHex = "00112233445566778899aabbccddeeff";

    const proof = await computeUnlockProof(masterPassword, saltHex);

    // 期望值用 Node 内置 crypto 按约定独立计算，不经过被测的 WebCrypto 代码路径。
    // 约定：主密钥 = PBKDF2-SHA256(密码, hex 解码后的盐, 10 万轮, 32 字节)；
    //       证明   = HMAC-SHA256(主密钥原始字节, "LINKA_VAULT_UNLOCK_PROOF") 的十六进制。
    const masterKeyRaw = crypto.pbkdf2Sync(masterPassword, Buffer.from(saltHex, "hex"), 100_000, 32, "sha256");
    const expected = crypto.createHmac("sha256", masterKeyRaw).update("LINKA_VAULT_UNLOCK_PROOF").digest("hex");

    expect(proof).toBe(expected);
    // 服务端只保存证明的 SHA-256 摘要，这里是两侧对接的唯一约定。
    expect(crypto.createHash("sha256").update(proof, "utf8").digest("hex")).toHaveLength(64);

    // 同一密码与盐必须稳定可复现，不同密码必须得到不同证明。
    expect(await computeUnlockProof(masterPassword, saltHex)).toBe(proof);
    expect(await computeUnlockProof("wrong-password", saltHex)).not.toBe(proof);
    expect(await computeUnlockProof(masterPassword, "ff".repeat(16))).not.toBe(proof);
  });
});
