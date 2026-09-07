import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db.js", () => ({ toBookmark: vi.fn() }));
vi.mock("../services/settings.js", () => ({
  getAiSettings: () => ({ aiLanguage: "zh-CN" }),
  getActiveAiConfig: () => ({ provider: { apiFormat: "openai", baseUrl: "http://test", apiKey: "test", temperature: 0 }, model: { name: "test", maxTokens: 100 } })
}));
vi.mock("../services/assistantTools.js", () => ({ executeAssistantToolPlan: vi.fn() }));
import { streamAssistantReply } from "../services/ai.js";
import { executeAssistantToolPlan } from "../services/assistantTools.js";

function streamResponse(deltas: unknown[]) {
  const data = deltas.map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(data, { headers: { "content-type": "text/event-stream" } });
}
const toolDelta = { tool_calls: [{ index: 0, id: "call-1", function: { name: "web_search", arguments: '{"query":"测试"}' } }] };
beforeEach(() => { vi.restoreAllMocks(); vi.mocked(executeAssistantToolPlan).mockReset(); });

describe("多步工具循环", () => {
  it("一次工具调用只执行一次，并继续请求最终回答", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(streamResponse([toolDelta]))
      .mockResolvedValueOnce(streamResponse([{ content: "最终回答" }]));
    vi.mocked(executeAssistantToolPlan).mockResolvedValue({ type: "web_context", message: "检索资料" });
    const chunks = [];
    for await (const chunk of streamAssistantReply({ message: "请查资料", bookmarks: [], activeCategory: "开发" })) chunks.push(chunk);
    expect(executeAssistantToolPlan).toHaveBeenCalledTimes(1);
    expect(executeAssistantToolPlan).toHaveBeenCalledWith(expect.anything(), "请查资料", expect.objectContaining({ activeCategory: "开发" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(chunks.filter(chunk => chunk.type === "tool_result")).toHaveLength(1);
    expect(chunks.at(-1)).toMatchObject({ type: "text", text: "最终回答" });
  });

  it("遇到确认请求暂停，不执行同批后续工具", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(streamResponse([{ tool_calls: [
      ...toolDelta.tool_calls,
      { index: 1, id: "call-2", function: { name: "web_search", arguments: '{"query":"第二项"}' } }
    ] }]));
    vi.mocked(executeAssistantToolPlan).mockResolvedValue({ type: "confirmation_request", message: "请确认", action: "确认执行" });
    const chunks = [];
    for await (const chunk of streamAssistantReply({ message: "请求", bookmarks: [] })) chunks.push(chunk);
    expect(executeAssistantToolPlan).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(chunks.at(-1)).toMatchObject({ type: "tool_result", result: { type: "confirmation_request" } });
  });
});
