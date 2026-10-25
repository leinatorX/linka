import { describe, expect, it } from "vitest";
import { parseRichTextSegments } from "../assistantRichText";

describe("助手富文本分段", () => {
  it("只把已知斜杠命令识别为命令，未知斜杠保持纯文本", () => {
    const segments = parseRichTextSegments("请 /search 一下 /unknown 命令", [{ name: "/search " }]);
    expect(segments.some((item) => item.type === "command" && item.name?.includes("/search"))).toBe(true);
    expect(segments.some((item) => item.type === "command" && item.name?.includes("/unknown"))).toBe(false);
  });

  it("解析书签和分类提及", () => {
    const segments = parseRichTextSegments("看 @[文档](bm-1) 和 $[开发](cat-1)");
    expect(segments.filter((item) => item.type !== "text")).toEqual([
      { type: "bookmark", name: "文档", id: "bm-1" },
      { type: "category", name: "开发", id: "cat-1" }
    ]);
  });
});
