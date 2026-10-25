import type { FastifyInstance } from "fastify";
import {
  createCategory,
  deleteCategory,
  listCategories,
  reorderCategories,
  updateCategory
} from "../services/categories.js";
import * as shared from "./shared.js";

export async function categoriesRoutes(app: FastifyInstance) {
  app.get(
    "/api/categories",
    {
      schema: {
        description: "获取所有书签分类列表",
        tags: ["分类"]
      }
    },
    async (request) => ({
      categories: listCategories(shared.ownerIdFrom(request))
    })
  );

  app.post(
    "/api/categories",
    {
      schema: {
        description: "创建新的分类",
        tags: ["分类"],
        body: shared.zodToJSON(shared.categorySchema)
      }
    },
    async (request, reply) => {
      const payload = shared.categorySchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入有效的分类名称" });
      }

      try {
        return reply.code(201).send({ category: createCategory(payload.data.name, shared.ownerIdFrom(request)) });
      } catch {
        return reply.code(409).send({ message: "分类已存在" });
      }
    }
  );

  app.patch(
    "/api/categories/:id",
    {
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
        body: shared.zodToJSON(shared.categorySchema)
      }
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const payload = shared.categorySchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "请输入有效的分类名称" });
      }

      try {
        const category = updateCategory(id, payload.data.name, shared.ownerIdFrom(request));
        if (!category) {
          return reply.code(404).send({ message: "分类不存在或不可修改" });
        }

        return { category };
      } catch {
        return reply.code(409).send({ message: "分类已存在" });
      }
    }
  );

  app.delete(
    "/api/categories/:id",
    {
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
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!deleteCategory(id, shared.ownerIdFrom(request))) {
        return reply.code(404).send({ message: "分类不存在或不可删除" });
      }

      return { status: "deleted" };
    }
  );

  app.post(
    "/api/categories/reorder",
    {
      schema: {
        description: "批量重新排列分类顺序",
        tags: ["分类"],
        body: shared.zodToJSON(shared.reorderCategoriesSchema)
      }
    },
    async (request, reply) => {
      const payload = shared.reorderCategoriesSchema.safeParse(request.body);
      if (!payload.success) {
        return reply.code(400).send({ message: "排序参数无效" });
      }
      return { categories: reorderCategories(payload.data.orderedIds, shared.ownerIdFrom(request)) };
    }
  );
}
