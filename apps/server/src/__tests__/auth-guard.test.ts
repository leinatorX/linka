import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import net from "node:net";
import Fastify from "fastify";

// 鉴权契约回归：使用内存数据库与真实路由，不接触开发实例数据。
vi.mock("../config.js", () => ({
  config: {
    dbPath: ":memory:",
    apiToken: "guard-test-token",
    appUrl: "http://localhost",
    openaiApiKey: "",
    openaiBaseUrl: "http://localhost",
    openaiModel: "test",
    defaultUsername: "admin",
    defaultPassword: "linka123456"
  }
}));

import { registerRoutes } from "../routes.js";
import { db } from "../db.js";
import { initializeAuth } from "../services/auth.js";

const app = Fastify();
const DEFAULT_PASSWORD = "linka123456";
const CHANGED_PASSWORD = "a-stronger-pass";

async function login(password: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password, rememberSession: true }
  });
  return { response, cookie: response.headers["set-cookie"] };
}

/** 通过原始套接字发送请求行，用于构造绝对形式的请求目标。 */
function rawGet(rawTarget: string) {
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("服务未监听");
  return new Promise<string>((resolve, reject) => {
    const socket = net.connect({ port: address.port, host: "127.0.0.1" }, () => {
      socket.write(`GET ${rawTarget} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
    });
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk.toString();
    });
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
  });
}

describe("全局鉴权钩子", () => {
  beforeAll(async () => {
    initializeAuth();
    await registerRoutes(app);
    await app.listen({ port: 0, host: "127.0.0.1" });
  });

  afterAll(async () => {
    await app.close();
    db.close();
  });

  it("绝对形式的请求目标不能绕过鉴权", async () => {
    // 公开接口用绝对形式也必须正常可达，证明路由器确实会匹配这种请求行。
    const health = await rawGet("http://attacker.example/api/health");
    expect(health.startsWith("HTTP/1.1 200")).toBe(true);

    // 同样的写法访问受保护接口必须被拒绝，而不是因原始 URL 不以 /api/ 开头而放行。
    const settings = await rawGet("http://attacker.example/api/settings/ai");
    expect(settings.startsWith("HTTP/1.1 401")).toBe(true);

    const reveal = await rawGet("http://attacker.example/api/settings/search");
    expect(reveal.startsWith("HTTP/1.1 401")).toBe(true);
  });

  it("API Token 只能访问书签与分类读取", async () => {
    const auth = { authorization: "Bearer guard-test-token" };

    const bookmarks = await app.inject({ method: "GET", url: "/api/bookmarks", headers: auth });
    expect(bookmarks.statusCode).toBe(200);

    const categories = await app.inject({ method: "GET", url: "/api/categories", headers: auth });
    expect(categories.statusCode).toBe(200);

    for (const [method, url] of [
      ["GET", "/api/settings/ai"],
      ["POST", "/api/settings/ai/reveal"],
      ["GET", "/api/assistant/conversations"],
      ["GET", "/api/vault/status"],
      ["GET", "/api/agent-rules"],
      ["POST", "/api/categories"]
    ] as const) {
      const response = await app.inject({ method, url, headers: auth, payload: method === "GET" ? undefined : {} });
      expect(response.statusCode, `${method} ${url}`).toBe(403);
      expect(response.json().code).toBe("API_TOKEN_FORBIDDEN");
    }
  });

  it("强制改密状态下不能用「不改密码」的方式解除标记", async () => {
    const { cookie } = await login(DEFAULT_PASSWORD);

    const onlyUsername = await app.inject({
      method: "PUT",
      url: "/api/auth/profile",
      headers: { cookie },
      payload: { username: "admin", currentPassword: DEFAULT_PASSWORD }
    });
    expect(onlyUsername.statusCode).toBe(400);
    expect(onlyUsername.json().code).toBe("PASSWORD_REQUIRED");

    const samePassword = await app.inject({
      method: "PUT",
      url: "/api/auth/profile",
      headers: { cookie },
      payload: { username: "admin", currentPassword: DEFAULT_PASSWORD, newPassword: DEFAULT_PASSWORD }
    });
    expect(samePassword.statusCode).toBe(400);
    expect(samePassword.json().code).toBe("SAME_PASSWORD");

    // 仅由空格组成的密码不能被裁剪成"未改密"而放行。
    const whitespace = await app.inject({
      method: "PUT",
      url: "/api/auth/profile",
      headers: { cookie },
      payload: { username: "admin", currentPassword: DEFAULT_PASSWORD, newPassword: "        " }
    });
    expect(whitespace.statusCode).toBe(400);
    expect(whitespace.json().code).toBe("WEAK_PASSWORD");

    // 标记仍在：业务接口依旧 403。
    const business = await app.inject({ method: "GET", url: "/api/bookmarks", headers: { cookie } });
    expect(business.statusCode).toBe(403);
  });

  it("真正改密后撤销其余登录会话，当前会话保留", async () => {
    const other = await login(DEFAULT_PASSWORD);
    const current = await login(DEFAULT_PASSWORD);
    expect(other.response.statusCode).toBe(200);

    const changed = await app.inject({
      method: "PUT",
      url: "/api/auth/profile",
      headers: { cookie: current.cookie },
      payload: { username: "admin", currentPassword: DEFAULT_PASSWORD, newPassword: CHANGED_PASSWORD }
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().user.mustChangePassword).toBe(false);

    const stale = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: other.cookie } });
    expect(stale.json().authenticated).toBe(false);

    const active = await app.inject({ method: "GET", url: "/api/bookmarks", headers: { cookie: current.cookie } });
    expect(active.statusCode).toBe(200);
  });

  it("API Token 调用同样受通用限流约束", async () => {
    const auth = { authorization: "Bearer guard-test-token" };
    // 令牌使用独立计数桶，继续请求直到触发 429。
    let limited = false;
    for (let i = 0; i < 400 && !limited; i += 1) {
      const response = await app.inject({ method: "GET", url: "/api/categories", headers: auth });
      if (response.statusCode === 429) {
        limited = true;
        expect(response.headers["retry-after"]).toBeTruthy();
        expect(response.json().message).toContain("请求过于频繁");
      }
    }
    expect(limited).toBe(true);
  });
});
