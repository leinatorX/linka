import { onMounted, onUnmounted, ref, watch } from "vue";
import {
  createVaultItem,
  deleteVaultItem,
  getVaultItemDetail,
  getVaultMaterial,
  HttpError,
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
  computeUnlockProof,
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

/** 新建保险箱的主密码最小长度。 */
export const VAULT_MASTER_PASSWORD_MIN_LENGTH = 8;

const isInitialized = ref(false);
const isUnlocked = ref(false);
/** 旧保险箱尚未登记服务端校验值，解锁时需要同时输入登录密码完成再认证。 */
const needsProofRegistration = ref(false);
const items = ref<VaultItemSummary[]>([]);
const searchInput = ref("");
const selectedCategory = ref("all");
const loading = ref(false);
const errorMsg = ref("");

// 会话属于整个应用，切页不会销毁；明文详情只由当前页面持有。
const IDLE_MS = 15 * 60 * 1000;
// 令牌与数据密钥只保存在当前页面内存：刷新后一律视为锁定并要求重新输入主密码。
// 旧实现把令牌放进 sessionStorage，刷新后会出现"显示已解锁却无法解密"的假状态。
let vaultToken = "";
let lastActivity = 0;
let lastSync = 0;
let listVersion = 0;
let sessionVersion = 0;
let dataKey: CryptoKey | null = null;

const LOCKED_MESSAGE = "保险箱已锁定，请先解锁";

function recordActivity() {
  lastActivity = Date.now();
}

function expired() {
  return Date.now() - lastActivity >= IDLE_MS;
}

function clearSession() {
  sessionVersion++;
  listVersion++;
  dataKey = null;
  vaultToken = "";
  isUnlocked.value = false;
  items.value = [];
  loading.value = false;
}

/**
 * 异步操作期间可能发生锁定、退出或重新解锁。
 * 每次 await 之后都要用开始时捕获的会话快照复核，旧操作不得再写回状态或返回明文。
 */
function isSessionCurrent(version: number, token: string, key: CryptoKey | null) {
  return version === sessionVersion && token === vaultToken && key === dataKey && isUnlocked.value;
}

function discardLateToken(token: string) {
  void lockVault(token).catch(() => {});
}

async function checkStatus() {
  if (vaultToken && expired()) {
    await lock();
    return;
  }

  const version = sessionVersion;
  const token = vaultToken;
  try {
    const res = await getVaultMaterial(token || undefined);
    if (version !== sessionVersion) return;
    isInitialized.value = res.isInitialized;
    needsProofRegistration.value = Boolean(res.needsProofRegistration);
    // 刷新或重新进入页面时密钥不在内存：即使服务端许可仍有效也一律视为锁定。
    const sessionAlive = Boolean(res.isUnlocked && token && dataKey);
    if (!sessionAlive) {
      if (token || isUnlocked.value) clearSession();
    } else {
      await loadItems();
    }
  } catch (e: any) {
    if (version === sessionVersion) errorMsg.value = e.message || "获取保险箱状态失败";
  }
}

async function initialize(masterPassword: string) {
  const version = ++sessionVersion;
  loading.value = true;
  errorMsg.value = "";
  try {
    if (masterPassword.length < VAULT_MASTER_PASSWORD_MIN_LENGTH) {
      throw new Error(`主密码长度至少为 ${VAULT_MASTER_PASSWORD_MIN_LENGTH} 位`);
    }
    const salt = generateSalt();
    const masterKey = await deriveVaultKey(masterPassword, salt);
    const verifier = await createVaultVerifier(masterKey);
    const proof = await computeUnlockProof(masterPassword, salt);
    const rawDataKey = generateDataKey();
    const wrappedDataKey = await wrapDataKey(rawDataKey, masterKey);
    const res = await setupVault({ salt, verifier, wrappedDataKey, proof });
    if (version !== sessionVersion) {
      discardLateToken(res.vaultToken);
      return;
    }
    const key = await importAesKey(rawDataKey);
    if (version !== sessionVersion) {
      discardLateToken(res.vaultToken);
      return;
    }
    dataKey = key;
    vaultToken = res.vaultToken;
    isInitialized.value = true;
    needsProofRegistration.value = false;
    isUnlocked.value = true;
    recordActivity();
    await loadItems();
  } finally {
    if (version === sessionVersion) loading.value = false;
  }
}

/**
 * 解锁保险箱。
 *
 * 两条路径：
 * - 已登记校验值：本地派生证明交给服务端比对，再解开数据密钥。
 * - 旧保险箱首次登记：服务端还没有校验值，必须先用既有校验值在本地确认主密码，
 *   否则用错误密码登记会把保险箱永久锁死；登记本身还需要登录密码再认证。
 */
async function unlock(masterPassword: string, loginPassword?: string) {
  const version = ++sessionVersion;
  loading.value = true;
  errorMsg.value = "";
  try {
    const material = await getVaultMaterial();
    if (version !== sessionVersion) return;
    if (!material.isInitialized || !material.salt) {
      throw new Error("保险箱尚未初始化");
    }
    isInitialized.value = true;
    const registration = Boolean(material.needsProofRegistration);
    const legacyCrypto = !material.wrappedDataKey || !material.verifier?.includes(".");

    const masterKey = await deriveVaultKey(masterPassword, material.salt);
    let legacyRaw: Uint8Array | null = null;
    let registeredKey: CryptoKey | null = null;
    if (registration) {
      legacyRaw = legacyCrypto ? await deriveLegacyRawKey(masterPassword, material.salt) : null;
      const passwordMatches = legacyRaw
        ? await verifyLegacyVaultKey(legacyRaw, material.verifier ?? "")
        : await verifyVaultKey(masterKey, material.verifier ?? "");
      if (!passwordMatches) throw new Error("主密码错误，解锁失败");
      registeredKey = legacyRaw
        ? await importAesKey(legacyRaw)
        : await unwrapDataKey(material.wrappedDataKey!, masterKey);
    }

    const proof = await computeUnlockProof(masterPassword, material.salt);
    let res: { vaultToken: string };
    try {
      res = await unlockVault({ proof, loginPassword });
    } catch (e) {
      // 服务端要求登录密码再认证：记下状态，页面据此展示登录密码输入框。
      if (e instanceof HttpError && e.status === 409 && e.code === "VAULT_REAUTH_REQUIRED") {
        needsProofRegistration.value = true;
      }
      throw e;
    }
    if (version !== sessionVersion) {
      discardLateToken(res.vaultToken);
      return;
    }

    let nextKey: CryptoKey;
    if (registeredKey) {
      nextKey = registeredKey;
    } else {
      try {
        nextKey = await unwrapDataKey(material.wrappedDataKey!, masterKey);
      } catch {
        discardLateToken(res.vaultToken);
        throw new Error("主密码错误，解锁失败");
      }
    }
    if (version !== sessionVersion) {
      discardLateToken(res.vaultToken);
      return;
    }

    if (registration && legacyRaw) {
      // 旧条目直接用主密码密钥加密。这里只把密钥重新包装保存，条目本身不用重写。
      try {
        await migrateVault(res.vaultToken, {
          verifier: await createVaultVerifier(masterKey),
          wrappedDataKey: await wrapDataKey(legacyRaw, masterKey)
        });
      } catch (err) {
        discardLateToken(res.vaultToken);
        throw err;
      }
      if (version !== sessionVersion) {
        discardLateToken(res.vaultToken);
        return;
      }
    }

    dataKey = nextKey;
    vaultToken = res.vaultToken;
    needsProofRegistration.value = false;
    isUnlocked.value = true;
    recordActivity();
    await loadItems();
  } finally {
    if (version === sessionVersion) loading.value = false;
  }
}

async function lock() {
  const token = vaultToken;
  // 先清空本地状态，阻止仍在途中的详情或列表响应恢复明文。
  clearSession();
  if (token) await lockVault(token).catch(() => {});
}

async function reset(password: string) {
  const version = ++sessionVersion;
  loading.value = true;
  errorMsg.value = "";
  try {
    await resetVault(password);
    if (version !== sessionVersion) return;
    clearSession();
    isInitialized.value = false;
    needsProofRegistration.value = false;
  } catch (e: any) {
    if (version === sessionVersion) errorMsg.value = e.message || "重置失败";
    throw e;
  } finally {
    if (version === sessionVersion) loading.value = false;
  }
}

function isLockedError(e: unknown) {
  if (e instanceof HttpError) return e.code === "VAULT_LOCKED";
  return String((e as { message?: string })?.message ?? "").includes("锁定");
}

async function loadItems() {
  if (!vaultToken || !isUnlocked.value) return;
  if (expired()) {
    await lock();
    return;
  }
  const version = ++listVersion;
  const token = vaultToken;
  loading.value = true;
  try {
    const res = await listVaultItems(token, searchInput.value, selectedCategory.value);
    if (version === listVersion && token === vaultToken) items.value = res.items;
  } catch (e: any) {
    if (version !== listVersion || token !== vaultToken) return;
    if (isLockedError(e)) {
      lock();
    } else {
      errorMsg.value = e.message || "加载列表失败";
    }
  } finally {
    if (version === listVersion) loading.value = false;
  }
}

async function fetchDetail(id: string): Promise<VaultItemDetail> {
  if (!vaultToken || !isUnlocked.value || expired()) {
    lock();
    throw new Error(LOCKED_MESSAGE);
  }
  const version = sessionVersion;
  const token = vaultToken;
  const key = dataKey;
  try {
    const res = await getVaultItemDetail(token, id);
    // 解密前复核：期间若已锁定或重新解锁，不得再返回明文。
    if (!isSessionCurrent(version, token, key) || expired() || !key) {
      throw new Error(LOCKED_MESSAGE);
    }
    if (!res.item.encryptedPayload || !res.item.iv || !res.item.authTag) {
      throw new Error(LOCKED_MESSAGE);
    }
    const payload = await decryptPayload<VaultItemDetail["payload"]>(
      {
        encryptedPayload: res.item.encryptedPayload,
        iv: res.item.iv,
        authTag: res.item.authTag
      },
      key
    );
    // 解密是异步的，返回前再复核一次。
    if (!isSessionCurrent(version, token, key)) {
      throw new Error(LOCKED_MESSAGE);
    }
    return { ...res.item, payload };
  } catch (e: any) {
    if (token === vaultToken && isLockedError(e)) {
      lock();
    }
    throw e;
  }
}

async function saveItem(payload: any, id?: string) {
  if (!vaultToken || !isUnlocked.value || expired()) {
    lock();
    throw new Error(LOCKED_MESSAGE);
  }
  const version = sessionVersion;
  const token = vaultToken;
  const key = dataKey;
  if (!key) {
    lock();
    throw new Error(LOCKED_MESSAGE);
  }
  loading.value = true;
  try {
    // 不再向服务端发送任何由凭据派生的预览：用户名、密钥首尾都属敏感信息。
    const cipher = await encryptPayload(payload.payload ?? {}, key);
    if (!isSessionCurrent(version, token, key)) throw new Error(LOCKED_MESSAGE);
    const stored = { ...payload, ...cipher };
    delete stored.payload;
    delete stored.preview;
    if (id) {
      await updateVaultItem(token, id, stored);
    } else {
      await createVaultItem(token, stored);
    }
    if (!isSessionCurrent(version, token, key)) return;
    await loadItems();
  } catch (e: any) {
    if (token === vaultToken && isLockedError(e)) {
      lock();
    } else if (token === vaultToken) {
      errorMsg.value = e.message || "保存失败";
    }
    throw e;
  } finally {
    if (version === sessionVersion) loading.value = false;
  }
}

async function removeItem(id: string) {
  if (!vaultToken || !isUnlocked.value || expired()) {
    lock();
    return;
  }
  const version = sessionVersion;
  const token = vaultToken;
  loading.value = true;
  try {
    await deleteVaultItem(token, id);
    if (version !== sessionVersion || token !== vaultToken) return;
    await loadItems();
  } catch (e: any) {
    if (token === vaultToken && isLockedError(e)) {
      lock();
    } else if (token === vaultToken) {
      errorMsg.value = e.message || "删除失败";
    }
    throw e;
  } finally {
    if (version === sessionVersion) loading.value = false;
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
    needsProofRegistration,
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
    if (vaultToken && expired()) void lock();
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
