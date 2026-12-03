import { beforeEach, describe, expect, it, vi } from "vitest";

// 离线测试：DNS 解析结果完全由用例控制，避免依赖外部网络。
const lookupMock = vi.fn();
// 传输层打桩：用例只验证 safeFetch 的逐跳校验与"连接只用已核验地址"的契约，不发起真实网络请求。
const pinnedRequestMock = vi.fn();

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: (...args: unknown[]) => lookupMock(...args)
  }
}));

vi.mock("../utils/pinnedHttp.js", () => ({
  pinnedRequest: (...args: unknown[]) => pinnedRequestMock(...args)
}));

import { assertPublicUrl, BlockedUrlError, safeFetch } from "../utils/ssrf.js";

beforeEach(() => {
  lookupMock.mockReset();
  pinnedRequestMock.mockReset();
  // 默认解析到公网地址，用例可按需覆盖。
  lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

describe("assertPublicUrl", () => {
  it("拦截 IPv4 环回地址", async () => {
    await expect(assertPublicUrl("http://127.0.0.1/secret")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拦截云厂商元数据地址", async () => {
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拦截 10/8、172.16/12、192.168/16 私有网段", async () => {
    await expect(assertPublicUrl("http://10.0.0.1/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://172.20.1.1/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://192.168.1.1/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拦截 0.0.0.0 与 100.64/10 保留网段", async () => {
    await expect(assertPublicUrl("http://0.0.0.0/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://100.64.0.1/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拦截 IPv6 环回与唯一本地地址", async () => {
    await expect(assertPublicUrl("http://[::1]/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://[fd00::1]/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://[fe80::1]/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拦截 IPv4 映射的 IPv6 内网地址", async () => {
    await expect(assertPublicUrl("http://[::ffff:127.0.0.1]/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拦截 IPv6 保留区间末段地址与内嵌私网的 NAT64 地址", async () => {
    // 旧实现把前缀值当上界，这些位于区间末段的地址会漏网。
    await expect(assertPublicUrl("http://[fdff::1]/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://[febf::1]/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://[ffff::1]/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://[2002:7f00:1::]/")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("http://[64:ff9b::a00:1]/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拒绝非 http/https 协议", async () => {
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicUrl("gopher://example.com/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("拒绝非法 URL", async () => {
    await expect(assertPublicUrl("not a url")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("域名解析到内网地址时同样拦截", async () => {
    lookupMock.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    await expect(assertPublicUrl("http://rebind.example.com/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("域名解析到公网地址时放行", async () => {
    await expect(assertPublicUrl("https://example.com/page")).resolves.toBeInstanceOf(URL);
  });

  it("DNS 解析失败时按不可信处理", async () => {
    lookupMock.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(assertPublicUrl("https://unknown.example.com/")).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("直接访问 198.18/15 字面量 IP 始终拦截，但域名解析到 Fake-IP 时按 allowFakeIp 策略放行或拦截", async () => {
    await expect(assertPublicUrl("http://198.18.0.19/", { allowFakeIp: true })).rejects.toBeInstanceOf(BlockedUrlError);

    lookupMock.mockResolvedValue([{ address: "198.18.0.19", family: 4 }]);
    await expect(assertPublicUrl("https://github.com/", { allowFakeIp: true })).resolves.toBeInstanceOf(URL);
    await expect(assertPublicUrl("https://github.com/", { allowFakeIp: false })).rejects.toBeInstanceOf(
      BlockedUrlError
    );
  });
});

describe("safeFetch", () => {
  it("跟随重定向时逐跳校验，命中内网即中断", async () => {
    pinnedRequestMock.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })
    );

    await expect(safeFetch("https://public.example.com/start")).rejects.toBeInstanceOf(BlockedUrlError);
    // 命中内网的那一跳不会再进入传输层。
    expect(pinnedRequestMock).toHaveBeenCalledTimes(1);
  });

  it("跟随公网重定向成功", async () => {
    pinnedRequestMock.mockImplementation(async (target: URL) => {
      if (target.toString() === "https://public.example.com/start") {
        return new Response(null, { status: 301, headers: { location: "/final" } });
      }
      return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    });

    const response = await safeFetch("https://public.example.com/start");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(pinnedRequestMock).toHaveBeenCalledTimes(2);
    const [secondTarget] = pinnedRequestMock.mock.calls[1] as [URL];
    expect(secondTarget.toString()).toBe("https://public.example.com/final");
  });

  it("重定向次数超限时终止", async () => {
    pinnedRequestMock.mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: "https://public.example.com/loop" } })
    );

    await expect(safeFetch("https://public.example.com/loop", { maxRedirects: 2 })).rejects.toBeInstanceOf(
      BlockedUrlError
    );
    expect(pinnedRequestMock).toHaveBeenCalledTimes(3);
  });

  it("实际连接只使用校验通过的地址，并保留原始主机名", async () => {
    lookupMock.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 }
    ]);
    pinnedRequestMock.mockResolvedValue(new Response("ok"));

    // 使用独立主机名，避免命中前序用例留下的 DNS 缓存。
    await safeFetch("https://multi.example.org/page?q=1", { headers: { accept: "text/html" } });

    const [target, addresses, init] = pinnedRequestMock.mock.calls[0] as [URL, string[], { headers?: unknown }];
    expect(target.toString()).toBe("https://multi.example.org/page?q=1");
    expect(target.hostname).toBe("multi.example.org");
    // 传输层拿到的是逐个校验过的地址列表，而不是主机名。
    expect(addresses).toEqual(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]);
    expect(init.headers).toEqual({ accept: "text/html" });
  });
});
