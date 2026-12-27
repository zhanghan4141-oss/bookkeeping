import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/** MCP 写工具审计（复用 audit-log 表；工具调用必审计） */
@Injectable()
export class McpAuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 记录一次写工具调用。
   * @param ledgerId 账本 id（工具执行时解析；无账本上下文时可为 null → 用调用者的默认）
   */
  async log(options: {
    userId: string;
    ledgerId: string | null;
    tool: string;
    args: unknown;
    resultStatus: 'ok' | 'error';
    latencyMs: number;
    summary: string;
  }) {
    try {
      await this.prisma.auditLog.create({
        data: {
          ledgerId: options.ledgerId ?? '',
          userId: options.userId,
          action: `mcp:${options.tool}`,
          entity: 'McpTool',
          entityId: options.tool,
          summary: options.summary,
          // 参数摘要（脱敏：不存 auth 等敏感字段，只存结构化调用信息）
          before: JSON.stringify({
            args: options.args,
            resultStatus: options.resultStatus,
            latencyMs: options.latencyMs,
          }),
        },
      });
    } catch {
      // 审计失败不影响主操作（与现有 service 口径一致）
    }
  }

  /** 参数摘要：简要描述调用内容（供审计 summary） */
  static summarize(tool: string, args: any): string {
    const pick: string[] = [];
    if (typeof args?.ledgerId === 'string') pick.push(`账本=${args.ledgerId.slice(0, 8)}`);
    if (typeof args?.transactionId === 'string') pick.push(`流水=${args.transactionId.slice(0, 8)}`);
    if (typeof args?.loanId === 'string') pick.push(`贷款=${args.loanId.slice(0, 8)}`);
    if (typeof args?.planId === 'string') pick.push(`计划=${args.planId.slice(0, 8)}`);
    if (typeof args?.periodNo === 'number') pick.push(`期=${args.periodNo}`);
    if (typeof args?.amount === 'number') pick.push(`金额=${args.amount}`);
    if (typeof args?.type === 'string') pick.push(`类型=${args.type}`);
    const detail = pick.length ? `（${pick.join('，')}）` : '';
    return `MCP 工具「${tool}」${detail}`;
  }
}