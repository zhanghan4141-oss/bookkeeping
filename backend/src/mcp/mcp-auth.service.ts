import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  McpCaller,
  SCOPE_ADMIN,
  SCOPE_READ,
  SCOPE_WRITE,
  SCOPES_ADMIN,
  SCOPES_READ,
  SCOPES_WRITE,
} from './mcp.types.js';
import { McpAuthError } from './mcp.errors.js';
import { hashToken } from './mcp.token.js';
import { McpRateLimitService } from './mcp-rate-limit.service.js';

/** OAuth 单档 scope → scope 数组（渐进语义：read ⊂ write ⊂ admin） */
function scopesFromOauth(scope: string): string[] {
  switch (scope) {
    case SCOPE_ADMIN:
      return SCOPES_ADMIN;
    case SCOPE_WRITE:
      return SCOPES_WRITE;
    default:
      return SCOPES_READ;
  }
}

/**
 * MCP 鉴权（阶段一快速上线：Bearer token 两种来源）
 * - JWT：现有应用登录令牌（调试/内部使用），身份为用户本人 → admin 全量 scope
 * - `bk_` Agent Token：DB 持久化、可撤销（M2 接入 McpAgentToken 表）
 * 校验结果注入 SDK `AuthInfo.extra`，工具 handler 通过 `McpAuthService.require()` 按 scope 放行。
 */
@Injectable()
export class McpAuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly rateLimit: McpRateLimitService,
  ) {}

  /** 从 Authorization header 解析调用者身份；无有效令牌返回 null（controller 返回 401） */
  async resolveAuthorization(header?: string): Promise<McpCaller | null> {
    if (!header?.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    if (!token) return null;
    if (token.startsWith('bk_')) {
      return await this.resolveAgentToken(token);
    }
    return await this.resolveJwt(token);
  }

  private async resolveJwt(token: string): Promise<McpCaller | null> {
    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: process.env.JWT_ACCESS_SECRET,
      });
      if (!payload.sub) return null;
      return {
        userId: payload.sub,
        scopes: SCOPES_ADMIN,
      };
    } catch {
      return null;
    }
  }

  private async resolveAgentToken(token: string): Promise<McpCaller | null> {
    const row = await this.prisma.mcpAgentToken.findFirst({
      where: { tokenHash: hashToken(token), revokedAt: null },
    });
    if (row) {
      // 更新最后使用时间（失败不影响校验）
      try {
        await this.prisma.mcpAgentToken.update({
          where: { id: row.id },
          data: { lastUsedAt: new Date() },
        });
      } catch {
        /* ignore */
      }
      const scopes = Array.isArray(row.scopes)
        ? (row.scopes as string[])
        : typeof row.scopes === 'string'
          ? JSON.parse(row.scopes as string)
          : [];
      return { userId: row.userId, scopes };
    }
    // OAuth 阶段二：短短期 access token（同 bk_ 前缀，未过期）
    const oauth = await this.prisma.mcpOAuthRecord.findFirst({
      where: { tokenHash: hashToken(token), tokenExpiresAt: { gt: new Date() } },
    });
    if (oauth) {
      return { userId: oauth.userId, scopes: scopesFromOauth(oauth.scope) };
    }
    return null;
  }

  /**
   * 工具执行时的 scope 校验（从 SDK 传递的 authInfo 解析）。
   * @param scope 需要的档位：read → bookkeeping:read；write → +write；admin → +admin
   */
  require(extra: RequestHandlerExtra<any, any>, scope: 'read' | 'write' | 'admin'): McpCaller {
    const ai = (extra as any).authInfo;
    const userId = ai?.extra?.userId;
    const scopes: string[] = ai?.scopes ?? [];
    if (!userId || !ai) {
      throw new McpAuthError(401, '未授权：缺少有效令牌');
    }
    const need = scope === 'read' ? SCOPE_READ : scope === 'write' ? SCOPE_WRITE : SCOPE_ADMIN;
    if (!scopes.includes(need)) {
      throw new McpAuthError(403, `权限不足：需要 scope ${need}`, [need]);
    }
    // 限流：读 60/min、写/admin 10/min（按 userId 分档窗口）
    this.rateLimit.assertQuota(userId, scope);
    return { userId, scopes };
  }
}