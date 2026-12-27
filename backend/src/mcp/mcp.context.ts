import type { LedgerAccessService } from '../common/access/ledger-access.service.js';
import type { CategoryService } from '../category/category.service.js';
import type { ExpensePlanService } from '../expense-plan/expense-plan.service.js';
import type { ImportExportService } from '../import-export/import-export.service.js';
import type { LedgerService } from '../ledger/ledger.service.js';
import type { LoanService } from '../loan/loan.service.js';
import type { RepaymentService } from '../repayment/repayment.service.js';
import type { SpaceService } from '../space/space.service.js';
import type { StatService } from '../stat/stat.service.js';
import type { TransactionService } from '../transaction/transaction.service.js';
import type { McpAuthService } from './mcp-auth.service.js';
import type { McpAuditService } from './mcp-audit.service.js';

/** 工具注册上下文：复用现有 service，不新增任何绕过（归属校验均由 access 或 service 内部执行） */
export interface McpToolContext {
  auth: McpAuthService;
  audit: McpAuditService;
  access: LedgerAccessService;
  ledger: LedgerService;
  transaction: TransactionService;
  category: CategoryService;
  stat: StatService;
  loan: LoanService;
  repayment: RepaymentService;
  expensePlan: ExpensePlanService;
  space: SpaceService;
  importExport: ImportExportService;
}