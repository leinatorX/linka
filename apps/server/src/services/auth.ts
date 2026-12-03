import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { db, type SessionRecord, type UserRecord } from "../db.js";

const SESSION_COOKIE_NAME = "linka_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const PASSWORD_ITERATIONS = 120000;
const PASSWORD_KEY_LENGTH = 32;

const selectUser = db.prepare("SELECT * FROM users ORDER BY created_at ASC LIMIT 1");
const selectUserByUsername = db.prepare("SELECT * FROM users WHERE username = ?");
const insertUser = db.prepare(`
  INSERT INTO users (id, username, avatar_url, password_hash, password_salt, must_change_password, created_at, updated_at)
  VALUES (@id, @username, @avatar_url, @password_hash, @password_salt, @must_change_password, @created_at, @updated_at)
`);
const updateUserCredentials = db.prepare(`
  UPDATE users
  SET username = @username,
      avatar_url = @avatar_url,
      password_hash = @password_hash,
      password_salt = @password_salt,
      must_change_password = 0,
      updated_at = @updated_at
  WHERE id = @id
`);
const updateUserMustChangePassword = db.prepare(`
  UPDATE users
  SET must_change_password = @must_change_password,
      updated_at = @updated_at
  WHERE id = @id
`);
const updateUserAvatar = db.prepare(`
  UPDATE users
  SET avatar_url = @avatar_url,
      updated_at = @updated_at
  WHERE id = @id
`);
const insertSession = db.prepare(`
  INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
  VALUES (@token_hash, @user_id, @expires_at, @created_at)
`);
const selectSessionWithUser = db.prepare(`
  SELECT
    sessions.token_hash,
    sessions.user_id,
    sessions.expires_at,
    sessions.created_at,
    users.id,
    users.username,
    users.avatar_url,
    users.password_hash,
    users.password_salt,
    users.must_change_password,
    users.created_at AS user_created_at,
    users.updated_at AS user_updated_at
  FROM sessions
  INNER JOIN users ON users.id = sessions.user_id
  WHERE sessions.token_hash = ?
`);
const deleteSession = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
// 真正改密后撤销该账号的其余登录会话，只保留当前这一个。
const deleteOtherSessions = db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?");
const deleteExpiredSessions = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");

export interface PublicUser {
  id: string;
  username: string;
  avatarUrl: string;
  /** 为真表示仍在使用初始口令，必须先改密才能使用业务功能。 */
  mustChangePassword: boolean;
}

interface SessionWithUserRecord extends SessionRecord {
  id: string;
  username: string;
  avatar_url: string;
  password_hash: string;
  password_salt: string;
  must_change_password: 0 | 1;
  user_created_at: string;
  user_updated_at: string;
}

function hashPassword(password: string, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, PASSWORD_ITERATIONS, PASSWORD_KEY_LENGTH, "sha256").toString("hex");
  return { hash, salt };
}

