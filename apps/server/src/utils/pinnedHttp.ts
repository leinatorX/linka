// 固定地址的出站 HTTP 传输层。
//
// 背景：只校验 DNS 解析结果并不够。校验通过后若把主机名重新交给 fetch，
// 建立连接时还会再做一次系统解析，攻击者可利用两次解析之间的差异（DNS 重绑定）
// 让实际连接落到未被校验的内网地址。
// 本模块要求调用方传入已核验的地址列表，连接阶段不再查询系统 DNS，
// 同时保留原始主机名作为 Host 头与 TLS SNI，保证虚拟主机和证书校验不受影响。

import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";

export interface PinnedRequestInit {
  method?: string;
  headers?: Headers | Record<string, string>;
  /** 当前出站场景只有 GET 请求，这里只支持字符串与字节两种请求体。 */
  body?: string | Uint8Array | null;
  signal?: AbortSignal;
}

/** 这些状态码不允许携带正文，Response 构造器要求传入 null。 */
const EMPTY_BODY_STATUS = new Set([204, 205, 304]);

function toAddressFamily(address: string): 4 | 6 {
  return net.isIP(address) === 6 ? 6 : 4;
}

/**
 * 向已核验的地址发起请求，并返回与 fetch 一致的 Response。
 * @param target 完整目标 URL，主机名用于 Host 头、SNI 与证书校验。
 * @param addresses 调用方已逐个校验通过的公网地址，连接只会使用这些地址。
 */
export function pinnedRequest(target: URL, addresses: string[], init: PinnedRequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const secure = target.protocol === "https:";
    const hostname = target.hostname;
    const isLiteral = net.isIP(hostname) > 0;

    // Node 的连接器通过 lookup 取址。这里只返回已核验地址；主机名本身是 IP 字面量时不会调用它。
    const lookup = ((
      _hostname: string,
      options: { all?: boolean },
      callback: (err: Error | null, address?: unknown, family?: number) => void
    ) => {
      if (options.all) {
        callback(
          null,
          addresses.map((address) => ({ address, family: toAddressFamily(address) }))
        );
        return;
      }
      const first = addresses[0];
      if (!first) {
        callback(new Error("目标主机没有已核验的可用地址"));
        return;
      }
      callback(null, first, toAddressFamily(first));
    }) as unknown as net.LookupFunction;

    const headers: Record<string, string> = {};
    if (init.headers instanceof Headers) {
      init.headers.forEach((value, key) => {
        headers[key] = value;
      });
    } else if (init.headers) {
      Object.assign(headers, init.headers);
    }

    const req = (secure ? https : http).request({
      protocol: target.protocol,
      hostname,
      port: target.port || (secure ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method: init.method ?? "GET",
      headers,
      lookup,
      // 不复用连接：复用池里的套接字不会再次执行本次 lookup，
      // 无法保证实际对端属于本次校验通过的地址集合。
      agent: false,
      // SNI 必须用原始主机名，否则虚拟主机与证书匹配会失败；IP 字面量不能作为 SNI。
      ...(secure && !isLiteral ? { servername: hostname } : {}),
      ...(init.signal ? { signal: init.signal } : {})
    });

    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      const stream = EMPTY_BODY_STATUS.has(status) ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>);
      const response = new Response(stream, {
        status,
        statusText: res.statusMessage,
        headers: res.headers as Record<string, string>
      });
      // 构造出来的 Response 没有 url；补上本跳地址，调用方用它判断最终落地页。
      Object.defineProperty(response, "url", { value: target.toString() });
      resolve(response);
    });
    req.on("error", reject);

    if (init.body) req.write(init.body);
    req.end();
  });
}
