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
  app.addHook("preHandler", async (request, reply) => {
    const path = request.url.split("?")[0] ?? request.url;
    const isPublicApi =
      path === "/api/health" || path === "/api/auth/login" || path === "/api/auth/logout" || path === "/api/auth/me";
    if (!path.startsWith("/api/") || isPublicApi) {
      return;
    }

    if (hasValidApiToken(request)) {
      // 外部令牌仍映射到首个本地账号，避免脚本调用绕过用户归属后读到全部数据。
      // 不能调用 requireAuth：它在没有会话时会直接写 401，外部令牌请求会被误拒。
      const ownerId = getPrimaryUserId();
      if (ownerId) (request as FastifyRequest & { ownerId?: string }).ownerId = ownerId;
      return;
    }

    // 强制改密期间只放行改密接口，避免初始口令账号直接访问业务数据。
    const isPasswordChangePath = path === "/api/auth/profile";
    const user = isPasswordChangePath ? requireAuth(request, reply) : requireAuthWithPasswordChanged(request, reply);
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
