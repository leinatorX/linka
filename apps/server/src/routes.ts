import type { FastifyInstance } from "fastify";
import type { FastifyRequest } from "fastify";
import { getPrimaryUserId, requireAuth, requireAuthWithPasswordChanged } from "./services/auth.js";
import { apiUserLimiter } from "./services/rateLimit.js";
import { hasValidApiToken } from "./routes/shared.js";
import { agentRulesRoutes } from "./routes/agentRules.routes.js";
import { assistantRoutes } from "./routes/assistant.routes.js";
import { authRoutes } from "./routes/auth.routes.js";
import { bookmarksRoutes } from "./routes/bookmarks.routes.js";
import { categoriesRoutes } from "./routes/categories.routes.js";
import { settingsRoutes } from "./routes/settings.routes.js";
import { vaultRoutes } from "./routes/vault.routes.js";

/** 无需登录即可访问的公开接口。按已匹配的路由模板比对，而不是看原始 URL。 */
const PUBLIC_API_ROUTES = new Set(["/api/health", "/api/auth/login", "/api/auth/logout", "/api/auth/me"]);

/** 强制改密期间仍然放行的接口。 */
const PASSWORD_CHANGE_ROUTES = new Set(["/api/auth/profile"]);

/**
 * 外部 API Token 只开放集成所需的书签读写与分类读取。
 * 其余接口（对话历史、明文密钥、保险箱、Agent 规则等）一律拒绝，
 * 避免一枚集成令牌等同于拿到首账号的完整权限。
 */
function isApiTokenAllowed(routeUrl: string, method: string) {
  if (routeUrl === "/api/categories") return method === "GET";
  return routeUrl === "/api/bookmarks" || routeUrl === "/api/bookmarks/check" || routeUrl === "/api/bookmarks/:id";
}

/**
 * 路由注册入口。
 *
 * 业务路由按领域拆分到 routes/ 目录下的各模块，本文件只负责两件事：
 * 1. 安装全局鉴权与限流钩子；
 * 2. 按领域顺序挂载各路由模块。
 *
 * 挂载顺序会影响同前缀路由的匹配优先级，调整时需确认：
 * /api/bookmarks/check 必须先于 /api/bookmarks/:id 注册。
 */
export async function registerRoutes(app: FastifyInstance) {
  // 鉴权放在 onRequest：它早于请求体解析与 Schema 校验。
  // 放在 preHandler 会让未登录的大请求体先被完整读入内存，且未登录调用方能先拿到校验结果。
  app.addHook("onRequest", async (request, reply) => {
    // 必须用路由器已匹配的模板判断，不能读 request.url：
    // 绝对形式的请求目标（如 "GET http://x/api/settings/ai"）同样会被路由到业务接口，
    // 但原始 URL 不以 /api/ 开头，会被误判成非接口请求而跳过鉴权。
    const routeUrl = request.routeOptions?.url ?? "";
    if (!routeUrl.startsWith("/api/") || PUBLIC_API_ROUTES.has(routeUrl)) {
      return;
    }

    if (hasValidApiToken(request)) {
      if (!isApiTokenAllowed(routeUrl, request.method)) {
        return reply.code(403).send({ message: "API Token 无权访问该接口", code: "API_TOKEN_FORBIDDEN" });
      }

      // 外部令牌映射到首个本地账号。不能调用 requireAuth：它在没有会话时会直接写 401。
      const ownerId = getPrimaryUserId();
      if (!ownerId) {
        return reply.code(403).send({ message: "API Token 无对应的本地账号", code: "API_TOKEN_FORBIDDEN" });
      }

      // 令牌调用同样计入限流，且与网页会话分开计量，避免集成脚本挤占或绕过配额。
      const tokenLimit = apiUserLimiter.check(`api-token:${ownerId}`);
      if (!tokenLimit.allowed) {
        reply.header("Retry-After", String(tokenLimit.retryAfterSeconds));
        return reply.code(429).send({ message: `请求过于频繁，请 ${tokenLimit.retryAfterSeconds} 秒后再试。` });
      }
      (request as FastifyRequest & { ownerId?: string }).ownerId = ownerId;
      return;
    }

    // 强制改密期间只放行改密接口，避免初始口令账号直接访问业务数据。
    const user = PASSWORD_CHANGE_ROUTES.has(routeUrl)
      ? requireAuth(request, reply)
      : requireAuthWithPasswordChanged(request, reply);
    if (!user) {
      return reply;
    }

    // 通用 API 限流：按用户维度统计，阈值宽松以兼容批量操作。
    const limit = apiUserLimiter.check(user.id);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      return reply.code(429).send({ message: `请求过于频繁，请 ${limit.retryAfterSeconds} 秒后再试。` });
    }
    (request as FastifyRequest & { ownerId?: string }).ownerId = user.id;
  });

  await authRoutes(app);
  await bookmarksRoutes(app);
  await categoriesRoutes(app);
  await settingsRoutes(app);
  await assistantRoutes(app);
  await vaultRoutes(app);
  await agentRulesRoutes(app);
}
