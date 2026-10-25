import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../services/auth.js";
import {
  createAgentRule,
  deleteAgentRule,
  getAgentRule,
  getExportFilename,
  listAgentRules,
  updateAgentRule
} from "../services/agentRules.js";
import * as shared from "./shared.js";

export async function agentRulesRoutes(app: FastifyInstance) {
  app.get("/api/agent-rules", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { search, category, ruleType } = request.query as {
      search?: string;
      category?: string;
      ruleType?: string;
    };
    const rules = listAgentRules(shared.ownerIdFrom(request), search, category, ruleType);
    return { rules };
  });

  app.get("/api/agent-rules/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    try {
      const rule = getAgentRule(id, shared.ownerIdFrom(request));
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
    const rule = createAgentRule(shared.ownerIdFrom(request), parsed.data);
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
      const rule = updateAgentRule(id, shared.ownerIdFrom(request), parsed.data);
      return { rule };
    } catch (err: any) {
      return reply.code(400).send({ message: err.message || "更新规则失败" });
    }
  });

  app.delete("/api/agent-rules/:id", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    const success = deleteAgentRule(id, shared.ownerIdFrom(request));
    return { success };
  });

  app.get("/api/agent-rules/:id/download", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const { id } = request.params as { id: string };
    try {
      const rule = getAgentRule(id, shared.ownerIdFrom(request));
      const filename = getExportFilename(rule);
      reply.header("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"`);
      reply.header("Content-Type", "text/markdown; charset=utf-8");
      return reply.send(rule.content);
    } catch (err: any) {
      return reply.code(404).send({ message: err.message || "规则不存在" });
    }
  });
}
