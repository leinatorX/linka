import { getDomain } from "../utils/url.js";
import { safeFetch } from "../utils/ssrf.js";

export interface PageMetadata {
  title: string;
  description: string;
  faviconUrl: string;
  coverImageUrl: string;
  domain: string;
  textSample: string;
}

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : _;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function readTagAttr(tag: string, attrName: string): string {
  const doubleQuoted = tag.match(new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, "i"));
  if (doubleQuoted?.[1] !== undefined) return doubleQuoted[1];
  const singleQuoted = tag.match(new RegExp(`\\b${attrName}\\s*=\\s*'([^']*)'`, "i"));
  if (singleQuoted?.[1] !== undefined) return singleQuoted[1];
  const unquoted = tag.match(new RegExp(`\\b${attrName}\\s*=\\s*([^\\s"'=<>` + "`" + `]+)`, "i"));
  return unquoted?.[1] ?? "";
}

function pickMeta(html: string, names: string[]): string {
  const targetNames = new Set(names.map((item) => item.toLowerCase()));
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];

  for (const name of names) {
    const expected = name.toLowerCase();
    for (const tag of metas) {
      const attrName = (readTagAttr(tag, "name") || readTagAttr(tag, "property")).toLowerCase();
      if (attrName === expected && targetNames.has(attrName)) {
        const content = decodeHtml(readTagAttr(tag, "content"));
        if (content) return content;
      }
    }
  }

  return "";
}

function absolutize(baseUrl: string, value: string): string {
  if (!value) {
    return "";
  }

  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return "";
  }
}

export function fallbackFaviconUrl(pageUrl: string): string {
  try {
    return `${new URL(pageUrl).origin}/favicon.ico`;
  } catch {
    return "";
  }
}

/**
 * 提取网页图标，显式跳过 Safari 单色模板 mask-icon（在暗色背景卡片上会发黑），
 * 优先匹配标准 icon / shortcut icon，其次 apple-touch-icon / fluid-icon，最后回退到站点 /favicon.ico。
 */
function pickFaviconUrl(html: string, pageUrl: string): string {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  let primaryIcon = "";
  let secondaryIcon = "";

  for (const tag of links) {
    const rel = readTagAttr(tag, "rel").toLowerCase();
    const href = readTagAttr(tag, "href").trim();
    if (!rel || !href) continue;

    const tokens = rel.split(/\s+/);
    if (tokens.includes("mask-icon")) continue;

    const resolved = absolutize(pageUrl, href);
    if (!resolved) continue;

    if (tokens.includes("icon")) {
      // 优先选择 SVG 或常规 icon，避免后续低优先级标签覆盖首个有效 icon
      if (!primaryIcon || href.toLowerCase().endsWith(".svg")) {
        primaryIcon = resolved;
        if (href.toLowerCase().endsWith(".svg")) break;
      }
    } else if (!secondaryIcon && tokens.some((token) => token.includes("icon"))) {
      secondaryIcon = resolved;
    }
  }

  return primaryIcon || secondaryIcon || fallbackFaviconUrl(pageUrl);
}

function extractTextSample(html: string): string {
  // 先剔除脚本、样式、SVG 与注释，防止正文中夹杂大量脚本/路径占用采样窗口
  return decodeHtml(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|svg|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .slice(0, 20000)
  ).slice(0, 1500);
}

export function extractMetadataFromHtml(html: string, pageUrl: string): PageMetadata {
  const domain = getDomain(pageUrl);
  const title =
    decodeHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") ||
    pickMeta(html, ["og:title", "twitter:title"]);
  const description = pickMeta(html, ["description", "og:description", "twitter:description"]);
  const coverImage = pickMeta(html, ["og:image", "twitter:image"]);

  return {
    title: title || domain,
    description,
    faviconUrl: pickFaviconUrl(html, pageUrl),
    coverImageUrl: absolutize(pageUrl, coverImage),
    domain,
    textSample: extractTextSample(html)
  };
}

export async function fetchPageMetadata(url: string): Promise<PageMetadata> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    // 书签 URL 由用户提交，必须经过 SSRF 校验，防止借服务端探测内网资源。
    const response = await safeFetch(url, {
      signal: controller.signal,
      headers: {
        "user-agent": BROWSER_USER_AGENT,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8"
      }
    });

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.toLowerCase().includes("text/html")) {
      throw new Error(
        `网页不可访问或不是 HTML 页面（status=${response.status}, content-type=${contentType || "unknown"}）`
      );
    }

    const html = (await response.text()).slice(0, 600000);
    return extractMetadataFromHtml(html, response.url || url);
  } finally {
    clearTimeout(timeout);
  }
}
