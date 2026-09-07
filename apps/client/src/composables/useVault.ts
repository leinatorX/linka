import { ref, watch, onMounted, onUnmounted } from "vue";
import {
  createVaultItem,
  deleteVaultItem,
  getVaultItemDetail,
  getVaultStatus,
  listVaultItems,
  lockVault,
  resetVault,
  setupVault,
  unlockVault,
  updateVaultItem
} from "../api";
import type { VaultItemDetail, VaultItemSummary } from "../types";

const isInitialized = ref(false);
const isUnlocked = ref(false);
const vaultToken = ref(sessionStorage.getItem("linka_vault_token") || "");
const items = ref<VaultItemSummary[]>([]);
const searchInput = ref("");
const selectedCategory = ref("all");
const loading = ref(false);
const errorMsg = ref("");

// 会话属于整个应用，切页不会销毁；明文详情只由当前页面持有。
const IDLE_MS = 15 * 60 * 1000;
let lastActivity = Number(sessionStorage.getItem("linka_vault_activity") || 0);
let lastSync = 0;
let listVersion = 0;
let sessionVersion = 0;

function clearSession() {
  sessionVersion++;
  listVersion++;
  vaultToken.value = "";
  sessionStorage.removeItem("linka_vault_token");
  sessionStorage.removeItem("linka_vault_activity");
  isUnlocked.value = false;
  items.value = [];
  loading.value = false;
}

function recordActivity() {
  lastActivity = Date.now();
  sessionStorage.setItem("linka_vault_activity", String(lastActivity));
}

function expired() {
  return Date.now() - lastActivity >= IDLE_MS;
}

async function checkStatus() {
  if (vaultToken.value && expired()) await lock();
  const version = sessionVersion;
  try {
    const res = await getVaultStatus(vaultToken.value);
    if (version !== sessionVersion) return;
    isInitialized.value = res.isInitialized;
    isUnlocked.value = res.isUnlocked;
    if (!res.isUnlocked) {
      clearSession();
    } else {
      await loadItems();
    }
  } catch (e: any) {
    errorMsg.value = e.message || "获取保险箱状态失败";
  }
}

async function initialize(masterPassword: string) {
  const version = ++sessionVersion;
  loading.value = true;
  errorMsg.value = "";
  try {
    const res = await setupVault(masterPassword);
    if (version !== sessionVersion) {
      void lockVault(res.vaultToken).catch(() => {});
      return;
    }
    vaultToken.value = res.vaultToken;
    sessionStorage.setItem("linka_vault_token", res.vaultToken);
    isInitialized.value = true;
    isUnlocked.value = true;
    recordActivity();
    await loadItems();
  } catch (e: any) {
    errorMsg.value = e.message || "初始化失败";
    throw e;
  } finally {
    loading.value = false;
  }
}

async function unlock(masterPassword: string) {
  const version = ++sessionVersion;
  loading.value = true;
  errorMsg.value = "";
  try {
    const res = await unlockVault(masterPassword);
    if (version !== sessionVersion) {
      void lockVault(res.vaultToken).catch(() => {});
      return;
    }
    vaultToken.value = res.vaultToken;
    sessionStorage.setItem("linka_vault_token", res.vaultToken);
    isUnlocked.value = true;
    recordActivity();
    await loadItems();
  } catch (e: any) {
    errorMsg.value = e.message || "解锁失败";
    throw e;
  } finally {
    loading.value = false;
  }
}

async function lock() {
  const token = vaultToken.value;
  // 先清空本地状态，阻止仍在途中的详情或列表响应恢复明文。
  clearSession();
  if (token) await lockVault(token).catch(() => {});
}

async function reset(password: string) {
  loading.value = true;
  errorMsg.value = "";
  try {
    await resetVault(password);
    clearSession();
    isInitialized.value = false;
  } catch (e: any) {
    errorMsg.value = e.message || "重置失败";
    throw e;
  } finally {
    loading.value = false;
  }
}

