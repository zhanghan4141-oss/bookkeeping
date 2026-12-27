// 一次性脚本：在本地 MySQL 应用 MCP Agent Token 迁移
// DATABASE_URL 从 .env 读取（Prisma 自动），不打印凭据
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS \`McpAgentToken\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`userId\` VARCHAR(191) NOT NULL,
    \`tokenHash\` VARCHAR(191) NOT NULL,
    \`name\` VARCHAR(191) NOT NULL,
    \`scopes\` JSON NOT NULL,
    \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`revokedAt\` DATETIME(3) NULL,
    \`lastUsedAt\` DATETIME(3) NULL,
    UNIQUE INDEX \`McpAgentToken_tokenHash_key\`(\`tokenHash\`),
    INDEX \`McpAgentToken_userId_idx\`(\`userId\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
  console.log('table created/verified');
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error('migration failed:', e.message);
  process.exit(1);
});