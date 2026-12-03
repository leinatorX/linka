import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "node:crypto";
import {
  getVaultStatus,
  hasVaultSession,
  InvalidVaultProofError,
  setupVault,
  unlockVault,
  VaultProofRegistrationRequiredError
} from "../services/vault.js";
import {
  deriveVaultKey,
  createVaultVerifier,
  verifyVaultKey,
  generateSalt,
  encryptPayload,
  decryptPayload
} from "../utils/vaultCrypto.js";
import { db } from "../db.js";

vi.mock("../db.js", () => {
  const mDb = {
    prepare: vi.fn(() => ({
      get: vi.fn(),
      run: vi.fn(),
      all: vi.fn()
    })),
    transaction: vi.fn((cb) => cb)
  };
  return { db: mDb };
});

describe("vault crypto & service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("vaultCrypto (AES-GCM, derivation)", () => {
    it("should derive vault key correctly", () => {
      const password = "my_master_password";
      const salt = generateSalt();
      const key1 = deriveVaultKey(password, salt);
      const key2 = deriveVaultKey(password, salt);

      expect(key1).toBeInstanceOf(Buffer);
      expect(key1.length).toBe(32);
      expect(key1.toString("hex")).toBe(key2.toString("hex")); // deterministic
    });

    it("should verify vault key via verifier", () => {
      const password = "my_master_password";
      const salt = generateSalt();
      const key = deriveVaultKey(password, salt);
      const verifier = createVaultVerifier(key);

      const isValid = verifyVaultKey(key, verifier);
      expect(isValid).toBe(true);

      // Try wrong key
      const wrongKey = deriveVaultKey("wrong_password", salt);
      const isInvalid = verifyVaultKey(wrongKey, verifier);
      expect(isInvalid).toBe(false);
    });

    it("should encrypt and decrypt payload with AES-GCM and verify AuthTag", () => {
      const key = crypto.randomBytes(32);
      const payload = { secret: "my_api_key_123", num: 42 };

      const { encryptedPayload, iv, authTag } = encryptPayload(payload, key);

      expect(encryptedPayload).not.toBe(JSON.stringify(payload));
      expect(iv).toBeDefined();
      expect(authTag).toBeDefined();

      const decrypted = decryptPayload<typeof payload>(encryptedPayload, key, iv, authTag);
      expect(decrypted).toEqual(payload);

      // Test AuthTag tampering
      expect(() => {
        const tamperedAuthTag = "tampered" + authTag.slice(8);
        decryptPayload(encryptedPayload, key, iv, tamperedAuthTag);
      }).toThrow();
    });
  });

  describe("Vault Service operations", () => {
    const PROOF = "a".repeat(64);
    const sha256 = (value: string) => crypto.createHash("sha256").update(value, "utf8").digest("hex");

    it("初始化时保存证明摘要，解锁必须提交匹配的证明", () => {
      const mockGetSettings = { get: vi.fn(() => undefined as { value: string } | undefined) };
      const mockInsertSettings = {
        run: vi.fn()
      };

      (db.prepare as any).mockImplementation((query: string) => {
        if (query.includes("SELECT value FROM vault_settings WHERE key = ?")) return mockGetSettings;
        if (query.includes("INSERT OR REPLACE INTO vault_settings")) return mockInsertSettings;
        return { get: vi.fn(), run: vi.fn() };
      });

      const { vaultToken } = setupVault(
        {
          salt: "ab".repeat(16),
          verifier: "verifier",
          wrappedDataKey: { encryptedPayload: "cipher", iv: "iv", authTag: "tag" },
          proof: PROOF
        },
        "session-a",
        "user-1"
      );
      expect(vaultToken).toBeDefined();
      expect(mockInsertSettings.run).toHaveBeenCalledTimes(4);
      const values: Record<string, string> = {
        vault_salt: "ab".repeat(16),
        vault_verifier: "verifier",
        vault_wrapped_key: JSON.stringify({ encryptedPayload: "cipher", iv: "iv", authTag: "tag" }),
        // 落库的只能是证明的摘要，不能是证明本身。
        vault_proof_hash: sha256(PROOF)
      };
      mockGetSettings.get.mockImplementation(((key: string) => ({ value: values[key] })) as () => { value: string });
      const status2 = getVaultStatus(vaultToken, "session-a");
      expect(status2.isInitialized).toBe(true);
      expect(status2.isUnlocked).toBe(true);
      // 登记完成后校验值不再下发给浏览器。
      expect(status2.verifier).toBeUndefined();
      expect(status2.wrappedDataKey?.encryptedPayload).toBe("cipher");

      expect(() => unlockVault({ proof: "b".repeat(64), allowRegister: false }, "session-a", "user-1")).toThrow(
        InvalidVaultProofError
      );
      expect(unlockVault({ proof: PROOF, allowRegister: false }, "session-a", "user-1").vaultToken).toBeDefined();

      // 许可绑定登录会话：换成另一个会话哈希即不可用。
      expect(hasVaultSession(vaultToken, "session-b")).toBe(false);
      expect(hasVaultSession(vaultToken, "session-a")).toBe(true);
    });

    it("未登记校验值的旧保险箱必须再认证后才能首次登记", () => {
      const values: Record<string, string> = {
        vault_salt: "ab".repeat(16),
        vault_verifier: "legacy-verifier"
      };
      (db.prepare as any).mockImplementation((query: string) => {
        if (query.includes("SELECT value FROM vault_settings WHERE key = ?")) {
          return { get: vi.fn(((key: string) => (values[key] ? { value: values[key] } : undefined)) as () => unknown) };
        }
        if (query.includes("INSERT OR REPLACE INTO vault_settings")) {
          return {
            run: vi.fn((key: string, value: string) => {
              values[key] = value;
            })
          };
        }
        return { get: vi.fn(), run: vi.fn() };
      });

      const status = getVaultStatus(undefined, "session-a");
      expect(status.needsProofRegistration).toBe(true);
      // 登记前仍需下发校验值，供浏览器本地核对主密码。
      expect(status.verifier).toBe("legacy-verifier");

      // 仅凭登录态不能登记任意证明。
      expect(() => unlockVault({ proof: PROOF, allowRegister: false }, "session-a", "user-1")).toThrow(
        VaultProofRegistrationRequiredError
      );
      expect(values.vault_proof_hash).toBeUndefined();

      unlockVault({ proof: PROOF, allowRegister: true }, "session-a", "user-1");
      expect(values.vault_proof_hash).toBe(sha256(PROOF));
    });
  });
});