function verifyPassword(password: string, user: UserRecord) {
  if (typeof user.password_hash !== "string" || typeof user.password_salt !== "string") {
    return false;
  }
  if (!user.password_hash || !user.password_salt) {
    return false;
  }
  let expected: Buffer;
  let actual: Buffer;
  try {
    expected = Buffer.from(user.password_hash, "hex");
    actual = Buffer.from(hashPassword(password, user.password_salt).hash, "hex");
  } catch {
    return false;
  }
  if (expected.length === 0 || expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

export function verifyUserPassword(userId: string, password: string): boolean {
  const user = selectUser.get() as UserRecord | undefined;
  if (!user || user.id !== userId) return false;
  return verifyPassword(password, user);
}

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function parseCookie(header: string | undefined, name: string) {
  if (!header) {
    return "";
  }

  const parts = header.split(";");
  for (const part of parts) {
    const [rawKey, ...rawValue] = part.trim().split("=");
    if (rawKey === name) {
      // 畸形 Cookie（含非法百分号转义）按无会话处理，不能让解码异常变成 500。
      try {
        return decodeURIComponent(rawValue.join("="));
      } catch {
        return "";
      }
    }
  }
  return "";
}

function toPublicUser(user: UserRecord | SessionWithUserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    avatarUrl: user.avatar_url,
    mustChangePassword: Boolean(user.must_change_password)
  };
}

function serializeSessionCookie(token: string, maxAge?: number) {
  const secure = config.appUrl.startsWith("https://") ? "; Secure" : "";
  const maxAgePart = typeof maxAge === "number" ? `; Max-Age=${maxAge}` : "";
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/${maxAgePart}${secure}`;
}

export function clearSessionCookie() {
  return serializeSessionCookie("", 0);
}

export function initializeAuth() {
  const existing = selectUser.get() as UserRecord | undefined;
  if (existing) {
    const marked = ensureDefaultPasswordFlag(existing);
    const user = toPublicUser(marked ? { ...existing, must_change_password: 1 } : existing);
    claimLegacyOwner(user.id);
    return user;
  }

  const now = new Date().toISOString();
  const password = hashPassword(config.defaultPassword);
  const record: UserRecord = {
    id: crypto.randomUUID(),
    username: config.defaultUsername,
    avatar_url: "",
    password_hash: password.hash,
    password_salt: password.salt,
    // 首次创建必然使用初始口令，强制用户先改密。
    must_change_password: 1,
    created_at: now,
    updated_at: now
  };
  insertUser.run(record);
  claimLegacyOwner(record.id);
  return toPublicUser(record);
}

export function getPrimaryUserId() {
  const user = selectUser.get() as UserRecord | undefined;
  return user?.id ?? "";
}

/** 把升级前没有归属的数据挂到首个账号，只执行一次空归属回填。 */
function claimLegacyOwner(userId: string) {
  for (const table of ["bookmarks", "categories", "assistant_conversations", "agent_rules"]) {
    db.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ''`).run(userId);
  }
}

/**
 * 存量数据库升级后，检查当前账号是否仍在使用初始口令。
 * 若仍匹配默认口令则打上强制改密标记，避免老部署绕过改密流程。
 * @returns 是否新打上了强制改密标记。
 */
function ensureDefaultPasswordFlag(user: UserRecord) {
  if (user.must_change_password) {
    return false;
  }

  const stillDefault = verifyPassword(config.defaultPassword, user);
  if (!stillDefault) {
    return false;
  }

  updateUserMustChangePassword.run({
    must_change_password: 1,
    updated_at: new Date().toISOString(),
    id: user.id
  });

  return true;
}

export function getSessionFromRequest(request: FastifyRequest) {
  const token = parseCookie(request.headers.cookie, SESSION_COOKIE_NAME);
  if (!token) {
    return null;
  }

  const row = selectSessionWithUser.get(hashToken(token)) as SessionWithUserRecord | undefined;
  if (!row) {
    return null;
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    deleteSession.run(row.token_hash);
    return null;
  }

  return {
    tokenHash: row.token_hash,
    user: toPublicUser(row)
  };
}

export function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const session = getSessionFromRequest(request);
  if (!session) {
    // 带上稳定错误码：前端据此区分"登录失效"与"保险箱锁定"（后者也是 401）。
    reply.code(401).send({ message: "请先登录", code: "UNAUTHENTICATED" });
    return null;
  }
  return session.user;
}

/**
 * 业务接口的鉴权入口：除会话有效外，还要求账号已完成改密。
 * 处于强制改密状态的用户只能访问改密相关接口。
 */
export function requireAuthWithPasswordChanged(request: FastifyRequest, reply: FastifyReply) {
  const user = requireAuth(request, reply);
  if (!user) {
    return null;
  }

  if (user.mustChangePassword) {
    reply
      .code(403)
      .send({ message: "当前仍在使用初始密码，请先修改密码后再使用该功能。", code: "MUST_CHANGE_PASSWORD" });
    return null;
  }

  return user;
}

