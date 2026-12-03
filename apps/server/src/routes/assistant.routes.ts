import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  generateAssistantConversationTitle,
  generateAssistantReply,
  planAssistantToolCall,
  streamAssistantReply,
  streamGenericChat
} from "../services/ai.js";
import type { AssistantAttachment } from "../services/ai.js";
import {
  addAssistantMessage,
  buildConversationContext,
  createAssistantConversation,
  deleteAssistantConversations,
  ensureAssistantConversation,
  getAssistantConversation,
  listAssistantConversations,
  updateAssistantConversationAutoTitle,
  updateAssistantConversationTitle
} from "../services/assistant.js";
import {
  executeAssistantToolPlan,
  getAssistantNativeAnthropicTools,
  getAssistantNativeOpenAiTools,
  inferAssistantToolPlan
} from "../services/assistantTools.js";
import { getBookmarkById } from "../services/bookmarks.js";
import { listCategories } from "../services/categories.js";
import { getActiveAiConfig } from "../services/settings.js";
import { isSearchEnabled } from "../services/webSearch.js";
import * as shared from "./shared.js";

export async function assistantRoutes(app: FastifyInstance) {
  app.get(
    "/api/assistant/conversations",
    {
      schema: {
        description: "获取大模型助手的历史会话列表",
        tags: ["AI 助手"]
      }
    },
    async (request) => ({
      conversations: listAssistantConversations(shared.ownerIdFrom(request))
    })
  );

  app.post(
    "/api/assistant/conversations",
    {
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
    },
    async (request, reply) => {
      const body = request.body as { title?: string } | undefined;
      return reply.code(201).send({
        conversation: createAssistantConversation(shared.ownerIdFrom(request), body?.title?.trim() || "新对话")
      });
    }
  );

  app.get(
    "/api/assistant/conversations/:id",
    {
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
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const conversation = getAssistantConversation(id, shared.ownerIdFrom(request));

      if (!conversation) {
        return reply.code(404).send({ message: "对话不存在" });
      }

      return conversation;
    }
  );

  app.patch(
    "/api/assistant/conversations/:id",
    {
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
        body: shared.zodToJSON(shared.updateConversationTitleSchema)
      }
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const payload = shared.updateConversationTitleSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入有效的历史记录标题" });
      }

      const conversation = updateAssistantConversationTitle(shared.ownerIdFrom(request), id, payload.data.title);
      if (!conversation) {
        return reply.code(404).send({ message: "对话不存在" });
      }

      return { conversation };
    }
  );

  app.delete(
    "/api/assistant/conversations/:id",
    {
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
    },
    async (request) => {
      const { id } = request.params as { id: string };
      return {
        deleted: deleteAssistantConversations(shared.ownerIdFrom(request), [id])
      };
    }
  );

  app.post(
    "/api/assistant/conversations/delete",
    {
      schema: {
        description: "批量删除指定的对话会话",
        tags: ["AI 助手"],
        body: shared.zodToJSON(shared.deleteConversationsSchema)
      }
    },
    async (request, reply) => {
      const payload = shared.deleteConversationsSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请选择要删除的历史记录" });
      }

      return {
        deleted: deleteAssistantConversations(shared.ownerIdFrom(request), payload.data.ids)
      };
    }
  );

  app.post(
    "/api/assistant/chat",
    {
      preHandler: shared.aiRateLimitGuard,
      bodyLimit: 48 * 1024 * 1024,
      schema: {
        description: "发送消息给大模型助手（同步阻塞方式）",
        tags: ["AI 助手"],
        body: shared.zodToJSON(shared.assistantSchema)
      }
    },
    async (request, reply) => {
      const payload = shared.assistantSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入消息内容" });
      }

      const rawMessage = payload.data.message;
      let effectiveMessage = rawMessage;
      let webContext: string | undefined = undefined;
      const mentionBookmarks: NonNullable<Awaited<ReturnType<typeof getBookmarkById>>>[] = [];

      const mentionRegex = /@\[(.*?)\]\((.*?)\)/g;
      effectiveMessage = effectiveMessage.replace(mentionRegex, (match, title) => `[${title}] `).trim();

      for (const match of rawMessage.matchAll(mentionRegex)) {
        const bm = await getBookmarkById(match[2], shared.ownerIdFrom(request));
        if (bm) mentionBookmarks.push(bm);
      }

      if (mentionBookmarks.length > 0) {
        webContext =
          mentionBookmarks
            .map((bm) => `用户指定了上下文书签：[${bm.title}](${bm.url})\n摘要：${bm.summary}`)
            .join("\n\n") + "\n";
      }

      const catRegex = /\$\[(.*?)\]\((.*?)\)/g;
      effectiveMessage = effectiveMessage.replace(catRegex, (match, name) => `[${name}分类] `).trim();

      const results = shared.findAssistantBookmarkCandidates(effectiveMessage, shared.ownerIdFrom(request));
      for (const bm of mentionBookmarks) {
        if (!results.some((b) => b.id === bm.id)) {
          results.unshift(bm);
        }
      }

      const toolContext = { userId: shared.ownerIdFrom(request), activeCategory: payload.data.activeCategory };
      const toolPlan =
        inferAssistantToolPlan(effectiveMessage, toolContext) ??
        (await planAssistantToolCall({
          message: effectiveMessage,
          categories: listCategories(shared.ownerIdFrom(request)).map((category) => category.name),
          activeCategory: payload.data.activeCategory,
          bookmarkHints: results.map(shared.toAssistantBookmarkHint),
          webSearchEnabled: isSearchEnabled()
        }));
      const toolResult = toolPlan ? await executeAssistantToolPlan(toolPlan, effectiveMessage, toolContext) : null;
      const webSearchFallbackResult = await shared.maybeExecuteWebSearchFallback(
        effectiveMessage,
        toolPlan,
        toolResult
      );
      if (webSearchFallbackResult?.type === "web_context") {
        webContext = (webContext ? webContext + "\n" : "") + webSearchFallbackResult.message;
      } else if (webSearchFallbackResult) {
        return {
          ...webSearchFallbackResult,
          message: await shared.renderAssistantToolMessage(effectiveMessage, webSearchFallbackResult)
        };
      }

      if (toolResult && !webSearchFallbackResult) {
        return {
          ...toolResult,
          message: await shared.renderAssistantToolMessage(effectiveMessage, toolResult)
        };
      }

      if (shared.isConfirmationOnly(effectiveMessage)) {
        return {
          type: "message",
          message: "没有找到可执行的待确认操作。请把要操作的书签或分类名称一起说清楚。"
        };
      }

      try {
        const answer = await generateAssistantReply(
          effectiveMessage,
          results,
          payload.data.attachments as AssistantAttachment[] | undefined,
          webContext
        );
        return {
          type: "message",
          message: answer.message,
          results: results.length ? results : undefined
        };
      } catch (error) {
        request.log.error({ error }, "assistant chat failed");
        if (webContext) {
          const fallbackText = shared.assistantWebContextFallbackMessage(webContext);
          return {
            type: "message",
            message: fallbackText,
            results: results.length ? results : undefined
          };
        }
        return {
          type: "message",
          message: shared.assistantErrorMessage(error, Boolean(payload.data.attachments?.length))
        };
      }
    }
  );

  app.post(
    "/api/assistant/chat/stream",
    {
      preHandler: shared.aiRateLimitGuard,
      // 附件以 base64 放在 JSON 里：最多 4 个、单个约 11MB，这里单独放宽请求体上限。
      bodyLimit: 48 * 1024 * 1024,
      schema: {
        description: "与大模型助手交互（SSE 流式数据传输，支持多轮对话与推理思考流输出）",
        tags: ["AI 助手"],
        body: shared.zodToJSON(shared.assistantStreamSchema)
      }
    },
    async (request, reply) => {
      const payload = shared.assistantStreamSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入消息内容" });
      }

      reply.hijack();
      shared.writeSseHead(reply);

      // 客户端断开后中止上游请求：否则模型会继续生成，白白消耗额度与连接。
      const upstreamAbort = new AbortController();
      reply.raw.on("close", () => {
        if (!reply.raw.writableEnded) upstreamAbort.abort();
      });

      const { model, effort, conversationId, activeCategory, attachments } = payload.data;
      const rawMessage = payload.data.message;
      let effectiveMessage = rawMessage;
      let webContext: string | undefined = undefined;
      const mentionBookmarks: NonNullable<Awaited<ReturnType<typeof getBookmarkById>>>[] = [];

      const ownerId = shared.ownerIdFrom(request);
      let conversation: ReturnType<typeof ensureAssistantConversation>;
      let history: ReturnType<typeof buildConversationContext>;
      let shouldGenerateTitle = false;

      // hijack 之后 Fastify 不再接管响应：会话初始化阶段的任何异常都必须在这里收尾，
      // 否则连接会一直悬挂，客户端表现为"生成中"卡死。
      try {
        const mentionRegex = /@\[(.*?)\]\((.*?)\)/g;
        effectiveMessage = effectiveMessage.replace(mentionRegex, (match, title) => `[${title}] `).trim();

        for (const match of rawMessage.matchAll(mentionRegex)) {
          const bm = await getBookmarkById(match[2], ownerId);
          if (bm) mentionBookmarks.push(bm);
        }

        if (mentionBookmarks.length > 0) {
          webContext =
            mentionBookmarks
              .map((bm) => `用户指定了上下文书签：[${bm.title}](${bm.url})\n摘要：${bm.summary}`)
              .join("\n\n") + "\n";
        }

        const catRegex = /\$\[(.*?)\]\((.*?)\)/g;
        effectiveMessage = effectiveMessage.replace(catRegex, (match, name) => `[${name}分类] `).trim();

        conversation = ensureAssistantConversation(ownerId, conversationId, rawMessage);
        history = buildConversationContext(ownerId, conversation.id);
        shouldGenerateTitle = history.length === 0;
        shared.writeSse(reply.raw, "meta", { conversation });
        addAssistantMessage(
          ownerId,
          conversation.id,
          "user",
          rawMessage,
          attachments as AssistantAttachment[] | undefined
        );
        shared.writeSse(reply.raw, "status", { text: "正在分析您的意图..." });
      } catch (error) {
        request.log.error({ error }, "assistant stream setup failed");
        shared.writeSse(reply.raw, "error", { message: "会话初始化失败，请稍后重试" });
        reply.raw.end();
        return;
      }

      async function refreshConversationTitle(assistantReply: string) {
        if (!shouldGenerateTitle) {
          return;
        }

        // 标题生成是后台任务，调用方不等待结果；这里必须自行兜底，避免未处理的 Promise 拒绝。
        try {
          const title = await generateAssistantConversationTitle({ userMessage: rawMessage, assistantReply, model });
          if (title) {
            conversation =
              updateAssistantConversationAutoTitle(ownerId, conversation.id, rawMessage, title) ?? conversation;
          }
        } catch (error) {
          request.log.warn({ error }, "assistant conversation title generation failed");
        }
      }

      const results = shared.findAssistantBookmarkCandidates(effectiveMessage, ownerId);
      for (const bm of mentionBookmarks) {
        if (!results.some((b) => b.id === bm.id)) {
          results.unshift(bm);
        }
      }
      const toolResultCards: typeof results = [];
      const toolResultCardIds = new Set<string>();
      let hasToolResultCardPayload = false;
      let latestToolBookmark: (typeof results)[number] | undefined;

      let changed = false;
      let categoriesChanged = false;
      // 将快速工具推断与执行一并纳入 try/catch/finally，避免前置异常导致 SSE 连接悬空卡死
      try {
        // 带上会话 ID：待确认的破坏性操作按"用户 + 会话"绑定。
        const toolContext = { userId: ownerId, activeCategory, history, conversationId: conversation.id };
        const fastToolPlan = inferAssistantToolPlan(effectiveMessage, toolContext);

        if (fastToolPlan) {
          shared.writeSse(reply.raw, "status", { text: "正在执行快速指令..." });
          const toolResult = await executeAssistantToolPlan(fastToolPlan, effectiveMessage, toolContext);
          const webSearchFallbackResult = await shared.maybeExecuteWebSearchFallback(
            effectiveMessage,
            fastToolPlan,
            toolResult
          );
          if (webSearchFallbackResult?.type === "web_context") {
            webContext = (webContext ? webContext + "\n" : "") + webSearchFallbackResult.message;
          } else if (webSearchFallbackResult) {
            const text = await shared.renderAssistantToolMessage(effectiveMessage, webSearchFallbackResult);
            addAssistantMessage(ownerId, conversation.id, "assistant", text);
            void refreshConversationTitle(text);
            shared.writeSse(reply.raw, "delta", { text });
            shared.writeSse(reply.raw, "done", { ...webSearchFallbackResult, message: text, conversation });
            reply.raw.end();
            return;
          }

          if (toolResult && !webSearchFallbackResult) {
            if (toolResult.type === "web_context") {
              webContext = (webContext ? webContext + "\n" : "") + toolResult.message;
            } else {
              const text = await shared.renderAssistantToolMessage(effectiveMessage, toolResult);
              addAssistantMessage(ownerId, conversation.id, "assistant", text);
              void refreshConversationTitle(text);
              shared.writeSse(reply.raw, "delta", { text });
              shared.writeSse(reply.raw, "done", { ...toolResult, message: text, conversation });
              reply.raw.end();
              return;
            }
          }
        }

        if (shared.isConfirmationOnly(effectiveMessage)) {
          const text = "没有找到可执行的待确认操作。请把要操作的书签或分类名称一起说清楚。";
          addAssistantMessage(ownerId, conversation.id, "assistant", text);
          void refreshConversationTitle(text);
          shared.writeSse(reply.raw, "delta", { text });
          shared.writeSse(reply.raw, "done", {
            type: "message",
            message: text,
            conversation
          });
          return;
        }

        shared.writeSse(reply.raw, "status", { text: "正在思考与生成回答..." });
        const activeConfig = getActiveAiConfig(model);
        const nativeTools =
          activeConfig.provider.apiFormat === "anthropic"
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
          activeCategory: toolContext.activeCategory,
          userId: ownerId,
          conversationId: conversation.id,
          signal: upstreamAbort.signal
        })) {
          if (chunk.type === "reasoning") {
            shared.writeSse(reply.raw, "reasoning", { text: chunk.text });
            continue;
          }

          if (chunk.type === "tool_call") {
            const nativePlan = chunk.toolCall;
            if (nativePlan && nativePlan.tool !== "none") {
              shared.writeSse(reply.raw, "status", { text: `正在执行操作 [${nativePlan.tool}]...` });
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
            shared.writeSse(reply.raw, "delta", { text: chunk.text });
          }
        }

        const finalText =
          lastToolResult?.type === "confirmation_request"
            ? lastToolResult.message
            : fullText.trim() || lastToolResult?.message || "我暂时没有生成有效回复。";
        const doneResults = hasToolResultCardPayload ? toolResultCards : results.length ? results : undefined;
        addAssistantMessage(ownerId, conversation.id, "assistant", finalText);
        void refreshConversationTitle(finalText);
        shared.writeSse(reply.raw, "done", {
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
        // 客户端已断开：不要把中断写成一条助手消息落库，直接结束。
        if (upstreamAbort.signal.aborted) {
          return;
        }
        request.log.error({ error }, "assistant stream failed");
        const text = webContext
          ? shared.assistantWebContextFallbackMessage(webContext)
          : shared.assistantErrorMessage(error, Boolean(attachments?.length));
        addAssistantMessage(ownerId, conversation.id, "assistant", text);
        shared.writeSse(reply.raw, "delta", { text });
        shared.writeSse(reply.raw, "done", {
          type: "message",
          changed,
          categoriesChanged,
          message: text,
          conversation
        });
      } finally {
        // 无论正常结束还是异常，都中止仍在进行中的上游请求。
        upstreamAbort.abort();
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    }
  );

  app.post(
    "/api/ai/chat/stream",
    {
      preHandler: shared.aiRateLimitGuard,
      schema: {
        description: "通用无状态大模型流式对话接口，不附带任何上下文，不保存历史",
        tags: ["AI"],
        body: shared.zodToJSON(
          z.object({
            messages: z.array(
              z.object({
                role: z.enum(["system", "user", "assistant"]),
                content: z.string()
              })
            ),
            model: z.string().optional()
          })
        )
      }
    },
    async (request, reply) => {
      const payload = z
        .object({
          messages: z.array(
            z.object({
              role: z.enum(["system", "user", "assistant"]),
              content: z.string()
            })
          ),
          model: z.string().optional()
        })
        .safeParse(request.body);

      if (!payload.success) {
        return reply.code(400).send({ message: "Invalid request" });
      }

      reply.hijack();
      shared.writeSseHead(reply);

      const upstreamAbort = new AbortController();
      reply.raw.on("close", () => {
        if (!reply.raw.writableEnded) upstreamAbort.abort();
      });

      try {
        const stream = streamGenericChat({
          messages: payload.data.messages as any,
          model: payload.data.model,
          signal: upstreamAbort.signal
        });

        let text = "";
        for await (const chunk of stream) {
          if (chunk.type === "text") {
            text += chunk.text;
            shared.writeSse(reply.raw, "delta", { text: chunk.text });
          } else if (chunk.type === "reasoning") {
            shared.writeSse(reply.raw, "reasoning", { text: chunk.text });
          }
        }

        shared.writeSse(reply.raw, "message", {
          id: crypto.randomUUID(),
          role: "assistant",
          text,
          timestamp: Date.now()
        });
        shared.writeSse(reply.raw, "done", {});
      } catch (error: any) {
        if (upstreamAbort.signal.aborted) {
          return;
        }
        request.log.error({ error }, "generic stream failed");
        shared.writeSse(reply.raw, "error", { message: error.message || "Request failed" });
        shared.writeSse(reply.raw, "done", {});
      } finally {
        upstreamAbort.abort();
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    }
  );
}
