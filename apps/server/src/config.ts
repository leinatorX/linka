import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface AppConfig {
  port: number;
  host: string;
  dbPath: string;
  appUrl: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  apiToken: string;
  defaultUsername: string;
  defaultPassword: string;
  enableDocs: boolean;
  /** 允许跨域访问的来源白名单；含 "*" 表示不限制。 */
  allowedOrigins: string[];
  /** 是否信任反向代理透传的 X-Forwarded-For，决定限流取到的客户端 IP 是否准确。 */
  trustProxy: boolean;
  /** 是否允许域名解析到 198.18.0.0/15 代理 Fake-IP 网段（常见于本机 Clash/Mihomo/Surge TUN 模式）。 */
  allowFakeIp: boolean;
}

function findWorkspaceRoot(startDir: string) {
  let currentDir = startDir;

  while (true) {
    const packageJsonPath = path.join(currentDir, "package.json");

    if (fs.existsSync(packageJsonPath)) {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as {
        name?: string;
        workspaces?: unknown;
      };

      if (packageJson.name === "linka" && Array.isArray(packageJson.workspaces)) {
        return currentDir;
      }
    }

    const parentDir = path.dirname(currentDir);

    if (parentDir === currentDir) {
      return process.cwd();
    }

    currentDir = parentDir;
  }
}

function resolveDbPath() {
  if (process.env.LINKA_DB_PATH) {
    return path.resolve(process.env.LINKA_DB_PATH);
  }

  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  return path.join(findWorkspaceRoot(moduleDir), "data", "linka.sqlite");
}

function resolveEnableDocs() {
  const raw = process.env.LINKA_ENABLE_DOCS;
  if (typeof raw === "string") {
    return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
  }

  return process.env.NODE_ENV !== "production";
}

/**
 * 解析跨域白名单。
 * 默认放行本机开发端口、应用自身地址以及浏览器扩展来源（扩展 ID 不可预知，只能按前缀放行）；
 * 部署到反向代理后可通过 LINKA_ALLOWED_ORIGINS 精确指定公网域名。
 */
function resolveAllowedOrigins() {
  const raw = process.env.LINKA_ALLOWED_ORIGINS;
  if (typeof raw === "string" && raw.trim()) {
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  const defaults = [
    "chrome-extension://",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3030",
    "http://127.0.0.1:3030"
  ];

  try {
    const appOrigin = new URL(process.env.LINKA_APP_URL ?? "http://localhost:3030").origin;
    if (!defaults.includes(appOrigin)) {
      defaults.push(appOrigin);
    }
  } catch {
    // LINKA_APP_URL 非法时忽略，保留默认白名单即可。
  }

  return defaults;
}

function resolveTrustProxy() {
  const raw = process.env.LINKA_TRUST_PROXY;
  return typeof raw === "string" && ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}

function resolveAllowFakeIp() {
  const raw = process.env.LINKA_ALLOW_FAKE_IP;
  if (typeof raw === "string") {
    // 只有明确写出开启值才放行，未知取值不再被当成默认开启。
    return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
  }
  // 本机开发常用 Clash/Mihomo 等 TUN 代理，域名会解析到 Fake-IP 网段，因此非生产环境默认放行；
  // 生产部署一般没有这类代理，默认关闭，避免把保留网段当成公网目标。
  return process.env.NODE_ENV !== "production";
}

export const config: AppConfig = {
  port: Number(process.env.LINKA_PORT ?? 3030),
  host: process.env.LINKA_HOST ?? "0.0.0.0",
  dbPath: resolveDbPath(),
  appUrl: process.env.LINKA_APP_URL ?? "http://localhost:3030",
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  openaiBaseUrl: process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
  openaiModel: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
  apiToken: process.env.LINKA_API_TOKEN ?? "",
  defaultUsername: process.env.LINKA_DEFAULT_USERNAME ?? "admin",
  defaultPassword: process.env.LINKA_DEFAULT_PASSWORD ?? "linka123456",
  enableDocs: resolveEnableDocs(),
  allowedOrigins: resolveAllowedOrigins(),
  trustProxy: resolveTrustProxy(),
  allowFakeIp: resolveAllowFakeIp()
};
