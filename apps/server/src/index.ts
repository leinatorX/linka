import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { config } from "./config.js";
import { registerRoutes } from "./routes.js";
import { initializeAuth } from "./services/auth.js";
import { initializeCategories } from "./services/categories.js";

import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";

const app = Fastify({
  logger: true,
  // 全局只给普通接口留 2MB（头像接口单独限制为 2MB）。
  // 助手附件走 base64 JSON，体量最大，只在对应路由上单独放宽到 48MB，
  // 避免任何接口都能把 48MB 请求体读进内存。
  bodyLimit: 2 * 1024 * 1024,
  // 反向代理场景下开启后，request.ip 才是真实客户端 IP，登录限流才能准确生效。
  trustProxy: config.trustProxy
});

const primaryUser = initializeAuth();
if (primaryUser) initializeCategories(primaryUser.id);

// 跨域白名单：默认只放行本机开发端口、应用自身地址与浏览器扩展来源；
// 对外网署时通过 LINKA_ALLOWED_ORIGINS 指定具体域名，用 "*" 可临时放开全部来源。
const allowAllOrigins = config.allowedOrigins.includes("*");
await app.register(cors, {
  origin: allowAllOrigins
    ? true
    : (origin, callback) => {
        // 非浏览器请求（curl、服务端调用）不带 Origin，直接放行。
        if (!origin) {
          callback(null, true);
          return;
        }

        const normalized = origin.toLowerCase();
        const allowed = config.allowedOrigins.some((pattern) => {
          const target = pattern.toLowerCase();
          // 以 "://" 结尾表示按前缀放行（用于来源不可预知的浏览器扩展）。
          if (target.endsWith("://")) {
            return normalized.startsWith(target);
          }
          return normalized === target;
        });

        callback(null, allowed);
      },
  credentials: true
});

// 安全响应头。
// 暂不启用 CSP：应用依赖 Vue 运行时注入的内联样式、blob: 图片预览与任意外链图标，
// 收紧 CSP 需要同步改造前端资源加载策略，收益与回归风险不匹配，先落地其余安全头。
await app.register(helmet, {
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  frameguard: { action: "sameorigin" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" }
});

if (config.enableDocs) {
  // 注册 Swagger OpenAPI 规范生成器。生产镜像默认关闭，避免公开接口文档。
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Linka API 文档",
        description: "Linka 书签管理与 AI 助手后端接口文档",
        version: "0.1.0"
      },
      servers: [
        {
          url: `http://${config.host === "0.0.0.0" ? "127.0.0.1" : config.host}:${config.port}`,
          description: "本地服务"
        }
      ],
      components: {
        securitySchemes: {
          apiKeyAuth: {
            type: "apiKey",
            in: "header",
            name: "Authorization",
            description: "请输入 'Bearer <apiToken>'（若配置了 API_TOKEN）"
          }
        }
      }
    }
  });

  // 注册 Swagger UI 静态页面托管，公开端点为 /documentation。
  await app.register(swaggerUi, {
    routePrefix: "/documentation",
    uiConfig: {
      docExpansion: "list",
      deepLinking: false
    },
    staticCSP: true,
    transformStaticCSP: (header) => header
  });
}

await registerRoutes(app);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../public");
const indexHtml = path.join(publicDir, "index.html");

if (fs.existsSync(indexHtml)) {
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: "/"
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send({ message: "接口不存在" });
    }

    return reply.type("text/html").send(fs.createReadStream(indexHtml));
  });
}

try {
  await app.listen({ port: config.port, host: config.host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
