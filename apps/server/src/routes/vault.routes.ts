import type { FastifyInstance } from "fastify";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getSessionFromRequest, verifyUserPassword } from "../services/auth.js";
import {
  createVaultItem,
  deleteVaultItem,
  getVaultItemDetail,
  hasVaultSession,
  getVaultStatus,
  InvalidVaultProofError,
  listVaultItems,
  lockVault,
  migrateVault,
  resetVault,
  setupVault,
  unlockVault,
  updateVaultItem,
  VaultProofRegistrationRequiredError
} from "../services/vault.js";

const wrappedKeySchema = z.object({
  encryptedPayload: z.string().min(1).max(4096),
  iv: z.string().min(1).max(128),
  authTag: z.string().min(1).max(128)
});

/** 登录会话：保险箱许可必须绑定到具体的登录会话，因此这里需要 tokenHash 而不只是用户信息。 */
function requireLoginSession(request: FastifyRequest, reply: FastifyReply) {
  const session = getSessionFromRequest(request);
  if (!session) {
    reply.code(401).send({ message: "请先登录", code: "UNAUTHENTICATED" });
    return null;
  }
  return session;
}

function requireVaultSession(request: FastifyRequest, reply: FastifyReply, sessionHash: string) {
  const vaultToken = request.headers["x-vault-token"] as string | undefined;
  if (!hasVaultSession(vaultToken, sessionHash)) {
    // 与登录失效同为 401，用错误码区分：前端只清理保险箱状态，不动登录态。
    reply.code(401).send({ message: "保险箱已锁定，请先解锁", code: "VAULT_LOCKED" });
    return false;
  }
  return true;
}

/** 浏览器由主密码确定性派生的解锁证明：HMAC-SHA256 十六进制。 */
const unlockProofSchema = z.string().regex(/^[0-9a-f]{64}$/i);

export async function vaultRoutes(app: FastifyInstance) {
  app.get("/api/vault/status", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    return getVaultStatus(vaultToken, session.tokenHash);
  });

  app.post("/api/vault/setup", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    const body = z
      .object({
        salt: z.string().regex(/^[0-9a-f]{32}$/i),
        verifier: z.string().min(1).max(4096),
        wrappedDataKey: wrappedKeySchema,
        proof: unlockProofSchema
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ message: "保险箱初始化数据不合法" });
    }
    try {
      const res = setupVault(body.data, session.tokenHash, session.user.id);
      return res;
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "初始化保险箱失败" });
    }
  });

  app.post("/api/vault/unlock", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    const body = z
      .object({
        proof: unlockProofSchema,
        // 旧保险箱首次登记服务端校验值时用于再认证，平时不需要。
        loginPassword: z.string().min(1).max(200).optional()
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ message: "解锁参数不合法" });
    }

    try {
      // 主密码本身不出浏览器：这里只收到由主密码派生的证明，服务端比对摘要后签发许可。
      // 旧保险箱首次登记校验值需要登录密码再认证：密码不正确时直接给出明确提示。
      let allowRegister = false;
      if (body.data.loginPassword) {
        if (!verifyUserPassword(session.user.id, body.data.loginPassword)) {
          return reply.code(401).send({ message: "登录密码不正确，解锁失败" });
        }
        allowRegister = true;
      }
      const res = unlockVault({ proof: body.data.proof, allowRegister }, session.tokenHash, session.user.id);
      return res;
    } catch (err) {
      if (err instanceof VaultProofRegistrationRequiredError) {
        return reply.code(409).send({
          code: "VAULT_REAUTH_REQUIRED",
          message: "保险箱需要重新绑定，请输入登录密码后再解锁"
        });
      }
      if (err instanceof InvalidVaultProofError) {
        return reply.code(401).send({ message: "主密码错误，解锁失败" });
      }
      return reply.code(401).send({ message: "主密码错误，解锁失败" });
    }
  });

  app.post("/api/vault/migrate", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    if (!requireVaultSession(request, reply, session.tokenHash)) return;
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
    const session = requireLoginSession(request, reply);
    if (!session) return;
    const vaultToken = request.headers["x-vault-token"] as string | undefined;
    lockVault(vaultToken);
    return reply.send({ success: true });
  });

  app.post("/api/vault/reset", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    const body = (request.body ?? {}) as { password?: string };
    if (!body.password || !verifyUserPassword(session.user.id, body.password)) {
      return reply.code(401).send({ message: "登录密码不正确，重置失败" });
    }
    resetVault();
    return reply.send({ success: true });
  });

  app.get("/api/vault/items", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    if (!requireVaultSession(request, reply, session.tokenHash)) return;
    const query = request.query as { search?: string; category?: string };
    const items = listVaultItems(query.search, query.category);
    return { items };
  });

  app.get("/api/vault/items/:id", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    if (!requireVaultSession(request, reply, session.tokenHash)) return;
    const { id } = request.params as { id: string };
    try {
      const item = getVaultItemDetail(id);
      return { item };
    } catch (err: any) {
      return reply.code(404).send({ message: err.message || "找不到该凭据" });
    }
  });

  app.post("/api/vault/items", async (request, reply) => {
    const session = requireLoginSession(request, reply);
    if (!session) return;
    if (!requireVaultSession(request, reply, session.tokenHash)) return;
    const bodySchema = z.object({
      category: z.string().optional(),
      serviceName: z.string().min(1),
      title: z.string().min(1),
      credentialType: z.enum(["api_key", "secret_pair", "user_password", "custom"]),
      iconUrl: z.string().optional(),
      tags: z.array(z.string()).optional(),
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
    const session = requireLoginSession(request, reply);
    if (!session) return;
    if (!requireVaultSession(request, reply, session.tokenHash)) return;
    const { id } = request.params as { id: string };
    const bodySchema = z.object({
      category: z.string().optional(),
      serviceName: z.string().optional(),
      title: z.string().optional(),
      credentialType: z.enum(["api_key", "secret_pair", "user_password", "custom"]).optional(),
      iconUrl: z.string().optional(),
      tags: z.array(z.string()).optional(),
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
    const session = requireLoginSession(request, reply);
    if (!session) return;
    if (!requireVaultSession(request, reply, session.tokenHash)) return;
    const { id } = request.params as { id: string };
    const success = deleteVaultItem(id);
    return { success };
  });

  // Agent Rules Hub Routes
}
