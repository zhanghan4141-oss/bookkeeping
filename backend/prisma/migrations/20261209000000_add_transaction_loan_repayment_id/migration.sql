-- AlterTable
ALTER TABLE `Transaction` ADD COLUMN `loanRepaymentId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `Transaction_loanRepaymentId_idx` ON `Transaction`(`loanRepaymentId`);

-- AddForeignKey
ALTER TABLE `Transaction` ADD CONSTRAINT `Transaction_loanRepaymentId_fkey` FOREIGN KEY (`loanRepaymentId`) REFERENCES `LoanRepayment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
