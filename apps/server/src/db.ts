import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";

export interface BookmarkRecord {
  id: string;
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
  name: string;
  slug: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AssistantConversationRecord {
  id: string;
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

db.exec(`
  CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    normalized_url TEXT NOT NULL UNIQUE,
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
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE,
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
db.exec("CREATE INDEX IF NOT EXISTS idx_bookmarks_show_on_home ON bookmarks(show_on_home)");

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
const selectAllBookmarkVectors = db.prepare("SELECT * FROM bookmark_vectors");
const deleteBookmarkVector = db.prepare("DELETE FROM bookmark_vectors WHERE bookmark_id = ?");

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

export function getAllBookmarkVectorRecords(): BookmarkVectorRecord[] {
  return selectAllBookmarkVectors.all() as BookmarkVectorRecord[];
}

export function deleteBookmarkVectorRecord(bookmarkId: string) {
  return deleteBookmarkVector.run(bookmarkId).changes > 0;
}
