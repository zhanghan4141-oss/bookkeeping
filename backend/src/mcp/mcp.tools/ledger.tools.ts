import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 账本/空间/成员读工具（scope read） */
export async function registerLedgerTools(
  server: McpServer,
  ctx: McpToolContext,
) {
  defineTool(server, ctx, {
    name: 'ledger_list',
    title: '账本列表',
    description: '列出当前用户有权访问的所有账本（名称/类型/角色/成员数）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {},
    outputSchema: { ledgers: z.array(z.unknown()).describe('账本列表：id/name/type/icon/color/currency/成员角色') },
    run: async (_args, caller) => {
      const ledgers = await ctx.ledger.findAll(caller.userId);
      return { ledgers };
    },
  });

  defineTool(server, ctx, {
    name: 'ledger_summary',
    title: '账本收支汇总',
    description: '账本收支汇总（收入/支出/盈余）。不传 ledgerIds 时统计全部可访问账本',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerIds: z.array(z.string()).optional().describe('账本 id 列表'),
      period: z.enum(['month', 'year']).optional().describe('统计周期：month=月、year=年'),
      date: z.string().optional().describe('参考日期 YYYY-MM-DD，确定统计范围；缺省当前月/年'),
      calendar: z.enum(['solar', 'lunar']).optional().describe('日历：公历/农历，缺省公历'),
    },
    outputSchema: {
      period: z.string(),
      totalIncome: z.number(),
      totalExpense: z.number(),
      surplus: z.number(),
      byCategory: z.array(z.unknown()),
      trend: z.array(z.unknown()),
    },
    run: async (args, caller) => {
      const ledgerIds = args.ledgerIds?.length
        ? args.ledgerIds
        : (await ctx.ledger.findAll(caller.userId)).map((l) => l.id);
      if (ledgerIds.length === 0) {
        return { period: args.period ?? 'month', totalIncome: 0, totalExpense: 0, surplus: 0, byCategory: [], trend: [] };
      }
      return await ctx.stat.summary(caller.userId, ledgerIds, {
        period: args.period,
        calendar: args.calendar,
        date: args.date,
      });
    },
  });

  defineTool(server, ctx, {
    name: 'space_list',
    title: '空间列表',
    description: '我的个人空间列表（账本分组，含每个空间的账本数）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {},
    outputSchema: { spaces: z.array(z.unknown()).describe('个人空间列表') },
    run: async (_args, caller) => {
      const spaces = await ctx.space.findAll(caller.userId);
      return { spaces };
    },
  });

  defineTool(server, ctx, {
    name: 'member_list',
    title: '账本成员',
    description: '账本成员列表（仅返回 id/昵称/角色，不含联系方式）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
    },
    outputSchema: { members: z.array(z.unknown()).describe('成员：id/userId/nickname/role') },
    run: async (args, caller) => {
      await ctx.access.assertMember(args.ledgerId, caller.userId);
      const members = await ctx.ledger.listMembers(args.ledgerId);
      // 输出脱敏：剔除 email 字段（安全 §4 敏感脱敏）
      return {
        members: members.map((m) => ({
          id: m.id,
          userId: m.user.id,
          nickname: m.user.nickname,
          role: m.role,
          createdAt: m.createdAt,
        })),
      };
    },
  });
}