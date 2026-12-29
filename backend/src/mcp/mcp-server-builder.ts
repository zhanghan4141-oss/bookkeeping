import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { LedgerAccessService } from '../common/access/ledger-access.service.js';
import { CategoryService } from '../category/category.service.js';
import { ExpensePlanService } from '../expense-plan/expense-plan.service.js';
import { ImportExportService } from '../import-export/import-export.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { LoanService } from '../loan/loan.service.js';
import { RepaymentService } from '../repayment/repayment.service.js';
import { SpaceService } from '../space/space.service.js';
import { StatService } from '../stat/stat.service.js';
import { TransactionService } from '../transaction/transaction.service.js';
import { McpAuthService } from './mcp-auth.service.js';
import { McpAuditService } from './mcp-audit.service.js';
import { McpToolContext } from './mcp.context.js';
import { registerExpensePlanTools } from './mcp.tools/expense-plan.tools.js';
import { registerExpensePlanWriteTools } from './mcp.tools/expense-plan-write.tools.js';
import { registerExportTools } from './mcp.tools/export.tools.js';
import { registerLedgerTools } from './mcp.tools/ledger.tools.js';
import { registerLedgerWriteTools } from './mcp.tools/ledger-write.tools.js';
import { registerLoanTools } from './mcp.tools/loan.tools.js';
import { registerLoanWriteTools } from './mcp.tools/loan-write.tools.js';
import { registerStatTools } from './mcp.tools/stat.tools.js';
import { registerTransactionWriteTools } from './mcp.tools/transaction-write.tools.js';
import { registerTransactionTools } from './mcp.tools/transaction.tools.js';

@Injectable()
export class McpServerBuilder {
  constructor(
    private readonly auth: McpAuthService,
    private readonly audit: McpAuditService,
    private readonly access: LedgerAccessService,
    private readonly ledger: LedgerService,
    private readonly transaction: TransactionService,
    private readonly category: CategoryService,
    private readonly stat: StatService,
    private readonly loan: LoanService,
    private readonly repayment: RepaymentService,
    private readonly expensePlan: ExpensePlanService,
    private readonly space: SpaceService,
    private readonly importExport: ImportExportService,
  ) {}

  /** 构建一个全新 McpServer（每请求独立实例，避免共享 transport 状态） */
  async build(): Promise<McpServer> {
    const server = new McpServer({ name: 'bookkeeping', version: '1.0.0' });

    const ctx: McpToolContext = {
      auth: this.auth,
      audit: this.audit,
      access: this.access,
      ledger: this.ledger,
      transaction: this.transaction,
      category: this.category,
      stat: this.stat,
      loan: this.loan,
      repayment: this.repayment,
      expensePlan: this.expensePlan,
      space: this.space,
      importExport: this.importExport,
    };

    registerLedgerTools(server, ctx);
    registerLedgerWriteTools(server, ctx);
    registerTransactionTools(server, ctx);
    registerStatTools(server, ctx);
    registerLoanTools(server, ctx);
    registerExpensePlanTools(server, ctx);
    registerExportTools(server, ctx);
    registerTransactionWriteTools(server, ctx);
    registerLoanWriteTools(server, ctx);
    registerExpensePlanWriteTools(server, ctx);

    return server;
  }
}