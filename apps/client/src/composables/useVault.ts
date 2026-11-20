import { ref, watch, onMounted, onUnmounted } from "vue";
import {
  createVaultItem,
  deleteVaultItem,
  getVaultItemDetail,
  getVaultMaterial,
  listVaultItems,
  lockVault,
  migrateVault,
  resetVault,
  setupVault,
  unlockVault,
  updateVaultItem
} from "../api";
import type { VaultItemDetail, VaultItemSummary } from "../types";
import {
  createVaultVerifier,
  decryptPayload,
  deriveLegacyRawKey,
  deriveVaultKey,
  encryptPayload,
  generateDataKey,
  generateSalt,
  importAesKey,
  unwrapDataKey,
  verifyLegacyVaultKey,
  verifyVaultKey,
  wrapDataKey
} from "../utils/vaultCrypto";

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
let dataKey: CryptoKey | null = null;

function maskPreview(value?: string) {
  if (!value) return "";
  if (value.length <= 6) return "••••••";
  return `${value.slice(0, 3)}••••••••${value.slice(-4)}`;
}

function previewFromPayload(payload: Record<string, any>) {
  if (payload.apiKey) return maskPreview(payload.apiKey);
  if (payload.username) return payload.username;
  if (payload.secretId) return maskPreview(payload.secretId);
  return "";
}

function clearKey() {
  dataKey = null;
}

function clearSession() {
  sessionVersion++;
  listVersion++;
  clearKey();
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
    const res = await getVaultMaterial(vaultToken.value);
    if (version !== sessionVersion) return;
    isInitialized.value = res.isInitialized;
    // 数据密钥只存在当前页面内存。刷新后密钥自然丢失，但同页闲置续期不能因此把会话判死。
    const sessionAlive = res.isUnlocked && Boolean(vaultToken.value);
    isUnlocked.value = sessionAlive;
    if (!sessionAlive) {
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
    if (masterPassword.trim().length < 6) throw new Error("主密码长度至少为 6 位");
    const salt = generateSalt();
    const masterKey = await deriveVaultKey(masterPassword, salt);
    const verifier = await createVaultVerifier(masterKey);
    const rawDataKey = generateDataKey();
    const wrappedDataKey = await wrapDataKey(rawDataKey, masterKey);
    const res = await setupVault({ salt, verifier, wrappedDataKey });
    if (version !== sessionVersion) {
      void lockVault(res.vaultToken).catch(() => {});
      return;
    }
    dataKey = await importAesKey(rawDataKey);
    vaultToken.value = res.vaultToken;
    sessionStorage.setItem("linka_vault_token", res.vaultToken);
    isInitialized.value = true;
    isUnlocked.value = true;
    recordActivity();
    await loadItems();
  } finally {
    loading.value = false;
  }
}

async function unlock(masterPassword: string) {
  const version = ++sessionVersion;
  loading.value = true;
  errorMsg.value = "";
  try {
    const material = await getVaultMaterial();
    if (!material.isInitialized || !material.salt || !material.verifier) {
      throw new Error("保险箱尚未初始化");
    }
    const legacy = !material.wrappedDataKey || !material.verifier.includes(".");
    const masterKey = await deriveVaultKey(masterPassword, material.salt);
    const legacyRaw = legacy ? await deriveLegacyRawKey(masterPassword, material.salt) : null;
    const passwordMatches = legacyRaw
      ? await verifyLegacyVaultKey(legacyRaw, material.verifier)
      : await verifyVaultKey(masterKey, material.verifier);
    if (!passwordMatches) throw new Error("主密码错误，解锁失败");
    // 旧版（<= 0.3.5）所有既有密文均由 legacyRaw 直接加密；当前会话与未来迁移均须统一使用该密钥
    const nextKey =
      legacy && legacyRaw ? await importAesKey(legacyRaw) : await unwrapDataKey(material.wrappedDataKey!, masterKey);
    const res = await unlockVault();
    if (version !== sessionVersion) {
      void lockVault(res.vaultToken).catch(() => {});
      return;
    }
    if (legacy && legacyRaw) {
      // 旧条目直接用主密码密钥加密。这里只把密钥重新包装保存，条目本身不用重写。
      try {
        await migrateVault(res.vaultToken, {
          verifier: await createVaultVerifier(masterKey),
          wrappedDataKey: await wrapDataKey(legacyRaw, masterKey)
        });
      } catch (err) {
        void lockVault(res.vaultToken).catch(() => {});
        throw err;
      }
    }
    dataKey = nextKey;
    vaultToken.value = res.vaultToken;
    sessionStorage.setItem("linka_vault_token", res.vaultToken);
    isUnlocked.value = true;
    recordActivity();
    await loadItems();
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
  if (expired()) {
    await lock();
    return;
  }
  const version = ++listVersion;
  const token = vaultToken.value;
  loading.value = true;
  try {
    const res = await listVaultItems(vaultToken.value, searchInput.value, selectedCategory.value);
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
    if (!dataKey || !res.item.encryptedPayload || !res.item.iv || !res.item.authTag) {
      throw new Error("保险箱已锁定，请先解锁");
    }
    const payload = await decryptPayload<VaultItemDetail["payload"]>(
      {
        encryptedPayload: res.item.encryptedPayload,
        iv: res.item.iv,
        authTag: res.item.authTag
      },
      dataKey
    );
    return { ...res.item, payload };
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
    if (!dataKey) throw new Error("保险箱已锁定，请先解锁");
    const plain = payload.payload ?? {};
    const cipher = await encryptPayload(plain, dataKey);
    const stored = {
      ...payload,
      preview: previewFromPayload(plain),
      ...cipher
    };
    delete stored.payload;
    if (id) {
      await updateVaultItem(vaultToken.value, id, stored);
    } else {
      await createVaultItem(vaultToken.value, stored);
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
  const checkIdle = () => {
    if (vaultToken.value && expired()) void lock();
  };
  const activity = (event: Event) => {
    if (!event.isTrusted || !isUnlocked.value) return;
    if (expired()) {
      void lock();
      return;
    }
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
    events.forEach((name) => window.addEventListener(name, activity, { passive: true }));
    window.addEventListener("focus", checkIdle);
    document.addEventListener("visibilitychange", checkIdle);
  });
  onUnmounted(() => {
    window.clearInterval(timer);
    events.forEach((name) => window.removeEventListener(name, activity));
    window.removeEventListener("focus", checkIdle);
    document.removeEventListener("visibilitychange", checkIdle);
  });
}
