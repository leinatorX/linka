import { describe, expect, it, vi } from "vitest";

vi.mock("../services/categories.js", () => ({
  listCategories: vi.fn((userId: string) => {
    if (!userId) throw new Error("缺少当前用户");
    return [{ id: "cat-1", name: "开发" }];
  }),
  createCategory: vi.fn(),
  deleteCategory: vi.fn(),
  updateCategory: vi.fn()
}));

vi.mock("../services/bookmarks.js", () => ({
  listBookmarks: vi.fn((options?: { userId?: string }) => {
    if (!options?.userId) throw new Error("缺少当前用户");
    return [{ id: "bm-1", title: "Linka 官网", url: "https://example.com" }];
  }),
  createBookmark: vi.fn(),
  deleteBookmark: vi.fn(() => true),
  getBookmarkById: vi.fn((id: string) => ({ id, title: "Linka 官网", url: "https://example.com" })),
  updateBookmark: vi.fn()
}));

import { executeAssistantToolPlan, inferAssistantToolPlan } from "../services/assistantTools.js";

describe("assistantTools 上下文透传回归测试", () => {
  it("普通不含 URL 的对话消息不会因漏传 context 抛出缺少当前用户错误", () => {
    const plan = inferAssistantToolPlan("你好", { userId: "user-1", history: [] });
    expect(plan).toBeNull();
  });

  it("确认把最近提到的书签移动到历史分类时正确透传 userId", () => {
    const plan = inferAssistantToolPlan("好的", {
      userId: "user-1",
      history: [{ role: "assistant", content: "是否把 https://example.com 移动到 开发 分类？" }]
    });
    expect(plan).toMatchObject({
      tool: "move_bookmarks_to_category",
      arguments: {
        id: "bm-1",
        to: "开发"
      }
    });
  });
});

describe("破坏性操作的确认绑定", () => {
  const context = { userId: "user-1", conversationId: "conv-1" };

  it("删除书签必须先收到确认请求，再由同一目标的确认放行", async () => {
    const plan = {
      tool: "delete_bookmark",
      arguments: { id: "bm-1" },
      confidence: 1,
      requiresConfirmation: false,
      reason: "删除书签"
    } as never;

    // 第一次：用户还没确认，只提示需要确认，不执行删除。
    const first = await executeAssistantToolPlan(plan, "帮我删掉这个书签", context);
    expect(first?.type).toBe("message");
    expect(String(first?.message)).toContain("确认删除");

    // 第二次：用户确认同一目标后才真正执行。
    const second = await executeAssistantToolPlan(plan, "确认删除 Linka 官网", context);
    expect(second?.type).toBe("tool_result");
    expect(second?.changed).toBe(true);
  });

  it("否定表述不算确认", async () => {
    const plan = {
      tool: "delete_bookmark",
      arguments: { id: "bm-2" },
      confidence: 1,
      requiresConfirmation: false,
      reason: "删除书签"
    } as never;

    const first = await executeAssistantToolPlan(plan, "删掉 bm-2 这个书签", context);
    expect(first?.type).toBe("message");

    // "不要确认删除"里同样含有"确认删除"，必须被否定词拦下。
    const second = await executeAssistantToolPlan(plan, "不要确认删除 bm-2", context);
    expect(second?.type).toBe("message");
    expect(String(second?.message)).toContain("确认删除");
  });

  it("确认一次后不能重复放行同一操作", async () => {
    const plan = {
      tool: "delete_bookmark",
      arguments: { id: "bm-3" },
      confidence: 1,
      requiresConfirmation: false,
      reason: "删除书签"
    } as never;

    await executeAssistantToolPlan(plan, "删掉 bm-3", context);
    const confirmed = await executeAssistantToolPlan(plan, "确认删除 bm-3", context);
    expect(confirmed?.changed).toBe(true);

    // 同一条确认不能再次放行：需要重新走一次确认请求。
    const again = await executeAssistantToolPlan(plan, "确认删除 bm-3", context);
    expect(again?.type).toBe("message");
  });

  it("通用确认按工具粒度绑定，模型参数微调不会导致反复要求确认", async () => {
    const plan = {
      tool: "update_bookmark",
      arguments: { id: "bm-4", title: "新标题" },
      confidence: 1,
      requiresConfirmation: true,
      reason: "修改书签"
    } as never;

    const request = await executeAssistantToolPlan(plan, "改一下标题", context);
    expect(request?.type).toBe("confirmation_request");

    // 下一轮模型可能多带一个字段，确认仍应放行。
    const changedPlan = {
      tool: "update_bookmark",
      arguments: { id: "bm-4", title: "新标题", category: "开发" },
      confidence: 1,
      requiresConfirmation: true,
      reason: "修改书签"
    } as never;
    const confirmed = await executeAssistantToolPlan(changedPlan, "确认执行", context);
    expect(confirmed?.type).not.toBe("confirmation_request");
  });
});
