import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "./config.js";
import { generateAssistantConversationTitle, generateAssistantReply, generateAssistantToolResultReply, planAssistantToolCall, streamAssistantReply, testAiConnection, streamGenericChat } from "./services/ai.js";
import type { AssistantAttachment } from "./services/ai.js";
import { addAssistantMessage, buildConversationContext, createAssistantConversation, deleteAssistantConversations, ensureAssistantConversation, getAssistantConversation, listAssistantConversations, updateAssistantConversationAutoTitle, updateAssistantConversationTitle } from "./services/assistant.js";
import { executeAssistantToolPlan, inferAssistantToolPlan, getAssistantNativeOpenAiTools, getAssistantNativeAnthropicTools } from "./services/assistantTools.js";
import { clearSessionCookie, getSessionFromRequest, login, logout, requireAuth, updateAvatar, updateCredentials, verifyUserPassword } from "./services/auth.js";
import { createBookmark, deleteBookmark, getBookmarkById, listBookmarks, updateBookmark } from "./services/bookmarks.js";
import { createCategory, deleteCategory, listCategories, reorderCategories, updateCategory } from "./services/categories.js";

import { getPublicAiSettings, getProviderApiKey, getActiveAiConfig, reorderAiProviders, saveAiSettings } from "./services/settings.js";
import { getPublicWeatherSettings, saveWeatherSettings, fetchCurrentWeather } from "./services/weather.js";
import { getPublicSearchSettings, isSearchEnabled, saveSearchSettings } from "./services/webSearch.js";
import {
  createVaultItem,
  deleteVaultItem,
  getVaultItemDetail,
  getVaultKeyFromToken,
  getVaultStatus,
  listVaultItems,
  lockVault,
  resetVault,
  setupVaultMasterPassword,
  unlockVault,
  updateVaultItem
} from "./services/vault.js";
import {
  createAgentRule,
  deleteAgentRule,
  getAgentRule,
  getExportFilename,
  listAgentRules,
  updateAgentRule
} from "./services/agentRules.js";
import { isValidUrl } from "./utils/url.js";

// 将 Zod 格式 schema 转换为 Fastify 原生 JSON Schema，保证 Swagger 能渲染出请求参数模型
function zodToJSON(schema: any): any {
  if (!schema) return {};
  if (schema instanceof z.ZodObject) {
    const properties: any = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(schema.shape)) {
      properties[key] = zodToJSON(value);
      if (!(value instanceof z.ZodOptional)) {
        required.push(key);
      }
    }
    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {})
    };
  }
  if (schema instanceof z.ZodOptional) {
    return zodToJSON(schema.unwrap());
  }
  if (schema instanceof z.ZodArray) {
    return {
      type: "array",
      items: zodToJSON(schema.element)
    };
  }
  if (schema instanceof z.ZodEnum) {
    return {
      type: "string",
      enum: schema.options
    };
  }
  if (schema instanceof z.ZodString) {
    return { type: "string" };
  }
  if (schema instanceof z.ZodNumber) {
    return { type: "number" };
  }
  if (schema instanceof z.ZodBoolean) {
    return { type: "boolean" };
  }
  return { type: "string" };
}

const createBookmarkSchema = z.object({
  url: z.string().url(),
  title: z.string().optional(),
  category: z.string().optional(),
  faviconUrl: z.string().optional(),
  showOnHome: z.boolean().optional(),
  source: z.string().optional()
});

const loginSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
  rememberSession: z.boolean().optional()
});

const updateCredentialsSchema = z.object({
  username: z.string().trim().min(3).max(80),
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200).optional()
});

const updateAvatarSchema = z.object({
  avatarUrl: z.string().max(1500000)
});

const assistantMaxAttachmentSize = 20 * 1024 * 1024;
const assistantMaxAttachmentDataUrlSize = 30 * 1024 * 1024;

const assistantAttachmentSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(240),
  mimeType: z.string().max(120),
  size: z.number().int().min(0).max(assistantMaxAttachmentSize),
  dataUrl: z.string().min(1).max(assistantMaxAttachmentDataUrlSize),
  kind: z.enum(["image", "video", "file"])
});

const assistantSchema = z.object({
  message: z.string().min(1),
  activeCategory: z.string().optional(),
  attachments: z.array(assistantAttachmentSchema).max(6).optional()
});

const assistantStreamSchema = z.object({
  conversationId: z.string().optional(),
  message: z.string().min(1),
  activeCategory: z.string().optional(),
  attachments: z.array(assistantAttachmentSchema).max(6).optional(),
  model: z.string().optional(),
  effort: z.enum(["关闭", "默认", "低", "中", "高", "最大"]).optional()
});

const deleteConversationsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1)
});

const updateConversationTitleSchema = z.object({
  title: z.string().trim().min(1).max(80)
});

const categorySchema = z.object({
  name: z.string().trim().min(1).max(32)
});

const reorderCategoriesSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1)).max(500)
});

const reorderAiProvidersSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1)).max(100)
});

const aiModelSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(120),
  maxTokens: z.number().int().min(64).max(2000000),
  enabled: z.boolean(),
  supportsVision: z.boolean().optional()
});

const aiProviderSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80),
  apiFormat: z.enum(["openai", "anthropic"]),
  baseUrl: z.string().trim().url(),
  apiKey: z.string().optional(),
  enabled: z.boolean(),
  temperature: z.number().min(0).max(2),
  activeModelId: z.string().trim().min(1),
  models: z.array(aiModelSchema).min(1)
});

const aiSettingsSchema = z.object({
  aiLanguage: z.string().trim().min(1),
  activeProviderId: z.string().trim().min(1),
  providers: z.array(aiProviderSchema).min(1)
});

const testAiConnectionSchema = z.object({
  provider: z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    apiFormat: z.enum(["openai", "anthropic"]),
    baseUrl: z.string().trim().url(),
    apiKey: z.string().optional(),
    temperature: z.number().min(0).max(2)
  }),
  model: z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    maxTokens: z.number().int().min(64)
  })
});

