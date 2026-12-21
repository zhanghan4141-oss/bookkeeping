import { Module } from '@nestjs/common';
import { ImportExportController } from './import-export.controller.js';
import { ImportExportService } from './import-export.service.js';
import { LoanModule } from '../loan/loan.module.js';

@Module({
  imports: [LoanModule],
  controllers: [ImportExportController],
  providers: [ImportExportService],
  exports: [ImportExportService],
})
export class ImportExportModule {}
