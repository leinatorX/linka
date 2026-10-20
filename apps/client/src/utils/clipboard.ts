// 剪贴板写入工具。
//
// navigator.clipboard 属于安全上下文 API，只在 HTTPS 或 localhost 下存在。
// 自托管实例常通过普通 HTTP 访问（如局域网内的 NAS），此时
// navigator.clipboard 为 undefined，直接访问其方法会抛出
// "Cannot read properties of undefined (reading 'writeText')"。
// 因此这里统一做可用性判断，并降级到 execCommand 方案。

/** 复制失败且当前环境无法完成复制时抛出，调用方可据此提示用户手动复制。 */
export class ClipboardUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClipboardUnavailableError";
  }
}

/** 降级方案：借助隐藏 textarea + execCommand 完成复制。 */
function copyWithExecCommand(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  // readonly 避免移动端聚焦时弹出软键盘，固定定位避免页面滚动。
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);

  try {
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

/**
 * 将文本写入剪贴板。
 *
 * 优先使用现代的 navigator.clipboard.writeText；不可用或被拒绝时
 * 降级到 execCommand。两条路径都失败则抛出 ClipboardUnavailableError。
 */
export async function copyToClipboard(text: string): Promise<void> {
  if (!text) {
    throw new ClipboardUnavailableError("复制内容为空。");
  }

  // 非安全上下文下 navigator.clipboard 整体为 undefined，必须用可选链判断。
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 权限策略拒绝时继续尝试降级方案，不直接向用户抛错。
    }
  }

  if (copyWithExecCommand(text)) {
    return;
  }

  throw new ClipboardUnavailableError("当前浏览器环境不支持一键复制，请手动选中文本复制。");
}