async function requireApiToken(request: FastifyRequest, reply: FastifyReply) {
  if (!config.apiToken) {
    return;
  }

  if (getSessionFromRequest(request)) {
    return;
  }

  const auth = request.headers.authorization ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");

  if (token !== config.apiToken) {
    await reply.code(401).send({ message: "缺少有效的 API Token" });
  }
}

function hasValidApiToken(request: FastifyRequest) {
  if (!config.apiToken) {
    return false;
  }
  const auth = request.headers.authorization ?? "";
  return auth.replace(/^Bearer\s+/i, "") === config.apiToken;
}

function writeSse(raw: FastifyReply["raw"], event: string, data: unknown) {
  raw.write(`event: ${event}\n`);
  raw.write(`data: ${JSON.stringify(data)}\n\n`);
}

function assistantModelUnavailableMessage() {
  return "AI 助手暂时不可用，请先在设置里配置可用模型。";
}

function assistantMultimodalUnavailableMessage() {
  return "图片/视频理解调用失败。请确认当前模型支持多模态输入，或切换到 MiniMax-M3、GPT-4o、Claude 等支持图片理解的模型后重试。";
}

function assistantWebContextFallbackMessage(webContext: string) {
  return [
    "搜索已完成，但当前 AI 模型在整理搜索结果时失败。先把原始搜索结果给你：",
    "",
    webContext
  ].join("\n");
}

function assistantErrorMessage(error: unknown, hasAttachments = false) {
  const message = error instanceof Error ? error.message : "";

  if (error instanceof Error && error.message.startsWith("当前模型")) {
    return error.message;
  }

  if (/AI (配置|模型)不完整/.test(message)) {
    return assistantModelUnavailableMessage();
  }

  if (hasAttachments && /new_sensitive|image is sensitive|content.*sensitive|内容安全|安全策略|\(1026\)|1026/i.test(message)) {
    return "这张图片被当前模型服务的内容安全策略拦截了，所以没有进入视觉理解流程。请换一张图片，或改用安全策略不同的视觉模型后重试。";
  }

  if (/new_sensitive|content.*sensitive|内容安全|安全策略|\(1026\)|1026/i.test(message)) {
    return "这次输入被当前 AI 模型服务的内容安全策略拦截了。可以换一个模型，或调整搜索词后重试。";
  }

  if (hasAttachments && /support image input|image input|vision|图片|图像/i.test(message)) {
    return `当前模型或接口端点不支持图片输入：${message}`;
  }

  if (/AI 服务返回|fetch failed|network|timeout|ETIMEDOUT|ECONN|socket|TLS|aborted/i.test(message)) {
    return `AI 服务调用失败：${message}`;
  }

  return hasAttachments ? assistantMultimodalUnavailableMessage() : assistantModelUnavailableMessage();
}

function isConfirmationOnly(message: string) {
  return /^(确认执行|确认删除|确认操作|确定删除|确定执行)[\s。！!]*$/.test(message.trim());
}

function isExplicitLocalAssistantSearch(message: string) {
  return /(书签|收藏|收藏夹|分类|Linka|本地|已保存|已收录)/i.test(message);
}

function extractWebSearchFallbackQuery(message: string, toolPlan: Awaited<ReturnType<typeof planAssistantToolCall>> | ReturnType<typeof inferAssistantToolPlan>) {
  if (!toolPlan || toolPlan.tool !== "list_bookmarks" || !isSearchEnabled() || isExplicitLocalAssistantSearch(message)) {
    return "";
  }

  const args = toolPlan.arguments ?? {};
  const query = typeof args.q === "string" && args.q.trim()
    ? args.q.trim()
    : typeof args.query === "string" && args.query.trim()
      ? args.query.trim()
      : message.trim();

  return query;
}

function toAssistantBookmarkHint(bookmark: ReturnType<typeof listBookmarks>[number]) {
  return {
    id: bookmark.id,
    title: bookmark.title,
    category: bookmark.category,
    summary: bookmark.summary,
    description: bookmark.description,
    url: bookmark.url,
    domain: bookmark.domain
  };
}

function findAssistantBookmarkCandidates(message: string) {
  const directMatches = listBookmarks({ q: message }).slice(0, 8);
  const byId = new Map(directMatches.map((bookmark) => [bookmark.id, bookmark]));
  const normalizedMessage = message.toLowerCase();

  for (const bookmark of listBookmarks({ archived: false })) {
    if (byId.has(bookmark.id)) {
      continue;
    }

    const searchableValues = [
      bookmark.title,
      bookmark.domain,
      bookmark.category,
      bookmark.url,
      bookmark.summary,
      bookmark.description
    ].map((value) => value.trim().toLowerCase()).filter((value) => value.length >= 2);

    if (searchableValues.some((value) => normalizedMessage.includes(value))) {
      byId.set(bookmark.id, bookmark);
    }

    if (byId.size >= 8) {
      break;
    }
  }

  return [...byId.values()];
}

async function renderAssistantToolMessage(message: string, toolResult: Awaited<ReturnType<typeof executeAssistantToolPlan>>) {
  if (!toolResult) {
    return "";
  }

  if (toolResult.type === "message" || toolResult.changed === false) {
    return toolResult.message;
  }

  try {
    return await generateAssistantToolResultReply({
      message,
      resultMessage: toolResult.message,
      type: toolResult.type,
      changed: toolResult.changed,
      categoriesChanged: toolResult.categoriesChanged
    });
  } catch {
    return toolResult.message;
  }
}

