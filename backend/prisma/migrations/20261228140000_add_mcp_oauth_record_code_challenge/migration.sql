-- MCP OAuth 修正：McpOAuthRecord 补 codeChallenge 列（PKCE S256 挑战值）
-- 旧迁移 20261228120000 遗漏此列，生产 migrate deploy 建出的表缺列导致 confirm 500。
-- 补列：VARCHAR(191) NULL，与 prisma/schema.prisma McpOAuthRecord.codeChallenge 一致。
ALTER TABLE `McpOAuthRecord` ADD COLUMN `codeChallenge` VARCHAR(191) NULL;