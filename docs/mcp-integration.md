# 记账本 MCP 外部接入文档

> 本文档面向外部 AI 客户端（Claude Desktop、Claude Code、其他 MCP 客户端）接入记账本 MCP 服务。
> 服务实现见 `docs/mcp-plan.md`（设计）、`docs/mcp-implementation.md`（实施）。

## 1. 服务端点

| 项 | 值 |
|---|---|
| 端点 | `https://bookkeeping.zhangyuning.xyz/api/mcp` |
| 传输 | [Streamable HTTP](https://modelcontextprotocol.io)（POST + GET 支持） |
| 鉴权 | 两种并存：**OAuth 2.1 + PKCE**（免 token，走授权页）或 Agent Token `bk_…`（`Authorization: Bearer`） |
| 资源发现 | `/.well-known/oauth-protected-resource`、`/.well-known/oauth-authorization-server`（域根） |
| 生产环境 | 宿主 nginx → frontend 容器反代，走 `/api/mcp` 无需额外配置 |
| 本地调试 | `http://localhost:3001/api/mcp`（后端 dev，配 vite proxy） |

> **dev 提示**：本地后端默认 3001 端口，前端 vite 已代理 `/api → 127.0.0.1:3001`。

## 2. 接入方式（二选一）

### 方式 A：OAuth 2.1（推荐，无需手动 token）

客户端按 [MCP Remote Server OAuth](https://modelcontextprotocol.io) 流程接入——**只填服务 URL，不填任何 token**：

```json
{
  "mcpServers": {
    "bookkeeping": {
      "url": "https://bookkeeping.zhangyuning.xyz/api/mcp"
    }
  }
}
```

客户端首次连接会：
1. 读 `/.well-known/oauth-*` 发现授权端点；
2. 跳转到 `https://bookkeeping.zhangyuning.xyz/oauth/authorize`（已登录账号 → 同意页，展示权限 + 「同意/拒绝」）；
3. 同意后带 `code`+`state` 回到回调，客户端自动用 PKCE `code_verifier` 换 access token（`bk_…`，默认 1 天有效）。

支持任意登录账号，无需提前创建 token；浏览器内授权即完成。

### 方式 B：Agent Token（阶段一，显式 header）

1. 打开记账本 App → **我的 → MCP 授权**（`/settings/mcp-tokens`）→ 新建 token，选择 scope；
2. 复制生成的 `bk_…` token（明文只在创建时显示一次，后端仅存 sha256）；
3. 客户端配置带 header：

```json
{
  "mcpServers": {
    "bookkeeping": {
      "url": "https://bookkeeping.zhangyuning.xyz/api/mcp",
      "headers": { "Authorization": "Bearer bk_你的token" }
    }
  }
}
```

4. 重启对端，`tools/list` 自动拉取工具清单。

## 3. scope 与工具表

Scope 渐进授权（`read ⊆ write ⊆ admin`）：

| scope | 代码值 | 能力 |
|---|---|---|
| 读 | `bookkeeping:read` | 账本/流水/统计/贷款/支出计划/导出 |
| 写 | `bookkeeping:write` | 创建流水、创建贷款、标记还款/支出（含幂等标注） |
| 管理 | `bookkeeping:admin` | 删除流水、批量导入、撤销还款、提前还款 |

### 读工具（readOnly）

| 工具 | 输入要点 | 说明 |
|---|---|---|
| `ledger_list` | — | 我的账本列表 |
| `ledger_summary` | `ledgerIds?` `period=month\|year` `date?` | 收支汇总 |
| `space_list` | — | 个人空间列表 |
| `member_list` | `ledgerId` | 账本成员（已剔除联系方式） |
| `transaction_list` | `ledgerId` + 月份/类别/类型/关键词过滤 | 流水列表 |
| `transaction_get` | `transactionId` | 流水详情 |
| `category_list` | `ledgerId` | 类别列表 |
| `stat_summary` | `ledgerIds?`  + 周期/区间/日历 | 收支统计+类别分布+趋势 |
| `loan_list` | `ledgerId` | 贷款列表（含剩余本金/计划） |
| `loan_detail` | `loanId` | 贷款详情（完整摊销表） |
| `loan_repayments_upcoming` | `days?` `ledgerIds?` | 近期待还款/待支出 |
| `expense_plan_list` | `ledgerId` | 支出计划列表 |
| `transaction_export` | `ledgerId` `month` | 导出流水 Excel（base64；仅非 viewer） |
| `loan_plan_export` | `loanId` | 导出还款计划 Excel（base64；仅非 viewer） |

### 写工具（destructive，全部带审计）

| 工具 | scope | 幂等 | 说明 |
|---|---|---|---|
| `transaction_create` | write | — | 创建流水 |
| `transaction_update` | write | — | 更新流水 |
| `transaction_delete` | admin | — | 删除流水 |
| `transaction_import` | admin | — | 批量导入（≤200 条） |
| `loan_create` | write | — | 创建贷款（自动生成还款计划与流水） |
| `repayment_pay` | write | ✅ | 标记某期已还（幂等） |
| `repayment_undo` | admin | — | 撤销某期已还标记 |
| `loan_prepay` | admin | — | 提前还款/结清 |
| `expense_plan_create` | write | — | 创建支出计划 |
| `expense_plan_mark` | write | ✅ | 标记某期已支出（幂等） |
| `expense_plan_undo` | write | — | 撤销某期已支出 |

> 工具注解按规范：读工具 `readOnlyHint`；写工具 `destructiveHint`；幂等工具额外 `idempotentHint`。

## 4. 鉴权与安全

- **Token 存储**：数据库仅存 `sha256(token)`，明文创建时仅返回一次；
- **撤销**：`DELETE /api/mcp-tokens/:id` 幂等撤销，撤销后调用返回 `401 未授权`；
- **归属校验**：每个工具先校验调用者对账本的角色——读工具需成员（`assertMember`），写工具需 owner/editor（`assertWritable`），导出需非仅查看（`assertNotViewer`）；
- **审计**：每次写工具调用（成功/失败）写入 `audit_log` 表（`entity=McpTool`，含工具名/账本/参数摘要/耗时/结果状态），可用「审计」页查询；
- **限流**：按 token 分档——读 60 次/分钟、写/管理 10 次/分钟；超限返回 403 结构化错误；
- **敏感脱敏**：`member_list` 不返回联系方式；审计参数摘要不含敏感字段。

## 5. 错误约定

| 条件 | 返回 |
|---|---|
| 无有效 Bearer token | HTTP 401 |
| scope 不足 / 超限 | 结构化 `isError` + 文本说明（403/权限不足/请求过于频繁） |
| 业务校验失败 | 结构化 `isError` + 文本说明（会计错误描述复用前端口径） |
| 撤销 token 后继续调用 | HTTP 401 |

## 6. 示例对话

```
用户：本月花销最大的类别是什么？
→ stat_summary(ledgerIds=[...], period=month)
→ 返回 byCategory 排序 → 回答「餐饮 X 元」并给出占比

用户：记一笔 30 元早餐，分类 餐饮
→ transaction_create(ledgerId, categoryId, type=expense, amount=30, occurredAt=今天)
→ 确认金额/类别后落库，审计记录 mcp:transaction_create ok

用户：撤销那笔早餐
→ transaction_delete(transactionId)（需 admin scope）
→ 确认后删除，审计记录
```

## 7. Registry 元数据

`docs/mcp-server.json` 为 MCP Registry 元数据（命名空间 `io.github.zhanghan4141-oss/bookkeeping`），
发布时随仓库打包提交到官方 Registry / 自建 private registry。

---

*部署拓扑：宿主机 nginx(443) → frontend 容器(8081, nginx) → `/api` 反代 backend(3000)。MCP 走 `/api/mcp` 零配置。*