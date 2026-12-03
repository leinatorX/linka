import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

// 回归用例使用内存数据库，不接触开发实例数据。
vi.mock("../config.js", () => ({
  config: {
    dbPath: ":memory:",
    apiToken: "",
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
let cookie = "";

async function login() {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "linka123456", rememberSession: true }
  });
  cookie = String(response.headers["set-cookie"] ?? "");
  await app.inject({
    method: "PUT",
    url: "/api/auth/profile",
    headers: { cookie },
    payload: { username: "admin", currentPassword: "linka123456", newPassword: "a-stronger-pass" }
  });
}

describe("接口加固回归", () => {
  beforeAll(async () => {
    initializeAuth();
    await registerRoutes(app);
    await app.ready();
    await login();
  });

  afterAll(async () => {
    await app.close();
    db.close();
  });

  it("书签更新只接受 http/https 链接，并同步规范化地址", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/bookmarks",
      headers: { cookie },
      payload: { url: "https://example.com/docs" }
    });
    expect(created.statusCode).toBe(201);
    const bookmark = created.json().bookmark;

    const bad = await app.inject({
      method: "PATCH",
      url: `/api/bookmarks/${bookmark.id}`,
      headers: { cookie },
      payload: { url: "javascript:alert(1)" }
    });
    expect(bad.statusCode).toBe(400);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/bookmarks/${bookmark.id}`,
      headers: { cookie },
      payload: { url: "https://example.com/other/" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().bookmark.url).toBe("https://example.com/other/");
    expect(updated.json().bookmark.normalizedUrl).toBe("https://example.com/other");
  });

  it("查重覆盖已归档的书签", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/bookmarks",
      headers: { cookie },
      payload: { url: "https://archived.example.com/page" }
    });
    const bookmark = created.json().bookmark;

    await app.inject({
      method: "PATCH",
      url: `/api/bookmarks/${bookmark.id}`,
      headers: { cookie },
      payload: { archived: true }
    });

    const checked = await app.inject({
      method: "GET",
      url: "/api/bookmarks/check?url=https%3A%2F%2Farchived.example.com%2Fpage",
      headers: { cookie }
    });
    expect(checked.json().exists).toBe(true);
  });

  it("分类重名返回 409，不会产生同名分类", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/api/categories",
      headers: { cookie },
      payload: { name: "重复分类" }
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: "POST",
      url: "/api/categories",
      headers: { cookie },
      payload: { name: "重复分类" }
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().category.id).toBe(first.json().category.id);

    const rename = await app.inject({
      method: "PATCH",
      url: `/api/categories/${first.json().category.id}`,
      headers: { cookie },
      payload: { name: "未分类" }
    });
    expect(rename.statusCode).toBe(409);
  });

  it("搜索与天气设置不再返回明文密钥", async () => {
    await app.inject({
      method: "PUT",
      url: "/api/settings/search",
      headers: { cookie },
      payload: { enabled: true, engine: "tavily", apiKey: "secret-search-key" }
    });
    await app.inject({
      method: "PUT",
      url: "/api/settings/weather",
      headers: { cookie },
      payload: { enabled: true, apiKey: "secret-weather-key", location: "上海" }
    });

    const search = await app.inject({ method: "GET", url: "/api/settings/search", headers: { cookie } });
    expect(search.json().settings.apiKey).toBe("");
    expect(search.json().settings.apiKeySet).toBe(true);

    const weather = await app.inject({ method: "GET", url: "/api/settings/weather", headers: { cookie } });
    expect(weather.json().settings.apiKey).toBe("");
    expect(weather.json().settings.apiKeySet).toBe(true);

    // 省略 apiKey 表示保持不变；显式传空字符串表示清除。
    const keep = await app.inject({
      method: "PUT",
      url: "/api/settings/search",
      headers: { cookie },
      payload: { maxResults: 6 }
    });
    expect(keep.json().settings.apiKeySet).toBe(true);

    const cleared = await app.inject({
      method: "PUT",
      url: "/api/settings/search",
      headers: { cookie },
      payload: { apiKey: "" }
    });
    expect(cleared.json().settings.apiKeySet).toBe(false);
  });
});
