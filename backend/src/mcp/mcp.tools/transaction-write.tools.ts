import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

const TX_TYPE = z.enum(['expense', 'income', 'transfer']);

/**
 * 发生时间归一化：与导入约定一致——无时区的日期/时间字符串按北京时间（+08:00）解析，
 * 避免 `new Date('YYYY-MM-DD')` 被当作 UTC 午夜而前端按本地时区显示成早上 8 点。
 * 已带时区（Z / ±HH:mm）的字符串原样返回。
 */
function normalizeOccurredAt(v: string): string {
  const s = String(v ?? '').trim();
  if (!s) return s;
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(s)) return s;
  // 纯日期补 T00:00:00（与 transaction_import 一致），再按北京时间解析
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s;
  return `${t.replace(' ', 'T')}+08:00`;
}

/**
 * 允许编辑的流水：贷款/支出计划自动生成的流水不可直接改（只能在对应模块中编辑）。
 * 挂在 run 前校验，复用现有业务口径。
 */
async function assertEditable(ctx: McpToolContext, transactionId: string, userId: string) {
  const tx = await ctx.transaction.findOne(transactionId);
  await ctx.access.assertWritable(tx.ledgerId, userId);
  if (tx.loanId || tx.expensePlanId) {
    throw new Error('贷款/支出计划自动生成的流水不可直接编辑或删除');
  }
  return tx;
}

