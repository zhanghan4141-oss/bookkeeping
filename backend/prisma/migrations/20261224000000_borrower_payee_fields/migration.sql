-- 贷款人（还款对象姓名）与支出计划还款卡号
ALTER TABLE `Loan` ADD COLUMN `borrowerName` VARCHAR(64) NULL COMMENT '贷款人（还款对象姓名）' AFTER `repaymentCardNo`;
ALTER TABLE `ExpensePlan` ADD COLUMN `payeeName` VARCHAR(64) NULL COMMENT '贷款人（收款对象姓名）' AFTER `note`;
ALTER TABLE `ExpensePlan` ADD COLUMN `repaymentCardNo` VARCHAR(32) NULL COMMENT '还款卡号' AFTER `payeeName`;
