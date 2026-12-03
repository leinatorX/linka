import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";

export interface BookmarkRecord {
  id: string;
  user_id: string;
  url: string;
  normalized_url: string;
  title: string;
  description: string;
  summary: string;
  domain: string;
  favicon_url: string;
  cover_image_url: string;
  category: string;
  pinned: 0 | 1;
  show_on_home: 0 | 1;
  archived: 0 | 1;
  source: string;
  created_at: string;
  updated_at: string;
}

export interface BookmarkVectorRecord {
  bookmark_id: string;
  embedding_json: string;
  updated_at: string;
}

export interface CategoryRecord {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AssistantConversationRecord {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface AssistantMessageRecord {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export interface UserRecord {
  id: string;
  username: string;
  avatar_url: string;
  password_hash: string;
  password_salt: string;
  must_change_password: 0 | 1;
  created_at: string;
  updated_at: string;
}

export interface SessionRecord {
  token_hash: string;
  user_id: string;
  expires_at: string;
  created_at: string;
}

export interface VaultItemRecord {
  id: string;
  category: string;
  service_name: string;
  title: string;
  credential_type: string;
  icon_url: string;
  encrypted_payload: string;
  iv: string;
  auth_tag: string;
  tags: string;
  created_at: string;
  updated_at: string;
}

export interface VaultSettingRecord {
  key: string;
  value: string;
  updated_at: string;
}

export interface AgentRuleRecord {
  id: string;
  user_id: string;
  title: string;
  rule_type: string;
  category: string;
  description: string;
  content: string;
  tags: string;
  is_pinned: 0 | 1;
  created_at: string;
  updated_at: string;
}

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma("journal_mode = WAL");
// better-sqlite3 的构建默认开启外键，这里显式声明，避免依赖编译期默认值：
// 书签删除级联清理向量、会话删除级联清理消息都依赖它。
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    normalized_url TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT '',
    favicon_url TEXT NOT NULL DEFAULT '',
    cover_image_url TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '未分类',
    pinned INTEGER NOT NULL DEFAULT 0,
    show_on_home INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'web',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bookmarks_created_at ON bookmarks(created_at);
  CREATE INDEX IF NOT EXISTS idx_bookmarks_category ON bookmarks(category);
  CREATE INDEX IF NOT EXISTS idx_bookmarks_archived ON bookmarks(archived);

