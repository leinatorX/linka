// 保险箱只在浏览器内派生密钥并加解密。
// 服务端只保存密文、校验盐和包装后的数据密钥，进程内存里不留主密码或明文。

const PBKDF2_ITERATIONS = 100_000;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const VERIFIER_MESSAGE = "LINKA_VAULT_MASTER_KEY_VERIFIER";
const UNLOCK_PROOF_MESSAGE = "LINKA_VAULT_UNLOCK_PROOF";

export interface VaultCipher {
  encryptedPayload: string;
  iv: string;
  authTag: string;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function requireSubtleCrypto() {
  if (!globalThis.crypto?.subtle) {
    throw new Error("当前访问未处于安全上下文（HTTPS 或 localhost），浏览器已禁用加密能力，无法解锁或操作保险箱。");
  }
  return globalThis.crypto.subtle;
}

/** 将原始 32 字节密钥导入为不可导出的 AES-GCM CryptoKey。 */
export async function importAesKey(raw: Uint8Array) {
  const subtle = requireSubtleCrypto();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return subtle.importKey("raw", copy, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** 用主密码派生不可导出的 256 位密钥。salt 为十六进制。 */
export async function deriveVaultKey(masterPassword: string, saltHex: string): Promise<CryptoKey> {
  return deriveRawKey(masterPassword, Uint8Array.from(hexToBytes(saltHex)), false);
}

/** 兼容旧版服务端：0.3.5 将十六进制 salt 字符串按 UTF-8 传给 Node pbkdf2Sync，需使用同等 UTF-8 字节派生。 */
export async function deriveLegacyRawKey(masterPassword: string, saltHex: string) {
  const subtle = requireSubtleCrypto();
  const key = await deriveRawKey(masterPassword, new TextEncoder().encode(saltHex), true);
  return new Uint8Array(await subtle.exportKey("raw", key));
}

async function deriveRawKey(masterPassword: string, saltBytes: Uint8Array, extractable: boolean) {
  const subtle = requireSubtleCrypto();
  const material = await subtle.importKey("raw", new TextEncoder().encode(masterPassword), "PBKDF2", false, [
    "deriveBits"
  ]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", salt: Uint8Array.from(saltBytes), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    material,
    KEY_BYTES * 8
  );
  return subtle.importKey("raw", bits, "AES-GCM", extractable, ["encrypt", "decrypt"]);
}

export function generateSalt() {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
}

export function generateDataKey() {
  return crypto.getRandomValues(new Uint8Array(KEY_BYTES));
}

async function encryptBytes(key: CryptoKey, plain: Uint8Array): Promise<VaultCipher> {
  const subtle = requireSubtleCrypto();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, Uint8Array.from(plain)));
  const ciphertext = sealed.slice(0, -16);
  const authTag = sealed.slice(-16);
  return {
    encryptedPayload: bytesToBase64(ciphertext),
    iv: bytesToBase64(iv),
    authTag: bytesToBase64(authTag)
  };
}

async function decryptBytes(key: CryptoKey, cipher: VaultCipher) {
  const subtle = requireSubtleCrypto();
  const ciphertext = base64ToBytes(cipher.encryptedPayload);
  const authTag = base64ToBytes(cipher.authTag);
  const combined = new Uint8Array(ciphertext.length + authTag.length);
  combined.set(ciphertext);
  combined.set(authTag, ciphertext.length);
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(cipher.iv) }, key, combined));
}

/** 生成只能用同一主密码密钥解开的校验值，避免把密钥摘要发给服务端。 */
export async function createVaultVerifier(key: CryptoKey) {
  const cipher = await encryptBytes(key, new TextEncoder().encode(VERIFIER_MESSAGE));
  return `${cipher.iv}.${cipher.authTag}.${cipher.encryptedPayload}`;
}

/**
 * 由主密码确定性派生解锁证明：HMAC-SHA256(主密钥原始字节, 固定文本) 的十六进制。
 * 同一主密码与盐始终得到同一结果，服务端只保存它的 SHA-256 并用于比对，
 * 这样解锁许可只能由真正持有主密码的一方获得，而主密码本身不出浏览器。
 */
export async function computeUnlockProof(masterPassword: string, saltHex: string): Promise<string> {
  const subtle = requireSubtleCrypto();
  const masterKey = await deriveRawKey(masterPassword, Uint8Array.from(hexToBytes(saltHex)), true);
  const raw = new Uint8Array(await subtle.exportKey("raw", masterKey));
  const hmacKey = await subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await subtle.sign("HMAC", hmacKey, new TextEncoder().encode(UNLOCK_PROOF_MESSAGE)));
  return bytesToHex(signature);
}

export async function verifyVaultKey(key: CryptoKey, verifier: string) {
  if (!verifier.includes(".")) return false;
  try {
    const [iv, authTag, encryptedPayload] = verifier.split(".");
    if (!iv || !authTag || !encryptedPayload) return false;
    const plain = await decryptBytes(key, { iv, authTag, encryptedPayload });
    return new TextDecoder().decode(plain) === VERIFIER_MESSAGE;
  } catch {
    return false;
  }
}

/** 旧版校验值是 HMAC-SHA256(主密码原始密钥, 固定文本)，64 位十六进制。 */
export async function verifyLegacyVaultKey(rawKey: Uint8Array, verifier: string) {
  if (!/^[0-9a-f]{64}$/i.test(verifier)) return false;
  const subtle = requireSubtleCrypto();
  const hmacKey = await subtle.importKey("raw", Uint8Array.from(rawKey), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ]);
  const signature = new Uint8Array(await subtle.sign("HMAC", hmacKey, new TextEncoder().encode(VERIFIER_MESSAGE)));
  const actual = bytesToHex(signature);
  if (actual.length !== verifier.length) return false;
  let mismatch = 0;
  for (let index = 0; index < actual.length; index += 1)
    mismatch |= actual.charCodeAt(index) ^ verifier.charCodeAt(index);
  return mismatch === 0;
}

export async function encryptPayload(payload: Record<string, unknown>, key: CryptoKey): Promise<VaultCipher> {
  return encryptBytes(key, new TextEncoder().encode(JSON.stringify(payload)));
}

export async function decryptPayload<T>(cipher: VaultCipher, key: CryptoKey): Promise<T> {
  const plain = await decryptBytes(key, cipher);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

/** 用主密码密钥包装随机数据密钥，服务端只存这层密文。 */
export async function wrapDataKey(dataKey: Uint8Array, masterKey: CryptoKey) {
  return encryptBytes(masterKey, dataKey);
}

export async function unwrapDataKey(cipher: VaultCipher, masterKey: CryptoKey) {
  const raw = await decryptBytes(masterKey, cipher);
  return importAesKey(raw);
}
