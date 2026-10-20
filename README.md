<div align="center">
  <img src="./apps/client/public/logo.svg" alt="Linka Logo" width="120" />
</div>

<h1 align="center">Linka</h1>

<p align="center">
  <b>Save it. Let AI organize it.</b>
</p>

<p align="center">
  面向个人和小团队自托管场景的 <b>AI 赋能书签管理平台</b>，并附带本地加密保险箱能力。<br/>
  围绕书签的全生命周期（采集 → 整理 → 检索 → 对话），融合了自动化网页元数据提取、智能分类与标签、关键词与字符特征加权检索、ReAct 多步推理智能体，并由本地 AES-GCM 加密的密码保险箱守护核心隐私资产。
</p>

<p align="center">
  <a href="./README_EN.md">English</a> ·
  <b>简体中文</b> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能特性">功能特性</a> ·
  <a href="#api-文档">API 文档</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.3.2-blue.svg" alt="version" />
  <img src="https://img.shields.io/badge/license-MIT-green.svg" alt="license" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg" alt="platform" />
  <img src="https://img.shields.io/badge/Vue-3.x-brightgreen.svg" alt="Vue" />
  <img src="https://img.shields.io/badge/Fastify-4.x-black.svg" alt="Fastify" />
</p>

<p align="center">
  <img src="./assets/screenshot.gif" alt="Linka screenshot" width="860" />
</p>

## 功能特性

### 🧠 AI 智能引擎与知识库
- **智能体引擎 (ReAct Loop)**：强大的多步思考与推理链机制，支持连续自主调用工具（如自动触发联网搜索后再抓取网页进行综合总结）。
- **轻量特征加权检索 (Hybrid Scoring)**：书签与内容在入库时生成 64 维字符特征向量（基于 `charCode % 64` 哈希桶 + L2 归一化），结合关键词命中（完全相等 / 子串包含 / 多词命中率）与余弦相似度按 0.7 / 0.3 权重加权打分，实现零依赖、低算力、纯本地的相似度排序。注意：此方案并非语义 Embedding，不能识别同义词或近义改写，定位是"轻量级、可离线、毫秒级"的轻量检索，未来将通过可选的 Embedding Provider 接入真正语义向量。
- **自定义规则库 (Agent Rules)**：支持持久化存储自定义系统提示词，一键导出导入，精准调教 AI 的专属身份人设与输出规范。
- **智能整理与分类**：基于大模型一键生成网页摘要、自动推荐最佳分类并提取核心标签。
- **多模态与多模型**：助手支持图片、视频及常规附件理解（依赖底层模型）；无缝兼容 OpenAI (DeepSeek, Qwen) 和 Anthropic 等多种流式接口。

### 🔒 军工级本地保险箱 (Vault)
- **本地零信任加密**：内置支持 PBKDF2 和 AES-GCM 高强度加密的独立密码保险箱，数据仅在前端通过您的主密码动态解锁，后端无法窥探明文内容。
- **防内存泄露与锁定**：闲置超时自动上锁，保障离开设备时的绝对隐私安全。

### 🛠️ 现代化工程体验
- **安全指令防护**：AI 在执行删除、修改等高风险操作前，会主动暂停推理链并弹出富文本卡片请求用户二次确认 (Human-in-the-loop)。
- **斜杠快捷菜单**：原生多语言且极具美感的 `/` 快捷指令列表，轻松呼出搜索、网页抓取等核心动作。
- **桌面级工具箱**：内置开发者刚需工具，包括 AI 翻译、Base64 / URL 编解码器、时间戳与颜色转换等。
- **多语言与跨平台**：内置中繁英多国语言一键切换，采用自适应暗色模式。提供轻量级 SQLite 支持以及开箱即用的 Docker 部署镜像。

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 前端 UI | Vue 3, Tailwind CSS, TypeScript, Vue Router |
| 后端 API | Node.js, Fastify (模块化路由), TypeScript |
| 数据库存储 | SQLite (better-sqlite3) |
| 加密内核 | PBKDF2, AES-GCM (Web Crypto API & Node Crypto) |
| AI 与检索 | OpenAI/Anthropic Messages 接口, 字符特征向量 + 关键词加权混合评分 (非语义 Embedding) |
| 工程基建 | Vitest (单元测试), Swagger UI / OpenAPI |
| 构建发布 | Vite, Docker, Docker Compose |

## 项目结构

```text
.
├── apps
│   ├── client          # Vue 前端应用
│   └── server          # Fastify 后端服务
├── assets              # README 和项目展示图片
├── data                # 本地 SQLite 数据目录
├── dist                # 构建产物
├── docker-compose.yml
├── Dockerfile
└── package.json
```

## 快速开始

### 环境要求

- Node.js 22 或更高版本
- npm
- Docker 和 Docker Compose，可选

### 本地开发

```bash
npm install
npm run dev
```

默认服务地址：

