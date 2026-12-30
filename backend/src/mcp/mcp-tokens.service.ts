import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { generateAgentToken, hashToken } from './mcp.token.js';
import {
  SCOPE_ADMIN,
  SCOPE_READ,
  SCOPE_WRITE,
  SCOPES_ADMIN,
  SCOPES_READ,
  SCOPES_WRITE,
} from './mcp.types.js';

const VALID_SCOPES = new Set([SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN]);

/** 校验 scope 列表：合法 + 最小权限（write 必含 read，admin 必含全部） */
export function normalizeScopes(scopes: string[]): string[] {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new BadRequestException('至少选择一个权限范围');
  }
  for (const s of scopes) {
    if (!VALID_SCOPES.has(s)) {
      throw new BadRequestException(`无效的权限范围：${s}`);
    }
  }
  // 幂等规范化：read ⊂ write ⊂ admin（写=read+write，管理=全部）
  if (scopes.includes(SCOPE_ADMIN)) return SCOPES_ADMIN;
  if (scopes.includes(SCOPE_WRITE)) return SCOPES_WRITE;
  return SCOPES_READ;
}

@Injectable()
export class McpTokensService {
  constructor(private readonly prisma: PrismaService) {}

  /** 创建 token：明文仅此一次返回，库存 sha256 */
  async create(userId: string, name: string, scopes: string[]) {
    const normalized = normalizeScopes(scopes);
    const token = generateAgentToken();
    await this.prisma.mcpAgentToken.create({
      data: {
        userId,
        name: name.trim() || '未命名',
        tokenHash: hashToken(token),
        scopes: normalized,
      },
    });
    return { token, scopes: normalized };
  }

  /** 我的 token 列表（不含明文） */
  async list(userId: string) {
    const rows = await this.prisma.mcpAgentToken.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : [],
      createdAt: r.createdAt,
      lastUsedAt: r.lastUsedAt,
      revokedAt: r.revokedAt,
      revoked: r.revokedAt != null,
    }));
  }

  /** 撤销（幂等：已撤销/不存在均可成功返回） */
  async revoke(userId: string, id: string) {
    await this.prisma.mcpAgentToken.updateMany({
      where: { id, userId },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  /** 硬删除（仅允许删除已撤销的记录，防止误删有效 token） */
  async remove(userId: string, id: string) {
    await this.prisma.mcpAgentToken.deleteMany({
      where: { id, userId, revokedAt: { not: null } },
    });
    return { success: true };
  }
}