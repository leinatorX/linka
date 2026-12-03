import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ cleanup: [] as Array<() => void> }));
vi.mock("vue", async () => ({
  ...(await import("@vue/runtime-core")),
  onMounted: (callback: () => void) => callback(),
  onUnmounted: (callback: () => void) => hooks.cleanup.push(callback)
}));
vi.mock("../../api", () => ({
  HttpError: class HttpError extends Error {
    status: number;
    code?: string;
    constructor(status: number, message: string, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
  createVaultItem: vi.fn(),
  deleteVaultItem: vi.fn(),
  updateVaultItem: vi.fn(),
  resetVault: vi.fn(),
  setupVault: vi.fn(),
  getVaultItemDetail: vi.fn(),
  getVaultMaterial: vi.fn(),
  listVaultItems: vi.fn(),
  lockVault: vi.fn(),
  unlockVault: vi.fn(),
  migrateVault: vi.fn()
}));
vi.mock("../../utils/vaultCrypto", () => ({
  deriveVaultKey: vi.fn(async () => ({ kind: "master-key" })),
  computeUnlockProof: vi.fn(async () => "f".repeat(64)),
  deriveLegacyRawKey: vi.fn(async () => new Uint8Array([1, 2, 3, 4])),
  importAesKey: vi.fn(async (raw: Uint8Array) => ({ kind: "imported-legacy", raw })),
  verifyVaultKey: vi.fn(async () => true),
  verifyLegacyVaultKey: vi.fn(async () => true),
  unwrapDataKey: vi.fn(async () => ({ kind: "unwrapped-key" })),
  createVaultVerifier: vi.fn(async () => "new.verifier.payload"),
  generateSalt: vi.fn(() => "ab".repeat(16)),
  generateDataKey: vi.fn(() => new Uint8Array(32)),
  wrapDataKey: vi.fn(async () => ({ encryptedPayload: "c", iv: "i", authTag: "t" })),
  encryptPayload: vi.fn(async () => ({ encryptedPayload: "c", iv: "i", authTag: "t" })),
  decryptPayload: vi.fn(async () => ({ password: "plain" }))
}));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-07T08:00:00Z"));
  const storage = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  });
  const target = new EventTarget();
  Object.assign(target, { setInterval, clearInterval });
  vi.stubGlobal("window", target);
  vi.stubGlobal("document", new EventTarget());
});
afterEach(() => {
  hooks.cleanup.splice(0).forEach((callback) => callback());
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function unlockedVault() {
  const api = await import("../../api");
  vi.mocked(api.unlockVault).mockResolvedValue({ vaultToken: "session-one" });
  vi.mocked(api.listVaultItems).mockResolvedValue({ items: [] });
  vi.mocked(api.lockVault).mockResolvedValue({ success: true });
  vi.mocked(api.getVaultMaterial)
    .mockResolvedValueOnce({
      isInitialized: true,
      isUnlocked: false,
      salt: "00112233445566778899aabbccddeeff",
      verifier: "verifier",
      wrappedDataKey: { encryptedPayload: "cipher", iv: "iv", authTag: "tag" }
    })
    .mockResolvedValue({
      isInitialized: true,
      isUnlocked: true,
      salt: "00112233445566778899aabbccddeeff",
      verifier: "verifier",
      wrappedDataKey: { encryptedPayload: "cipher", iv: "iv", authTag: "tag" }
    });
  const module = await import("../useVault");
  const vault = module.useVault();
  module.useVaultSession();
  await vault.unlock("测试密码");
  vi.mocked(api.getVaultMaterial).mockClear();
  return { vault, api };
}

describe("保险箱应用级会话", () => {
  it("真实用户交互延后闲置锁定，后台事件不会续期", async () => {
    const { vault } = await unlockedVault();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const activity = new Event("pointerdown");
    Object.defineProperty(activity, "isTrusted", { value: true });
    window.dispatchEvent(activity);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(vault.isUnlocked.value).toBe(true);
    window.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(vault.isUnlocked.value).toBe(false);
  });

  it("后台恢复时已经过期的会话不能被第一次点击复活", async () => {
    const { vault, api } = await unlockedVault();
    vi.setSystemTime(new Date("2026-09-07T08:16:00Z"));
    const activity = new Event("keydown");
    Object.defineProperty(activity, "isTrusted", { value: true });
    window.dispatchEvent(activity);
    expect(vault.isUnlocked.value).toBe(false);
    expect(api.getVaultMaterial).not.toHaveBeenCalled();
  });

  it("切换消费者保持解锁，15 分钟无操作自动锁定且不轮询续期", async () => {
    const { vault, api } = await unlockedVault();
    expect((await import("../useVault")).useVault().isUnlocked.value).toBe(true);
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(vault.isUnlocked.value).toBe(true);
    expect(api.getVaultMaterial).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vault.isUnlocked.value).toBe(false);
    expect(vault.items.value).toEqual([]);
    expect(api.lockVault).toHaveBeenCalledTimes(1);
  });

  it("锁定立即生效，迟到的详情不能恢复明文", async () => {
    const { vault, api } = await unlockedVault();
    let resolveDetail!: (value: any) => void;
    vi.mocked(api.getVaultItemDetail).mockReturnValue(
      new Promise((resolve) => {
        resolveDetail = resolve;
      })
    );
    const detail = vault.fetchDetail("item-one");
    const rejected = expect(detail).rejects.toThrow("锁定");
    await vault.lock();
    resolveDetail({ item: { id: "item-one", payload: { password: "测试明文" } } });
    await rejected;
    expect(vault.isUnlocked.value).toBe(false);
  });

  it("迟到的解锁响应不能恢复已退出的会话", async () => {
    const { vault, api } = await unlockedVault();
    let resolveUnlock!: (value: { vaultToken: string }) => void;
    vi.mocked(api.unlockVault).mockReturnValue(
      new Promise((resolve) => {
        resolveUnlock = resolve;
      })
    );
    // 清掉夹具首次解锁留下的调用记录，下面的等待条件只针对本次解锁。
    vi.mocked(api.unlockVault).mockClear();
    const pending = vault.unlock("测试密码");
    // 先让解锁请求真正发出，再锁定：模拟"服务端已签发令牌但响应迟到"的场景。
    for (let i = 0; i < 20 && vi.mocked(api.unlockVault).mock.calls.length === 0; i += 1) {
      await Promise.resolve();
    }
    expect(api.unlockVault).toHaveBeenCalledTimes(1);
    await vault.lock();
    resolveUnlock({ vaultToken: "late-session" });
    await pending;
    expect(vault.isUnlocked.value).toBe(false);
    expect(api.lockVault).toHaveBeenCalledWith("late-session");
  });

  it("列表返回乱序时只保留最新筛选结果", async () => {
    const { vault, api } = await unlockedVault();
    let resolveOld!: (value: any) => void;
    vi.mocked(api.listVaultItems)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve;
        })
      )
      .mockResolvedValueOnce({ items: [{ id: "new" }] as any });
    const old = vault.loadItems();
    await vault.loadItems();
    resolveOld({ items: [{ id: "old" }] });
    await old;
    expect(vault.items.value).toEqual([{ id: "new" }]);
  });

  it("旧版保险箱首次解锁会携带会话令牌迁移并以旧版原始密钥解密详情", async () => {
    const api = await import("../../api");
    const vaultCrypto = await import("../../utils/vaultCrypto");
    vi.mocked(api.getVaultMaterial).mockResolvedValue({
      isInitialized: true,
      isUnlocked: false,
      salt: "00112233445566778899aabbccddeeff",
      verifier: "a".repeat(64),
      needsProofRegistration: true
    });
    vi.mocked(api.unlockVault).mockResolvedValue({ vaultToken: "legacy-token" });
    vi.mocked(api.migrateVault).mockResolvedValue({ success: true });
    vi.mocked(api.listVaultItems).mockResolvedValue({ items: [] });
    vi.mocked(api.getVaultItemDetail).mockResolvedValue({
      item: {
        id: "legacy-item",
        category: "ai_provider",
        serviceName: "DeepSeek",
        title: "DeepSeek",
        credentialType: "api_key",
        iconUrl: "",
        tags: [],
        encryptedPayload: "cipher",
        iv: "iv",
        authTag: "tag",
        createdAt: "2026-09-07T00:00:00Z",
        updatedAt: "2026-09-07T00:00:00Z"
      }
    });

    const module = await import("../useVault");
    const vault = module.useVault();
    await vault.unlock("旧版主密码");

    expect(vault.isUnlocked.value).toBe(true);
    expect(api.migrateVault).toHaveBeenCalledWith("legacy-token", {
      verifier: "new.verifier.payload",
      wrappedDataKey: { encryptedPayload: "c", iv: "i", authTag: "t" }
    });

    await vault.fetchDetail("legacy-item");
    expect(vaultCrypto.decryptPayload).toHaveBeenCalledWith(
      { encryptedPayload: "cipher", iv: "iv", authTag: "tag" },
      expect.objectContaining({ kind: "imported-legacy" })
    );
  });

  it("旧版迁移接口失败时应立即回收令牌并保持锁定状态", async () => {
    const api = await import("../../api");
    vi.mocked(api.getVaultMaterial).mockResolvedValue({
      isInitialized: true,
      isUnlocked: false,
      salt: "00112233445566778899aabbccddeeff",
      verifier: "a".repeat(64),
      needsProofRegistration: true
    });
    vi.mocked(api.unlockVault).mockResolvedValue({ vaultToken: "failed-migrate-token" });
    vi.mocked(api.migrateVault).mockRejectedValue(new Error("迁移失败"));
    vi.mocked(api.lockVault).mockResolvedValue({ success: true });

    const module = await import("../useVault");
    const vault = module.useVault();
    await expect(vault.unlock("旧版主密码")).rejects.toThrow("迁移失败");
    expect(vault.isUnlocked.value).toBe(false);
    expect(api.lockVault).toHaveBeenCalledWith("failed-migrate-token");
  });
});
