import { afterAll, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dbPath = path.join(os.tmpdir(), `linka-migration-${process.pid}-${Date.now()}.sqlite`);

vi.mock("../config.js", () => ({
  config: {
    dbPath,
    appUrl: "http://localhost",
    defaultUsername: "admin",
    defaultPassword: "linka123456",
    apiToken: "",
    openaiApiKey: "",
    openaiBaseUrl: "http://localhost",
    openaiModel: "test"
  }
}));

/**
 * 先按旧版结构建库：normalized_url 是表级 UNIQUE 约束，并且已经写入了一条书签向量。
 * 迁移脚本随后在导入 db.js 时运行。
 */
const legacy = new Database(dbPath);
legacy.exec(`
  CREATE TABLE bookmarks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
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
  CREATE TABLE bookmark_vectors (
    bookmark_id TEXT PRIMARY KEY,
    embedding_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(bookmark_id) REFERENCES bookmarks(id) ON DELETE CASCADE
  );
`);
const now = new Date().toISOString();
legacy
  .prepare(
    `INSERT INTO bookmarks (
      id, user_id, url, normalized_url, title, description, summary, domain, favicon_url,
      cover_image_url, category, pinned, show_on_home, archived, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '', '', '', '', '', '未分类', 0, 0, 0, 'web', ?, ?)`
  )
  .run("bm-1", "user-1", "https://example.com/a", "https://example.com/a", "示例书签", now, now);
legacy
  .prepare("INSERT INTO bookmark_vectors (bookmark_id, embedding_json, updated_at) VALUES (?, ?, ?)")
  .run("bm-1", "[0.1,0.2,0.3]", now);
legacy.close();

const { db } = await import("../db.js");

describe("旧库升级迁移", () => {
  afterAll(() => {
    db.close();
    for (const suffix of ["", "-wal", "-shm"]) {
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    }
  });

  it("重建书签表后向量数据不丢失", () => {
    const bookmarks = db.prepare("SELECT * FROM bookmarks").all() as Array<{ id: string }>;
    expect(bookmarks).toHaveLength(1);
    expect(bookmarks[0].id).toBe("bm-1");

    // 关键断言：旧版重建会级联删光向量，升级后必须仍然存在。
    const vectors = db.prepare("SELECT * FROM bookmark_vectors").all() as Array<{ bookmark_id: string }>;
    expect(vectors).toHaveLength(1);
    expect(vectors[0].bookmark_id).toBe("bm-1");
  });

  it("外键保持开启，且新组合唯一索引生效", () => {
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);

    const indexes = db.prepare("PRAGMA index_list(bookmarks)").all() as Array<{ name: string; unique: number }>;
    const comboIndex = indexes.find((index) => index.name === "idx_bookmarks_user_normalized_url");
    expect(comboIndex?.unique).toBe(1);

    // 同一用户重复的规范化地址会被拒绝，不同用户则允许。
    expect(() =>
      db
        .prepare(
          `INSERT INTO bookmarks (
            id, user_id, url, normalized_url, title, description, summary, domain, favicon_url,
            cover_image_url, category, pinned, show_on_home, archived, source, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '', '', '', '', '', '未分类', 0, 0, 0, 'web', ?, ?)`
        )
        .run("bm-2", "user-1", "https://example.com/a/", "https://example.com/a", "重复", now, now)
    ).toThrow();
  });
});
