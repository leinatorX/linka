# Linka 项目完善计划书

> 版本：v1.0 · 制定日期：2026-08-05 · 适用版本：Linka v0.3.2
> 基础：综合评估得分 7.7 / 10（B+ 级）。目标：4–6 个月内提升至 8.5+（A- 级）。

---

## 一、现状摘要

| 维度 | 当前 | 目标 | 差距 |
| --- | ---: | ---: | --- |
| 架构设计 | 8.5 | 9.0 | routes.ts 1355 行单文件 |
| 代码质量 | 7.0 | 8.0 | 缺 lint / format / 错误分类 |
| 功能完整度 | 8.0 | 8.5 | Roadmap 5 项待办 |
| AI 能力深度 | 9.0 | 9.5 | 多轮工具结果未回灌 LLM |
| 安全与隐私 | 6.5 | 8.5 | 默认弱口令 / 无限流 / CORS 全开 |
| 用户体验 | 8.5 | 9.0 | URL 路由不切页 / 无 PWA |
| 可部署性 | 8.5 | 9.0 | 仅 amd64 镜像 |
| 文档质量 | 8.0 | 9.0 | 缺 ARCHITECTURE / CHANGELOG |
| **工程化 / 测试** | **3.0** | **7.5** | **零测试 / 无 CI / 无 lint** |
| 可维护性 | 7.0 | 8.0 | 工具与服务耦合 |

**最大短板**：工程化基础（无测试无 CI）。
**最大优势**：AI 工具调用双轨设计（规则 + 原生 function calling）。

---

## 二、改进原则

1. **不破坏现有架构**：双轨 AI 调用、模块拆分、zod 校验等已成熟的模式必须保留。
2. **ROI 优先**：先做"影响面大、改动量小"的事，再做"锦上添花"的事。
3. **每个改动可回滚**：所有重构必须落在独立 commit，便于紧急回退。
4. **测试先行于重构**：拆 routes.ts、抽 i18n 之前先把覆盖补到 60%。
5. **向后兼容**：API 行为、配置项、数据 schema 保持兼容，仅追加不破坏。

---

## 三、阶段路线图

> 节奏以 1 名资深全栈为基准；并行任务由团队规模决定。

### Phase 0 — 工程化打底（Week 1，3–5 天）

**目标**：建立代码质量基线，让后续所有改动可追溯、可测试。

| # | 任务 | 文件 / 工具 | 验收 |
| --- | --- | --- | --- |
| 0.1 | 初始化 ESLint + Prettier + EditorConfig | 根目录新增 .eslintrc.cjs、.prettierrc、.editorconfig | `npm run lint` 通过 |
| 0.2 | 引入 Vitest 测试框架 | vitest.config.ts、apps/server/vitest.config.ts | `npm test` 可执行 |
| 0.3 | 引入 husky + lint-staged | .husky/pre-commit、package.json 新增 prepare | 提交时自动跑 lint + format |
| 0.4 | 新增 CHANGELOG.md | 根目录 CHANGELOG.md | 记录 v0.1.0 → v0.3.2 关键变更 |
| 0.5 | 新增 .nvmrc / engines 字段 | package.json | 锁定 Node 22.x |

**交付物**：
- 通过 lint / format / pre-commit 全流程
- `npm run check && npm run test && npm run lint` 三连命令

**风险**：ESLint 规则过严会刷出大量历史告警。**缓解**：第一周仅 error 级别，warning 渐进收紧。

---

### Phase 1 — 安全加固（Week 2–3，5–7 天）

**目标**：把可被自动化工具 5 分钟内打穿的口子全部堵上。

