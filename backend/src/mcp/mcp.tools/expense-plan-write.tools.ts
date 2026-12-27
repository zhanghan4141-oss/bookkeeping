import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 支出计划写工具（scope write） */
export function registerExpensePlanWriteTools(server: McpServer, ctx: McpToolContext) {
  defineTool(server, ctx, {
    name: 'expense_plan_create',
    title: '创建支出计划',
    description: '在账本中创建支出计划（各期支出流水自动生成）',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {},
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      name: z.string().min(1).max(191).describe('计划名称'),
      categoryId: z.string().describe('支出类别 id（需属于该账本）'),
      periodAmount: z.number().nonnegative().describe('每期金额（元）'),
      termCount: z.number().int().min(0).max(360).describe('期数；0=不限（生成 120 期）'),
      frequency: z.enum(['month', 'quarter', 'year']).describe('周期'),
      startDate: z.string().describe('开始日期 YYYY-MM-DD'),
      day: z.number().int().min(1).max(31).describe('每周期扣款日 1-31'),
      note: z.string().max(191).optional().describe('备注'),
      payeeName: z.string().max(64).optional().describe('收款人'),
      repaymentCardNo: z.string().max(32).optional().describe('扣款卡号'),
    },
    outputSchema: { plan: z.unknown().describe('创建的支出计划（含各期）') },
    run: async (args, caller) => {
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      const plan = await ctx.expensePlan.create(caller.userId, {
        ledgerId: args.ledgerId,
        name: args.name,
        categoryId: args.categoryId,
        periodAmount: args.periodAmount,
        termCount: args.termCount,
        frequency: args.frequency,
        startDate: args.startDate,
        day: args.day,
        note: args.note,
        payeeName: args.payeeName,
        repaymentCardNo: args.repaymentCardNo,
      });
      return { plan };
    },
  });

  defineTool(server, ctx, {
    name: 'expense_plan_mark',
    title: '标记已支出',
    description: '将支出计划某一期标记为已支出（幂等：同计划+期重复调用结果一致）。可指定实际金额/日期',
    scope: 'write',
    annotations: { readOnly: false, destructive: true, idempotentHint: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.expensePlan.findPlanEntity(args.planId).then((p) => p.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      planId: z.string().describe('支出计划 id'),
      periodNo: z.number().int().min(1).describe('期号'),
      amount: z.number().nonnegative().optional().describe('实际支出金额（元），缺省=计划金额'),
      paidDate: z.string().optional().describe('支出日期 YYYY-MM-DD，缺省今天'),
    },
    outputSchema: { plan: z.unknown().describe('更新后的支出计划') },
    run: async (args, caller) => {
      const plan = await ctx.expensePlan.findPlanEntity(args.planId);
      await ctx.access.assertWritable(plan.ledgerId, caller.userId);
      await ctx.expensePlan.mark(args.planId, args.periodNo, {
        amount: args.amount,
        paidDate: args.paidDate,
      });
      const updated = await ctx.expensePlan.findOne(args.planId);
      return { plan: updated };
    },
  });

  defineTool(server, ctx, {
    name: 'expense_plan_undo',
    title: '撤销已支出',
    description: '撤销支出计划某一期的已支出标记，恢复为计划金额与到期日',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.expensePlan.findPlanEntity(args.planId).then((p) => p.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      planId: z.string().describe('支出计划 id'),
      periodNo: z.number().int().min(1).describe('期号'),
    },
    outputSchema: { plan: z.unknown().describe('更新后的支出计划') },
    run: async (args, caller) => {
      const plan = await ctx.expensePlan.findPlanEntity(args.planId);
      await ctx.access.assertWritable(plan.ledgerId, caller.userId);
      await ctx.expensePlan.undo(args.planId, args.periodNo);
      const updated = await ctx.expensePlan.findOne(args.planId);
      return { plan: updated };
    },
  });
}