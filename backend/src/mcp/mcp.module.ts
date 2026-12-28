import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CategoryModule } from '../category/category.module.js';
import { ExpensePlanModule } from '../expense-plan/expense-plan.module.js';
import { ImportExportModule } from '../import-export/import-export.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { LoanModule } from '../loan/loan.module.js';
import { RepaymentModule } from '../repayment/repayment.module.js';
import { SpaceModule } from '../space/space.module.js';
import { StatModule } from '../stat/stat.module.js';
import { TransactionModule } from '../transaction/transaction.module.js';
import { McpController } from './mcp.controller.js';
import { McpAuthService } from './mcp-auth.service.js';
import { McpAuditService } from './mcp-audit.service.js';
import { McpOAuthController } from './mcp-oauth.controller.js';
import { McpOAuthService } from './mcp-oauth.service.js';
import { McpRateLimitService } from './mcp-rate-limit.service.js';
import { McpServerBuilder } from './mcp-server-builder.js';
import { McpTokensController } from './mcp-tokens.controller.js';
import { McpTokensService } from './mcp-tokens.service.js';

@Module({
  imports: [
    JwtModule.register({}),
    LedgerModule,
    TransactionModule,
    CategoryModule,
    StatModule,
    LoanModule,
    RepaymentModule,
    ExpensePlanModule,
    SpaceModule,
    ImportExportModule,
  ],
  controllers: [McpController, McpTokensController, McpOAuthController],
  providers: [
    McpAuthService,
    McpAuditService,
    McpOAuthService,
    McpRateLimitService,
    McpServerBuilder,
    McpTokensService,
  ],
})
export class McpModule {}