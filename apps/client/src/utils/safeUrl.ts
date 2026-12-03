/**
 * 把外部数据整理成可安全绑定到 href / src 的地址。
 *
 * 服务端已校验新建与更新书签时的链接协议，但历史数据、助手卡片、保险箱自定义字段
 * 仍可能带有 javascript: 等不安全协议。所有来自接口的数据在进入 DOM 属性前都应经过这里。
 */

/** 只放行 http/https；协议相对地址（//host/path）按 https 补全。其余一律返回空串。 */
export function toSafeHttpUrl(value: string | null | undefined): string {
  const text = value?.trim() ?? "";
  if (!text) return "";
  try {
    const parsed = new URL(text.startsWith("//") ? `https:${text}` : text);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

// 内嵌图片只接受位图格式的 base64：SVG 等可携带脚本语义的类型不进入 <img src>。
const INLINE_IMAGE_PATTERN = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=]+$/i;

/** 图片地址：在 http/https 之外，额外放行内嵌的位图 data URL。 */
export function toSafeImageSrc(value: string | null | undefined): string {
  const text = value?.trim() ?? "";
  if (INLINE_IMAGE_PATTERN.test(text)) return text;
  return toSafeHttpUrl(text);
}

/**
 * 只允许内嵌位图。
 * 助手附件由浏览器本地生成，理论上永远是 data URL；
 * 这里拒绝远程地址，避免历史消息里的外链在渲染时触发第三方请求（跟踪与信息泄露）。
 */
export function toSafeInlineImageSrc(value: string | null | undefined): string {
  const text = value?.trim() ?? "";
  return INLINE_IMAGE_PATTERN.test(text) ? text : "";
}
