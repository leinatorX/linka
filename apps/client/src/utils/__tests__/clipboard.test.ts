import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClipboardUnavailableError, copyToClipboard } from "../clipboard";

/** 构造一个最小可用的 document 桩，用于验证 execCommand 降级路径。 */
function stubDocument(execResult: boolean) {
  const created: Array<Record<string, unknown>> = [];
  const doc = {
    createElement: vi.fn(() => {
      const element: Record<string, unknown> = {
        value: "",
        style: {},
        setAttribute: vi.fn(),
        select: vi.fn(),
        setSelectionRange: vi.fn()
      };
      created.push(element);
      return element;
    }),
    body: {
      appendChild: vi.fn(),
      removeChild: vi.fn()
    },
    execCommand: vi.fn(() => execResult)
  };
  vi.stubGlobal("document", doc);
  return { doc, created };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("copyToClipboard", () => {
  it("安全上下文下优先使用 navigator.clipboard.writeText", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    stubDocument(false);

    await copyToClipboard("hello");

    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("非安全上下文（clipboard 为 undefined）时降级到 execCommand", async () => {
    vi.stubGlobal("navigator", {});
    const { doc, created } = stubDocument(true);

    await expect(copyToClipboard("hello")).resolves.toBeUndefined();

    expect(doc.execCommand).toHaveBeenCalledWith("copy");
    expect(created[0].value).toBe("hello");
    // 降级过程中创建的临时节点必须被清理，避免污染页面。
    expect(doc.body.removeChild).toHaveBeenCalled();
  });

  it("clipboard 存在但被拒绝时同样降级", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { doc } = stubDocument(true);

    await expect(copyToClipboard("hello")).resolves.toBeUndefined();

    expect(writeText).toHaveBeenCalled();
    expect(doc.execCommand).toHaveBeenCalledWith("copy");
  });

  it("两条路径都失败时抛出 ClipboardUnavailableError", async () => {
    vi.stubGlobal("navigator", {});
    stubDocument(false);

    await expect(copyToClipboard("hello")).rejects.toBeInstanceOf(ClipboardUnavailableError);
  });

  it("clipboard 不可用且降级也失败时，错误信息提示手动复制", async () => {
    vi.stubGlobal("navigator", {});
    stubDocument(false);

    await expect(copyToClipboard("hello")).rejects.toThrow(/手动选中文本复制/);
  });

  it("内容为空时直接抛错，不做任何剪贴板操作", async () => {
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await expect(copyToClipboard("")).rejects.toBeInstanceOf(ClipboardUnavailableError);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("降级过程中即使 execCommand 抛异常也能清理临时节点", async () => {
    vi.stubGlobal("navigator", {});
    const { doc } = stubDocument(false);
    doc.execCommand.mockImplementation(() => {
      throw new Error("execCommand failed");
    });

    await expect(copyToClipboard("hello")).rejects.toBeInstanceOf(ClipboardUnavailableError);
    expect(doc.body.removeChild).toHaveBeenCalled();
  });
});
