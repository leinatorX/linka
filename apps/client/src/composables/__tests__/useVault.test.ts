import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ cleanup: [] as Array<() => void> }));
vi.mock("vue", async () => ({
  ...await import("@vue/runtime-core"),
  onMounted: (callback: () => void) => callback(),
  onUnmounted: (callback: () => void) => hooks.cleanup.push(callback)
}));
vi.mock("../../api", () => ({
  createVaultItem: vi.fn(), deleteVaultItem: vi.fn(), updateVaultItem: vi.fn(), resetVault: vi.fn(), setupVault: vi.fn(),
  getVaultItemDetail: vi.fn(), getVaultStatus: vi.fn(), listVaultItems: vi.fn(), lockVault: vi.fn(), unlockVault: vi.fn()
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
  hooks.cleanup.splice(0).forEach(callback => callback());
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function unlockedVault() {
  const api = await import("../../api");
  vi.mocked(api.unlockVault).mockResolvedValue({ vaultToken: "session-one" });
  vi.mocked(api.listVaultItems).mockResolvedValue({ items: [] });
  vi.mocked(api.getVaultStatus).mockResolvedValue({ isInitialized: true, isUnlocked: true });
  vi.mocked(api.lockVault).mockResolvedValue({ success: true });
  const module = await import("../useVault");
  const vault = module.useVault();
  module.useVaultSession();
  await vault.unlock("测试密码");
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
    expect(api.getVaultStatus).not.toHaveBeenCalled();
  });

  it("切换消费者保持解锁，15 分钟无操作自动锁定且不轮询续期", async () => {
    const { vault, api } = await unlockedVault();
    expect((await import("../useVault")).useVault().isUnlocked.value).toBe(true);
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(vault.isUnlocked.value).toBe(true);
    expect(api.getVaultStatus).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vault.isUnlocked.value).toBe(false);
    expect(vault.items.value).toEqual([]);
    expect(api.lockVault).toHaveBeenCalledTimes(1);
  });

  it("锁定立即生效，迟到的详情不能恢复明文", async () => {
    const { vault, api } = await unlockedVault();
    let resolveDetail!: (value: any) => void;
    vi.mocked(api.getVaultItemDetail).mockReturnValue(new Promise(resolve => { resolveDetail = resolve; }));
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
    vi.mocked(api.unlockVault).mockReturnValue(new Promise(resolve => { resolveUnlock = resolve; }));
    const pending = vault.unlock("测试密码");
    await vault.lock();
    resolveUnlock({ vaultToken: "late-session" });
    await pending;
    expect(vault.isUnlocked.value).toBe(false);
    expect(api.lockVault).toHaveBeenCalledWith("late-session");
  });

  it("列表返回乱序时只保留最新筛选结果", async () => {
    const { vault, api } = await unlockedVault();
    let resolveOld!: (value: any) => void;
    vi.mocked(api.listVaultItems).mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockResolvedValueOnce({ items: [{ id: "new" }] as any });
    const old = vault.loadItems();
    await vault.loadItems();
    resolveOld({ items: [{ id: "old" }] });
    await old;
    expect(vault.items.value).toEqual([{ id: "new" }]);
  });
});