  CREATE TABLE IF NOT EXISTS bookmark_vectors (
    bookmark_id TEXT PRIMARY KEY,
    embedding_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(bookmark_id) REFERENCES bookmarks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_categories_sort_order ON categories(sort_order);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assistant_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_assistant_conversations_updated_at ON assistant_conversations(updated_at);

  CREATE TABLE IF NOT EXISTS assistant_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(conversation_id) REFERENCES assistant_conversations(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_assistant_messages_conversation_id ON assistant_messages(conversation_id, created_at);

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    avatar_url TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS vault_items (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL DEFAULT 'ai_provider',
    service_name TEXT NOT NULL,
    title TEXT NOT NULL,
    credential_type TEXT NOT NULL,
    icon_url TEXT NOT NULL DEFAULT '',
    encrypted_payload TEXT NOT NULL,
    iv TEXT NOT NULL,
    auth_tag TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_vault_items_service ON vault_items(service_name);
  CREATE INDEX IF NOT EXISTS idx_vault_items_category ON vault_items(category);

  CREATE TABLE IF NOT EXISTS vault_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_rules (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    rule_type TEXT NOT NULL DEFAULT 'agents_md',
    category TEXT NOT NULL DEFAULT 'general',
    description TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_agent_rules_rule_type ON agent_rules(rule_type);
  CREATE INDEX IF NOT EXISTS idx_agent_rules_category ON agent_rules(category);
  CREATE INDEX IF NOT EXISTS idx_agent_rules_updated_at ON agent_rules(updated_at);
`);

const bookmarkColumns = db.prepare("PRAGMA table_info(bookmarks)").all() as Array<{ name: string }>;
const bookmarkColumnNames = new Set(bookmarkColumns.map((column) => column.name));
if (!bookmarkColumnNames.has("show_on_home")) {
  db.exec(`
    ALTER TABLE bookmarks ADD COLUMN show_on_home INTEGER NOT NULL DEFAULT 0;
  `);
}
if (!bookmarkColumnNames.has("user_id")) {
  db.exec("ALTER TABLE bookmarks ADD COLUMN user_id TEXT NOT NULL DEFAULT ''");
}

const BOOKMARKS_TABLE_SQL = `
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  domain TEXT NOT NULL DEFAULT '',
  favicon_url TEXT NOT NULL DEFAULT '',
  cover_image_url TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '未分类',
  pinned INTEGER NOT NULL DEFAULT 0,
  show_on_home INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'web',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
`;

function countRows(table: "bookmarks" | "bookmarks_owner_scope") {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return row.count;
}

/**
 * 用临时表替换书签主表。
 *
 * 必须按 SQLite 官方表重建流程执行：
 * 1) 外键只能在事务外关闭——开着外键时 DROP TABLE 会级联删光 bookmark_vectors；
 * 2) 交换过程放在事务内，中断自动回滚，不会留下"旧表已删、新表未改名"的半成品；
 * 3) 提交前做外键检查，不通过就整体回滚。
 */
function swapBookmarksTable(copyFromBookmarks: boolean) {
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      if (copyFromBookmarks) {
        db.exec(`CREATE TABLE bookmarks_owner_scope (${BOOKMARKS_TABLE_SQL});`);
        db.exec(`
          INSERT INTO bookmarks_owner_scope (
            id, user_id, url, normalized_url, title, description, summary, domain, favicon_url,
            cover_image_url, category, pinned, show_on_home, archived, source, created_at, updated_at
          )
          SELECT id, user_id, url, normalized_url, title, description, summary, domain, favicon_url,
            cover_image_url, category, pinned, show_on_home, archived, source, created_at, updated_at
          FROM bookmarks;
        `);
      }
      db.exec("DROP TABLE bookmarks;");
      db.exec("ALTER TABLE bookmarks_owner_scope RENAME TO bookmarks;");
      const violations = db.prepare("PRAGMA foreign_key_check").all();
      if (violations.length > 0) {
        throw new Error(`书签表重建后外键检查未通过（${violations.length} 处），已回滚`);
      }
    })();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

/**
 * 旧版本把 normalized_url 做成全表唯一，第二个账号无法收藏同一个链接。
 重建为"用户 + URL"唯一。
 *
 * 优先处理方式：若唯一性来自独立的 CREATE UNIQUE INDEX，直接删掉该索引即可，不碰表数据。
 只有唯一性来自表级 UNIQUE 约束时才需要重建表。
 */
const bookmarkIndexes = db.prepare("PRAGMA index_list(bookmarks)").all() as Array<{
  name: string;
  unique: number;
  origin: string;
}>;
const globalUrlUnique = bookmarkIndexes.find((index) => {
  if (!index.unique || index.name === "idx_bookmarks_user_normalized_url") return false;
  // 索引名来自数据库元数据，用表值函数绑定参数，避免特殊字符导致语句无法解析。
  const columns = db.prepare("SELECT name FROM pragma_index_info(?)").all(index.name) as Array<{ name: string }>;
  return columns.length === 1 && columns[0]?.name === "normalized_url";
});

// 旧版迁移没有事务保护：若上次启动中断在 DROP TABLE 之后，会残留 bookmarks_owner_scope，
// 而 bookmarks 在本次启动时已被 CREATE TABLE IF NOT EXISTS 重建成空表。此时用临时表恢复数据。
const leftoverOwnerScope = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'bookmarks_owner_scope'")
  .get();
if (leftoverOwnerScope && countRows("bookmarks") === 0 && countRows("bookmarks_owner_scope") > 0) {
  // 临时表里就是上次中断前复制出来的数据，直接换表即可。
  swapBookmarksTable(false);
} else if (leftoverOwnerScope) {
  // 主表仍有数据说明中断发生在 DROP 之前，临时表只是半成品，直接丢弃。
  db.exec("DROP TABLE bookmarks_owner_scope");
}

if (globalUrlUnique) {
  if (globalUrlUnique.origin === "c") {
    // origin = c 表示由 CREATE INDEX 创建，可以直接删除再建新的组合唯一索引。
    db.exec(`DROP INDEX "${globalUrlUnique.name.replace(/"/g, '""')}"`);
  } else {
    // 表级 UNIQUE 约束无法单独删除，只能重建表。按 SQLite 官方流程执行：
    // 关闭外键是关键，否则 DROP TABLE 会级联删光 bookmark_vectors。
    swapBookmarksTable(true);
  }
}
// 重建或恢复表后，建表阶段创建的索引会随旧表一起消失，这里统一补齐（IF NOT EXISTS 保证幂等）。
db.exec("CREATE INDEX IF NOT EXISTS idx_bookmarks_created_at ON bookmarks(created_at)");
db.exec("CREATE INDEX IF NOT EXISTS idx_bookmarks_category ON bookmarks(category)");
db.exec("CREATE INDEX IF NOT EXISTS idx_bookmarks_archived ON bookmarks(archived)");
db.exec("CREATE INDEX IF NOT EXISTS idx_bookmarks_show_on_home ON bookmarks(show_on_home)");
db.exec("CREATE INDEX IF NOT EXISTS idx_bookmarks_user_id ON bookmarks(user_id)");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bookmarks_user_normalized_url ON bookmarks(user_id, normalized_url)");

function ensureOwnerColumn(table: "categories" | "assistant_conversations" | "agent_rules") {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "user_id")) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`);
  }
}

ensureOwnerColumn("categories");
ensureOwnerColumn("assistant_conversations");
ensureOwnerColumn("agent_rules");
db.exec("CREATE INDEX IF NOT EXISTS idx_categories_user_id ON categories(user_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_assistant_conversations_user_id ON assistant_conversations(user_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_agent_rules_user_id ON agent_rules(user_id)");

const firstUser = db.prepare("SELECT id FROM users ORDER BY created_at ASC LIMIT 1").get() as
  { id: string } | undefined;
if (firstUser?.id) {
  // 旧版本是单账号库，存量数据没有归属。升级时全部归到最早的账号，避免登录后数据突然消失。
  for (const table of ["bookmarks", "categories", "assistant_conversations", "agent_rules"]) {
    db.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ''`).run(firstUser.id);
  }
}

