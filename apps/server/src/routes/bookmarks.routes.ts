import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  BookmarkUrlError,
  createBookmark,
  deleteBookmark,
  findBookmarkByUrl,
  getBookmarkById,
  listBookmarks,
  updateBookmark
} from "../services/bookmarks.js";
import { isValidUrl } from "../utils/url.js";
import * as shared from "./shared.js";

/** 书签更新允许修改的字段。Zod 默认剔除未声明的字段。 */
const updateBookmarkSchema = z.object({
  title: z.string().max(1000).optional(),
  category: z.string().max(32).optional(),
  summary: z.string().max(5000).optional(),
  pinned: z.boolean().optional(),
  showOnHome: z.boolean().optional(),
  archived: z.boolean().optional(),
  url: z.string().max(4000).optional(),
  faviconUrl: z.string().max(1_500_000).optional()
});

export async function bookmarksRoutes(app: FastifyInstance) {
  app.post(
    "/api/bookmarks",
    {
      preHandler: shared.requireApiToken,
      schema: {
        description: "创建书签并由 AI 自动填充元数据和分类，需 Headers 鉴权",
        tags: ["书签"],
        security: [{ apiKeyAuth: [] }],
        body: shared.zodToJSON(shared.createBookmarkSchema)
      }
    },
    async (request, reply) => {
      const payload = shared.createBookmarkSchema.safeParse(request.body);
      if (!payload.success || !isValidUrl(payload.data.url)) {
        return reply.code(400).send({ message: "请输入有效的 URL" });
      }

      const result = await createBookmark({ ...payload.data, userId: shared.ownerIdFrom(request) });
      return reply.code(result.status === "exists" ? 200 : 201).send(result);
    }
  );

  app.get(
    "/api/bookmarks",
    {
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
    },
    async (request) => {
      const query = request.query as Record<string, string | undefined>;
      return {
        bookmarks: listBookmarks({
          userId: shared.ownerIdFrom(request),
          q: query.q,
          category: query.category,
          home: query.home === "true",
          archived: query.archived === undefined ? undefined : query.archived === "true"
        })
      };
    }
  );

  app.patch(
    "/api/bookmarks/:id",
    {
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
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      // 字段白名单：未声明的字段在进入服务层前被剔除，避免服务层误消费额外字段。
      const parsed = updateBookmarkSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ message: "书签字段不合法" });
      }
      let bookmark;
      try {
        bookmark = updateBookmark(id, shared.ownerIdFrom(request), parsed.data);
      } catch (error) {
        if (error instanceof BookmarkUrlError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }

      if (!bookmark) {
        return reply.code(404).send({ message: "收藏不存在" });
      }

      return { bookmark };
    }
  );

  app.delete(
    "/api/bookmarks/:id",
    {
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
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!deleteBookmark(id, shared.ownerIdFrom(request))) {
        return reply.code(404).send({ message: "收藏不存在" });
      }

      return { status: "deleted" };
    }
  );

  app.get(
    "/api/bookmarks/check",
    {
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
    },
    async (request) => {
      const query = request.query as Record<string, string | undefined>;
      const found = query.url ? findBookmarkByUrl(shared.ownerIdFrom(request), query.url) : null;

      return {
        exists: Boolean(found),
        bookmark: found ?? null
      };
    }
  );

  app.get(
    "/api/bookmarks/:id",
    {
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
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const bookmark = getBookmarkById(id, shared.ownerIdFrom(request));

      if (!bookmark) {
        return reply.code(404).send({ message: "收藏不存在" });
      }

      return { bookmark };
    }
  );
}
