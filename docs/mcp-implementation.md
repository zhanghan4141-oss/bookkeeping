# 记账本 MCP：实施方案（Implementation Plan）

> 状态：可评审稿 v0.1
> 前置设计：`docs/mcp-plan.md`（能力清单 / scope 模型 / 安全原则见彼处）
> 本文给出**在现有代码库上逐步骤落地的实施方案**：文件、依赖、路由、工具→现有 service 映射、鉴权落地、部署零改动方案、测试计划、验收标准。
> 代码骨架标注「以安装的 SDK 版本为准」处，均需在 M1 起步时对照 `@modelcontextprotocol/sdk` 实际 API 微调。

---

## 0. 现状盘点（本方案依赖的现有资产）

已在仓库确认：

| 资产 | 位置 | 用途 |
|---|---|---|
| NestJS app | `backend/src/`，全局前缀 `/api`，main.ts `app.listen(3000)` | MCP 模块挂在此进程内 |
| JWT 鉴权 | `backend/src/common/guards/jwt-auth.guard.ts` + `@CurrentUser()` 装饰器 → `AuthUser{id,email,nickname}` | 复用 userId 注入模型 |
| 业务 service | `transaction/loan/repayment/expense-plan/stat/ledger/space/category` | 工具直接调用 |
| 审计模块 | `backend/src/audit-log/` | MCP 写操作审计表复用 |
| 导入导出 | `backend/src/import-export/` | 批量导入工具复用 |
| 部署 | `deploy/docker-compose.yml` + `deploy/nginx-bookkeeping.conf`，宿主机 nginx → 8081 前端容器 → `/api` 反代 backend | **MCP 无需新端口/新容器** |

关键结论：**MCP server 作为 backend 内的一个新 NestJS 模块**（`backend/src/mcp/`），复用全部现有鉴权与 service；部署上零改动（走 `/api/mcp` 路由）。

---

## 1. 技术选型与依赖

| 项 | 选择 | 理由 |
|---|---|---|
| SDK | `@modelcontextprotocol/sdk`（TypeScript） | 官方 Tier-1 SDK，协议细节不必手写 |
| Transport（首版） | **Streamable HTTP**，路由 `/api/mcp`（POST + GET/SSE） | 远程接入、与现有域名/部署一体 |
| Transport（调试） | stdio 调试通道（`mcp inspector` 本地起） | 开发期不依赖浏览器/CLI 客户端 |
| 鉴权（阶段一快速上线） | **Agent Token**（`bk_` 前缀，DB 持久化，可撤销）作为 Bearer | 立即能在 Claude Desktop / Claude Code 配置接入 |
| 鉴权（规范路径，阶段二） | OAuth 2.1 + PKCE 授权码 | 对接官方远程 server 模型 |
| 结构化返回 | `structuredContent` + `outputSchema`（金额 number、日期 `YYYY-MM-DD`） | 规范 2026-07-28 推荐，模型解析稳 |

依赖新增（backend）：
```
@modelcontextprotocol/sdk   # 核心协议
```
不新增数据库框架（沿用 Prisma），不新增部署组件。

---

## 2. 后端目录与文件清单

```
backend/src/mcp/
├── mcp.module.ts                    # NestJS 模块：注册 controller + provider
├── mcp.controller.ts                # 路由适配：/api/mcp 处理 POST/GET/SSE
├── mcp-server-builder.ts            # 构建 McpServer，注册全部工具（tools/list、tools/call 来源）
├── mcp-auth.service.ts              # Agent Token 校验 + userId 提取 + scope 判定
├── mcp-oauth.controller.ts          # （阶段二）OAuth 2.1：authorize/callback/token 端点
├── mcp-rate-limit.service.ts        # 按 token 限流（读/写分档）
├── mcp-audit.service.ts             # 写操作审计（复用 audit-log 模块）
├── mcp.tools/
│   ├── ledger.tools.ts              # 账本/空间读工具
│   ├── transaction.tools.ts         # 流水读/写工具
│   ├── stat.tools.ts                # 统计读工具
│   ├── loan.tools.ts                # 贷款读/写工具
│   ├── expense-plan.tools.ts        # 支出计划读/写工具
│   └── export.tools.ts              # 导出工具
├── mcp.schema.ts                    # 复用现有 DTO 生成 inputSchema 的辅助
└── mcp.token.ts                     # Agent Token 生成/校验（工具函数）
```

