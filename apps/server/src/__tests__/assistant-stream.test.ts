import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

// 路由回归使用内存数据库，禁止接触开发实例中的书签和凭据。
vi.mock("../config.js", () => ({
  config: {
    dbPath: ":memory:",
    apiToken: "route-test",
    appUrl: "http://localhost",
    openaiApiKey: "",
    openaiBaseUrl: "http://localhost",
    openaiModel: "test",
    defaultUsername: "admin",
    defaultPassword: "linka123456"
  }
}));
vi.mock("../services/ai.js", () => ({
  streamAssistantReply: vi.fn(),
  generateAssistantConversationTitle: vi.fn(async () => "回归测试"),
  generateAssistantReply: vi.fn(),
  generateAssistantToolResultReply: vi.fn(),
  planAssistantToolCall: vi.fn(),
  testAiConnection: vi.fn(),
  streamGenericChat: vi.fn()
}));
vi.mock("../services/assistantTools.js", () => ({
  inferAssistantToolPlan: vi.fn(() => null),
  executeAssistantToolPlan: vi.fn(),
  getAssistantNativeOpenAiTools: vi.fn(() => []),
  getAssistantNativeAnthropicTools: vi.fn(() => [])
}));
vi.mock("../services/settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/settings.js")>()),
  getActiveAiConfig: vi.fn(() => ({ provider: { apiFormat: "openai" }, model: {} }))
}));

import { registerRoutes } from "../routes.js";
import { db } from "../db.js";
import { initializeAuth } from "../services/auth.js";
import { streamAssistantReply } from "../services/ai.js";
import { executeAssistantToolPlan } from "../services/assistantTools.js";

const app = Fastify();
let sessionCookie = "";

beforeAll(async () => {
  initializeAuth();
  await registerRoutes(app);
  // API Token 已无权访问助手接口，这里改用真实登录会话，并先完成强制改密。
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "linka123456", rememberSession: true }
  });
  sessionCookie = String(login.headers["set-cookie"] ?? "");
  await app.inject({
    method: "PUT",
    url: "/api/auth/profile",
    headers: { cookie: sessionCookie },
    payload: { username: "admin", currentPassword: "linka123456", newPassword: "a-stronger-pass" }
  });
});

afterAll(async () => {
  await app.close();
  db.close();
});
beforeEach(() => {
  vi.clearAllMocks();
});

async function runStream() {
  const response = await app.inject({
    method: "POST",
    url: "/api/assistant/chat/stream",
    headers: { cookie: sessionCookie },
    payload: { message: "请处理请求", activeCategory: "开发" }
  });
  expect(response.statusCode).toBe(200);
  const events = response.body
    .trim()
    .split("\n\n")
    .map((block) => {
      const lines = block.split("\n");
      return { event: lines[0].slice(7), data: JSON.parse(lines[1].slice(6)) };
    });
  const done = events.filter((event) => event.event === "done");
  expect(done).toHaveLength(1);
  const messages = db
    .prepare("SELECT content FROM assistant_messages WHERE conversation_id = ? AND role = 'assistant'")
    .all(done[0].data.conversation.id);
  expect(messages).toEqual([{ content: done[0].data.message }]);
  expect(executeAssistantToolPlan).not.toHaveBeenCalled();
  return done[0].data;
}

describe("流式路由只汇总工具结果", () => {
  it("网页工具结束后仍发送最终消息并只落库一次", async () => {
    vi.mocked(streamAssistantReply).mockImplementation(async function* () {
      yield {
        type: "tool_call",
        toolCall: { tool: "web_search", arguments: {}, confidence: 1, requiresConfirmation: false, reason: "检索" }
      };
      yield { type: "tool_result", result: { type: "web_context", message: "网页资料" } };
      yield { type: "text", text: "整理后的回答" };
    });
    expect((await runStream()).message).toBe("整理后的回答");
    expect(streamAssistantReply).toHaveBeenCalledWith(expect.objectContaining({ activeCategory: "开发" }));
  });

  it("跨多个工具汇总数据变更标志", async () => {
    vi.mocked(streamAssistantReply).mockImplementation(async function* () {
      yield {
        type: "tool_result",
        result: { type: "tool_result", message: "已修改", changed: true, categoriesChanged: true }
      };
      yield { type: "tool_result", result: { type: "web_context", message: "资料" } };
      yield { type: "text", text: "已完成" };
    });
    expect(await runStream()).toMatchObject({ changed: true, categoriesChanged: true, message: "已完成" });
  });

  it("跨多个工具保留所有结果卡片", async () => {
    vi.mocked(streamAssistantReply).mockImplementation(async function* () {
      yield {
        type: "tool_result",
        result: { type: "search_results", message: "找到书签", results: [{ id: "bookmark-one" }] as any }
      };
      yield {
        type: "tool_result",
        result: { type: "tool_result", message: "找到另一条书签", results: [{ id: "bookmark-two" }] as any }
      };
      yield { type: "tool_result", result: { type: "web_context", message: "资料" } };
      yield { type: "text", text: "已完成" };
    });
    expect(await runStream()).toMatchObject({ results: [{ id: "bookmark-one" }, { id: "bookmark-two" }] });
  });

  it("确认卡覆盖模型前置文字并保留确认动作", async () => {
    vi.mocked(streamAssistantReply).mockImplementation(async function* () {
      yield { type: "text", text: "正在处理" };
      yield {
        type: "tool_result",
        result: { type: "confirmation_request", message: "请确认修改", action: "确认执行" }
      };
    });
    expect(await runStream()).toMatchObject({
      type: "confirmation_request",
      message: "请确认修改",
      action: "确认执行"
    });
  });

  it("工具已修改数据后上游失败仍通知前端刷新", async () => {
    vi.mocked(streamAssistantReply).mockImplementation(async function* () {
      yield { type: "tool_result", result: { type: "tool_result", message: "已修改", changed: true } };
      throw new Error("fetch failed");
    });
    expect(await runStream()).toMatchObject({ changed: true });
  });
});
