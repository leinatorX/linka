import { beforeEach, describe, expect, it, vi } from "vitest";

// 离线测试：DNS 解析结果完全由用例控制，避免依赖外部网络。
const lookupMock = vi.fn();

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: (...args: unknown[]) => lookupMock(...args)
  }
}));

import { assertPublicUrl, BlockedUrlError, safeFetch } from "../utils/ssrf.js";

beforeEach(() => {
  lookupMock.mockReset();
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
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("https://public.example.com")) {
        return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
      }
      throw new Error("不应请求内网地址");
    });

    await expect(safeFetch("https://public.example.com/start")).rejects.toBeInstanceOf(BlockedUrlError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRestore();
  });

  it("跟随公网重定向成功", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://public.example.com/start") {
        return new Response(null, { status: 301, headers: { location: "/final" } });
      }
      return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    });

    const response = await safeFetch("https://public.example.com/start");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockRestore();
  });

  it("重定向次数超限时终止", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () => new Response(null, { status: 302, headers: { location: "https://public.example.com/loop" } })
      );

    await expect(safeFetch("https://public.example.com/loop", { maxRedirects: 2 })).rejects.toBeInstanceOf(
      BlockedUrlError
    );
    fetchMock.mockRestore();
  });
});
