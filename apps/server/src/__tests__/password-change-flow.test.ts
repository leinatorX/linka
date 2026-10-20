// 强制改密的端到端流程验证：
// 初始口令登录 → 业务接口被拦截 → 改密放行 → 业务接口恢复。
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

// 使用内存数据库，测试不会触碰开发实例中的书签与凭据。
vi.mock("../config.js", () => ({
  config: {
    port: 0,
    host: "127.0.0.1",
    dbPath: ":memory:",
    appUrl: "http://localhost",
    openaiApiKey: "",
    openaiBaseUrl: "http://localhost",
    openaiModel: "test",
    apiToken: "",
    defaultUsername: "admin",
    defaultPassword: "linka123456",
    enableDocs: false,
    allowedOrigins: [],
    trustProxy: false
  }
}));

import { registerRoutes } from "../routes.js";
import { initializeAuth } from "../services/auth.js";
import { db } from "../db.js";

const app = Fastify();

beforeAll(async () => {
  initializeAuth();
  await registerRoutes(app);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  db.close();
});

async function login(password: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password, rememberSession: true }
  });
  return response;
}

describe("强制改密流程", () => {
  it("使用初始口令登录后账号被标记为必须改密", async () => {
    const response = await login("linka123456");

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user.mustChangePassword).toBe(true);
  });

  it("未改密时访问业务接口返回 403 且附带错误码", async () => {
    const response = await login("linka123456");
    const cookie = response.headers["set-cookie"];

    const business = await app.inject({
      method: "GET",
      url: "/api/bookmarks",
      headers: { cookie }
    });

    expect(business.statusCode).toBe(403);
    expect(business.json().code).toBe("MUST_CHANGE_PASSWORD");
  });

  it("改密接口在未改密状态下依然可用", async () => {
    const response = await login("linka123456");
    const cookie = response.headers["set-cookie"];

    const changed = await app.inject({
      method: "PUT",
      url: "/api/auth/profile",
      headers: { cookie },
      payload: { username: "admin", currentPassword: "linka123456", newPassword: "a-stronger-pass" }
    });

    expect(changed.statusCode).toBe(200);
    expect(changed.json().user.mustChangePassword).toBe(false);
  });

  it("改密后业务接口恢复访问", async () => {
    const response = await login("a-stronger-pass");
    const cookie = response.headers["set-cookie"];

    expect(response.json().user.mustChangePassword).toBe(false);

    const business = await app.inject({
      method: "GET",
      url: "/api/bookmarks",
      headers: { cookie }
    });

    expect(business.statusCode).toBe(200);
  });

  it("登录限流在连续失败后返回 429", async () => {
    let lastStatus = 0;
    for (let i = 0; i < 12; i++) {
      const response = await login("wrong-password");
      lastStatus = response.statusCode;
    }

    expect(lastStatus).toBe(429);
  });
});
