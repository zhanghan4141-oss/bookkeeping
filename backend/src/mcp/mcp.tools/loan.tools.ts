import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 贷款/还款读工具（scope read） */
export async function registerLoanTools(
  server: McpServer,
  ctx: McpToolContext,
) {
  defineTool(server, ctx, {
    name: 'loan_list',
    title: '贷款列表',
    description: '账本的贷款列表（含剩余本金/实际利率/还款计划）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
    },
    outputSchema: {
      loans: z.array(z.unknown()).describe('贷款列表（含剩余本金/实际利率/还款计划）'),
    },
    run: async (args, caller) => {
      await ctx.access.assertMember(args.ledgerId, caller.userId);
      const loans = await ctx.loan.findAll(args.ledgerId);
      return { loans };
    },
  });

  defineTool(server, ctx, {
    name: 'loan_detail',
    title: '贷款详情',
    description: '单笔贷款详情（含完整还款计划摊销表）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      loanId: z.string().describe('贷款 id'),
    },
    outputSchema: {
      id: z.string(),
      ledgerId: z.string(),
      name: z.string(),
      principal: z.number(),
      status: z.string(),
      remainingPrincipal: z.number().nullable(),
      actualAnnualRate: z.number().nullable(),
      repayments: z.array(z.unknown()).describe('还款计划摊销表'),
    },
    run: async (args, caller) => {
      const loan = await ctx.loan.findLoanEntity(args.loanId);
      await ctx.access.assertMember(loan.ledgerId, caller.userId);
      return await ctx.loan.findOne(args.loanId);
    },
  });

  defineTool(server, ctx, {
    name: 'loan_repayments_upcoming',
    title: '近期待还款/待支出',
    description: '未来 N 天每日待还款与待支出汇总（含剩余本金/期数）。不传 ledgerIds 时覆盖全部账本',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      days: z.number().int().min(1).max(365).optional().describe('未来天数，缺省 30'),
      ledgerIds: z.array(z.string()).optional().describe('账本 id 列表；缺省全部可访问账本'),
    },
    outputSchema: {
      days: z.number(),
      totalAmount: z.number(),
      totalPrincipal: z.number(),
      totalInterest: z.number(),
      daily: z.array(z.unknown()).describe('每日待还款'),
      pendingExpense: z.unknown().describe('待支出汇总'),
    },
    run: async (args, caller) => {
      return await ctx.repayment.upcoming(caller.userId, args.days ?? 30, args.ledgerIds);
    },
  });
}