-- MCP OAuth 2.1（阶段二）：授权记录。一次性授权码 → 短短期 access token（bk_ 前缀共存）。
CREATE TABLE `McpOAuthRecord` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `clientId` VARCHAR(191) NOT NULL,
  `redirectUri` VARCHAR(191) NOT NULL,
  `scope` VARCHAR(191) NOT NULL,
  `state` VARCHAR(191) NULL,
  `codeChallenge` VARCHAR(191) NULL,
  `codeHash` VARCHAR(191) NULL,
  `codeExpiresAt` DATETIME(3) NULL,
  `codeUsedAt` DATETIME(3) NULL,
  `tokenHash` VARCHAR(191) NULL,
  `tokenExpiresAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `McpOAuthRecord_codeHash_key`(`codeHash`),
  UNIQUE INDEX `McpOAuthRecord_tokenHash_key`(`tokenHash`),
  INDEX `McpOAuthRecord_userId_idx`(`userId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `McpOAuthRecord` ADD CONSTRAINT `McpOAuthRecord_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;