async function maybeExecuteWebSearchFallback(message: string, toolPlan: Awaited<ReturnType<typeof planAssistantToolCall>> | ReturnType<typeof inferAssistantToolPlan>, toolResult: Awaited<ReturnType<typeof executeAssistantToolPlan>>) {
  const query = toolResult?.type === "search_results" && !toolResult.results?.length
    ? extractWebSearchFallbackQuery(message, toolPlan)
    : "";

  if (!query) {
    return null;
  }

  return executeAssistantToolPlan({
    tool: "web_search",
    arguments: { query },
    confidence: 1,
    requiresConfirmation: false,
    reason: "本地书签搜索无结果，自动改为联网搜索。"
  }, message);
}

export async function registerRoutes(app: FastifyInstance) {
  app.addHook("preHandler", async (request, reply) => {
    const path = request.url.split("?")[0] ?? request.url;
    const isPublicApi = path === "/api/health"
      || path === "/api/auth/login"
      || path === "/api/auth/logout"
      || path === "/api/auth/me";
    if (!path.startsWith("/api/") || isPublicApi) {
      return;
    }

    if (hasValidApiToken(request)) {
      return;
    }

    if (!requireAuth(request, reply)) {
      return reply;
    }
  });

  app.get("/api/health", {
    schema: {
      description: "健康检查，获取当前服务状态、系统时间等",
      tags: ["系统"]
    }
  }, async () => ({
    status: "ok",
    name: "Linka",
    time: new Date().toISOString()
  }));

  app.post("/api/auth/login", {
    schema: {
      description: "使用本地账号密码登录 Linka",
      tags: ["用户"],
      body: zodToJSON(loginSchema)
    }
  }, async (request, reply) => {
    const payload = loginSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入用户名和密码" });
    }

    const result = login(payload.data.username, payload.data.password, payload.data.rememberSession ?? true);
    if (!result) {
      return reply.code(401).send({ message: "用户名或密码错误" });
    }

    reply.header("Set-Cookie", result.cookie);
    return { user: result.user };
  });

  app.post("/api/auth/logout", {
    schema: {
      description: "退出当前登录会话",
      tags: ["用户"]
    }
  }, async (request, reply) => {
    logout(request);
    reply.header("Set-Cookie", clearSessionCookie());
    return { status: "ok" };
  });

  app.get("/api/auth/me", {
    schema: {
      description: "获取当前登录状态",
      tags: ["用户"]
    }
  }, async (request) => {
    const session = getSessionFromRequest(request);
    return {
      authenticated: Boolean(session),
      user: session?.user ?? null
    };
  });

  app.put("/api/auth/profile", {
    schema: {
      description: "修改当前本地账号的用户名或密码",
      tags: ["用户"],
      body: zodToJSON(updateCredentialsSchema)
    }
  }, async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) {
      return;
    }

    const payload = updateCredentialsSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的账号信息" });
    }

    const result = updateCredentials(user.id, {
      username: payload.data.username,
      currentPassword: payload.data.currentPassword,
      newPassword: payload.data.newPassword?.trim() || undefined
    });

    if (result.status === "invalid_password") {
      return reply.code(400).send({ message: "当前密码不正确" });
    }
    if (result.status === "not_found") {
      return reply.code(404).send({ message: "用户不存在" });
    }

    return { user: result.user };
  });

  app.put("/api/auth/avatar", {
    bodyLimit: 2 * 1024 * 1024,
    schema: {
      description: "单独修改当前本地账号头像",
      tags: ["用户"],
      body: zodToJSON(updateAvatarSchema)
    }
  }, async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) {
      return;
    }

    const payload = updateAvatarSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的头像数据" });
    }

    const updated = updateAvatar(user.id, payload.data.avatarUrl);
    if (!updated) {
      return reply.code(404).send({ message: "用户不存在" });
    }
    return { user: updated };
  });

  app.get("/api/bookmarks", {
    schema: {
      description: "获取书签列表，支持按关键词、分类及归档状态进行查询",
      tags: ["书签"],
      querystring: {
        type: "object",
        properties: {
          q: { type: "string", description: "搜索关键词（标题/摘要/网页原始描述）" },
          category: { type: "string", description: "所属分类名称" },
          home: { type: "string", enum: ["true", "false"], description: "是否只返回首页书签" },
          archived: { type: "string", enum: ["true", "false"], description: "是否已被归档" }
        }
      }
    }
  }, async (request) => {
    const query = request.query as Record<string, string | undefined>;
    return {
      bookmarks: listBookmarks({
        q: query.q,
        category: query.category,
        home: query.home === "true",
        archived: query.archived === undefined ? undefined : query.archived === "true"
      })
    };
  });

  app.get("/api/categories", {
    schema: {
      description: "获取所有书签分类列表",
      tags: ["分类"]
    }
  }, async () => ({
    categories: listCategories()
  }));

  app.get("/api/settings/ai", {
    schema: {
      description: "获取 AI 接口配置（接口密钥已脱敏）",
      tags: ["AI 设置"]
    }
  }, async () => ({
    settings: getPublicAiSettings()
  }));

  app.post("/api/settings/ai/reveal", {
    schema: {
      description: "获取指定 AI 服务商已保存的明文 API Key",
      tags: ["AI 设置"],
      body: {
        type: "object",
        required: ["providerId"],
        properties: {
          providerId: { type: "string", description: "服务商 ID" }
        }
      }
    }
  }, async (request, reply) => {
    const body = (request.body ?? {}) as { providerId?: string };
    const providerId = typeof body.providerId === "string" ? body.providerId.trim() : "";
    if (!providerId) {
      return reply.code(400).send({ message: "缺少供应商 ID" });
    }

    const apiKey = getProviderApiKey(providerId);
    if (!apiKey) {
      return reply.code(404).send({ message: "该供应商尚未配置 API Key" });
    }

    return { providerId, apiKey };
  });

  app.put("/api/settings/ai", {
    schema: {
      description: "保存/覆写 AI 服务商与模型参数配置",
      tags: ["AI 设置"],
      body: zodToJSON(aiSettingsSchema)
    }
  }, async (request, reply) => {
    const payload = aiSettingsSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的 AI 配置" });
    }

    const settings = saveAiSettings(payload.data);

    return { settings };
  });

  app.post("/api/settings/ai/reorder", {
    schema: {
      description: "对 AI 供应商列表的渲染顺序进行批量排列",
      tags: ["AI 设置"],
      body: zodToJSON(reorderAiProvidersSchema)
    }
  }, async (request, reply) => {
    const payload = reorderAiProvidersSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "排序参数无效" });
    }
    const settings = reorderAiProviders(payload.data.orderedIds);
    return { settings };
  });

  app.get("/api/settings/search", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    return { settings: getPublicSearchSettings() };
  });

  app.put("/api/settings/search", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    
    const payload = z.object({
      enabled: z.boolean().optional(),
      engine: z.enum(["tavily", "brave", "searxng"]).optional(),
      apiKey: z.string().optional(),
      baseUrl: z.string().optional(),
      maxResults: z.number().optional()
    }).safeParse(request.body);

    if (!payload.success) {
      return reply.code(400).send({ message: "参数格式错误" });
    }
    const settings = saveSearchSettings(payload.data);
    return { settings };
  });

  app.get("/api/settings/weather", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    return { settings: getPublicWeatherSettings() };
  });

  app.put("/api/settings/weather", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    
    const payload = z.object({
      enabled: z.boolean().optional(),
      apiKey: z.string().optional(),
      location: z.string().optional(),
      showDate: z.boolean().optional(),
      dateFormat: z.string().optional()
    }).safeParse(request.body);

    if (!payload.success) {
      return reply.code(400).send({ message: "参数格式错误" });
    }
    const settings = saveWeatherSettings(payload.data);
    return { settings };
  });

  app.get("/api/weather", async () => {
    return await fetchCurrentWeather();
  });

  app.post("/api/settings/ai/test", {
    schema: {
      description: "测试大模型及服务商接口连通性",
      tags: ["AI 设置"],
      body: zodToJSON(testAiConnectionSchema)
    }
  }, async (request, reply) => {
    const payload = testAiConnectionSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的测试配置" });
    }

    const incomingKey = payload.data.provider.apiKey?.trim();
    const resolvedKey = incomingKey && incomingKey.length > 0
      ? incomingKey
      : getProviderApiKey(payload.data.provider.id) ?? "";

    if (!resolvedKey) {
      return reply.code(400).send({
        success: false,
        message: "请先填写或保存 API Key 再进行测试"
      });
    }

    try {
      const response = await testAiConnection(
        { ...payload.data.provider, apiKey: resolvedKey },
        payload.data.model
      );
      return { success: true, response };
    } catch (error) {
      return reply.code(502).send({
        success: false,
        message: error instanceof Error ? error.message : "连接失败"
      });
    }
  });

  app.post("/api/categories", {
    schema: {
      description: "创建新的分类",
      tags: ["分类"],
      body: zodToJSON(categorySchema)
    }
  }, async (request, reply) => {
    const payload = categorySchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的分类名称" });
    }

    try {
      return reply.code(201).send({ category: createCategory(payload.data.name) });
    } catch {
      return reply.code(409).send({ message: "分类已存在" });
    }
  });

  app.patch("/api/categories/:id", {
    schema: {
      description: "更新指定分类名称",
      tags: ["分类"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "分类 ID" }
        }
      },
      body: zodToJSON(categorySchema)
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const payload = categorySchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的分类名称" });
    }

    try {
      const category = updateCategory(id, payload.data.name);
      if (!category) {
        return reply.code(404).send({ message: "分类不存在或不可修改" });
      }

      return { category };
    } catch {
      return reply.code(409).send({ message: "分类已存在" });
    }
  });

  app.delete("/api/categories/:id", {
    schema: {
      description: "删除指定分类",
      tags: ["分类"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "分类 ID" }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!deleteCategory(id)) {
      return reply.code(404).send({ message: "分类不存在或不可删除" });
    }

    return { status: "deleted" };
  });

  app.post("/api/categories/reorder", {
    schema: {
      description: "批量重新排列分类顺序",
      tags: ["分类"],
      body: zodToJSON(reorderCategoriesSchema)
    }
  }, async (request, reply) => {
    const payload = reorderCategoriesSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "排序参数无效" });
    }
    return { categories: reorderCategories(payload.data.orderedIds) };
  });

  app.post("/api/bookmarks", {
    preHandler: requireApiToken,
    schema: {
      description: "创建书签并由 AI 自动填充元数据和分类，需 Headers 鉴权",
      tags: ["书签"],
      security: [{ apiKeyAuth: [] }],
      body: zodToJSON(createBookmarkSchema)
    }
  }, async (request, reply) => {
    const payload = createBookmarkSchema.safeParse(request.body);
    if (!payload.success || !isValidUrl(payload.data.url)) {
      return reply.code(400).send({ message: "请输入有效的 URL" });
    }

    const result = await createBookmark(payload.data);
    return reply.code(result.status === "exists" ? 200 : 201).send(result);
  });

  app.patch("/api/bookmarks/:id", {
    schema: {
      description: "部分更新书签信息（如分类、标记置顶/归档等）",
      tags: ["书签"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "书签 ID" }
        }
      },
      body: {
        type: "object",
        properties: {
          title: { type: "string", description: "标题" },
          category: { type: "string", description: "所属分类" },
          summary: { type: "string", description: "摘要" },
          pinned: { type: "boolean", description: "是否置顶" },
          showOnHome: { type: "boolean", description: "是否在首页显示" },
          archived: { type: "boolean", description: "是否归档" }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const bookmark = updateBookmark(id, request.body as Record<string, unknown>);

    if (!bookmark) {
      return reply.code(404).send({ message: "收藏不存在" });
    }

    return { bookmark };
  });

  app.delete("/api/bookmarks/:id", {
    schema: {
      description: "删除指定书签",
      tags: ["书签"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "书签 ID" }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!deleteBookmark(id)) {
      return reply.code(404).send({ message: "收藏不存在" });
    }

    return { status: "deleted" };
  });

  app.get("/api/bookmarks/check", {
    schema: {
      description: "检查某个链接（URL）是否已被收藏",
      tags: ["书签"],
      querystring: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string", description: "待校验的完整 URL 链接" }
        }
      }
    }
  }, async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const found = query.url ? listBookmarks({ archived: true }).find((bookmark) => bookmark.url === query.url || bookmark.normalizedUrl === query.url) : null;

    return {
      exists: Boolean(found),
      bookmark: found ?? null
    };
  });

  app.get("/api/bookmarks/:id", {
    schema: {
      description: "根据 ID 获取单条书签详情",
      tags: ["书签"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "书签 ID" }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const bookmark = getBookmarkById(id);

    if (!bookmark) {
      return reply.code(404).send({ message: "收藏不存在" });
    }

    return { bookmark };
  });

  app.get("/api/assistant/conversations", {
    schema: {
      description: "获取大模型助手的历史会话列表",
      tags: ["AI 助手"]
    }
  }, async () => ({
    conversations: listAssistantConversations()
  }));

  app.post("/api/assistant/conversations", {
    schema: {
      description: "新建对话会话",
      tags: ["AI 助手"],
      body: {
        type: "object",
        properties: {
          title: { type: "string", description: "会话标题（非必填）" }
        }
      }
    }
  }, async (request, reply) => {
    const body = request.body as { title?: string } | undefined;
    return reply.code(201).send({
      conversation: createAssistantConversation(body?.title?.trim() || "新对话")
    });
  });

  app.get("/api/assistant/conversations/:id", {
    schema: {
      description: "获取特定对话会话详情及历史聊天记录上下文",
      tags: ["AI 助手"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "会话 ID" }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const conversation = getAssistantConversation(id);

    if (!conversation) {
      return reply.code(404).send({ message: "对话不存在" });
    }

    return conversation;
  });

  app.patch("/api/assistant/conversations/:id", {
    schema: {
      description: "更新单个对话会话标题",
      tags: ["AI 助手"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "会话 ID" }
        }
      },
      body: zodToJSON(updateConversationTitleSchema)
    }
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const payload = updateConversationTitleSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入有效的历史记录标题" });
    }

    const conversation = updateAssistantConversationTitle(id, payload.data.title);
    if (!conversation) {
      return reply.code(404).send({ message: "对话不存在" });
    }

    return { conversation };
  });

  app.delete("/api/assistant/conversations/:id", {
    schema: {
      description: "删除单个会话历史",
      tags: ["AI 助手"],
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "会话 ID" }
        }
      }
    }
  }, async (request) => {
    const { id } = request.params as { id: string };
    return {
      deleted: deleteAssistantConversations([id])
    };
  });

  app.post("/api/assistant/conversations/delete", {
    schema: {
      description: "批量删除指定的对话会话",
      tags: ["AI 助手"],
      body: zodToJSON(deleteConversationsSchema)
    }
  }, async (request, reply) => {
    const payload = deleteConversationsSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请选择要删除的历史记录" });
    }

    return {
      deleted: deleteAssistantConversations(payload.data.ids)
    };
  });

  app.post("/api/assistant/chat", {
    schema: {
      description: "发送消息给大模型助手（同步阻塞方式）",
      tags: ["AI 助手"],
      body: zodToJSON(assistantSchema)
    }
  }, async (request, reply) => {
    const payload = assistantSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入消息内容" });
    }

    let rawMessage = payload.data.message;
    let effectiveMessage = rawMessage;
    let webContext: string | undefined = undefined;
    let mentionBookmarks: NonNullable<Awaited<ReturnType<typeof getBookmarkById>>>[] = [];

    const mentionRegex = /@\[(.*?)\]\((.*?)\)/g;
    effectiveMessage = effectiveMessage.replace(mentionRegex, (match, title) => `[${title}] `).trim();

    for (const match of rawMessage.matchAll(mentionRegex)) {
      const bm = await getBookmarkById(match[2]);
      if (bm) mentionBookmarks.push(bm);
    }

    if (mentionBookmarks.length > 0) {
      webContext = mentionBookmarks.map(bm => `用户指定了上下文书签：[${bm.title}](${bm.url})\n摘要：${bm.summary}`).join("\n\n") + "\n";
    }

    const catRegex = /\$\[(.*?)\]\((.*?)\)/g;
    effectiveMessage = effectiveMessage.replace(catRegex, (match, name) => `[${name}分类] `).trim();

    const results = findAssistantBookmarkCandidates(effectiveMessage);
    for (const bm of mentionBookmarks) {
      if (!results.some(b => b.id === bm.id)) {
        results.unshift(bm);
      }
    }

    const toolContext = { activeCategory: payload.data.activeCategory };
    const toolPlan = inferAssistantToolPlan(effectiveMessage, toolContext) ?? await planAssistantToolCall({
      message: effectiveMessage,
      categories: listCategories().map((category) => category.name),
      activeCategory: payload.data.activeCategory,
      bookmarkHints: results.map(toAssistantBookmarkHint),
      webSearchEnabled: isSearchEnabled()
    });
    const toolResult = toolPlan ? await executeAssistantToolPlan(toolPlan, effectiveMessage, toolContext) : null;
    const webSearchFallbackResult = await maybeExecuteWebSearchFallback(effectiveMessage, toolPlan, toolResult);
    if (webSearchFallbackResult?.type === "web_context") {
      webContext = (webContext ? webContext + "\n" : "") + webSearchFallbackResult.message;
    } else if (webSearchFallbackResult) {
      return {
        ...webSearchFallbackResult,
        message: await renderAssistantToolMessage(effectiveMessage, webSearchFallbackResult)
      };
    }

    if (toolResult && !webSearchFallbackResult) {
      return {
        ...toolResult,
        message: await renderAssistantToolMessage(effectiveMessage, toolResult)
      };
    }

    if (isConfirmationOnly(effectiveMessage)) {
      return {
        type: "message",
        message: "没有找到可执行的待确认操作。请把要操作的书签或分类名称一起说清楚。"
      };
    }

    try {
      const answer = await generateAssistantReply(effectiveMessage, results, payload.data.attachments as AssistantAttachment[] | undefined, webContext);
      return {
        type: "message",
        message: answer.message,
        results: results.length ? results : undefined
      };
    } catch (error) {
      request.log.error({ error }, "assistant chat failed");
      if (webContext) {
        const fallbackText = assistantWebContextFallbackMessage(webContext);
        return {
          type: "message",
          message: fallbackText,
          results: results.length ? results : undefined
        };
      }
      return {
        type: "message",
        message: assistantErrorMessage(error, Boolean(payload.data.attachments?.length))
      };
    }
  });

  app.post("/api/assistant/chat/stream", {
    schema: {
      description: "与大模型助手交互（SSE 流式数据传输，支持多轮对话与推理思考流输出）",
      tags: ["AI 助手"],
      body: zodToJSON(assistantStreamSchema)
    }
  }, async (request, reply) => {
    const payload = assistantStreamSchema.safeParse(request.body);
    if (!payload.success) {
      return reply.code(400).send({ message: "请输入消息内容" });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });

    const { model, effort, conversationId, activeCategory, attachments } = payload.data;
    let rawMessage = payload.data.message;
    let effectiveMessage = rawMessage;
    let webContext: string | undefined = undefined;
    let mentionBookmarks: NonNullable<Awaited<ReturnType<typeof getBookmarkById>>>[] = [];

    const mentionRegex = /@\[(.*?)\]\((.*?)\)/g;
    effectiveMessage = effectiveMessage.replace(mentionRegex, (match, title) => `[${title}] `).trim();

    for (const match of rawMessage.matchAll(mentionRegex)) {
      const bm = await getBookmarkById(match[2]);
      if (bm) mentionBookmarks.push(bm);
    }

    if (mentionBookmarks.length > 0) {
      webContext = mentionBookmarks.map(bm => `用户指定了上下文书签：[${bm.title}](${bm.url})\n摘要：${bm.summary}`).join("\n\n") + "\n";
    }

    const catRegex = /\$\[(.*?)\]\((.*?)\)/g;
    effectiveMessage = effectiveMessage.replace(catRegex, (match, name) => `[${name}分类] `).trim();

    let conversation = ensureAssistantConversation(conversationId, rawMessage);
    const history = buildConversationContext(conversation.id);
    const shouldGenerateTitle = history.length === 0;
    writeSse(reply.raw, "meta", { conversation });
    addAssistantMessage(conversation.id, "user", rawMessage, attachments as AssistantAttachment[] | undefined);
    writeSse(reply.raw, "status", { text: "正在分析您的意图..." });

    async function refreshConversationTitle(assistantReply: string) {
      if (!shouldGenerateTitle) {
        return;
      }

      const title = await generateAssistantConversationTitle({ userMessage: rawMessage, assistantReply, model });
      if (title) {
        conversation = updateAssistantConversationAutoTitle(conversation.id, rawMessage, title) ?? conversation;
      }
    }

    const results = findAssistantBookmarkCandidates(effectiveMessage);
    for (const bm of mentionBookmarks) {
      if (!results.some(b => b.id === bm.id)) {
        results.unshift(bm);
      }
    }
    const toolResultCards: typeof results = [];
    const toolResultCardIds = new Set<string>();
    let hasToolResultCardPayload = false;
    let latestToolBookmark: typeof results[number] | undefined;

    const toolContext = { activeCategory, history };
    const fastToolPlan = inferAssistantToolPlan(effectiveMessage, toolContext);

    if (fastToolPlan) {
      writeSse(reply.raw, "status", { text: "正在执行快速指令..." });
      const toolResult = await executeAssistantToolPlan(fastToolPlan, effectiveMessage, toolContext);
      const webSearchFallbackResult = await maybeExecuteWebSearchFallback(effectiveMessage, fastToolPlan, toolResult);
      if (webSearchFallbackResult?.type === "web_context") {
        webContext = (webContext ? webContext + "\n" : "") + webSearchFallbackResult.message;
      } else if (webSearchFallbackResult) {
        const text = await renderAssistantToolMessage(effectiveMessage, webSearchFallbackResult);
        addAssistantMessage(conversation.id, "assistant", text);
        await refreshConversationTitle(text);
        writeSse(reply.raw, "delta", { text });
        writeSse(reply.raw, "done", { ...webSearchFallbackResult, message: text, conversation });
        reply.raw.end();
        return;
      }

      if (toolResult && !webSearchFallbackResult) {
        if (toolResult.type === "web_context") {
          webContext = (webContext ? webContext + "\n" : "") + toolResult.message;
        } else {
          const text = await renderAssistantToolMessage(effectiveMessage, toolResult);
          addAssistantMessage(conversation.id, "assistant", text);
          await refreshConversationTitle(text);
          writeSse(reply.raw, "delta", { text });
          writeSse(reply.raw, "done", { ...toolResult, message: text, conversation });
          reply.raw.end();
          return;
        }
      }
    }

    if (isConfirmationOnly(effectiveMessage)) {
      const text = "没有找到可执行的待确认操作。请把要操作的书签或分类名称一起说清楚。";
      addAssistantMessage(conversation.id, "assistant", text);
      await refreshConversationTitle(text);
      writeSse(reply.raw, "delta", { text });
      writeSse(reply.raw, "done", {
        type: "message",
        message: text,
        conversation
      });
      reply.raw.end();
      return;
    }

    let changed = false;
    let categoriesChanged = false;
    try {
      writeSse(reply.raw, "status", { text: "正在思考与生成回答..." });
      const activeConfig = getActiveAiConfig(model);
      const nativeTools = activeConfig.provider.apiFormat === "anthropic"
        ? getAssistantNativeAnthropicTools({ webSearchEnabled: isSearchEnabled() })
        : getAssistantNativeOpenAiTools({ webSearchEnabled: isSearchEnabled() });

      let fullText = "";
      let lastToolResult: Awaited<ReturnType<typeof executeAssistantToolPlan>> = null;

      for await (const chunk of streamAssistantReply({
        message: effectiveMessage,
        bookmarks: results,
        history,
        attachments: attachments as AssistantAttachment[] | undefined,
        model,
        effort,
        webContext,
        tools: nativeTools,
        activeCategory: toolContext.activeCategory
      })) {
        if (chunk.type === "reasoning") {
          writeSse(reply.raw, "reasoning", { text: chunk.text });
          continue;
        }

        if (chunk.type === "tool_call") {
          const nativePlan = chunk.toolCall;
          if (nativePlan && nativePlan.tool !== "none") {
            writeSse(reply.raw, "status", { text: `正在执行操作 [${nativePlan.tool}]...` });
          }
          continue;
        }

        // 工具只在服务层执行；路由汇总结果，确保一轮仅落库和结束一次。
        if (chunk.type === "tool_result") {
          lastToolResult = chunk.result;
          if (chunk.result.results !== undefined || chunk.result.bookmark) {
            hasToolResultCardPayload = true;
            const cards = [
              ...(chunk.result.results ?? []),
              ...(chunk.result.bookmark ? [chunk.result.bookmark] : [])
            ];
            for (const card of cards) {
              if (!toolResultCardIds.has(card.id)) {
                toolResultCardIds.add(card.id);
                toolResultCards.push(card);
              }
            }
            if (chunk.result.bookmark) {
              latestToolBookmark = chunk.result.bookmark;
            }
          }
          changed ||= Boolean(chunk.result.changed || chunk.result.type === "bookmark_saved");
          categoriesChanged ||= Boolean(chunk.result.categoriesChanged);
          if (chunk.result.type === "web_context") {
            webContext = (webContext ? webContext + "\n" : "") + chunk.result.message;
          }
          continue;
        }

        if (chunk.type === "text") {
          fullText += chunk.text;
          writeSse(reply.raw, "delta", { text: chunk.text });
        }
      }

      const finalText = lastToolResult?.type === "confirmation_request"
        ? lastToolResult.message
        : fullText.trim() || lastToolResult?.message || "我暂时没有生成有效回复。";
      const doneResults = hasToolResultCardPayload
        ? toolResultCards
        : (results.length ? results : undefined);
      addAssistantMessage(conversation.id, "assistant", finalText);
      await refreshConversationTitle(finalText);
      writeSse(reply.raw, "done", {
        ...lastToolResult,
        type: lastToolResult?.type === "confirmation_request" ? "confirmation_request" : "message",
        message: finalText,
        changed,
        categoriesChanged,
        bookmark: lastToolResult?.bookmark ?? latestToolBookmark,
        results: doneResults,
        conversation
      });
    } catch (error) {
      request.log.error({ error }, "assistant stream failed");
      const text = webContext
        ? assistantWebContextFallbackMessage(webContext)
        : assistantErrorMessage(error, Boolean(attachments?.length));
      addAssistantMessage(conversation.id, "assistant", text);
      writeSse(reply.raw, "delta", { text });
      writeSse(reply.raw, "done", {
        type: "message",
        changed,
        categoriesChanged,
        message: text,
        conversation
      });
    } finally {
      reply.raw.end();
    }
  });

  app.post("/api/ai/chat/stream", {
    schema: {
      description: "通用无状态大模型流式对话接口，不附带任何上下文，不保存历史",
      tags: ["AI"],
      body: zodToJSON(z.object({
        messages: z.array(z.object({
          role: z.enum(["system", "user", "assistant"]),
          content: z.string()
        })),
        model: z.string().optional()
      }))
    }
  }, async (request, reply) => {
    const payload = z.object({
      messages: z.array(z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string()
      })),
      model: z.string().optional()
    }).safeParse(request.body);
    
    if (!payload.success) {
      return reply.code(400).send({ message: "Invalid request" });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });

    try {
      const stream = streamGenericChat({
        messages: payload.data.messages as any,
        model: payload.data.model
      });

      let text = "";
      for await (const chunk of stream) {
        if (chunk.type === "text") {
          text += chunk.text;
          writeSse(reply.raw, "delta", { text: chunk.text });
        } else if (chunk.type === "reasoning") {
          writeSse(reply.raw, "reasoning", { text: chunk.text });
        }
      }

      writeSse(reply.raw, "message", {
        id: crypto.randomUUID(),
        role: "assistant",
        text,
        timestamp: Date.now()
      });
      writeSse(reply.raw, "done", {});
    } catch (error: any) {
      request.log.error({ error }, "generic stream failed");
      writeSse(reply.raw, "error", { message: error.message || "Request failed" });
      writeSse(reply.raw, "done", {});
    } finally {
      reply.raw.end();
    }
  });

  // ==========================================
  // 保险箱 (Vault) 关联 API
  // ==========================================
  app.get("/api/vault/status", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    return getVaultStatus(vaultToken);
  });

  app.post("/api/vault/setup", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const body = z.object({
      masterPassword: z.string().min(6).max(200)
    }).safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ message: "主密码长度至少为 6 位" });
    }
    try {
      const res = setupVaultMasterPassword(body.data.masterPassword);
      return res;
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "初始化保险箱失败" });
    }
  });

  app.post("/api/vault/unlock", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const body = z.object({
      masterPassword: z.string().min(1)
    }).safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ message: "请输入主密码" });
    }
    try {
      const res = unlockVault(body.data.masterPassword);
      return res;
    } catch (err: any) {
      return reply.code(401).send({ message: "主密码错误，解锁失败" });
    }
  });

  app.post("/api/vault/lock", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    lockVault(vaultToken);
    return reply.send({ success: true });
  });

  app.post("/api/vault/reset", async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    const body = (request.body ?? {}) as { password?: string };
    if (!body.password || !verifyUserPassword(user.id, body.password)) {
      return reply.code(401).send({ message: "登录密码不正确，重置失败" });
    }
    resetVault();
    return reply.send({ success: true });
  });

  app.get("/api/vault/items", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    const vaultKey = getVaultKeyFromToken(vaultToken);
    if (!vaultKey) {
      return reply.code(401).send({ message: "保险箱已锁定，请先解锁" });
    }
    const query = request.query as { search?: string; category?: string };
    const items = listVaultItems(vaultKey, query.search, query.category);
    return { items };
  });

  app.get("/api/vault/items/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    const vaultKey = getVaultKeyFromToken(vaultToken);
    if (!vaultKey) {
      return reply.code(401).send({ message: "保险箱已锁定，请先解锁" });
    }
    const { id } = request.params as { id: string };
    try {
      const item = getVaultItemDetail(id, vaultKey);
      return { item };
    } catch (err: any) {
      return reply.code(404).send({ message: err.message || "找不到该凭据" });
    }
  });

  app.post("/api/vault/items", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    const vaultKey = getVaultKeyFromToken(vaultToken);
    if (!vaultKey) {
      return reply.code(401).send({ message: "保险箱已锁定，请先解锁" });
    }
    const bodySchema = z.object({
      category: z.string().optional(),
      serviceName: z.string().min(1),
      title: z.string().min(1),
      credentialType: z.enum(["api_key", "secret_pair", "user_password", "custom"]),
      iconUrl: z.string().optional(),
      tags: z.array(z.string()).optional(),
      payload: z.object({
        apiKey: z.string().optional(),
        secretId: z.string().optional(),
        secretKey: z.string().optional(),
        username: z.string().optional(),
        password: z.string().optional(),
        websiteUrl: z.string().optional(),
        customFields: z.array(z.object({ key: z.string(), value: z.string(), type: z.enum(["text", "password"]).optional() })).optional(),
        notes: z.string().optional()
      })
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "表单字段不合法" });
    }
    try {
      const item = createVaultItem(parsed.data, vaultKey);
      return { item };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "保存凭据失败" });
    }
  });

  app.put("/api/vault/items/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    const vaultKey = getVaultKeyFromToken(vaultToken);
    if (!vaultKey) {
      return reply.code(401).send({ message: "保险箱已锁定，请先解锁" });
    }
    const { id } = request.params as { id: string };
    const bodySchema = z.object({
      category: z.string().optional(),
      serviceName: z.string().optional(),
      title: z.string().optional(),
      credentialType: z.enum(["api_key", "secret_pair", "user_password", "custom"]).optional(),
      iconUrl: z.string().optional(),
      tags: z.array(z.string()).optional(),
      payload: z.object({
        apiKey: z.string().optional(),
        secretId: z.string().optional(),
        secretKey: z.string().optional(),
        username: z.string().optional(),
        password: z.string().optional(),
        websiteUrl: z.string().optional(),
        customFields: z.array(z.object({ key: z.string(), value: z.string(), type: z.enum(["text", "password"]).optional() })).optional(),
        notes: z.string().optional()
      }).optional()
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "表单字段不合法" });
    }
    try {
      const item = updateVaultItem(id, parsed.data, vaultKey);
      return { item };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "更新凭据失败" });
    }
  });

  app.delete("/api/vault/items/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    const vaultKey = getVaultKeyFromToken(vaultToken);
    if (!vaultKey) {
      return reply.code(401).send({ message: "保险箱已锁定，请先解锁" });
    }
    const { id } = request.params as { id: string };
    const success = deleteVaultItem(id);
    return { success };
  });

  // Agent Rules Hub Routes
  app.get("/api/agent-rules", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { search, category, ruleType } = request.query as {
      search?: string;
      category?: string;
      ruleType?: string;
    };
    const rules = listAgentRules(search, category, ruleType);
    return { rules };
  });

  app.get("/api/agent-rules/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    try {
      const rule = getAgentRule(id);
      return { rule };
    } catch (err: any) {
      return reply.code(404).send({ message: err.message || "Agent 规则未找到" });
    }
  });

  app.post("/api/agent-rules", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const bodySchema = z.object({
      title: z.string().trim().min(1).max(120),
      ruleType: z.string().optional(),
      category: z.string().optional(),
      description: z.string().optional(),
      content: z.string().default(""),
      tags: z.array(z.string()).optional(),
      isPinned: z.boolean().optional()
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "表单字段不合法" });
    }
    const rule = createAgentRule(parsed.data);
    return { rule };
  });

  app.put("/api/agent-rules/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const bodySchema = z.object({
      title: z.string().trim().min(1).max(120).optional(),
      ruleType: z.string().optional(),
      category: z.string().optional(),
      description: z.string().optional(),
      content: z.string().optional(),
      tags: z.array(z.string()).optional(),
      isPinned: z.boolean().optional()
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "表单字段不合法" });
    }
    try {
      const rule = updateAgentRule(id, parsed.data);
      return { rule };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "更新规则失败" });
    }
  });

  app.delete("/api/agent-rules/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const success = deleteAgentRule(id);
    return { success };
  });

  app.get("/api/agent-rules/:id/download", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    try {
      const rule = getAgentRule(id);
      const filename = getExportFilename(rule);
      reply.header("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"`);
      reply.header("Content-Type", "text/markdown; charset=utf-8");
      return reply.send(rule.content);
    } catch (err: any) {
      return reply.code(404).send({ message: err.message || "规则不存在" });
    }
  });
}
