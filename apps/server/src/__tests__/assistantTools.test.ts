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
  deleteBookmark: vi.fn(),
  getBookmarkById: vi.fn(),
  updateBookmark: vi.fn()
}));

import { inferAssistantToolPlan } from "../services/assistantTools.js";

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
