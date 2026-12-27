import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 支出计划读工具（scope read） */
export async function registerExpensePlanTools(
  server: McpServer,
  ctx: McpToolContext,
) {
  defineTool(server, ctx, {
    name: 'expense_plan_list',
    title: '支出计划列表',
    description: '账本的支出计划列表（含各期状态/已支出金额/待支出金额）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
    },
    outputSchema: {
      plans: z.array(z.unknown()).describe('支出计划列表（含各期状态/已支出金额/待支出金额）'),
    },
    run: async (args, caller) => {
      await ctx.access.assertMember(args.ledgerId, caller.userId);
      const plans = await ctx.expensePlan.findAll(args.ledgerId);
      return { plans };
    },
  });
}