import { describe, expect, it } from "vitest";
import { extractMetadataFromHtml } from "../services/metadata.js";

describe("metadata HTML 解析", () => {
  it("提取 title、description 与正文样本，并跳过 SVG 与 mask-icon", () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>GitHub · Developer Platform</title>
          <meta
            name="description"
            content="Join the world&#39;s most widely adopted developer platform."
          />
          <link rel="mask-icon" href="https://github.githubassets.com/pinned-octocat.svg" color="#000000" />
          <link rel="icon" type="image/svg+xml" href="https://github.githubassets.com/favicons/favicon.svg" />
          <meta property="og:image" content="/social-card.png" />
        </head>
        <body>
          <svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>
          <script>window.__DATA__ = { secret: "ignore" };</script>
          <main><h1>Build software together</h1><p>Open source collaboration.</p></main>
        </body>
      </html>
    `;

    const meta = extractMetadataFromHtml(html, "https://github.com/");
    expect(meta.title).toBe("GitHub · Developer Platform");
    expect(meta.description).toBe("Join the world's most widely adopted developer platform.");
    expect(meta.faviconUrl).toBe("https://github.githubassets.com/favicons/favicon.svg");
    expect(meta.coverImageUrl).toBe("https://github.com/social-card.png");
    expect(meta.textSample).toContain("Build software together");
    expect(meta.textSample).not.toContain("__DATA__");
  });

  it("未声明 link icon 时回退到站点 /favicon.ico", () => {
    const meta = extractMetadataFromHtml(
      "<html><head><title>MiniMax</title></head><body>Hello</body></html>",
      "https://minimax.cn/about"
    );
    expect(meta.title).toBe("MiniMax");
    expect(meta.faviconUrl).toBe("https://minimax.cn/favicon.ico");
  });
});
