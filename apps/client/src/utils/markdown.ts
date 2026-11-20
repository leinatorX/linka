import { marked } from "marked";

// 渲染 AI 助手消息中的 Markdown 文本，并按现代 Sanitizer API 规范安全写入目标元素。
// 设计要点：
// 1. 优先使用浏览器原生 Element.prototype.setHTML()，在单步内完成解析、净化与插入，规避 innerHTML 序列化带来的 mXSS 风险。
// 2. 不支持原生 Sanitizer API 的浏览器按需代码分割动态加载 DOMPurify，并通过配置对齐原生 Sanitizer 的裁剪策略。
// 3. 插入 DOM 后再统一对 <a> 做协议白名单校验与外链 target/rel 加固。
// 4. 使用 WeakMap 记录每个元素的渲染序号，防止流式输出时异步加载 DOMPurify 造成旧内容覆盖新内容。

const ALLOWED_LINK_PROTOCOLS = /^(https?:|mailto:|#|\/)/i;

const ALLOWED_ELEMENTS = [
  "a",
  "strong",
  "em",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "p",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "del",
  "span"
];

const ALLOWED_ATTRIBUTES = ["href", "target", "rel", "class"];

marked.setOptions({
  gfm: true,
  breaks: true,
  async: false
});

interface ElementWithSetHTML extends HTMLElement {
  setHTML(
    html: string,
    options?: {
      sanitizer?: {
        elements?: string[];
        attributes?: string[];
      };
    }
  ): void;
}

type DomPurifyModule = typeof import("dompurify");
type DomPurifyInstance = DomPurifyModule["default"];

let domPurifyPromise: Promise<DomPurifyInstance> | null = null;
const renderVersions = new WeakMap<HTMLElement, number>();

function loadDOMPurify(): Promise<DomPurifyInstance> {
  // 按需分包加载，仅在缺失原生 setHTML() 的浏览器中下载 DOMPurify
  domPurifyPromise ??= import("dompurify").then((mod) => mod.default ?? (mod as unknown as DomPurifyInstance));
  return domPurifyPromise;
}

function hardenRenderedLinks(container: HTMLElement) {
  for (const anchor of container.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = (anchor.getAttribute("href") ?? "").trim();
    if (!ALLOWED_LINK_PROTOCOLS.test(href)) {
      anchor.removeAttribute("href");
      anchor.removeAttribute("target");
      anchor.removeAttribute("rel");
      continue;
    }
    if (/^https?:/i.test(href)) {
      anchor.setAttribute("target", "_blank");
      anchor.setAttribute("rel", "noopener noreferrer");
    }
  }
}

function parseMarkdownToRawHtml(text: string): string | null {
  try {
    return marked.parse(text) as string;
  } catch {
    return null;
  }
}

/**
 * 将 Markdown 文本净化后安全渲染到目标 DOM 容器中。
 */
export async function renderAssistantMarkdownToElement(el: HTMLElement, text: string): Promise<void> {
  const version = (renderVersions.get(el) ?? 0) + 1;
  renderVersions.set(el, version);

  if (!text) {
    el.replaceChildren();
    return;
  }

  const rawHtml = parseMarkdownToRawHtml(text);
  if (rawHtml === null) {
    // Markdown 解析异常时降级为纯文本，确保助手面板不被错误卸载
    el.textContent = text;
    return;
  }

  if ("setHTML" in Element.prototype) {
    (el as ElementWithSetHTML).setHTML(rawHtml, {
      sanitizer: {
        elements: ALLOWED_ELEMENTS,
        attributes: ALLOWED_ATTRIBUTES
      }
    });
    hardenRenderedLinks(el);
    return;
  }

  const DOMPurify = await loadDOMPurify();
  // 若异步等待期间已触发更新的渲染，丢弃过期写入
  if (renderVersions.get(el) !== version) {
    return;
  }

  el.innerHTML = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [...ALLOWED_ELEMENTS, "#text"],
    ALLOWED_ATTR: ALLOWED_ATTRIBUTES,
    // 对齐原生 Sanitizer 行为：剥离 aria-*/data-* 与非白名单元素内容
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: false
  });
  hardenRenderedLinks(el);
}
