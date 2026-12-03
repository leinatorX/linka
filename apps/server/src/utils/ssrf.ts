// 出站请求安全工具：统一拦截指向内网 / 本机 / 保留地址的目标，防止 SSRF。
//
// 背景：Linka 允许用户提交任意 URL（收藏书签、AI 联网抓取网页），
// 若后端直接发起请求，攻击者可借服务端探测内网服务、读取云厂商元数据接口。
// 因此所有由用户输入驱动的出站请求都必须经过本模块。

import dns from "node:dns/promises";
import net from "node:net";
import { config } from "../config.js";
import { pinnedRequest, type PinnedRequestInit } from "./pinnedHttp.js";

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedUrlError";
  }
}

// IPv4 禁止区间：[起始地址, 结束地址, 说明]，地址均为 32 位无符号整数。
// 198.18.0.0/15（Fake-IP / 基准测试保留）单独判定：字面量 IP 始终禁止，域名解析则按 allowFakeIp 开关放行。
const BENCHMARK_FAKE_IP_START = 0xc6120000;
const BENCHMARK_FAKE_IP_END = 0xc613ffff;

const IPV4_BLOCKED_RANGES: Array<[number, number, string]> = [
  [0x00000000, 0x00ffffff, "0.0.0.0/8 本网络地址"],
  [0x0a000000, 0x0affffff, "10.0.0.0/8 私有网络"],
  [0x64400000, 0x647fffff, "100.64.0.0/10 运营商级 NAT"],
  [0x7f000000, 0x7fffffff, "127.0.0.0/8 环回地址"],
  [0xa9fe0000, 0xa9feffff, "169.254.0.0/16 链路本地地址（含云元数据服务）"],
  [0xac100000, 0xac1fffff, "172.16.0.0/12 私有网络"],
  [0xc0000000, 0xc00000ff, "192.0.0.0/24 IETF 协议保留"],
  [0xc0000200, 0xc00002ff, "192.0.2.0/24 文档保留"],
  [0xc0a80000, 0xc0a8ffff, "192.168.0.0/16 私有网络"],
  [0xc0586300, 0xc05863ff, "192.88.99.0/24 6to4 中继（已废弃）"],
  [0xc6336400, 0xc63364ff, "198.51.100.0/24 文档保留"],
  [0xcb007100, 0xcb0071ff, "203.0.113.0/24 文档保留"],
  [0xe0000000, 0xffffffff, "224.0.0.0/4 组播及保留地址"]
];

// IPv6 禁止区间：[网络前缀, 前缀长度, 说明]，前缀以 128 位 BigInt 表示，group[0] 位于最高位。
// 上界由前缀长度推导并把全部主机位置 1。旧写法把前缀值直接当上界，
// 会漏掉区间末段地址（例如 fdff::1 仍属 fc00::/7，却大于 0xfdff<<112）。
const IPV6_BLOCKED_CIDRS: Array<[bigint, number, string]> = [
  [0x0n, 128, ":: 未指定地址"],
  [0x1n, 128, "::1 环回地址"],
  [(0x0064n << 112n) | (0xff9bn << 96n) | (0x1n << 64n), 48, "64:ff9b:1::/48 本地 NAT64"],
  [0x100n << 112n, 64, "100::/64 丢弃地址"],
  [0x2001n << 112n, 32, "2001::/32 Teredo"],
  [(0x2001n << 112n) | (0x0db8n << 96n), 32, "2001:db8::/32 文档保留"],
  [0x2002n << 112n, 16, "2002::/16 6to4"],
  [0x3fffn << 112n, 20, "3fff::/20 文档保留"],
  [0x5f00n << 112n, 16, "5f00::/16 SRv6 段标识"],
  [0xfc00n << 112n, 7, "fc00::/7 唯一本地地址"],
  [0xfe80n << 112n, 10, "fe80::/10 链路本地地址"],
  [0xff00n << 112n, 8, "ff00::/8 组播地址"]
];

/** 由 CIDR 前缀推导完整的 [起始, 结束] 区间。 */
function cidrToRange(base: bigint, prefixLength: number): [bigint, bigint] {
  const hostBits = BigInt(128 - prefixLength);
  const start = (base >> hostBits) << hostBits;
  return [start, start | ((1n << hostBits) - 1n)];
}

const IPV6_BLOCKED_RANGES: Array<[bigint, bigint, string]> = IPV6_BLOCKED_CIDRS.map(([base, prefix, reason]) => {
  const [start, end] = cidrToRange(base, prefix);
  return [start, end, reason];
});

