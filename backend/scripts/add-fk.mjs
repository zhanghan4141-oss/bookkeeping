import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  try {
    await prisma.$executeRawUnsafe('ALTER TABLE `McpAgentToken` ADD CONSTRAINT `McpAgentToken_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE');
    console.log('fk added');
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    if (msg.includes('Duplicate')) {
      console.log('fk already exists');
    } else {
      console.log('fk error:', msg.slice(0, 160));
    }
  }
  await prisma.$disconnect();
}
main();