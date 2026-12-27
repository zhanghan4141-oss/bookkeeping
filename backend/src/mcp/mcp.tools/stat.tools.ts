import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 统计读工具（scope read） */
export async function registerStatTools(
  server: McpServer,
  ctx: McpToolContext,
) {
  defineTool(server, ctx, {
    name: 'stat_summary',
    title: '收支统计',
    description: '收支统计：收入/支出/盈余、类别分布、趋势。不传 ledgerIds 时统计全部可访问账本',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerIds: z.array(z.string()).optional().describe('账本 id 列表'),
      period: z.enum(['month', 'year']).optional().describe('统计周期：month=月、year=年；缺省 month'),
      calendar: z.enum(['solar', 'lunar']).optional().describe('日历，缺省公历'),
      date: z.string().optional().describe('参考日期 YYYY-MM-DD；缺省当前月/年'),
      startDate: z.string().optional().describe('自定义区间起始 YYYY-MM-DD'),
      endDate: z.string().optional().describe('自定义区间结束 YYYY-MM-DD（含当天）'),
      forcePeriod: z.enum(['day', 'month', 'year']).optional().describe('传起止日期时强制趋势粒度'),
    },
    outputSchema: {
      period: z.string(),
      calendar: z.string(),
      totalIncome: z.number(),
      totalExpense: z.number(),
      surplus: z.number(),
      byCategory: z.array(z.unknown()).describe('类别分布'),
      trend: z.array(z.unknown()).describe('趋势'),
    },
    run: async (args, caller) => {
      const ledgerIds = args.ledgerIds?.length
        ? args.ledgerIds
        : (await ctx.ledger.findAll(caller.userId)).map((l) => l.id);
      if (ledgerIds.length === 0) {
        return {
          period: args.forcePeriod ?? args.period ?? 'month',
          calendar: args.calendar ?? 'solar',
          totalIncome: 0,
          totalExpense: 0,
          surplus: 0,
          byCategory: [],
          trend: [],
        };
      }
      return await ctx.stat.summary(caller.userId, ledgerIds, {
        period: args.period,
        calendar: args.calendar,
        date: args.date,
        startDate: args.startDate,
        endDate: args.endDate,
        forcePeriod: args.forcePeriod,
      });
    },
  });
}