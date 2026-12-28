import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SCOPE_ADMIN,
  SCOPE_READ,
  SCOPE_WRITE,
} from './mcp.types.js';
import { generateAgentToken, hashToken } from './mcp.token.js';
import type { ConfirmAuthDto, TokenRequestDto } from './dto/mcp-oauth.dto.js';

const VALID_SCOPES = new Set([SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN]);
const CODE_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43,128}$/;

interface OAuthClientConfig {
  clientId: string;
  redirectUris: string[];
}

/** 解析 env OAUTH_CLIENTS（JSON 数组：精确 client_id → redirectUris 注册表） */
function clientsFromEnv(): OAuthClientConfig[] {
  const raw = process.env.OAUTH_CLIENTS;
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as OAuthClientConfig[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * 解析 URL 的 host + scheme；无效 URL 返回 null
 */
function parseUrl(u: string): { host: string; scheme: string } | null {
  try {
    const p = new URL(u);
    const scheme = p.protocol.replace(':', '');
    if (scheme !== 'http' && scheme !== 'https') return null;
    return { host: p.host, scheme };
  } catch {
    return null;
  }
}

/**
 * OAuth 2.1（阶段二）：
 * - 客户端校验：env OAUTH_CLIENTS 精确注册 → 否则宽松域名校验（client_id 域名 == redirect_uri 域名）
 * - PKCE S256 强制：confirm 存 codeChallenge；token 阶段比对 code_verifier
 * - 一次性授权码（10 分钟）→ 短短期 access token（bk_ 前缀，与 Agent Token 并存）
 */
@Injectable()
export class McpOAuthService {
  constructor(private readonly prisma: PrismaService) {}

  private codeTtlMs(): number {
    return (Number(process.env.OAUTH_CODE_TTL_SECONDS) || 600) * 1000;
  }

  private tokenTtlSeconds(): number {
    return Number(process.env.OAUTH_TOKEN_TTL_SECONDS) || 86400;
  }

  private allowLocalhost(): boolean {
    return process.env.OAUTH_ALLOW_LOCALHOST_REDIRECT === 'true';
  }

  /** 校验 client_id/redirect_uri（域名校验 + 精确注册） */
  assertClient(clientId: string, redirectUri: string): void {
    if (!clientId || !redirectUri) {
      throw new BadRequestException('缺少 client_id 或 redirect_uri');
    }
    const configured = clientsFromEnv();
    if (configured.length > 0) {
      const client = configured.find((c) => c.clientId === clientId);
      if (!client) throw new BadRequestException('未知的客户端（client_id 未注册）');
      if (!client.redirectUris.includes(redirectUri)) {
        throw new BadRequestException('redirect_uri 未注册');
      }
      return;
    }
    // 宽松域名校验：client_id 与 redirect_uri 同域
    const ci = parseUrl(clientId);
    const ri = parseUrl(redirectUri);
    if (!ci || !ri) throw new BadRequestException('client_id / redirect_uri 必须是合法 URL');
    const allowLocal = this.allowLocalhost();
    if (ri.host === 'localhost' && !allowLocal) {
      throw new BadRequestException('拒绝 localhost redirect_uri');
    }
    if (ri.scheme !== 'https' && !(allowLocal && ri.host === 'localhost')) {
      throw new BadRequestException('redirect_uri 必须使用 https');
    }
    if (!allowLocal && ci.scheme !== 'https') {
      throw new BadRequestException('client_id 必须使用 https');
    }
    if (ci.host !== ri.host) {
      throw new BadRequestException('redirect_uri 域名必须与 client_id 域一致');
    }
  }

  /** scope 校验：仅三档单值 */
  private assertScope(scope: string): string {
    if (!VALID_SCOPES.has(scope)) {
      throw new BadRequestException('scope 必须是 read / write / admin');
    }
    return scope;
  }

  /**
   * 授权确认（前端授权页同意后，带登录态 JWT 调用）：
   * 校验客户端 + PKCE，签发一次性授权码并保存，返回带 code/state 的跳转 URL。
   */
  async confirm(userId: string, input: ConfirmAuthDto) {
    const scope = this.assertScope(input.scope);
    this.assertClient(input.clientId, input.redirectUri);

    if (input.codeChallengeMethod !== 'S256') {
      throw new BadRequestException('仅支持 PKCE S256');
    }
    if (!CODE_CHALLENGE_RE.test(input.codeChallenge ?? '')) {
      throw new BadRequestException('code_challenge 格式无效');
    }

    const code = randomBytes(32).toString('base64url');
    const now = new Date();
    await this.prisma.mcpOAuthRecord.create({
      data: {
        userId,
        clientId: input.clientId,
        redirectUri: input.redirectUri,
        scope,
        state: input.state ?? null,
        codeChallenge: input.codeChallenge,
        codeHash: hashToken(code),
        codeExpiresAt: new Date(now.getTime() + this.codeTtlMs()),
        createdAt: now,
        updatedAt: now,
      },
    });

    const sep = input.redirectUri.includes('?') ? '&' : '?';
    let redirect = `${input.redirectUri}${sep}code=${code}`;
    if (input.state) redirect += `&state=${input.state}`;
    return { redirectUri: redirect };
  }

  /**
   * token 端点：授权码 + code_verifier 换 access token。
   * 授权码一次性（codeUsedAt）；access token 为 `bk_` 前缀短短期，存 sha256 + 过期时间。
   */
  async exchangeToken(input: TokenRequestDto) {
    if (input.grant_type !== 'authorization_code') {
      throw new BadRequestException('grant_type 必须为 authorization_code');
    }
    if (!input.code || !input.code_verifier) {
      throw new BadRequestException('缺少 code 或 code_verifier');
    }
    const rec = await this.prisma.mcpOAuthRecord.findFirst({
      where: { codeHash: hashToken(input.code) },
    });
    if (!rec || !rec.codeExpiresAt || rec.codeExpiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('授权码无效或已过期');
    }
    if (rec.codeUsedAt) {
      throw new UnauthorizedException('授权码已使用');
    }
    if (input.redirect_uri && input.redirect_uri !== rec.redirectUri) {
      throw new BadRequestException('redirect_uri 与授权时不一致');
    }

    // PKCE S256：code_verifier 派生出的挑战必须等于授权时的 code_challenge
    const derived = createHash('sha256').update(input.code_verifier, 'utf8').digest('base64url');
    if (!rec.codeChallenge || derived !== rec.codeChallenge) {
      throw new BadRequestException('code_verifier 校验失败');
    }

    const token = generateAgentToken();
    const ttlSec = this.tokenTtlSeconds();
    const now = new Date();
    await this.prisma.mcpOAuthRecord.update({
      where: { id: rec.id },
      data: {
        codeUsedAt: now,
        tokenHash: hashToken(token),
        tokenExpiresAt: new Date(now.getTime() + ttlSec * 1000),
        updatedAt: now,
      },
    });

    return {
      access_token: token,
      token_type: 'Bearer',
      scope: rec.scope,
      expires_in: ttlSec,
    };
  }
}