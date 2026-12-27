import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 贷款写工具（scope write/admin） */
export function registerLoanWriteTools(server: McpServer, ctx: McpToolContext) {
  defineTool(server, ctx, {
    name: 'loan_create',
    title: '创建贷款',
    description: '在账本中创建一笔贷款（放款收入与还款计划流水自动生成）',
    scope: 'write',
    annotations: { readOnly: false, destructive: true },
    audit: {},
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      name: z.string().min(1).describe('贷款名称'),
      direction: z.enum(['borrow', 'lend']).optional().describe('借入/借出，缺省 borrow'),
      principal: z.number().nonnegative().describe('本金（元）'),
      annualRate: z.number().min(0).max(100).describe('年利率 %'),
      startDate: z.string().describe('开始日期 YYYY-MM-DD'),
      termMonths: z.number().int().min(1).max(360).describe('期数'),
      repaymentDay: z.number().int().min(1).max(31).describe('每期还款日 1-31'),
      repaymentMethod: z
        .enum(['equal_installment', 'equal_principal', 'interest_first', 'custom'])
        .describe('还款方式'),
      note: z.string().max(191).optional().describe('备注'),
      borrowerName: z.string().max(64).optional().describe('贷款人'),
      repaymentCardNo: z.string().max(32).optional().describe('还款卡号'),
    },
    outputSchema: { loan: z.unknown().describe('创建的贷款（含还款计划）') },
    run: async (args, caller) => {
      await ctx.access.assertWritable(args.ledgerId, caller.userId);
      const loan = await ctx.loan.create(caller.userId, {
        ledgerId: args.ledgerId,
        name: args.name,
        direction: args.direction ?? 'borrow',
        principal: args.principal,
        annualRate: args.annualRate,
        startDate: args.startDate,
        termMonths: args.termMonths,
        repaymentDay: args.repaymentDay,
        repaymentMethod: args.repaymentMethod,
        note: args.note,
        borrowerName: args.borrowerName,
        repaymentCardNo: args.repaymentCardNo,
      });
      return { loan };
    },
  });

  defineTool(server, ctx, {
    name: 'repayment_pay',
    title: '标记还款/已支出',
    description: '为某一期标记还款金额（幂等：同一期+金额重复调用结果一致）。可指定实际还款日期与是否同步流水时间',
    scope: 'write',
    annotations: { readOnly: false, destructive: true, idempotentHint: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.loan.findLoanEntity(args.loanId).then((l) => l.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      loanId: z.string().describe('贷款 id'),
      periodNo: z.number().int().min(1).describe('期号'),
      amount: z.number().nonnegative().describe('本次还款金额（元）'),
      paidDate: z.string().optional().describe('实际还款日期 YYYY-MM-DD，缺省今天'),
      syncTransactionsToPaidAt: z
        .boolean()
        .optional()
        .describe('同步该期还款流水时间到实际还款日期（缺省 false）'),
    },
    outputSchema: { repayment: z.unknown().describe('更新后的还款计划行') },
    run: async (args, caller) => {
      const loan = await ctx.loan.findLoanEntity(args.loanId);
      await ctx.access.assertWritable(loan.ledgerId, caller.userId);
      const repayment = await ctx.loan.payRepayment(args.loanId, args.periodNo, {
        amount: args.amount,
        paidDate: args.paidDate,
        syncTransactionsToPaidAt: args.syncTransactionsToPaidAt ?? false,
      });
      return { repayment };
    },
  });

  defineTool(server, ctx, {
    name: 'repayment_undo',
    title: '撤销还款标记',
    description: '撤销某一期的还款/支出标记，恢复到按计划到期还款（管理员）',
    scope: 'admin',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.loan.findLoanEntity(args.loanId).then((l) => l.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      loanId: z.string().describe('贷款 id'),
      periodNo: z.number().int().min(1).describe('期号'),
    },
    outputSchema: { repayment: z.unknown().describe('恢复后的还款计划行') },
    run: async (args, caller) => {
      const loan = await ctx.loan.findLoanEntity(args.loanId);
      await ctx.access.assertWritable(loan.ledgerId, caller.userId);
      const repayment = await ctx.loan.undoRepayment(caller.userId, args.loanId, args.periodNo);
      return { repayment };
    },
  });

  defineTool(server, ctx, {
    name: 'loan_prepay',
    title: '提前还款',
    description: '提前还款/提前结清（管理员）。部分提前还款可选缩短期限或降低月供；金额≥结清金额则结清',
    scope: 'admin',
    annotations: { readOnly: false, destructive: true },
    audit: {
      ledgerIdFrom: (args, c) => {
        try {
          return c.loan.findLoanEntity(args.loanId).then((l) => l.ledgerId).catch(() => null);
        } catch {
          return null;
        }
      },
    },
    inputSchema: {
      loanId: z.string().describe('贷款 id'),
      amount: z.number().nonnegative().describe('提前还款金额（元）'),
      interest: z.number().nonnegative().optional().describe('提前还息金额（仅自定义贷款有意义，缺省 0）'),
      prepayDate: z.string().describe('提前还款日期 YYYY-MM-DD（不能晚于今天）'),
      mode: z.enum(['reduce_term', 'reduce_payment']).optional().describe('部分提前还款方式，缺省降低月供'),
    },
    outputSchema: { loan: z.unknown().describe('更新后的贷款') },
    run: async (args, caller) => {
      const loan = await ctx.loan.findLoanEntity(args.loanId);
      await ctx.access.assertWritable(loan.ledgerId, caller.userId);
      const updated = await ctx.loan.prepay(caller.userId, args.loanId, {
        amount: args.amount,
        interest: args.interest ?? 0,
        prepayDate: args.prepayDate,
        mode: args.mode ?? 'reduce_payment',
      });
      return { loan: updated };
    },
  });
}