async function loadItems() {
  if (!vaultToken.value || !isUnlocked.value) return;
  if (expired()) { await lock(); return; }
  const version = ++listVersion;
  const token = vaultToken.value;
  loading.value = true;
  try {
    const res = await listVaultItems(
      vaultToken.value,
      searchInput.value,
      selectedCategory.value
    );
    if (version === listVersion && token === vaultToken.value) items.value = res.items;
  } catch (e: any) {
    if (version !== listVersion || token !== vaultToken.value) return;
    if (e.message?.includes("锁定") || e.message?.includes("解锁")) {
      lock();
    } else {
      errorMsg.value = e.message || "加载列表失败";
    }
  } finally {
    if (version === listVersion) loading.value = false;
  }
}

async function fetchDetail(id: string): Promise<VaultItemDetail> {
  if (!vaultToken.value || !isUnlocked.value || expired()) {
    lock();
    throw new Error("保险箱已锁定，请先解锁");
  }
  const token = vaultToken.value;
  try {
    const res = await getVaultItemDetail(token, id);
    if (token !== vaultToken.value || !isUnlocked.value || expired()) {
      throw new Error("保险箱已锁定，请先解锁");
    }
    return res.item;
  } catch (e: any) {
    if (token === vaultToken.value && (e.message?.includes("锁定") || e.message?.includes("解锁"))) {
      lock();
    }
    throw e;
  }
}

async function saveItem(payload: any, id?: string) {
  if (!vaultToken.value || !isUnlocked.value || expired()) {
    lock();
    throw new Error("保险箱已锁定，请先解锁");
  }
  loading.value = true;
  try {
    if (id) {
      await updateVaultItem(vaultToken.value, id, payload);
    } else {
      await createVaultItem(vaultToken.value, payload);
    }
    await loadItems();
  } catch (e: any) {
    if (e.message?.includes("锁定") || e.message?.includes("解锁")) {
      lock();
    } else {
      errorMsg.value = e.message || "保存失败";
    }
    throw e;
  } finally {
    loading.value = false;
  }
}

async function removeItem(id: string) {
  if (!vaultToken.value || !isUnlocked.value || expired()) {
    lock();
    return;
  }
  loading.value = true;
  try {
    await deleteVaultItem(vaultToken.value, id);
    await loadItems();
  } catch (e: any) {
    if (e.message?.includes("锁定") || e.message?.includes("解锁")) {
      lock();
    } else {
      errorMsg.value = e.message || "删除失败";
    }
    throw e;
  } finally {
    loading.value = false;
  }
}

watch([searchInput, selectedCategory], () => {
  if (isUnlocked.value) {
    loadItems();
  }
});

export function useVault() {
  return {
    isInitialized,
    isUnlocked,
    vaultToken,
    items,
    searchInput,
    selectedCategory,
    loading,
    errorMsg,
    checkStatus,
    initialize,
    unlock,
    lock,
    reset,
    loadItems,
    fetchDetail,
    saveItem,
    removeItem
  };
}

// 仅在应用根组件安装一次；定时器只检查闲置，不发送续期请求。
export function useVaultSession() {
  let timer: number;
  const checkIdle = () => { if (vaultToken.value && expired()) void lock(); };
  const activity = (event: Event) => {
    if (!event.isTrusted || !isUnlocked.value) return;
    if (expired()) { void lock(); return; }
    recordActivity();
    // 只由真实交互触发后端存活检查，避免后台轮询使会话永不过期。
    if (Date.now() - lastSync > 60_000) {
      lastSync = Date.now();
      void checkStatus();
    }
  };
  const events = ["pointerdown", "keydown", "wheel", "touchstart"];
  onMounted(() => {
    checkIdle();
    timer = window.setInterval(checkIdle, 1000);
    events.forEach(name => window.addEventListener(name, activity, { passive: true }));
    window.addEventListener("focus", checkIdle);
    document.addEventListener("visibilitychange", checkIdle);
  });
  onUnmounted(() => {
    window.clearInterval(timer);
    events.forEach(name => window.removeEventListener(name, activity));
    window.removeEventListener("focus", checkIdle);
    document.removeEventListener("visibilitychange", checkIdle);
  });
}