export function login(username: string, password: string, rememberSession: boolean) {
  const user = selectUserByUsername.get(username) as UserRecord | undefined;
  if (!user || !verifyPassword(password, user)) {
    return null;
  }

  const now = new Date();
  deleteExpiredSessions.run(now.toISOString());
  const token = crypto.randomBytes(32).toString("base64url");
  insertSession.run({
    token_hash: hashToken(token),
    user_id: user.id,
    expires_at: new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000).toISOString(),
    created_at: now.toISOString()
  });

  return {
    user: toPublicUser(user),
    cookie: serializeSessionCookie(token, rememberSession ? SESSION_MAX_AGE_SECONDS : undefined)
  };
}

export function logout(request: FastifyRequest) {
  const token = parseCookie(request.headers.cookie, SESSION_COOKIE_NAME);
  if (token) {
    deleteSession.run(hashToken(token));
  }
}

export const PASSWORD_MIN_LENGTH = 8;

export type UpdateCredentialsResult =
  | { status: "not_found" }
  | { status: "invalid_password" }
  | { status: "invalid_username" }
  | { status: "password_required" }
  | { status: "weak_password" }
  | { status: "same_password" }
  | { status: "updated"; user: PublicUser; passwordChanged: boolean };

/**
 * 修改账号信息。
 *
 * 关键约束：
 * - 新密码不做裁剪。首尾空格属于密码本身，裁剪会让"只输入空格"的请求被当成"不改密码"，
 *   却照样清除强制改密标记。
 * - 处于强制改密状态时必须真正更换密码，且新密码不能与当前密码或初始口令相同；
 *   只有密码确实变化才清除标记。
 * - 改密成功后撤销该账号其余登录会话，防止旧会话在标记解除后继续访问。
 */
export function updateCredentials(
  userId: string,
  input: { currentPassword: string; username: string; avatarUrl?: string; newPassword?: string },
  currentSessionHash?: string
): UpdateCredentialsResult {
  const current = selectUser.get() as UserRecord | undefined;
  if (!current || current.id !== userId) {
    return { status: "not_found" as const };
  }

  if (!verifyPassword(input.currentPassword, current)) {
    return { status: "invalid_password" as const };
  }

  const username = input.username.trim();
  if (username.length < 3) {
    return { status: "invalid_username" as const };
  }

  const newPassword = input.newPassword;
  if (!newPassword && current.must_change_password) {
    return { status: "password_required" as const };
  }
  if (newPassword) {
    // 长度按原文计算，但纯空白组成的密码同样视为弱密码，避免一串空格绕过最小长度。
    if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.trim().length < PASSWORD_MIN_LENGTH) {
      return { status: "weak_password" as const };
    }
    if (newPassword === config.defaultPassword || verifyPassword(newPassword, current)) {
      return { status: "same_password" as const };
    }
  }

  const password = newPassword
    ? hashPassword(newPassword)
    : {
        hash: current.password_hash,
        salt: current.password_salt
      };
  const passwordChanged = Boolean(newPassword);
  const next: UserRecord = {
    id: current.id,
    username,
    avatar_url: input.avatarUrl?.trim() ?? current.avatar_url,
    password_hash: password.hash,
    password_salt: password.salt,
    // 只改用户名或头像时保留原有标记，避免未真正改密就解除强制改密。
    must_change_password: passwordChanged ? 0 : current.must_change_password,
    created_at: current.created_at,
    updated_at: new Date().toISOString()
  };

  updateUserCredentials.run(next);

  if (passwordChanged) {
    deleteOtherSessions.run(current.id, currentSessionHash ?? "");
  }

  return {
    status: "updated",
    user: toPublicUser(next),
    passwordChanged
  };
}

export function updateAvatar(userId: string, avatarUrl: string) {
  const current = selectUser.get() as UserRecord | undefined;
  if (!current || current.id !== userId) {
    return null;
  }

  const next: UserRecord = {
    ...current,
    avatar_url: avatarUrl.trim(),
    updated_at: new Date().toISOString()
  };
  updateUserAvatar.run({
    id: next.id,
    avatar_url: next.avatar_url,
    updated_at: next.updated_at
  });
  return toPublicUser(next);
}
