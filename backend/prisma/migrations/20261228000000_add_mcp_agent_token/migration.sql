-- MCP Agent Token（AI 宿主接入凭据：明文仅返回一次，库存 sha256 hash，可撤销）
CREATE TABLE `McpAgentToken` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `scopes` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `revokedAt` DATETIME(3) NULL,
  `lastUsedAt` DATETIME(3) NULL,
  UNIQUE INDEX `McpAgentToken_tokenHash_key`(`tokenHash`),
  INDEX `McpAgentToken_userId_idx`(`userId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `McpAgentToken` ADD CONSTRAINT `McpAgentToken_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
