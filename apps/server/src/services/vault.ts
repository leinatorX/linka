import { db } from "../db.js";
import type { VaultItemRecord, VaultSettingRecord } from "../db.js";
import crypto from "node:crypto";

// 服务端不保存主密码、数据密钥或条目明文，真正的解密发生在浏览器。
// 但解锁许可不能只凭登录态签发：浏览器必须提交由主密码确定性派生的证明，
// 服务端只保存该证明的 SHA-256，用常量时间比较确认调用方确实持有主密码。
// 否则登录 Cookie 一旦失守，攻击者无需主密码就能删除凭据或覆盖密钥包装材料。
interface VaultSession {
  /** 空闲过期时间：每次使用续期。 */
  expiresAt: number;
  /** 绝对过期时间：无论是否活跃都会失效，避免滑动续期变成永不过期。 */
  absoluteExpiresAt: number;
  /** 绑定的登录会话哈希，退出登录或改密撤销会话后许可随之失效。 */
  sessionHash: string;
  userId: string;
}

const activeVaultSessions = new Map<string, VaultSession>();
const VAULT_SESSION_IDLE_MS = 15 * 60 * 1000;
const VAULT_SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;

/** 解锁证明错误。 */
export class InvalidVaultProofError extends Error {
  constructor() {
    super("Invalid vault proof");
    this.name = "InvalidVaultProofError";
  }
}

/** 旧保险箱尚未登记服务端校验值，需要登录密码再认证后才能首次登记。 */
export class VaultProofRegistrationRequiredError extends Error {
  constructor() {
    super("Vault proof registration required");
    this.name = "VaultProofRegistrationRequiredError";
  }
}

export interface VaultItemInput {
  category?: string;
  serviceName: string;
  title: string;
  credentialType: "api_key" | "secret_pair" | "user_password" | "custom";
  iconUrl?: string;
  tags?: string[];
  encryptedPayload: string;
  iv: string;
  authTag: string;
}

function cleanExpiredSessions() {
  const now = Date.now();
  for (const [token, session] of activeVaultSessions.entries()) {
    if (session.expiresAt <= now || session.absoluteExpiresAt <= now) {
      activeVaultSessions.delete(token);
    }
  }
}

function touchSession(token: string) {
  const session = activeVaultSessions.get(token);
  if (!session) return;
  session.expiresAt = Date.now() + VAULT_SESSION_IDLE_MS;
}

function issueVaultSession(sessionHash: string, userId: string) {
  const vaultToken = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  activeVaultSessions.set(vaultToken, {
    expiresAt: now + VAULT_SESSION_IDLE_MS,
    absoluteExpiresAt: now + VAULT_SESSION_ABSOLUTE_MS,
    sessionHash,
    userId
  });
  return vaultToken;
}

/** 证明只以 SHA-256 摘要落库；证明本身是 PBKDF2 派生结果，即使库泄露也无法直接重放。 */
function hashProof(proof: string) {
  return crypto.createHash("sha256").update(proof, "utf8").digest("hex");
}