const userColumns = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
const userColumnNames = new Set(userColumns.map((column) => column.name));
if (!userColumnNames.has("avatar_url")) {
  db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''");
}
if (!userColumnNames.has("must_change_password")) {
  db.exec("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0");
}

export function toBookmark(record: BookmarkRecord) {
  return {
    id: record.id,
    url: record.url,
    normalizedUrl: record.normalized_url,
    title: record.title,
    description: record.description,
    summary: record.summary,
    domain: record.domain,
    faviconUrl: record.favicon_url,
    coverImageUrl: record.cover_image_url,
    category: record.category,
    pinned: Boolean(record.pinned),
    showOnHome: Boolean(record.show_on_home),
    archived: Boolean(record.archived),
    source: record.source,
    createdAt: record.created_at,
    updatedAt: record.updated_at
  };
}

export function toAssistantConversation(record: AssistantConversationRecord) {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.created_at,
    updatedAt: record.updated_at
  };
}

export function toAssistantMessage(record: AssistantMessageRecord) {
  return {
    id: record.id,
    conversationId: record.conversation_id,
    role: record.role,
    content: record.content,
    createdAt: record.created_at
  };
}

export function toAgentRule(record: AgentRuleRecord) {
  return {
    id: record.id,
    title: record.title,
    ruleType: record.rule_type,
    category: record.category,
    description: record.description,
    content: record.content,
    tags: JSON.parse(record.tags || "[]"),
    isPinned: Boolean(record.is_pinned),
    createdAt: record.created_at,
    updatedAt: record.updated_at
  };
}

const insertBookmarkVector = db.prepare(`
  INSERT INTO bookmark_vectors (bookmark_id, embedding_json, updated_at)
  VALUES (@bookmark_id, @embedding_json, @updated_at)
  ON CONFLICT(bookmark_id) DO UPDATE SET
    embedding_json = excluded.embedding_json,
    updated_at = excluded.updated_at
`);

const selectBookmarkVector = db.prepare("SELECT * FROM bookmark_vectors WHERE bookmark_id = ?");
const deleteBookmarkVector = db.prepare("DELETE FROM bookmark_vectors WHERE bookmark_id = ?");

export function getAllBookmarkVectorRecords(bookmarkIds: string[] = []): BookmarkVectorRecord[] {
  if (!bookmarkIds.length) return [];
  const placeholders = bookmarkIds.map(() => "?").join(", ");
  return db
    .prepare(`SELECT * FROM bookmark_vectors WHERE bookmark_id IN (${placeholders})`)
    .all(...bookmarkIds) as BookmarkVectorRecord[];
}

export function upsertBookmarkVectorRecord(bookmarkId: string, embedding: number[]) {
  const now = new Date().toISOString();
  insertBookmarkVector.run({
    bookmark_id: bookmarkId,
    embedding_json: JSON.stringify(embedding),
    updated_at: now
  });
}

export function getBookmarkVectorRecord(bookmarkId: string): BookmarkVectorRecord | undefined {
  return selectBookmarkVector.get(bookmarkId) as BookmarkVectorRecord | undefined;
}

export function deleteBookmarkVectorRecord(bookmarkId: string) {
  return deleteBookmarkVector.run(bookmarkId).changes > 0;
}