新增 Prisma 表（Agent Token + 审计已有 audit-log？）：

```prisma
model McpAgentToken {
  id        String   @id @default(cuid())
  userId    String
  tokenHash String   @unique          // 只存 hash（sha256），明文不落库
  name      String                     // 用户给 token 起的名字，如「Claude Desktop」
  scopes    Json                      // ["bookkeeping:read"] / +write / +admin
  createdAt DateTime @default(now())
  revokedAt DateTime?
  lastUsedAt DateTime?
}
```

> `tokenHash`：服务端生成 `bk_` + 32 字节随机串，明文仅返回给用户一次，库中存 sha256。撤销=设置 `revokedAt`。

---

## 3. MCP 路由适配（mcp.controller.ts 骨架）

SDK `StreamableHTTPServerTransport` 处理消息帧；NestJS controller 只在 HTTP 层接入：

```
- POST /api/mcp          → 普通 JSON-RPC 请求（tools/list、tools/call）
- GET  /api/mcp          → SSE 流（长任务进度；也用于客户端 OAuth 发现）
- GET  /.well-known/oauth-protected-resource（阶段二）
- GET  /openapi.json     → SD 声明（便于宿主展示工具）
```

骨架（**API 以安装版本为准**，此处示意接线）：

```ts
// mcp.controller.ts
@Controller('mcp')
export class McpController {
  @All('')
  async handle(@Req() req, @Res() res) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized(sessionId) { /* 记会话 */ },
    });
    const server = this.buildMcpServer();       // McpServer 实例
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }
}
```

工具注册（mcp-server-builder.ts 骨架）：

```ts
server.tool(
  'transaction_list',
  { ledgerId: z.string(), from: z.string().optional(), to: z.string().optional(),
    categoryId: z.string().optional(), query: z.string().optional(), page: z.number().int().min(1).optional(), pageSize: z.number().int().min(1).max(50).optional() },
  { outputSchema: ... },               // outputSchema 可选
  async (args, extra) => {
    const user = await this.auth.require(extra, 'read');  // 校验 token + scope
    const rows = await this.transactionSvc.findAll(args.ledgerId, { ...args, userId: user.id });
    return { content: [{ type: 'text', text: JSON.stringify(rows) }], structuredContent: rows };
  },
);
```

---

## 4. 工具清单 → 现有 service 映射（首版 20 个）

> 每个工具在注册时标注：`readOnly` / `destructive` / `idempotentHint`（规范 Tools 注解），写工具额外挂审计。

### A. 账本与账户（readOnly）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `ledger_list` | read | `LedgerService.findAll(user.id)` | 无 |
| `ledger_summary` | read | `StatService.summary(user.id, ledgerIds, {period})` | `ledgerId`, `period: day\|month\|year\|all` |
| `space_list` | read | `SpaceService.list(userId)` | 无 |
| `member_list` | read（可选） | `LedgerService` 成员查询 | `ledgerId`；**输出去掉联系方式字段** |

### B. 流水与统计（readOnly）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `transaction_list` | read | `TransactionService.findAll(ledgerId, query)` | `ledgerId/from/to/categoryId/query/page/pageSize` |
| `transaction_get` | read | `TransactionService.findOne(id)` | `transactionId`（校验归属） |
| `category_list` | read | `CategoryService`（账本类别） | `ledgerId` |
| `stat_summary` | read | `StatService.summary(...)` | `ledgerIds[]`, `period` + 可选类别维度 |

### C. 流水写（destructive）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `transaction_create` | write | `TransactionService.create(userId, dto)` | `ledgerId/amount/type/categoryId/date/note/payeeName?` |
| `transaction_update` | write | `TransactionService.update(id, dto)` | `transactionId + dto` |
| `transaction_delete` | admin | `TransactionService.remove/delete` | `transactionId`，MRTR 确认 |
| `transaction_import` | admin | `ImportExportService`（复用 Excel parse 逻辑，先收 CSV/JSON 数组） | `ledgerId + rows[]`，上限 200 条 |

