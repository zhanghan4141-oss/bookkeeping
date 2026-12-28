-- MCP OAuth 动态客户端注册（RFC 7591）：MCP Remote 客户端首次连接自动注册 client_id + redirect_uris
CREATE TABLE `McpOAuthClient` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NULL,
  `redirectUris` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;