- 前端开发服务：[http://localhost:5173](http://localhost:5173)
- 后端 API：[http://localhost:3030](http://localhost:3030)
- Swagger UI：[http://localhost:3030/documentation](http://localhost:3030/documentation)

首次启动会自动创建默认账号：

```text
用户名：admin
密码：linka123456
```

出于安全考虑，账号在使用初始口令期间只能访问改密接口，**必须先完成强制改密**才能进入主界面。
也可以通过 `LINKA_DEFAULT_USERNAME` 与 `LINKA_DEFAULT_PASSWORD` 指定自定义初始账号。

## 环境变量

复制 `.env.example` 为 `.env`，按需调整：

```env
LINKA_PORT=3030
LINKA_HOST=0.0.0.0
LINKA_DB_PATH=./data/linka.sqlite
LINKA_APP_URL=http://localhost:3030
LINKA_ENABLE_DOCS=false

OPENAI_API_KEY=
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4.1-mini

LINKA_API_TOKEN=
```

常用配置说明：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LINKA_PORT` | `3030` | 后端监听端口 |
| `LINKA_HOST` | `0.0.0.0` | 后端监听地址 |
| `LINKA_DB_PATH` | `./data/linka.sqlite` | SQLite 数据库路径 |
| `LINKA_APP_URL` | `http://localhost:3030` | 应用访问地址，用于 Cookie 安全策略判断 |
| `LINKA_ENABLE_DOCS` | 开发环境默认开启，生产环境默认关闭 | 是否启用 Swagger UI / OpenAPI 文档 |
| `LINKA_ALLOWED_ORIGINS` | 本机开发端口 + 应用自身地址 + 浏览器扩展 | 跨域来源白名单，逗号分隔；填 `*` 表示不限制 |
| `LINKA_TRUST_PROXY` | `false` | 位于反向代理之后时设为 `true`，使登录限流取到真实客户端 IP |
| `LINKA_DEFAULT_USERNAME` | `admin` | 首次启动创建的管理员用户名 |
| `LINKA_DEFAULT_PASSWORD` | `linka123456` | 首次启动创建的管理员初始口令（会触发强制改密） |
| `OPENAI_API_KEY` | 空 | 首次启动时的默认 OpenAI 供应商密钥 |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI 兼容接口地址 |
| `OPENAI_MODEL` | `gpt-4.1-mini` | 默认 OpenAI 模型名 |
| `LINKA_API_TOKEN` | 空 | 外部 API 调用令牌，配置后需要 `Authorization: Bearer <token>` |

AI 供应商、接口格式、模型列表、温度、上下文长度和视觉理解能力都可以在应用设置页维护。环境变量中的 OpenAI 配置只用于首次初始化，后续以数据库中的设置为准。

## AI 供应商配置

Linka 当前支持两类接口格式：

- `OpenAI 兼容接口`：请求路径为 `/chat/completions`，适合 OpenAI、DeepSeek、Qwen、OpenRouter 等兼容服务。
- `Anthropic 消息接口`：请求路径为 `/v1/messages`，适合 Claude 或提供 Anthropic 兼容协议的服务。

模型配置中可以开启 `支持视觉理解`。只有开启该能力的模型才会接收图片或视频附件；如果供应商安全策略拦截图片，Linka 会在助手中显示对应提示。

## 常用脚本

```bash
npm run dev      # 同时启动前端和后端开发服务
npm run check    # 执行前端和后端 TypeScript 检查
npm run build    # 构建前端静态文件和后端产物
npm run start    # 启动生产构建后的后端服务
```

单独运行工作区脚本：

```bash
npm run dev -w apps/client
npm run dev -w apps/server
npm run check -w apps/client
npm run check -w apps/server
```

## 生产构建

```bash
npm run build
npm run start
```

构建后，后端会托管 `dist/public` 中的前端静态文件，默认访问地址为：

```text
http://localhost:3030
```

## Docker 部署

Linka 提供了官方的 Docker 镜像，你可以通过 Docker Hub 获取：
[hongleiyu/linka - Docker Hub](https://hub.docker.com/repository/docker/hongleiyu/linka/general)

当前推荐使用固定版本标签，便于升级和回滚：

```bash
docker pull hongleiyu/linka:0.3.2
```

### 方式一：使用 Docker Compose（推荐）

创建一个 `docker-compose.yml` 文件：

```yaml
version: '3.8'
services:
  linka:
    image: hongleiyu/linka:0.3.2
    container_name: linka
    ports:
      - "3030:3030"
    volumes:
      - ./data:/app/data
    environment:
      - LINKA_HOST=0.0.0.0
      - LINKA_PORT=3030
      - LINKA_DB_PATH=/app/data/linka.sqlite
      - LINKA_APP_URL=http://localhost:3030
    restart: unless-stopped
```

然后运行：

```bash
docker compose up -d
```

### 方式二：使用 Docker CLI

```bash
docker run -d \
  --name linka \
  -p 3030:3030 \
  -v $(pwd)/data:/app/data \
  -e LINKA_HOST=0.0.0.0 \
  -e LINKA_PORT=3030 \
  -e LINKA_DB_PATH=/app/data/linka.sqlite \
  -e LINKA_APP_URL=http://localhost:3030 \
  --restart unless-stopped \
  hongleiyu/linka:0.3.2
```

### 方式三：从源码构建运行

如果你克隆了本仓库，也可以直接从源码构建：

```bash
docker compose up -d --build
```

**数据持久化**：
无论哪种部署方式，都会将容器内 `/app/data` 映射到本地 `./data`，用于保存 SQLite 数据库和相关的配置文件。部署到 NAS 或服务器时，强烈建议定期备份该目录以防数据丢失。

### 群晖 / NAS 离线导入

如果 NAS 无法直接访问 Docker Hub，可以在本机导出对应架构的离线包，再到群晖 Container Manager 中导入：

```bash
docker pull --platform linux/amd64 hongleiyu/linka:0.3.2
docker save -o linka-0.3.2-linux-amd64.tar hongleiyu/linka:0.3.2
```

在群晖上导入后，使用镜像 `hongleiyu/linka:0.3.2` 创建容器。端口、存储和环境变量建议保持如下配置：

```text
端口：本地端口 3030 -> 容器端口 3030 / TCP
存储：/volume1/docker/linka/data -> /app/data
环境变量：
LINKA_HOST=0.0.0.0
LINKA_PORT=3030
LINKA_DB_PATH=/app/data/linka.sqlite
LINKA_APP_URL=http://<NAS_IP>:3030
```

从旧版本升级时，先停止旧容器，再用新镜像创建容器，并继续挂载同一个 `/app/data` 数据目录。确认新版本运行正常后，再删除旧容器。

> 如果通过普通 HTTP 访问 NAS，浏览器会限制部分安全上下文 API。一键复制会自动降级为兼容方案，功能仍可正常使用；对公网开放时仍建议使用反向代理和 HTTPS。AI 助手流式对话和工具箱 AI 翻译都依赖长连接，请在反代中关闭缓冲并适当调大超时时间。

## API 文档

服务启动后可访问：

- Swagger UI：[http://localhost:3030/documentation](http://localhost:3030/documentation)
- OpenAPI JSON：[http://localhost:3030/documentation/json](http://localhost:3030/documentation/json)

生产镜像默认关闭 Swagger / OpenAPI 文档。如果需要临时查看接口文档，可以启动时设置：

```env
LINKA_ENABLE_DOCS=true
```

接口模块包括：

- 认证与账号设置
- 书签管理
- 分类管理
- AI 供应商和模型配置
- AI 助手会话与 SSE 流式对话
- 工具箱 AI 通用流式对话

## API 示例

新增收藏：

```bash
curl -X POST http://localhost:3030/api/bookmarks \
  -H "Content-Type: application/json" \
  -d "{\"url\":\"https://example.com\",\"source\":\"web\"}"
```

配置 `LINKA_API_TOKEN` 后：

```bash
curl -X POST http://localhost:3030/api/bookmarks \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-token" \
  -d "{\"url\":\"https://example.com\",\"source\":\"chrome-extension\"}"
```

AI 助手流式对话接口：

```http
POST /api/assistant/chat/stream
Content-Type: application/json
```

```json
{
  "message": "帮我搜索 AI 图标相关收藏",
  "model": "MiniMax-M3",
  "effort": "默认",
  "activeCategory": "设计资源"
}
```

## Chrome 扩展集成

浏览器扩展或外部自动化工具只需要把当前页面 URL 和标题发送到后端：

```http
POST /api/bookmarks
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "url": "https://example.com",
  "title": "当前页面标题",
  "source": "chrome-extension"
}
```

AI Key 不需要放进扩展或客户端，所有 AI 调用都由 Linka 后端完成。

## 数据与安全建议

- `data/linka.sqlite` 保存书签、分类、AI 设置、账号和会话历史。
- 不要提交 `.env`、数据库文件或真实 API Key。
- 首次部署后请立即修改默认密码。
- 对公网开放服务前，建议放在反向代理后方，并启用 HTTPS。
- `LINKA_API_TOKEN` 只保护外部 API 调用，不替代登录账号密码。

## 开发说明

- 前端 API 封装位于 `apps/client/src/api.ts`。
- AI 助手前端状态位于 `apps/client/src/composables/useAssistant.ts`。
- AI 调用、模型协议适配和多模态消息组装位于 `apps/server/src/services/ai.ts`。
- 书签工具调用推断和执行位于 `apps/server/src/services/assistantTools.ts`。
- 供应商与模型配置持久化位于 `apps/server/src/services/settings.ts`。

提交前建议执行：

```bash
npm run check
npm run build
```

## Roadmap

- Chrome 扩展正式版。
- 更多导入导出格式。
- 更细粒度的多用户权限。
- 可配置的元数据抓取策略。
- 更完整的测试覆盖。

## License

本项目基于 [MIT License](./LICENSE) 开源。