### D. 贷款读（readOnly）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `loan_list` | read | `LoanService.findAll(ledgerId)` | `ledgerId` |
| `loan_detail` | read | `LoanService.findOne(id)` | `loanId` |
| `loan_repayments_upcoming` | read | `RepaymentService`（还款页聚合） | `ledgerIds[]`, `days=30` |

### E. 贷款写（destructive）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `loan_create` | write | `LoanService.create(userId, dto)` | DTO 全量（现前端表单同款字段） |
| `repayment_pay` | write | `LoanService.pay(...)` | `loanId/periodNo/amount/paidDate`；幂等注解 + 审计 + MRTR |
| `repayment_undo` | admin | `LoanService.undo(...)` | `loanId/periodNo` |
| `prepay` | admin | `LoanService.prepay(...)` | `loanId/amount/interest?/prepayDate/mode` |

### F. 支出计划写（destructive）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `expense_plan_list` | read | `ExpensePlanService.list(ledgerId)` | `ledgerId` |
| `expense_plan_create` | write | `ExpensePlanService.create(userId, dto)` | DTO 全量 |
| `expense_plan_mark` | write | `ExpensePlanService.mark(...)` | `planId/periodNo/amount?/paidDate`；幂等注解 |

### G. 导出（readOnly）

| 工具名 | scope | 现成服务 | 输入要点 |
|---|---|---|---|
| `transaction_export_csv` | read | `ImportExportService` 导出逻辑 | `ledgerId/from/to` → base64 或资源链接 |
| `loan_plan_export` | read | `LoanService` 计划导出 | `loanId` → base64 |

> 映射约定：工具注册前核对 service 方法签名的 `userId` 来源——现有 service 均已内置用户归属校验（多账本隔离/成员校验），MCP 层**仅传 `user.id`，不新增任何绕过**。

---

## 5. 鉴权落地

### 5.1 阶段一：Agent Token（最快上线路径）

前端 **「我的 → MCP 授权」** 页（`frontend/src/pages/Members.tsx` 同级新增）：

- 列出已创建的 token（名称 / scope / 最后使用 / 状态），可**撤销**；
- 新建：填名称 + 勾 scope（默认仅 read）→ 后端生成 `bk_...` 一次性展示；
- 提示文案清楚说明「此 token 可让 AE 修改你的账本数据，仅给可信宿主」。

后端校验（mcp-auth.service.ts）：

```
Authorization: Bearer bk_xxx
→ sha256(token) 查 McpAgentToken，校验 revokedAt = null
→ 提取 userId + scopes
→ 每个工具执行时 require(user, scope)：
   read 工具→ scopes 含 bookkeeping:read
   write → read + write
   admin → read + write + admin（含 transaction_delete / prepay / undo / import）
→ 权限不足：返回 isError 或者 401 scope 提示（宿主触发升级）
```

Claude 接入（用户侧配置示例，写入方案附录）：

```jsonc
// ~/.claude.json 的 mcpServers
{
  "mcpServers": {
    "bookkeeping": {
      "url": "https://bookkeeping.zhangyuning.xyz/api/mcp",
      "headers": { "Authorization": "Bearer bk_xxx" }
    }
  }
}
```

### 5.2 阶段二：OAuth 2.1（规范路径，已落地）

- 端点：`/.well-known/oauth-protected-resource`、`oauth-authorization-server`（backend Express 直接承载，域根）、`/api/mcp/oauth/confirm`（登录态授权确认）、`/api/mcp/oauth/token`（换 access token）；
- PKCE S256 强制（confirm 存 code_challenge，token 阶段比对 code_verifier）；授权码一次性（codeUsedAt）+ 10 分钟过期；`state` 授权时绑定、跳转回传；
- scope 沿用 5.1 三档（完整值 `bookkeeping:read/write/admin`）；授权页为前端 `/oauth/authorize`（复用现有登录态：未登录引导登录，已登录直接同意页）；
- 客户端校验：env `OAUTH_CLIENTS` 精确注册（client_id → redirectUris），未配置时宽松域名校验（client_id 域 == redirect_uri 域，拒绝 localhost/非 https redirect）；
- access token 复用 `bk_` 前缀（`McpOAuthRecord` 表），默认 1 天 TTL（`OAUTH_TOKEN_TTL_SECONDS`），与 Agent Token 并存：`resolveAuthorization` 先查 `McpAgentToken` 再查未过期 OAuth 记录；
- 部署：`.well-known` 由 frontend 容器 nginx 反代到 backend（frontend/nginx.conf），宿主机 nginx 零改动。