function safeEqualDigest(expected: string, actual: string) {
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(actual, "hex");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function readSetting(key: string) {
  return db.prepare("SELECT value FROM vault_settings WHERE key = ?").get(key) as VaultSettingRecord | undefined;
}

function writeSetting(key: string, value: string, updatedAt: string) {
  db.prepare("INSERT OR REPLACE INTO vault_settings (key, value, updated_at) VALUES (?, ?, ?)").run(
    key,
    value,
    updatedAt
  );
}

/**
 * 检查保险箱状态。已初始化只表示有盐和校验值，不表示服务端能解密。
 */
export function getVaultStatus(
  vaultToken: string | undefined,
  sessionHash: string
): {
  isInitialized: boolean;
  isUnlocked: boolean;
  /** 为真表示旧保险箱还没有服务端校验值，首次解锁需要同时提供登录密码完成登记。 */
  needsProofRegistration: boolean;
  salt?: string;
  verifier?: string;
  wrappedDataKey?: { encryptedPayload: string; iv: string; authTag: string };
} {
  cleanExpiredSessions();

  const salt = readSetting("vault_salt")?.value ?? "";
  const verifier = readSetting("vault_verifier")?.value ?? "";
  const proofHash = readSetting("vault_proof_hash")?.value ?? "";
  const wrapped = readSetting("vault_wrapped_key")?.value ?? "";
  const isInitialized = Boolean(salt && verifier);
  const needsProofRegistration = isInitialized && !proofHash;
  const isUnlocked = hasVaultSession(vaultToken, sessionHash);

  let wrappedDataKey: { encryptedPayload: string; iv: string; authTag: string } | undefined;
  if (wrapped) {
    try {
      const parsed = JSON.parse(wrapped) as { encryptedPayload?: string; iv?: string; authTag?: string };
      if (parsed.encryptedPayload && parsed.iv && parsed.authTag) wrappedDataKey = parsed as typeof wrappedDataKey;
    } catch {
      wrappedDataKey = undefined;
    }
  }

  return {
    isInitialized,
    isUnlocked,
    needsProofRegistration,
    ...(salt ? { salt } : {}),
    // 校验值只在进行首次登记时下发给浏览器做本地核对；登记完成后服务端不再返回，
    // 避免登录态被盗后拿到可用于离线猜测主密码的校验材料。
    ...(verifier && needsProofRegistration ? { verifier } : {}),
    ...(wrappedDataKey ? { wrappedDataKey } : {})
  };
}

/**
 * 只确认许可还活着，不返回任何密钥材料。
 * 许可必须与当前登录会话匹配，且未超过空闲或绝对有效期。
 */
export function hasVaultSession(vaultToken: string | undefined, sessionHash?: string): boolean {
  if (!vaultToken) return false;
  cleanExpiredSessions();
  const session = activeVaultSessions.get(vaultToken);
  // 会话不匹配时只拒绝、不删除：缺少 Cookie 的请求不能顺带废掉别的登录会话的许可。
  if (!session || !sessionHash || session.sessionHash !== sessionHash) return false;
  touchSession(vaultToken);
  return true;
}

/**
 * 保存浏览器已经派生好的盐、校验值、包装数据密钥，以及解锁证明的摘要。
 */
export function setupVault(
  input: {
    salt: string;
    verifier: string;
    wrappedDataKey: { encryptedPayload: string; iv: string; authTag: string };
    proof: string;
  },
  sessionHash: string,
  userId: string
): { vaultToken: string } {
  if (readSetting("vault_salt")?.value) {
    throw new Error("Vault is already initialized");
  }
  const now = new Date().toISOString();
  db.transaction(() => {
    writeSetting("vault_salt", input.salt, now);
    writeSetting("vault_verifier", input.verifier, now);
    writeSetting("vault_wrapped_key", JSON.stringify(input.wrappedDataKey), now);
    writeSetting("vault_proof_hash", hashProof(input.proof), now);
  })();

  return { vaultToken: issueVaultSession(sessionHash, userId) };
}

/**
 * 校验浏览器提交的主密码证明后签发许可。
 *
 * - 已登记校验值：证明摘要必须匹配，否则拒绝。
 * - 未登记（旧保险箱）：首次登记必须由调用方完成登录密码再认证（allowRegister），
 *   否则仅凭登录 Cookie 就能登记任意证明，从而拿到可删除凭据的许可。
 */
export function unlockVault(
  input: {
    proof: string;
    allowRegister: boolean;
  },
  sessionHash: string,
  userId: string
): { vaultToken: string } {
  if (!readSetting("vault_salt")?.value || !readSetting("vault_verifier")?.value) {
    throw new Error("Vault is not initialized");
  }

  const stored = readSetting("vault_proof_hash")?.value ?? "";
  const candidate = hashProof(input.proof);
  if (stored) {
    if (!safeEqualDigest(stored, candidate)) {
      throw new InvalidVaultProofError();
    }
  } else {
    if (!input.allowRegister) {
      throw new VaultProofRegistrationRequiredError();
    }
    writeSetting("vault_proof_hash", candidate, new Date().toISOString());
  }

  return { vaultToken: issueVaultSession(sessionHash, userId) };
}

/**
 * 把旧版 HMAC 校验值替换成浏览器新校验值，并保存包装后的数据密钥。
 * 服务端不接收主密码，也不解密历史条目。
 */
export function migrateVault(input: {
  verifier: string;
  wrappedDataKey: { encryptedPayload: string; iv: string; authTag: string };
}) {
  if (!readSetting("vault_salt")?.value) throw new Error("Vault is not initialized");
  const now = new Date().toISOString();
  db.transaction(() => {
    writeSetting("vault_verifier", input.verifier, now);
    writeSetting("vault_wrapped_key", JSON.stringify(input.wrappedDataKey), now);
  })();
}

/**
 * 主动锁定保险箱
 */
export function lockVault(vaultToken?: string): boolean {
  if (vaultToken && activeVaultSessions.delete(vaultToken)) {
    return true;
  }
  return false;
}

/** 退出登录或撤销某个登录会话时，同步失效它名下的全部保险箱许可。 */
export function revokeVaultSessionsForSession(sessionHash: string) {
  for (const [token, session] of activeVaultSessions.entries()) {
    if (session.sessionHash === sessionHash) activeVaultSessions.delete(token);
  }
}

/** 改密后撤销该账号其余登录会话对应的保险箱许可，当前会话可保留。 */
export function revokeVaultSessionsForUser(userId: string, exceptSessionHash?: string) {
  for (const [token, session] of activeVaultSessions.entries()) {
    if (session.userId === userId && session.sessionHash !== exceptSessionHash) {
      activeVaultSessions.delete(token);
    }
  }
}

/**
 * 注销并重置保险箱（清空所有凭据和主密码）
 */
export function resetVault(): void {
  activeVaultSessions.clear();
  db.transaction(() => {
    db.prepare("DELETE FROM vault_items").run();
    db.prepare(
      "DELETE FROM vault_settings WHERE key IN ('vault_salt', 'vault_verifier', 'vault_wrapped_key', 'vault_proof_hash')"
    ).run();
  })();
}

/**
 * 列表只返回元数据，服务端不解密。
 * 历史版本会把客户端生成的"预览"（含用户名、密钥首尾）存在 tags 字段里，
 * 这属于敏感信息，这里不再下发给浏览器。
 */
export function listVaultItems(search?: string, category?: string) {
  let sql = "SELECT * FROM vault_items";
  const conditions: string[] = [];
  const params: any[] = [];

  if (category && category !== "all") {
    conditions.push("category = ?");
    params.push(category);
  }

  if (search && search.trim()) {
    conditions.push("(service_name LIKE ? OR title LIKE ? OR tags LIKE ?)");
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }

  sql += " ORDER BY updated_at DESC";
  const records = db.prepare(sql).all(...params) as VaultItemRecord[];
  return records.map((record) => {
    return {
      id: record.id,
      category: record.category,
      serviceName: record.service_name,
      title: record.title,
      credentialType: record.credential_type,
      iconUrl: record.icon_url,
      tags: readTags(record.tags),
      createdAt: record.created_at,
      updatedAt: record.updated_at
    };
  });
}

function readTags(raw: string) {
  try {
    const parsed = JSON.parse(raw || "[]") as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
    if (parsed && typeof parsed === "object") {
      return Array.isArray((parsed as { tags?: unknown }).tags)
        ? (parsed as { tags: unknown[] }).tags.filter((item): item is string => typeof item === "string")
        : [];
    }
  } catch {
    return [];
  }
  return [];
}

/**
 * 返回密文包，由浏览器用本地数据密钥解密。
 */
export function getVaultItemDetail(id: string) {
  const record = db.prepare("SELECT * FROM vault_items WHERE id = ?").get(id) as VaultItemRecord | undefined;
  if (!record) {
    throw new Error("Vault item not found");
  }
  return {
    id: record.id,
    category: record.category,
    serviceName: record.service_name,
    title: record.title,
    credentialType: record.credential_type,
    iconUrl: record.icon_url,
    tags: readTags(record.tags),
    encryptedPayload: record.encrypted_payload,
    iv: record.iv,
    authTag: record.auth_tag,
    createdAt: record.created_at,
    updatedAt: record.updated_at
  };
}

/**
 * 只落库浏览器已经加密好的载荷。
 */
export function createVaultItem(input: VaultItemInput) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const tagsStr = JSON.stringify({ tags: input.tags || [] });
  db.prepare(
    `
    INSERT INTO vault_items (
      id, category, service_name, title, credential_type, icon_url,
      encrypted_payload, iv, auth_tag, tags, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    id,
    input.category || "ai_provider",
    input.serviceName,
    input.title,
    input.credentialType,
    input.iconUrl || "",
    input.encryptedPayload,
    input.iv,
    input.authTag,
    tagsStr,
    now,
    now
  );
  return getVaultItemDetail(id);
}

/**
 * 更新凭据
 */
export function updateVaultItem(id: string, input: Partial<VaultItemInput>) {
  const existing = db.prepare("SELECT * FROM vault_items WHERE id = ?").get(id) as VaultItemRecord | undefined;
  if (!existing) {
    throw new Error("Vault item not found");
  }

  const now = new Date().toISOString();
  const category = input.category ?? existing.category;
  const serviceName = input.serviceName ?? existing.service_name;
  const title = input.title ?? existing.title;
  const credentialType = input.credentialType ?? existing.credential_type;
  const iconUrl = input.iconUrl ?? existing.icon_url;
  const tagsStr = JSON.stringify({ tags: input.tags ?? readTags(existing.tags) });
  let encryptedPayload = existing.encrypted_payload;
  let iv = existing.iv;
  let authTag = existing.auth_tag;
  if (input.encryptedPayload && input.iv && input.authTag) {
    encryptedPayload = input.encryptedPayload;
    iv = input.iv;
    authTag = input.authTag;
  }
  db.prepare(
    `
    UPDATE vault_items SET
      category = ?, service_name = ?, title = ?, credential_type = ?,
      icon_url = ?, encrypted_payload = ?, iv = ?, auth_tag = ?,
      tags = ?, updated_at = ?
    WHERE id = ?
  `
  ).run(category, serviceName, title, credentialType, iconUrl, encryptedPayload, iv, authTag, tagsStr, now, id);
  return getVaultItemDetail(id);
}

/**
 * 删除凭据
 */
export function deleteVaultItem(id: string) {
  const info = db.prepare("DELETE FROM vault_items WHERE id = ?").run(id);
  return info.changes > 0;
}