/** 流水写工具（scope write/admin） */
export function registerTransactionWriteTools(server: McpServer, ctx: McpToolContext) {
  defineTool(server, ctx, {
    name: 'transaction_create',
    title: '创建流水',
    description: '在账本中创建一笔流水（支出/收入/转账）。类别需属于该账本，传类别名称则自动查找对应类别 id',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {},
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      categoryId: z.string().optional().describe('类别 id（缺省=未分类）'),
      type: TX_TYPE.describe('流水类型'),
      amount: z.number().nonnegative().describe('金额（元）'),
      note: z.string().max(191).optional().describe('备注'),
      occurredAt: z.string().describe('发生时间 YYYY-MM-DD 或 YYYY-MM-DD HH:mm 或 ISO'),
    },
    outputSchema: { transaction: z.unknown().describe('创建的流水') },
    run: async (args, caller) => {
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      if (args.categoryId) {
        const categories = await ctx.category.findAll(args.ledgerId);
        if (!categories.some((c) => c.id === args.categoryId)) {
          throw new Error('类别不属于该账本');
        }
      }
      const tx = await ctx.transaction.create(caller.userId, {
        ledgerId: args.ledgerId,
        categoryId: args.categoryId ?? undefined,
        type: args.type,
        amount: args.amount,
        note: args.note,
        occurredAt: normalizeOccurredAt(args.occurredAt),
      });
      return { transaction: tx };
    },
  });

  defineTool(server, ctx, {
    name: 'transaction_update',
    title: '更新流水',
    description: '编辑一笔流水。贷款/支出计划自动生成的流水不可编辑',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          const tx = c.transaction.findOne(args.transactionId);
          return tx.then((t) => t.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      transactionId: z.string().describe('流水 id'),
      categoryId: z.string().optional().describe('类别 id（传空字符串清空为未分类）'),
      type: TX_TYPE.optional(),
      amount: z.number().nonnegative().optional().describe('金额（元）'),
      note: z.string().max(191).optional().describe('备注'),
      occurredAt: z.string().optional().describe('发生时间 YYYY-MM-DD 或 ISO'),
    },
    outputSchema: { transaction: z.unknown().describe('更新后的流水') },
    run: async (args, caller) => {
      await assertEditable(ctx, args.transactionId, caller.userId);
      const tx = await ctx.transaction.update(args.transactionId, {
        categoryId: args.categoryId,
        type: args.type,
        amount: args.amount,
        note: args.note,
        occurredAt: args.occurredAt ? normalizeOccurredAt(args.occurredAt) : undefined,
      });
      return { transaction: tx };
    },
  });

  defineTool(server, ctx, {
    name: 'transaction_transfer',
    title: '转移流水到其它账本',
    description: '把一笔流水转移到其它账本（贷款流水不可转）。传 categoryId 指定目标账本的类别，或 autoCategorize=true 按源类别在目标账本查找/自动创建',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.transaction.findOne(args.transactionId).then((t) => t.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      transactionId: z.string().describe('流水 id'),
      ledgerId: z.string().describe('目标账本 id'),
      categoryId: z.string().optional().describe('目标账本的类别 id（缺省=未分类）'),
      autoCategorize: z.boolean().optional().describe('按源类别在目标账本查找/创建对应类别'),
    },
    outputSchema: { transaction: z.unknown().describe('转移后的流水') },
    run: async (args, caller) => {
      const tx = await ctx.transaction.findOne(args.transactionId);
      // 源账本与目标账本都必须可写（镜像 REST controller transfer 口径）
      await ctx.access.assertWritable(tx.ledgerId, caller.userId);
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      const moved = await ctx.transaction.transfer(args.transactionId, {
        ledgerId: args.ledgerId,
        categoryId: args.categoryId ?? undefined,
        autoCategorize: args.autoCategorize ?? false,
      });
      return { transaction: moved };
    },
  });

  defineTool(server, ctx, {
    name: 'transaction_delete',
    title: '删除流水',
    description: '删除一笔流水（管理员）。贷款/支出计划自动生成的流水不可删除',
    scope: 'admin',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.transaction.findOne(args.transactionId).then((t) => t.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      transactionId: z.string().describe('流水 id'),
    },
    outputSchema: { success: z.boolean(), transactionId: z.string() },
    run: async (args, caller) => {
      await assertEditable(ctx, args.transactionId, caller.userId);
      await ctx.transaction.remove(args.transactionId);
      return { success: true, transactionId: args.transactionId };
    },
  });

  defineTool(server, ctx, {
    name: 'transaction_import',
    title: '批量导入流水',
    description: '批量创建流水（管理员，单次最多 200 条）。类别需属于该账本，缺省=未分类',
    scope: 'admin',
    annotations: { readOnly: false, destructive: true },
    audit: {},
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      rows: z
        .array(
          z.object({
            type: TX_TYPE,
            amount: z.number().nonnegative().describe('金额（元）'),
            occurredAt: z.string().describe('发生时间 YYYY-MM-DD 或 YYYY-MM-DD HH:mm'),
            note: z.string().max(191).optional(),
            categoryId: z.string().optional(),
          }),
        )
        .min(1)
        .max(200)
        .describe('流水数组，最多 200 条'),
    },
    outputSchema: { imported: z.number().describe('成功导入条数') },
    run: async (args, caller) => {
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      const all = await ctx.category.findAll(args.ledgerId);
      const categoryIds = new Set(all.map((c) => c.id));
      const toDate = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
      const created: unknown[] = [];
      for (const r of args.rows) {
        if (r.categoryId && !categoryIds.has(r.categoryId)) {
          throw new Error('部分类别不属于该账本，导入失败');
        }
        created.push(
          await ctx.transaction.create(caller.userId, {
            ledgerId: args.ledgerId,
            categoryId: r.categoryId ?? undefined,
            type: r.type,
            amount: r.amount,
            note: r.note,
            occurredAt: toDate(r.occurredAt),
          }),
        );
      }
      return { imported: created.length };
    },
  });

  defineTool(server, ctx, {
    name: 'transaction_update_category',
    title: '批量修改流水类别',
    description: '批量把流水改到某个类别（贷款/支出计划自动生成的流水、转账流水不可参与）。类别需属于该账本且与流水类型一致',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {},
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      ids: z.array(z.string()).min(1).max(200).describe('流水 id 列表，最多 200 条'),
      categoryId: z.string().describe('目标类别 id（需属于该账本、类型与流水一致）'),
    },
    outputSchema: { success: z.boolean(), count: z.number().describe('成功修改条数') },
    run: async (args, caller) => {
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      const result = await ctx.transaction.updateCategoryMany(
        args.ledgerId,
        args.ids,
        args.categoryId,
      );
      return result;
    },
  });

  defineTool(server, ctx, {
    name: 'category_delete',
    title: '删除类别',
    description: '删除一个类别。传 targetCategoryId 把该类别下流水迁移到目标类别，否则迁移到未分类（镜像 REST：源类别账本需可写）',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.category.findOne(args.categoryId).then((cat) => cat.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      categoryId: z.string().describe('类别 id'),
      targetCategoryId: z.string().optional().describe('流水迁移到的目标类别 id（同账本同类型，缺省=未分类）'),
    },
    outputSchema: { success: z.boolean() },
    run: async (args, caller) => {
      const cat = await ctx.category.findOne(args.categoryId);
      await ctx.access.assertWritable(cat.ledgerId, caller.userId);
      const result = await ctx.category.remove(args.categoryId, args.targetCategoryId ?? null);
      return result;
    },
  });

  defineTool(server, ctx, {
    name: 'category_update',
    title: '编辑类别',
    description: '编辑类别（改名/图标/颜色）。改名后该类别下流水（含支出计划流水）自动跟随新名称',
    scope: 'write',
    annotations: { readOnly: false, destructive: false },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.category.findOne(args.categoryId).then((cat) => cat.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      categoryId: z.string().describe('类别 id'),
      name: z.string().min(1).max(191).optional().describe('新类别名'),
      icon: z.string().optional().describe('图标'),
      color: z.string().optional().describe('颜色'),
    },
    outputSchema: { category: z.unknown().describe('更新后的类别') },
    run: async (args, caller) => {
      const cat = await ctx.category.findOne(args.categoryId);
      await ctx.access.assertWritable(cat.ledgerId, caller.userId);
      const updated = await ctx.category.update(args.categoryId, {
        name: args.name,
        icon: args.icon,
        color: args.color,
      });
      return { category: updated };
    },
  });
}