---

## 6. 安全落地（与 mcp-plan §5 编号一致）

| # | 落地要点 | 具体动作 |
|---|---|---|
| 1 输入校验 | JSON Schema + 现有 DTO 校验 | 工具 inputSchema 严格；金额 ≥0、`pageSize<=50`、批量 `rows.length<=200` |
| 2 最小权限 | `tools/list` 按 scope 返回子集 | 在 `mcp-server-builder` 里按会话 scope 过滤工具列表 |
| 3 输出脱敏 | 工具输出不拼指令 | service 返回对象直接结构化输出，不做模板拼接 |
| 4 敏感脱敏 | 备注/成员字段 | member_list 强制剔除 `email/phone`；流水若干字段可选 mask |
| 5 速率限制 | `mcp-rate-limit.service.ts` | read ≤ 60/min/token、write ≤ 10/min、import 每 token 每小时 ≤ 3 次 |
| 6 审计 | 复用 audit-log | 每次 `tools/call` 写：userId、tool、argsHash、resultStatus、latency；写工具必审计 |
| 7 拒绝透传 | 只认自己签发 token | 校验 sha256 在本库；OAuth stage 校验 audience |
| 8 句柄 | 批量导入任务句柄 | 若异步：`<userId>:<uuid>` 服务端绑定 |
| 9 确认 | MRTR / 宿主确认 | 所有 destructive 工具标注，host 展示确认；`repayment_pay` 界面回显金额与期数 |
| 10 降级 | `isError:true` 可自纠错错误 | 工具执行异常返回结构化 error + 补救提示 |

### 6.1 威胁演练回归点

- **提示注入**：流水备注含恶意指令 → 输出不是指令，仅结构化数据；无自由查询工具。
- **误操作**：`repayment_pay` 参数强制 `loanId+periodNo+amount`，服务端二次归属校验 + 审计 + 确认回显。
- **token 泄露**：明文仅展示一次；库存 hash；`revokedAt` 一键撤销；不落日志。
- **confused deputy**：MCP server 只调自有服务，架构上不存在第三方 API 代理。

---

## 7. 部署方案（零改动 / 纯新增路由）

现状拓扑：宿主机 nginx (443) → frontend 容器 (8081, nginx) → `/api` 反代 backend (3000)。

- MCP 路由 `POST/GET /api/mcp` 与现有 `/api/*` 同路径族，**前端容器 nginx 已把 `/api` 全量转给 backend**，无需改动 nginx/容器/deploy.yml；
- 只需在 `backend` 内新增模块并随现有镜像构建（deploy.yml 自动触发，push master 即部署）；
- 生产验证：`curl -s https://bookkeeping.zhangyuning.xyz/api/mcp`（POST initialize 握手）返回协议响应；
- 阶段二 OAuth 的 `/.well-known/oauth-*` 由 backend 直接承载（Express 顶层路由，GlobalPrefix 之外），frontend 容器 nginx 已加 `location ~ ^/\.well-known/oauth-(protected-resource|authorization-server)$` 反代 → backend：宿主机 nginx 零改动。

---

## 8. 前端配置页（我的 → MCP 授权）

新增 `frontend/src/pages/McpTokens.tsx`（挂到「我的」页）：

- 列表：名称 / scope 徽标 / 创建时间 / 最后使用 / 撤销按钮；
- 新建表单：名称输入 + scope 三选（读 / 读写 / 读写+管理）；
- 新建成功后弹完整 token 一次，提示「仅展示一次，请立即复制」；
- scope 文案通俗：读=「看账本」，写=「记一笔/还款操作」，管理=「删除/批量导入」。

后端新增 controller：
```
POST   /api/mcp-tokens            {name, scopes}   → {token}（仅此一次返回明文）
GET    /api/mcp-tokens                             → 列表（不含明文）
DELETE /api/mcp-tokens/:id                         → 撤销
```
沿用现有 JwtAuthGuard；token 由 mcp.token.ts 生成 + 存 hash。

---

## 9. 测试计划