| # | 任务 | 文件 | 优先级 |
| --- | --- | --- | --- |
| 1.1 | 首次登录强制改密 | apps/server/src/services/auth.ts + 前端登录页 | P0 |
| 1.2 | 登录限流（IP + 账号） | 新增 apps/server/src/services/rateLimit.ts | P0 |
| 1.3 | API 通用限流（按用户） | 同上，接入所有 /api/* 路由 | P0 |
| 1.4 | 接入 @fastify/helmet | apps/server/src/index.ts | P0 |
| 1.5 | CORS 白名单（替代 `origin: true`） | apps/server/src/index.ts + LINKA_ALLOWED_ORIGINS | P1 |
| 1.6 | 修正 bodyLimit 与附件 schema 矛盾 | bodyLimit 改为 200MB，附件上限改为 30MB × 4 个 | P1 |
| 1.7 | LINKA_API_TOKEN 旋转机制 | settings.ts + 设置页 | P2 |
| 1.8 | 敏感操作审计日志 | 新增 audit_logs 表 + 写入 helper | P2 |
| 1.9 | Cookie SameSite=Lax + Secure（生产） | auth.ts | P0 |
| 1.10 | Swagger UI 二次鉴权（启用时） | routes.ts Swagger 注册处 | P1 |

**关键改动示例（1.1 强制改密）**：

```ts
// auth.ts
export function mustChangePassword(user: UserRecord): boolean {
  return user.must_change_password === 1
    || user.created_at === user.last_password_change_at;
}
```

前端在 App.vue 路由守卫里检测，未改密则只显示 ChangePasswordModal。

**验收**：
- OWASP ZAP 基础扫描零 high
- 默认口令部署 5 分钟内自动跳转强制改密页
- 同一 IP 1 分钟 10 次登录失败返回 429

---

### Phase 2 — 工程化基础（Week 4–6，7–10 天）

**目标**：补齐核心测试覆盖，让重构有信心。

| # | 任务 | 目标覆盖率 |
| --- | --- | ---: |
| 2.1 | utils/url.ts 单测 | 100% |
| 2.2 | assistantTools.ts 规则推理单测（所有 Slash / 正则分支） | 90% |
| 2.3 | assistantTools.ts 执行器单测（mock 书签/分类服务） | 85% |
| 2.4 | ai.ts SSE 解析单测（OpenAI + Anthropic fixture） | 80% |
| 2.5 | prompts.ts 构造器快照测试 | 70% |
| 2.6 | bookmarks.ts / categories.ts 单测 | 80% |
| 2.7 | auth.ts 登录 / 会话单测 | 90% |
| 2.8 | 前端 useAssistant 关键分支单测 | 70% |
| 2.9 | E2E：登录 → 添加书签 → AI 助手搜索 → 删除 | 必通 |
| 2.10 | GitHub Actions CI（lint + test + build） | 必通 |

**测试模式建议**：
- 后端用 Vitest + supertest-call 注入 Fastify 实例
- 工具执行器测试用 in-memory SQLite（:memory: 模式）
- AI 协议解析用 fixture 文件，避免对真实 LLM 依赖

**验收**：
- 总体行覆盖 ≥ 60%
- CI 在 PR 上强制通过，main 分支绿色
- E2E 1 套覆盖关键路径

**风险**：better-sqlite3 内存模式与文件模式行为差异。**缓解**：用 :memory: 时显式调用 db.exec(SCHEMA_SQL)。

---

### Phase 3 — 架构重构（Week 7–9，7–10 天）

**目标**：拆大文件、解耦、提文档。

| # | 任务 | 当前 | 目标 |
| --- | --- | --- | --- |
| 3.1 | 拆分 routes.ts（1355 行） | 单文件 | routes/{bookmarks,categories,assistant,ai,auth,settings,users,health}.ts |
| 3.2 | 拆分 assistantTools.ts | 单文件 720 行 | assistant/{plan,execute,nativeTools,types}.ts |
| 3.3 | 抽离工具执行器的副作用 | 内联调用 | 注入 service 接口便于 mock |
| 3.4 | 抽离 LLM 协议解析 | ai.ts 967 行 | ai/{openai,anthropic,parser,types}.ts |
| 3.5 | 新增 ARCHITECTURE.md | 无 | 描述模块图、数据流、AI 链路 |
| 3.6 | 新增 CONTRIBUTING.md | 无 | 描述开发流程、PR 规范 |
| 3.7 | 引入路径别名 @server/* / @client/* | 相对路径 | tsconfig paths + Vite alias |

**拆分原则**：
- 每个路由文件 ≤ 400 行
- 每个 service ≤ 300 行
- 公共类型放 types/，不与实现混在一起

**验收**：
- 所有路由文件、service 文件都在体量红线内
- ARCHITECTURE.md 含 1 张模块依赖图 + 1 张 AI 调用时序图
- 现有 API 行为零变化（用 E2E 套件兜底）

---

### Phase 4 — AI 能力深化（Week 10–11，5–7 天）

**目标**：让 AI 助手从"单轮工具"升级到"多轮工具协作"。

| # | 任务 | 价值 |
| --- | --- | --- |
| 4.1 | 工具结果回灌 LLM | 模型可基于上一步结果再决策 |
| 4.2 | 思考链长度限制 + 折叠摘要 | 控制 token 增长 |
| 4.3 | 工具调用 token 计量 | 按工具使用情况做统计展示 |
| 4.4 | 流式中断时清理未完成工具调用 | 避免半截状态污染历史 |
| 4.5 | 工具失败重试 + 降级（如 web 搜索超时回 LLM 直答） | 鲁棒性 |
| 4.6 | 工具结果缓存（web_fetch URL → content 24h 缓存） | 省 token |
| 4.7 | 自定义工具扩展点（用户在设置页注册 HTTP webhook 工具） | 高级能力 |

**4.1 工具结果回灌** 是最大价值点：当前模型在一次响应里只能调一次工具，多轮需要让 LLM 看到 `tool_result` 后继续。

**示例改动**（routes.ts 现有结构）：

```ts
// 当前：tool_call 命中后立即 SSE done + return
// 目标：把 toolResult.message 作为 system 消息塞回 messages，
//       继续 for-await 下一个 stream chunk，最多 N 轮（默认 3）
for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
  // ... streamAssistantReply ...
  if (chunk.type === "tool_call") {
    // 执行工具，把结果塞回 messages
    messages.push({ role: "tool", content: JSON.stringify(toolResult) });
    continue; // 不 return，继续下一轮
  }
}
```

**验收**：
- 复杂任务（"搜索 X，找到最适合的，加入 Y 分类"）可由模型自主完成多步
- 单次会话 token 消耗可显示在 UI

---

### Phase 5 — 国际化与可访问性（Week 12–13，3–5 天）

**目标**：让中文业务判断变成可翻译的规则。

| # | 任务 |
| --- | --- |
| 5.1 | 抽离 assistantTools.ts 中所有中文正则到 apps/server/src/services/assistant/keywords.ts |
| 5.2 | 按 settings.aiLanguage 加载对应关键词表（zh / en / ja 三套） |
| 5.3 | 工具描述（getAssistantNativeOpenAiTools）支持 i18n |
| 5.4 | 二次确认消息多语言 |
| 5.5 | 前端 a11y 审计：所有 modal 加 aria-*、按钮加 :focus-visible |
| 5.6 | 键盘快捷键：助手 Cmd/Ctrl+K、新建会话 Cmd/Ctrl+N |

**验收**：
- 切到英文后，`/search` Slash 命令仍能命中
- 英文用户看到的工具描述是英文
- 全部 modal 可纯键盘操作

---

### Phase 6 — 部署与可观测性（Week 14–15，3–5 天）

| # | 任务 |
| --- | --- |
| 6.1 | Dockerfile 多架构（linux/amd64 + linux/arm64） |
| 6.2 | docker manifest / buildx 配置 |
| 6.3 | 健康检查端点 /api/health（DB + 磁盘空间） |
| 6.4 | 结构化日志（pino + request id） |
| 6.5 | 轻量指标：/api/metrics（Prometheus 格式，可选） |
| 6.6 | 备份脚本：./scripts/backup.sh 备份 ./data/*.sqlite 到 S3/本地 |
| 6.7 | GitHub Actions 自动构建并推送到 Docker Hub |
| 6.8 | 文档更新：CHANGELOG / ROADMAP / 多架构部署 |

**验收**：
- `docker pull hongleiyu/linka:0.4.0` 在 Mac M 系列（arm64）上原生运行
- 健康检查返回结构化 JSON
- 备份脚本能恢复数据

---

### Phase 7 — 产品功能补全（Week 16+ 持续）

按 README Roadmap 推进，优先高 ROI：

| # | 任务 | 复杂度 | 建议优先级 |
| --- | --- | ---: | --- |
| 7.1 | 书签导入导出（HTML / CSV / JSON） | 中 | P0 |
| 7.2 | Chrome 扩展正式版（独立仓库） | 高 | P1 |
| 7.3 | 可配置元数据抓取策略（关 / 自定义 UA / 代理） | 中 | P1 |
| 7.4 | 多用户权限（只读 / 编辑 / 管理员） | 高 | P2 |
| 7.5 | PWA + 离线缓存 | 中 | P2 |
| 7.6 | 移动端原生 App（Capacitor 包装） | 高 | P3 |

---

## 四、关键路径任务（Must-Have）

1. **Phase 0.1–0.3**：lint / format / pre-commit 三件套，无此后续所有提交质量无法保证
2. **Phase 1.1–1.4**：强制改密 + 限流 + Helmet，挡住最低门槛的安全扫描
3. **Phase 2.10**：CI 流水线，无此前面所有测试都形同虚设
4. **Phase 3.1**：拆 routes.ts，否则后续任何路由级改动都是高风险

完成上述四项，**项目即可从 B+ 提升到 A-**。

---

## 五、风险评估

| 风险 | 概率 | 影响 | 缓解 |
| --- | ---: | ---: | --- |
| 拆 routes.ts 时 API 行为变化 | 中 | 高 | E2E 兜底（Phase 2.9），按 commit 拆分 |
| 加限流误伤 AI 长任务 | 中 | 中 | 限流分桶：登录桶、AI 桶、API 桶分开 |
| 多轮工具回灌导致 token 爆炸 | 中 | 中 | 默认 MAX_TOOL_TURNS=3，可配置 |
| ESLint 规则过严刷出大改动 | 高 | 低 | Phase 0.1 仅 error，warning 渐进收紧 |
| 国际化重构破坏工具行为 | 中 | 中 | 先抽离再翻译，每种语言加 E2E |

---

## 六、验收指标（KPI）

| 指标 | 当前 | Phase 2 末 | Phase 6 末 |
| --- | ---: | ---: | ---: |
| 测试覆盖率（行） | 0% | 60% | 75% |
| CI 状态 | 无 | 必通 | 必通 + 缓存 + 并行 |
| `npm run lint` 错误 | — | 0 | 0 |
| routes.ts 最大文件行数 | 1355 | 800 | 400 |
| 默认部署 5 分钟 OWASP ZAP high 数 | ~10 | <3 | 0 |
| 二次确认覆盖高危操作 | 2/3 | 100% | 100% |
| 多架构镜像 | 否 | 否 | 是 |
| 综合评分 | 7.7 | 8.2 | 8.6+ |

---

## 七、资源需求

- **人**：1 资深全栈可独立完成 Phase 0–6（≈ 6 周），Phase 7 视团队规模
- **基础设施**：GitHub Actions 免费额度够用；Docker Hub 公开仓库免费
- **第三方依赖**：@fastify/helmet、@fastify/rate-limit、vitest、@vue/test-utils、pino、eslint、prettier、husky
- **预计新增依赖体积**：< 5 MB（devDeps 为主）

---

## 八、推荐实施顺序（最小可发布切片）

```
Week 1  ──── Phase 0 ────────────────►
Week 2  ──── Phase 1 (P0) ───────────►
Week 3  ──── Phase 1 (P1) ───────────►
Week 4  ──── Phase 2.1–2.7 ──────────►
Week 5  ──── Phase 2.8–2.10 + CI ─────►
Week 6  ──── Phase 2 收尾 + 修 CI ────►
Week 7  ──── Phase 3.1–3.4 拆文件 ────►
Week 8  ──── Phase 3.5–3.7 文档 ──────►
Week 9  ──── Phase 3 收尾 ───────────►
Week 10 ──── Phase 4.1 工具回灌 ──────►
Week 11 ──── Phase 4.2–4.7 ──────────►
Week 12 ──── Phase 5 国际化 ─────────►
Week 13 ──── Phase 5 + 6 健康检查 ───►
Week 14 ──── Phase 6 多架构 + 备份 ──►
Week 15 ──── Phase 6 收尾 + 文档 ────►
Week 16+ ─── Phase 7 持续推进 ────────►
```

**里程碑**：
- **M1（Week 5 末）**：v0.4.0 — 工程化基础 + 安全加固，**首次具备产品级工程基线**
- **M2（Week 9 末）**：v0.5.0 — 架构重构 + ARCHITECTURE 文档
- **M3（Week 13 末）**：v0.6.0 — AI 多轮工具 + 国际化
- **M4（Week 16 末）**：v0.7.0 — 多架构 + 可观测性

---

## 九、附录：优先级矩阵

| Phase | 影响 | 成本 | 风险 | 综合优先级 |
| --- | ---: | ---: | ---: | ---: |
| 0 工程化 | 高 | 低 | 低 | ⭐⭐⭐⭐⭐ |
| 1 安全 | 高 | 中 | 低 | ⭐⭐⭐⭐⭐ |
| 2 测试 | 高 | 中 | 低 | ⭐⭐⭐⭐⭐ |
| 3 架构 | 中 | 中 | 中 | ⭐⭐⭐⭐ |
| 4 AI 多轮 | 高 | 中 | 中 | ⭐⭐⭐⭐ |
| 5 国际化 | 中 | 低 | 中 | ⭐⭐⭐ |
| 6 部署 | 中 | 低 | 低 | ⭐⭐⭐ |
| 7 产品 | 高 | 高 | 中 | ⭐⭐⭐⭐（按子项） |

---

> **执行建议**：先把 Phase 0–2 完整跑完（5–6 周），达到 v0.4.0 这个里程碑后再讨论后续阶段。
> 任何阶段都**不要跳过测试和 CI**——这是把 Linka 从"个人作品"提升到"可维护产品"的关键投入。
