import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, verifyUserPassword } from "../services/auth.js";
import {
  createVaultItem,
  deleteVaultItem,
  getVaultItemDetail,
  hasVaultSession,
  getVaultStatus,
  listVaultItems,
  lockVault,
  resetVault,
  setupVault,
  unlockVault,
  migrateVault,
  updateVaultItem
} from "../services/vault.js";

const wrappedKeySchema = z.object({
  encryptedPayload: z.string().min(1).max(4096),
  iv: z.string().min(1).max(128),
  authTag: z.string().min(1).max(128)
});

function requireVaultSession(
  request: { headers: Record<string, unknown> },
  reply: { code: (status: number) => { send: (body: unknown) => unknown } }
) {
  const vaultToken = request.headers["x-vault-token"] as string | undefined;
  if (!hasVaultSession(vaultToken)) {
    reply.code(401).send({ message: "保险箱已锁定，请先解锁" });
    return false;
  }
  return true;
}

export async function vaultRoutes(app: FastifyInstance) {
  app.get("/api/vault/status", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    return getVaultStatus(vaultToken);
  });

  app.post("/api/vault/setup", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const body = z
      .object({
        salt: z.string().regex(/^[0-9a-f]{32}$/i),
        verifier: z.string().min(1).max(4096),
        wrappedDataKey: wrappedKeySchema
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ message: "保险箱初始化数据不合法" });
    }
    try {
      const res = setupVault(body.data);
      return res;
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "初始化保险箱失败" });
    }
  });

  app.post("/api/vault/unlock", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    try {
      // 主密码只在浏览器校验。这里不接收密码，避免服务端日志或内存留下口令。
      const res = unlockVault();
      return res;
    } catch {
      return reply.code(401).send({ message: "主密码错误，解锁失败" });
    }
  });

  app.post("/api/vault/migrate", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    if (!requireVaultSession(request, reply)) return;
    const body = z
      .object({ verifier: z.string().min(1).max(4096), wrappedDataKey: wrappedKeySchema })
      .safeParse(request.body);
    if (!body.success) return reply.code(400).send({ message: "保险箱迁移数据不合法" });
    try {
      migrateVault(body.data);
      return { success: true };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "迁移保险箱失败" });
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
    if (!requireVaultSession(request, reply)) return;
    const query = request.query as { search?: string; category?: string };
    const items = listVaultItems(query.search, query.category);
    return { items };
  });

  app.get("/api/vault/items/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    if (!requireVaultSession(request, reply)) return;
    const { id } = request.params as { id: string };
    try {
      const item = getVaultItemDetail(id);
      return { item };
    } catch (err: any) {
      return reply.code(404).send({ message: err.message || "找不到该凭据" });
    }
  });

  app.post("/api/vault/items", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    if (!requireVaultSession(request, reply)) return;
    const bodySchema = z.object({
      category: z.string().optional(),
      serviceName: z.string().min(1),
      title: z.string().min(1),
      credentialType: z.enum(["api_key", "secret_pair", "user_password", "custom"]),
      iconUrl: z.string().optional(),
      tags: z.array(z.string()).optional(),
      preview: z.string().max(80).optional(),
      encryptedPayload: z.string().min(1),
      iv: z.string().min(1).max(128),
      authTag: z.string().min(1).max(128)
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "表单字段不合法" });
    }
    try {
      const item = createVaultItem(parsed.data);
      return { item };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "保存凭据失败" });
    }
  });

  app.put("/api/vault/items/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    if (!requireVaultSession(request, reply)) return;
    const { id } = request.params as { id: string };
    const bodySchema = z.object({
      category: z.string().optional(),
      serviceName: z.string().optional(),
      title: z.string().optional(),
      credentialType: z.enum(["api_key", "secret_pair", "user_password", "custom"]).optional(),
      iconUrl: z.string().optional(),
      tags: z.array(z.string()).optional(),
      preview: z.string().max(80).optional(),
      encryptedPayload: z.string().min(1).optional(),
      iv: z.string().min(1).max(128).optional(),
      authTag: z.string().min(1).max(128).optional()
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "表单字段不合法" });
    }
    try {
      const item = updateVaultItem(id, parsed.data);
      return { item };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "更新凭据失败" });
    }
  });

  app.delete("/api/vault/items/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    if (!requireVaultSession(request, reply)) return;
    const { id } = request.params as { id: string };
    const success = deleteVaultItem(id);
    return { success };
  });

  // Agent Rules Hub Routes
}