| 层 | 手段 |
|---|---|
| 单元（工具层） | 每个 .tools.ts：直接调工具函数，mock service；校验 scope 拒绝、金额校验、结构化输出 |
| 集成（HTTP） | `mcp inspector` 连 `/api/mcp`：跑 `list_tools` + 每个读工具一次；写工具走 mock token |
| 鉴权 | 三种 scope 各建 token，验证 `tools/list` 子集与调用拦截 |
| 审计 | 写工具后查 audit-log 表有记录 |
| E2E | Claude Code/Desktop 配置 agent token → 问「本月花销最大类别」→ 工具被调用并返回统计；再授权 write 问「记一笔 30 元早餐」→ 确认 → 数据落库 |
| 安全 | 撤销 token 后调用 → 401；超限 → 429；`transaction_delete` 无 admin scope → 拒绝 |

验收（M3 结束后一条主线）：**在 Claude Desktop 里完成「读本月统计 → 记一笔 → 撤销」三步闭环**，且 audit-log 与前端页面数据一致。

---

## 10. 里程碑任务清单（可直接开工）

### M1：读工具骨架 + 调试通道（预计 1 天）
1. 安装 `@modelcontextprotocol/sdk`；
2. 建 `mcp.module.ts` / `mcp.controller.ts` / `mcp-server-builder.ts`；
3. 注册 A+B+D 读工具，参数校验 + structuredContent；
4. 本地 `mcp inspector` + stdio 调试链跑通；
5. **验收**：`tools/list` 返回全部读工具；读工具在测试账号可调用。

### M2：Agent Token 鉴权 + 前端配置页（预计 1.5 天）
1. Prisma `McpAgentToken` + 迁移；`mcp.token.ts`（生成/校验 hash）；
2. `/api/mcp-tokens` 三端点 + 前端 `McpTokens.tsx`；
3. MCP server 鉴权接入（Bearer → userId + scopes）；`tools/list` 按 scope 过滤；
4. 限流（read/write 分档）实现；
5. **验收**：创建 read token → Claude Desktop 配置 → 只读对话成功；撤销后 401；限制在阈值内生效。

### M3：写工具 + 审计 + 确认（预计 2-3 天）
1. C+E+F 写工具注册（transaction_create/update、loan_create、repayment_pay/undo、prepay、expense_plan 三工具）；
2. 全部写工具 `destructive` 注解 + 审计接入（mcp-audit.service.ts）+ MRTR/确认回显；
3. `transaction_import`（复用 import-export，CSV/JSON，≤200 条，admin scope）；
4. 导出工具（transaction_export_csv / loan_plan_export）；
5. **验收**：桌面端「读统计 → 记一笔 → 撤销一笔」闭环；审计有记录；启动新 scope 升级提示可触发授权。

### M4：规范收口 + 单测 + 文档（预计 1-2 天）
1. outputSchema 全覆盖、`readOnly`/`idempotentHint` 注解核对；
2. 单测补齐（工具层 + 鉴权 + 限流 + 审计）；
3. 写 `docs/mcp-integration.md`（外部接入文档：配置示例、scope 表、安全说明）；
4. 打包 `server.json`（MCP Registry 元数据，命名空间 `io.github.zhanghan4141-oss/bookkeeping`）；
5. **验收**：`npx tsc` 无错；inspector 全工具一跑；文档可交付。

### M5：部署发布（预计 0.5 天）
1. push master 自动部署（走现 pipeline）；
2. 生产握手验证 + 一键撤销验证；
3. （可选）发布到 MCP Registry preview；
4. **验收**：生产 `POST /api/mcp` initialize 成功；真实用户 token 撤销生效。

---

## 11. 风险与回滚

| 风险 | 应对 |
|---|---|
| SDK API 与文档示例差异 | M1 起步读 SDK 类型定义，骨架对照修正；协议层不手写 |
| 写操作安全 | destructive 全覆盖 + 审计 + 授权页明确 scope 文案 + 撤回入口 |
| Agent token 泄露 | hash 存储 + 一次性展示 + 撤销页 + 限流 |
| spec 快速迭代 | 依赖官方 SDK 版本，不锁定手写协议细节 |
| 回报风险 | 模块与路由全新、不触碰现有 API；部署同镜像，回滚=改回 master 旧提交即可 |

---

*配套文档：`docs/mcp-plan.md`（能力与安全设计）；本文为落地步骤；`docs/mcp-integration.md` 于 M4 产出。*