import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 账本写工具（scope write） */
export function registerLedgerWriteTools(server: McpServer, ctx: McpToolContext) {
  defineTool(server, ctx, {
    name: 'ledger_migrate_type',
    title: '迁移账本类型',
    description:
      '把账本迁移到另一种类型（daily/custom/business），并按映射把旧类别流水归入新类型内置类别、删除旧类别。' +
      'mappings 中 fromCategoryId 是该账本旧类别 id，toCategoryName 是新类型内置类别名；' +
      '映射未覆盖的旧类别流水会落到「未分类」。账本有支出计划时不支持迁移。',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {},
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      type: z.enum(['daily', 'custom', 'business']).describe('目标账本类型'),
      mappings: z
        .array(
          z.object({
            fromCategoryId: z.string().describe('旧类别 id'),
            toCategoryName: z.string().describe('新类型内置类别名'),
          }),
        )
        .describe('旧类别 → 新内置类别的映射列表'),
    },
    outputSchema: {
      success: z.boolean(),
      migratedCategories: z.number().describe('已迁移的旧类别数'),
    },
    run: async (args, caller) => {
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      return ctx.ledger.migrateType(args.ledgerId, args.type, args.mappings);
    },
  });
}