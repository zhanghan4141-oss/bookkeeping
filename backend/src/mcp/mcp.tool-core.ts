import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import { z } from 'zod';
import { McpAuthError, mcpError } from './mcp.errors.js';
import { McpCaller, toolResult } from './mcp.types.js';
import { McpAuditService } from './mcp-audit.service.js';
import type { McpToolContext } from './mcp.context.js';
import { runWithContext } from '../common/request-context.js';

/** scope 分档：read → write → admin（渐进授权） */
export type ScopeLevel = 'read' | 'write' | 'admin';

export interface DefineToolOptions {
  name: string;
  title?: string;
  description: string;
  scope: ScopeLevel;
  /** 工具注解 */
  annotations?: {
    readOnly: boolean;
    destructive?: boolean;
    idempotentHint?: boolean;
  };
  inputSchema: Record<string, z.ZodTypeAny>;
  /** 结构化输出顶层形状（envelope 键 → z.unknown()；内层服务数据不做深度校验） */
  outputSchema?: Record<string, z.ZodTypeAny>;
  /** (args, caller, extra) → 结构化数据（自动包成 text + structuredContent） */
  run: (
    args: any,
    caller: McpCaller,
    extra: RequestHandlerExtra<any, any>,
  ) => Promise<unknown>;
  /**
   * 写工具审计：提供该配置即视为写工具，调用成功/失败均落审计。
   * ledgerIdFrom 从参数解析账本 id（可异步查库；缺省 args.ledgerId）。
   */
  audit?: {
    ledgerIdFrom?: (
      args: any,
      ctx: McpToolContext,
    ) => string | undefined | null | Promise<string | undefined | null>;
  };
}

export const scopes = { read: 'read', write: 'write', admin: 'admin' } as const;

/**
 * 统一工具注册：
 * - scope require（read/write/admin）→ 权限不足抛 McpAuthError → isError
 * - 限流（McpAuthService.require 内按档消费配额）
 * - 注解（readOnly/destructive/idempotentHint）
 * - 结构化返回（text 摘要 + structuredContent），异常降级 isError
 * - 写工具（带 audit 配置）调用成功/失败自动审计
 */
export function defineTool(server: McpServer, ctx: McpToolContext, opts: DefineToolOptions) {
  const annotations: Record<string, boolean> = {};
  if (opts.annotations?.readOnly) annotations.readOnlyHint = true;
  if (opts.annotations?.destructive) annotations.destructiveHint = true;
  if (opts.annotations?.idempotentHint) annotations.idempotentHint = true;

  server.registerTool(
    opts.name,
    {
      title: opts.title,
      description: opts.description,
      inputSchema: z.object(opts.inputSchema),
      outputSchema: opts.outputSchema ? z.object(opts.outputSchema) : undefined,
      annotations,
    },
    (args, extra) => {
      return (async () => {
        const startedAt = Date.now();
        // auth.require 本身可能抛 McpAuthError（scope 不足/限流），需同样转结构化 isError
        let caller: McpCaller;
        try {
          caller = ctx.auth.require(extra, opts.scope);
        } catch (e) {
          if (e instanceof McpAuthError) return mcpError(e);
          throw e;
        }
        const logAudit = async (status: 'ok' | 'error') => {
          if (!opts.audit) return;
          const ledgerId = opts.audit.ledgerIdFrom
            ? await opts.audit.ledgerIdFrom(args, ctx)
            : (args as any)?.ledgerId ?? null;
          await ctx.audit.log({
            userId: caller.userId,
            ledgerId,
            tool: opts.name,
            args,
            resultStatus: status,
            latencyMs: Date.now() - startedAt,
            summary: McpAuditService.summarize(opts.name, args),
          });
        };
        try {
          // 把操作人 userId 注入请求上下文：run 内 Prisma 写操作（批量审计 before 快照）
          // 依赖 getCurrentUserId()，MCP 不经过 HTTP 拦截器，需在此手动建立上下文
          const data = await runWithContext({ userId: caller.userId }, () =>
            opts.run(args, caller, extra),
          );
          await logAudit('ok');
          return toolResult(JSON.stringify(toSafePreview(data)), data);
        } catch (e) {
          if (e instanceof McpAuthError) return mcpError(e);
          await logAudit('error');
          return mcpError(e);
        }
      })();
    },
  );
}

/** 文本摘要截断：避免超大数据灌进 Text 内容 */
function toSafePreview(data: unknown): unknown {
  try {
    const s = JSON.stringify(data);
    if (s.length > 2000) return `${s.slice(0, 2000)}…（已截断，结构化数据完整）`;
    return data;
  } catch {
    return data;
  }
}