/** 把点分十进制 IPv4 转换为 32 位无符号整数；非法格式返回 null。 */
function parseIPv4(value: string): number | null {
  const parts = value.split(".");
  if (parts.length !== 4) {
    return null;
  }

  let result = 0;
  for (const part of parts) {
    // 拒绝 "01" 这类前导零写法，避免被解析成八进制造成绕过。
    if (!/^\d{1,3}$/.test(part) || (part.length > 1 && part.startsWith("0"))) {
      return null;
    }
    const segment = Number(part);
    if (segment > 255) {
      return null;
    }
    result = (result << 8) | segment;
  }

  return result >>> 0;
}

/** 把 IPv6 文本（含 :: 压缩与 IPv4 映射写法）转换为 128 位 BigInt；非法格式返回 null。 */
function parseIPv6(value: string): bigint | null {
  const text = value.trim().toLowerCase();
  if (!text.includes(":")) {
    return null;
  }

  // 去掉 zone id（形如 fe80::1%eth0）。
  const withoutZone = text.split("%")[0];
  const doubleColonCount = withoutZone.split("::").length - 1;
  if (doubleColonCount > 1) {
    return null;
  }

  const [headText, tailText] = doubleColonCount === 1 ? withoutZone.split("::") : [withoutZone, ""];

  const expand = (segment: string): string[] => (segment ? segment.split(":").filter(Boolean) : []);

  const head = expand(headText);
  const tail = expand(tailText);

  // 尾部可能是内嵌 IPv4（如 ::ffff:127.0.0.1），先转成两组十六进制。
  const toGroups = (segments: string[]): string[] | null => {
    const groups: string[] = [];
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      if (segment.includes(".")) {
        // 内嵌 IPv4 只能出现在最后一段。
        if (i !== segments.length - 1) {
          return null;
        }
        const v4 = parseIPv4(segment);
        if (v4 === null) {
          return null;
        }
        groups.push(((v4 >>> 16) & 0xffff).toString(16));
        groups.push((v4 & 0xffff).toString(16));
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(segment)) {
        return null;
      }
      groups.push(segment);
    }
    return groups;
  };

  const headGroups = toGroups(head);
  const tailGroups = toGroups(tail);
  if (!headGroups || !tailGroups) {
    return null;
  }

  let groups: string[];
  if (doubleColonCount === 1) {
    const missing = 8 - headGroups.length - tailGroups.length;
    if (missing < 0) {
      return null;
    }
    groups = [...headGroups, ...Array<string>(missing).fill("0"), ...tailGroups];
  } else {
    groups = headGroups;
  }

  if (groups.length !== 8) {
    return null;
  }

  let result = 0n;
  for (const group of groups) {
    result = (result << 16n) | BigInt(`0x${group}`);
  }
  return result;
}

/** 判断一个 IP 字面量是否落在禁止区间内。 */
function isBlockedIpLiteral(host: string, allowBenchmarkFakeIp: boolean): string | null {
  const version = net.isIP(host);
  if (version === 4) {
    const address = parseIPv4(host);
    if (address === null) {
      return "无法解析的 IPv4 地址";
    }
    if (!allowBenchmarkFakeIp && address >= BENCHMARK_FAKE_IP_START && address <= BENCHMARK_FAKE_IP_END) {
      return "198.18.0.0/15 基准测试保留";
    }
    for (const [start, end, reason] of IPV4_BLOCKED_RANGES) {
      if (address >= start && address <= end) {
        return reason;
      }
    }
    return null;
  }

  if (version === 6) {
    const address = parseIPv6(host);
    if (address === null) {
      return "无法解析的 IPv6 地址";
    }

    // IPv4 映射（::ffff:a.b.c.d）与 NAT64（64:ff9b::/96）内嵌真实 IPv4，需按 IPv4 规则二次判定。
    // 掩码必须覆盖完整的前 96 位：旧写法只比对 bits 32-47，任何 group[5] 为 0xffff 的地址都会被误判为映射地址。
    const top96Mask = ((1n << 96n) - 1n) << 32n;
    const mappedPrefix = 0xffffn << 32n;
    const nat64Prefix = (0x0064n << 112n) | (0xff9bn << 96n);
    if ((address & top96Mask) === mappedPrefix || (address & top96Mask) === nat64Prefix) {
      const embedded = Number(address & 0xffffffffn) >>> 0;
      if (!allowBenchmarkFakeIp && embedded >= BENCHMARK_FAKE_IP_START && embedded <= BENCHMARK_FAKE_IP_END) {
        return "198.18.0.0/15 基准测试保留（内嵌 IPv4 地址）";
      }
      for (const [start, end, reason] of IPV4_BLOCKED_RANGES) {
        if (embedded >= start && embedded <= end) {
          return `${reason}（内嵌 IPv4 地址）`;
        }
      }
      return null;
    }

    for (const [start, end, reason] of IPV6_BLOCKED_RANGES) {
      if (address >= start && address <= end) {
        return reason;
      }
    }
    return null;
  }

  return null;
}

