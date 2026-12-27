import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpToolContext } from '../mcp.context.js';
import { defineTool } from '../mcp.tool-core.js';

/** 导出工具（scope read；viewer 不可导出，防数据完整副本外泄） */
export function registerExportTools(server: McpServer, ctx: McpToolContext) {
  defineTool(server, ctx, {
    name: 'transaction_export',
    title: '导出流水',
    description: '导出某账本某月的流水 Excel（xlsx，base64 返回，viewer 不可导出）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      ledgerId: z.string().describe('账本 id'),
      month: z.string().describe('月份 YYYY-MM'),
    },
    outputSchema: { filename: z.string(), month: z.string(), base64: z.string().describe('xlsx base64') },
    run: async (args, caller) => {
      await ctx.access.assertNotViewer(args.ledgerId, caller.userId);
      const { buffer, filename } = await ctx.importExport.exportTransactions(
        args.ledgerId,
        args.month,
      );
      return { filename, month: args.month, base64: buffer.toString('base64') };
    },
  });

  defineTool(server, ctx, {
    name: 'loan_plan_export',
    title: '导出还款计划',
    description: '导出某笔贷款的还款计划 Excel（xlsx，base64 返回，viewer 不可导出）',
    scope: 'read',
    annotations: { readOnly: true },
    inputSchema: {
      loanId: z.string().describe('贷款 id'),
    },
    outputSchema: { filename: z.string(), base64: z.string().describe('xlsx base64') },
    run: async (args, caller) => {
      const loan = await ctx.loan.findLoanEntity(args.loanId);
      await ctx.access.assertNotViewer(loan.ledgerId, caller.userId);
      const { buffer, filename } = await ctx.importExport.exportLoan(args.loanId);
      return { filename, base64: buffer.toString('base64') };
    },
  });
}