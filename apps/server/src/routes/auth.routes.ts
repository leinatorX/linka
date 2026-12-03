import type { FastifyInstance } from "fastify";
import {
  clearSessionCookie,
  getSessionFromRequest,
  login,
  logout,
  requireAuth,
  updateAvatar,
  updateCredentials
} from "../services/auth.js";
import { revokeVaultSessionsForSession, revokeVaultSessionsForUser } from "../services/vault.js";
import * as shared from "./shared.js";

export async function authRoutes(app: FastifyInstance) {
  app.get(
    "/api/health",
    {
      schema: {
        description: "健康检查，获取当前服务状态、系统时间等",
        tags: ["系统"]
      }
    },
    async () => ({
      status: "ok",
      name: "Linka",
      time: new Date().toISOString()
    })
  );

  app.post(
    "/api/auth/login",
    {
      schema: {
        description: "使用本地账号密码登录 Linka",
        tags: ["用户"],
        body: shared.zodToJSON(shared.loginSchema)
      }
    },
    async (request, reply) => {
      const payload = shared.loginSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入用户名和密码" });
      }

      // 登录限流：来源 IP 与账号双维度并行统计，任一超限即拒绝。
      // IP 维度不因登录成功而重置，否则攻击者用一次成功登录即可绕过限制。
      const clientIp = request.ip || "unknown";
      const accountKey = payload.data.username.trim().toLowerCase();
      const ipLimit = shared.loginIpLimiter.check(clientIp);
      if (!ipLimit.allowed) {
        reply.header("Retry-After", String(ipLimit.retryAfterSeconds));
        return reply.code(429).send({ message: `登录尝试过于频繁，请 ${ipLimit.retryAfterSeconds} 秒后再试。` });
      }
      // IP 已超限时不再为新账号名分配计数桶，避免被拒绝的来源仍能批量制造键。
      const accountLimit = shared.loginAccountLimiter.check(accountKey);
      if (!accountLimit.allowed) {
        reply.header("Retry-After", String(accountLimit.retryAfterSeconds));
        return reply.code(429).send({ message: `登录尝试过于频繁，请 ${accountLimit.retryAfterSeconds} 秒后再试。` });
      }

      const result = login(payload.data.username, payload.data.password, payload.data.rememberSession ?? true);
      if (!result) {
        return reply.code(401).send({ message: "用户名或密码错误" });
      }

      // 登录成功后仅清除账号维度计数，避免正常用户被历史失败次数误伤。
      shared.loginAccountLimiter.reset(accountKey);
      reply.header("Set-Cookie", result.cookie);
      return { user: result.user };
    }
  );

  app.post(
    "/api/auth/logout",
    {
      schema: {
        description: "退出当前登录会话",
        tags: ["用户"]
      }
    },
    async (request, reply) => {
      // 退出登录时同步失效该会话名下的保险箱许可，避免许可在登出后继续有效。
      const session = getSessionFromRequest(request);
      logout(request);
      if (session) revokeVaultSessionsForSession(session.tokenHash);
      reply.header("Set-Cookie", clearSessionCookie());
      return { status: "ok" };
    }
  );

  app.get(
    "/api/auth/me",
    {
      schema: {
        description: "获取当前登录状态",
        tags: ["用户"]
      }
    },
    async (request) => {
      const session = getSessionFromRequest(request);
      return {
        authenticated: Boolean(session),
        user: session?.user ?? null
      };
    }
  );

  app.put(
    "/api/auth/profile",
    {
      schema: {
        description: "修改当前本地账号的用户名或密码",
        tags: ["用户"],
        body: shared.zodToJSON(shared.updateCredentialsSchema)
      }
    },
    async (request, reply) => {
      const session = getSessionFromRequest(request);
      if (!session) {
        return reply.code(401).send({ message: "请先登录" });
      }

      const payload = shared.updateCredentialsSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入有效的账号信息" });
      }

      // 新密码不做裁剪：交给服务层按原文校验长度与强度，避免"只输入空格"被当成未改密。
      const result = updateCredentials(
        session.user.id,
        {
          username: payload.data.username,
          currentPassword: payload.data.currentPassword,
          newPassword: payload.data.newPassword || undefined
        },
        session.tokenHash
      );

      if (result.status === "invalid_password") {
        return reply.code(400).send({ message: "当前密码不正确" });
      }
      if (result.status === "not_found") {
        return reply.code(404).send({ message: "用户不存在" });
      }
      if (result.status === "invalid_username") {
        return reply.code(400).send({ message: "用户名至少 3 个字符" });
      }
      if (result.status === "password_required") {
        return reply.code(400).send({ message: "首次使用请设置新密码", code: "PASSWORD_REQUIRED" });
      }
      if (result.status === "weak_password") {
        return reply.code(400).send({ message: "新密码至少 8 位", code: "WEAK_PASSWORD" });
      }
      if (result.status === "same_password") {
        return reply.code(400).send({ message: "新密码不能与当前密码或初始密码相同", code: "SAME_PASSWORD" });
      }

      if (result.passwordChanged) {
        // 其余登录会话已被撤销，它们名下的保险箱许可也一并失效。
        revokeVaultSessionsForUser(session.user.id, session.tokenHash);
      }

      return { user: result.user };
    }
  );

  app.put(
    "/api/auth/avatar",
    {
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        description: "单独修改当前本地账号头像",
        tags: ["用户"],
        body: shared.zodToJSON(shared.updateAvatarSchema)
      }
    },
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) {
        return;
      }

      const payload = shared.updateAvatarSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入有效的头像数据" });
      }

      const updated = updateAvatar(user.id, payload.data.avatarUrl);
      if (!updated) {
        return reply.code(404).send({ message: "用户不存在" });
      }
      return { user: updated };
    }
  );
}