// 域名解析结果短时缓存：既降低重复解析开销，也在一定窗口内抑制 DNS 重绑定。
const DNS_CACHE_TTL_MS = 60_000;
const dnsCache = new Map<string, { addresses: string[]; expiresAt: number }>();

async function resolveHostAddresses(hostname: string): Promise<string[]> {
  const cached = dnsCache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.addresses;
  }

  let addresses: string[];
  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    addresses = records.map((record) => record.address);
  } catch {
    // 解析失败时按不可信处理，直接拒绝，避免把解析异常当成放行理由。
    throw new BlockedUrlError(`无法解析目标主机：${hostname}`);
  }

  if (addresses.length === 0) {
    throw new BlockedUrlError(`目标主机没有可用地址：${hostname}`);
  }

  dnsCache.set(hostname, { addresses, expiresAt: Date.now() + DNS_CACHE_TTL_MS });
  return addresses;
}

export interface AssertPublicUrlOptions {
  /** 是否允许域名经 DNS 解析到 198.18.0.0/15 Fake-IP；字面量 IP 始终禁止。 */
  allowFakeIp?: boolean;
}

export interface ResolvedPublicTarget {
  url: URL;
  /** 校验通过的全部地址；固定地址传输层只会连接其中的地址。 */
  addresses: string[];
}

/**
 * 校验一个待请求的 URL 是否指向公网地址，并返回校验通过的地址列表。
 * 校验分两层：字面量 IP 直接判定；域名先做 DNS 解析再对解析结果逐个判定。
 * @returns 校验通过返回解析后的 URL 与地址；被拦截则抛出 BlockedUrlError。
 */
export async function resolvePublicTarget(
  rawUrl: string,
  options: AssertPublicUrlOptions = {}
): Promise<ResolvedPublicTarget> {
  const allowFakeIp = options.allowFakeIp ?? config.allowFakeIp;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BlockedUrlError("目标地址不是合法的 URL。");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BlockedUrlError(`不支持的协议：${parsed.protocol}`);
  }

  // URL 对 IPv6 主机名会保留方括号（形如 [::1]），判定前需要剥离。
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    throw new BlockedUrlError("目标地址缺少主机名。");
  }

  // 主机名本身是 IP 字面量时无需 DNS，直接判定；直接输入 198.18.0.0/15 字面量始终拦截。
  if (net.isIP(hostname)) {
    const reason = isBlockedIpLiteral(hostname, false);
    if (reason) {
      throw new BlockedUrlError(`出于安全原因，不允许访问内网地址（${reason}）。`);
    }
    return { url: parsed, addresses: [hostname] };
  }

  const addresses = await resolveHostAddresses(hostname);
  for (const address of addresses) {
    const reason = isBlockedIpLiteral(address, allowFakeIp);
    if (reason) {
      throw new BlockedUrlError(`出于安全原因，不允许访问内网地址（${reason}）。`);
    }
  }

  return { url: parsed, addresses };
}

/** 只校验 URL 是否指向公网，不返回地址；供不需要发起请求的调用方使用。 */
export async function assertPublicUrl(rawUrl: string, options: AssertPublicUrlOptions = {}): Promise<URL> {
  return (await resolvePublicTarget(rawUrl, options)).url;
}

export interface SafeFetchOptions extends PinnedRequestInit {
  /** 允许跟随的重定向次数上限，默认为 3。 */
  maxRedirects?: number;
  /** 是否允许域名经 DNS 解析到 198.18.0.0/15 Fake-IP。 */
  allowFakeIp?: boolean;
}

/**
 * 带内网防护的 fetch：每一跳重定向都会重新做一次公网地址校验，
 * 并且实际连接只使用本次校验通过的地址，避免攻击者用「公网 URL → 302 → 内网地址」
 * 或 DNS 重绑定（校验后解析结果变化）绕过检查。
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<Response> {
  const { maxRedirects = 3, allowFakeIp, ...init } = options;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await resolvePublicTarget(currentUrl, { allowFakeIp });
    // 重定向由本函数逐跳处理，传输层不会自行跟随。
    const response = await pinnedRequest(target.url, target.addresses, init);

    const isRedirect = response.status >= 300 && response.status < 400;
    const location = response.headers.get("location");
    if (!isRedirect || !location) {
      return response;
    }

    if (hop === maxRedirects) {
      throw new BlockedUrlError("重定向次数过多，已终止请求。");
    }

    // 相对地址需要基于当前地址解析，绝对地址则原样使用。
    currentUrl = new URL(location, target.url).toString();
  }

  throw new BlockedUrlError("重定向次数过多，已终止请求。");
}
