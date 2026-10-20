import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "node:crypto";

const { mockStmts } = vi.hoisted(() => ({
  mockStmts: {} as Record<string, { get: any; run: any; all: any }>
}));

function getMockStmt(queryPart: string) {
  const key = Object.keys(mockStmts).find((k) => k.includes(queryPart));
  if (!key) throw new Error("Query not found: " + queryPart);
  return mockStmts[key];
}

vi.mock("../db.js", () => {
  const mDb = {
    prepare: vi.fn((query: string) => {
      if (!mockStmts[query]) {
        mockStmts[query] = { get: vi.fn(), run: vi.fn(), all: vi.fn() };
      }
      return mockStmts[query];
    })
  };
  return { db: mDb };
});

vi.mock("../config.js", () => ({
  config: {
    appUrl: "http://localhost",
    defaultUsername: "admin",
    defaultPassword: "password123"
  }
}));

import { initializeAuth, requireAuthWithPasswordChanged, updateCredentials } from "../services/auth.js";

const PBKDF2_ITERATIONS = 120000;
const PBKDF2_KEY_LENGTH = 32;

/** 构造一个使用指定明文密码的合法用户记录，便于模拟存量数据。 */
function buildUser(password: string, overrides: Record<string, unknown> = {}) {
  const salt = "a1b2c3d4e5f60718";
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LENGTH, "sha256").toString("hex");
  return {
    id: "user-1",
    username: "admin",
    avatar_url: "",
    password_hash: hash,
    password_salt: salt,
    must_change_password: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides
  };
}

describe("强制改密", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("首次创建账号时标记为必须改密", () => {
    const insertStmt = getMockStmt("INSERT INTO users");
    const selectStmt = getMockStmt("ORDER BY created_at ASC LIMIT 1");
    selectStmt.get.mockImplementation(() => undefined);

    let inserted: any = null;
    insertStmt.run.mockImplementation((record: any) => {
      inserted = record;
    });

    const user = initializeAuth();

    expect(insertStmt.run).toHaveBeenCalled();
    expect(inserted.must_change_password).toBe(1);
    expect(user.mustChangePassword).toBe(true);
  });

  it("存量账号仍在使用初始口令时补打强制改密标记", () => {
    const selectStmt = getMockStmt("ORDER BY created_at ASC LIMIT 1");
    const updateStmt = getMockStmt("SET must_change_password = @must_change_password");
    selectStmt.get.mockImplementation(() => buildUser("password123"));

    const user = initializeAuth();

    expect(updateStmt.run).toHaveBeenCalled();
    expect(updateStmt.run.mock.calls[0][0].must_change_password).toBe(1);
    expect(user.mustChangePassword).toBe(true);
  });

  it("存量账号已自定义过口令时不再强制改密", () => {
    const selectStmt = getMockStmt("ORDER BY created_at ASC LIMIT 1");
    const updateStmt = getMockStmt("SET must_change_password = @must_change_password");
    selectStmt.get.mockImplementation(() => buildUser("my-own-password"));

    const user = initializeAuth();

    expect(updateStmt.run).not.toHaveBeenCalled();
    expect(user.mustChangePassword).toBe(false);
  });

  it("改密成功后清除强制改密标记", () => {
    const selectStmt = getMockStmt("ORDER BY created_at ASC LIMIT 1");
    const updateStmt = getMockStmt("SET username = @username");
    selectStmt.get.mockImplementation(() => buildUser("password123", { must_change_password: 1 }));

    const result = updateCredentials("user-1", {
      currentPassword: "password123",
      username: "admin",
      newPassword: "brand-new-pass"
    });

    expect(result.status).toBe("updated");
    expect(updateStmt.run).toHaveBeenCalled();
    expect(updateStmt.run.mock.calls[0][0].must_change_password).toBe(0);
    // 改密 SQL 本身也必须把标记归零，避免依赖调用方传值。
    expect(Object.keys(mockStmts).find((k) => k.includes("SET username = @username"))).toContain(
      "must_change_password = 0"
    );
  });

  it("未改密账号访问业务接口时返回 403", () => {
    const sessionStmt = getMockStmt("INNER JOIN users ON users.id = sessions.user_id");
    sessionStmt.get.mockImplementation(() => ({
      token_hash: "hash",
      user_id: "user-1",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      created_at: new Date().toISOString(),
      id: "user-1",
      username: "admin",
      avatar_url: "",
      password_hash: "x",
      password_salt: "y",
      must_change_password: 1
    }));

    const reply = {
      code: vi.fn(() => reply),
      send: vi.fn()
    };
    const request: any = { headers: { cookie: "linka_session=token" } };

    const user = requireAuthWithPasswordChanged(request, reply as any);

    expect(user).toBeNull();
    expect(reply.code).toHaveBeenCalledWith(403);
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ code: "MUST_CHANGE_PASSWORD" }));
  });

  it("已改密账号可以正常访问业务接口", () => {
    const sessionStmt = getMockStmt("INNER JOIN users ON users.id = sessions.user_id");
    sessionStmt.get.mockImplementation(() => ({
      token_hash: "hash",
      user_id: "user-1",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      created_at: new Date().toISOString(),
      id: "user-1",
      username: "admin",
      avatar_url: "",
      password_hash: "x",
      password_salt: "y",
      must_change_password: 0
    }));

    const reply = { code: vi.fn(), send: vi.fn() };
    const request: any = { headers: { cookie: "linka_session=token" } };

    const user = requireAuthWithPasswordChanged(request, reply as any);

    expect(user).not.toBeNull();
    expect(user?.mustChangePassword).toBe(false);
    expect(reply.code).not.toHaveBeenCalled();
  });
});
