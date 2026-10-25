import { db } from "../db.js";
import type { VaultItemRecord, VaultSettingRecord } from "../db.js";
import crypto from "node:crypto";

// 服务端不保存主密码、数据密钥或条目明文。
// 解锁只是一条无密钥的短时许可，真正的解密发生在浏览器。
const activeVaultSessions = new Map<string, number>();
const VAULT_SESSION_TTL_MS = 15 * 60 * 1000;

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
  preview?: string;
}

function cleanExpiredSessions() {
  const now = Date.now();
  for (const [token, expiresAt] of activeVaultSessions.entries()) {
    if (expiresAt < now) {
      activeVaultSessions.delete(token);
    }
  }
}

function touchSession(token: string) {
  activeVaultSessions.set(token, Date.now() + VAULT_SESSION_TTL_MS);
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
export function getVaultStatus(vaultToken?: string): {
  isInitialized: boolean;
  isUnlocked: boolean;
  salt?: string;
  verifier?: string;
  wrappedDataKey?: { encryptedPayload: string; iv: string; authTag: string };
} {
  cleanExpiredSessions();

  const salt = readSetting("vault_salt")?.value ?? "";
  const verifier = readSetting("vault_verifier")?.value ?? "";
  const wrapped = readSetting("vault_wrapped_key")?.value ?? "";
  const isInitialized = Boolean(salt && verifier);
  const isUnlocked = Boolean(vaultToken && (activeVaultSessions.get(vaultToken) ?? 0) > Date.now());
  if (vaultToken && !isUnlocked) activeVaultSessions.delete(vaultToken);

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
    ...(salt ? { salt } : {}),
    ...(verifier ? { verifier } : {}),
    ...(wrappedDataKey ? { wrappedDataKey } : {})
  };
}

/**
 * 只确认会话还活着，不返回任何密钥材料。
 */
export function hasVaultSession(vaultToken?: string): boolean {
  if (!vaultToken) return false;
  cleanExpiredSessions();
  const expiresAt = activeVaultSessions.get(vaultToken);
  if (!expiresAt || expiresAt < Date.now()) {
    activeVaultSessions.delete(vaultToken);
    return false;
  }
  touchSession(vaultToken);
  return true;
}

/**
 * 保存浏览器已经派生好的盐、校验值和包装数据密钥。
 */
export function setupVault(input: {
  salt: string;
  verifier: string;
  wrappedDataKey: { encryptedPayload: string; iv: string; authTag: string };
}): { vaultToken: string } {
  if (readSetting("vault_salt")?.value) {
    throw new Error("Vault is already initialized");
  }
  const now = new Date().toISOString();
  db.transaction(() => {
    writeSetting("vault_salt", input.salt, now);
    writeSetting("vault_verifier", input.verifier, now);
    writeSetting("vault_wrapped_key", JSON.stringify(input.wrappedDataKey), now);
  })();

  const vaultToken = crypto.randomBytes(32).toString("base64url");
  touchSession(vaultToken);
  return { vaultToken };
}

/**
 * 浏览器已在本地校验主密码后，服务端只登记一次无密钥会话。
 */
export function unlockVault(): { vaultToken: string } {
  if (!readSetting("vault_salt")?.value || !readSetting("vault_verifier")?.value) {
    throw new Error("Vault is not initialized");
  }
  const vaultToken = crypto.randomBytes(32).toString("base64url");
  touchSession(vaultToken);
  return { vaultToken };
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

/**
 * 注销并重置保险箱（清空所有凭据和主密码）
 */
export function resetVault(): void {
  activeVaultSessions.clear();
  db.transaction(() => {
    db.prepare("DELETE FROM vault_items").run();
    db.prepare("DELETE FROM vault_settings WHERE key IN ('vault_salt', 'vault_verifier', 'vault_wrapped_key')").run();
  })();
}

/**
 * 列表只返回客户端预先算好的遮罩，服务端不再解密。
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
    let preview = "";
    if (record.tags) {
      try {
        const parsed = JSON.parse(record.tags) as unknown;
        if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed) &&
          typeof (parsed as { preview?: unknown }).preview === "string"
        ) {
          preview = (parsed as { preview: string }).preview;
        }
      } catch {
        preview = "";
      }
    }
    return {
      id: record.id,
      category: record.category,
      serviceName: record.service_name,
      title: record.title,
      credentialType: record.credential_type,
      iconUrl: record.icon_url,
      tags: readTags(record.tags),
      preview,
      createdAt: record.created_at,
      updatedAt: record.updated_at
    };
  });
}

function readTags(raw: string) {
  return readStoredMeta(raw).tags;
}

function readStoredMeta(raw: string): { tags: string[]; preview: string } {
  try {
    const parsed = JSON.parse(raw || "[]") as unknown;
    if (Array.isArray(parsed)) {
      return { tags: parsed.filter((item): item is string => typeof item === "string"), preview: "" };
    }
    if (parsed && typeof parsed === "object") {
      const tags = Array.isArray((parsed as { tags?: unknown }).tags)
        ? (parsed as { tags: unknown[] }).tags.filter((item): item is string => typeof item === "string")
        : [];
      const preview =
        typeof (parsed as { preview?: unknown }).preview === "string" ? (parsed as { preview: string }).preview : "";
      return { tags, preview };
    }
  } catch {
    return { tags: [], preview: "" };
  }
  return { tags: [], preview: "" };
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
    preview: readStoredMeta(record.tags).preview,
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
  const tagsStr = JSON.stringify({ tags: input.tags || [], preview: input.preview || "" });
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
  const currentMeta = readStoredMeta(existing.tags);
  const tagsStr = JSON.stringify({
    tags: input.tags ?? currentMeta.tags,
    preview: input.preview ?? currentMeta.preview
  });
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
