import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 流水/类别读工具（scope read） */
export async function registerTransactionTools(
  server: McpServer,
  ctx: McpToolContext,
) {
  defineTool(server, ctx, {
    name: 'transaction_list',
    title: '流水列表',
    description: '按账本查询流水（可按月份/年份/类别/类型/关键词过滤）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      month: z.string().optional().describe('月份 YYYY-MM'),
      year: z.string().optional().describe('年份 YYYY'),
      categoryId: z.string().optional().describe('类别 id'),
      type: z.enum(['expense', 'income', 'transfer']).optional(),
      keyword: z.string().optional().describe('备注/类别模糊关键词'),
    },
    outputSchema: {
      transactions: z.array(z.unknown()).describe('流水列表：id/type/amount/note/occurredAt/category/loan/expensePlan'),
    },
    run: async (args, caller) => {
      await ctx.access.assertMember(args.ledgerId, caller.userId);
      const transactions = await ctx.transaction.findAll(args.ledgerId, {
        month: args.month,
        year: args.year,
        categoryId: args.categoryId,
        type: args.type,
        keyword: args.keyword,
      });
      return { transactions };
    },
  });

  defineTool(server, ctx, {
    name: 'transaction_get',
    title: '流水详情',
    description: '获取单笔流水详情（校验归属于用户可访问账本）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      transactionId: z.string().describe('流水 id'),
    },
    outputSchema: {
      id: z.string(),
      ledgerId: z.string(),
      categoryId: z.string().nullable(),
      userId: z.string(),
      type: z.enum(['expense', 'income', 'transfer']),
      amount: z.number(),
      note: z.string().nullable(),
      occurredAt: z.string(),
    },
    run: async (args, caller) => {
      const tx = await ctx.transaction.findOne(args.transactionId);
      await ctx.access.assertMember(tx.ledgerId, caller.userId);
      const { ledgerId, categoryId, userId, ...rest } = tx;
      return { ...rest, ledgerId, categoryId, userId };
    },
  });

  defineTool(server, ctx, {
    name: 'category_list',
    title: '类别列表',
    description: '账本的类别列表（收入/支出）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
    },
    outputSchema: {
      categories: z.array(z.unknown()).describe('类别列表：id/name/type/icon/color'),
    },
    run: async (args, caller) => {
      await ctx.access.assertMember(args.ledgerId, caller.userId);
      const categories = await ctx.category.findAll(args.ledgerId);
      return { categories };
    },
  });
}