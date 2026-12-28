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

/** OAUTH_ISSUER：OAuth 服务器标识（与 main.ts 元数据一致）。授权回跳须携带 iss（RFC 9207）。 */
function issUrl(): string {
  return process.env.OAUTH_ISSUER ?? 'https://bookkeeping.zhangyuning.xyz';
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
 * 解析 URL 的 host（不含端口）+ scheme；无效 URL 返回 null
 */
function parseUrl(u: string): { host: string; scheme: string } | null {
  try {
    const p = new URL(u);
    const scheme = p.protocol.replace(':', '');
    if (scheme !== 'http' && scheme !== 'https') return null;
    return { host: p.hostname, scheme };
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

  /** 校验 client_id/redirect_uri：动态注册客户端（优先）→ env 精确注册 → 宽松域名校验 */
  async assertClient(clientId: string, redirectUri: string): Promise<void> {
    if (!clientId || !redirectUri) {
      throw new BadRequestException('缺少 client_id 或 redirect_uri');
    }
    // 1) RFC 7591 动态注册客户端（client_id 非 URL 形式，DB 精确匹配）
    if (!/^https?:\/\//i.test(clientId)) {
      const reg = await this.prisma.mcpOAuthClient.findUnique({ where: { id: clientId } });
      if (reg) {
        const uris = this.readRedirectUris(reg.redirectUris);
        if (!uris.includes(redirectUri)) {
          throw new BadRequestException('redirect_uri 与该客户端注册不一致');
        }
        return;
      }
    }
    // 2) env OAUTH_CLIENTS 精确注册
    const configured = clientsFromEnv();
    if (configured.length > 0) {
      const client = configured.find((c) => c.clientId === clientId);
      if (!client) throw new BadRequestException('未知的客户端（client_id 未注册）');
      if (!client.redirectUris.includes(redirectUri)) {
        throw new BadRequestException('redirect_uri 未注册');
      }
      return;
    }
    // 3) 宽松域名校验：client_id 与 redirect_uri 同域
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

  /**
   * RFC 7591 动态客户端注册（MCP Remote 客户端首次连接调用）：
   * 生成 client_id + 记录 redirect_uris，返回注册响应。
   */
  async registerClient(input: {
    client_name?: string;
    redirect_uris: string[];
    grant_types?: string[];
    token_endpoint_auth_method?: string | string[];
  }): Promise<Record<string, unknown>> {
    const authMethods = Array.isArray(input.token_endpoint_auth_method)
      ? input.token_endpoint_auth_method
      : input.token_endpoint_auth_method !== undefined
        ? [input.token_endpoint_auth_method]
        : [];
    // RFC 7591：token_endpoint_auth_method 为数组；兼容字符串形式。仅允许 none（PKCE 公开客户端）
    if (authMethods.length > 0 && !authMethods.every((m) => m === 'none')) {
      throw new BadRequestException('仅支持 token_endpoint_auth_method=none（PKCE 公开客户端）');
    }
    if (input.grant_types && !input.grant_types.includes('authorization_code')) {
      throw new BadRequestException('仅支持 authorization_code 授权模式');
    }
    const uris = Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
    if (uris.length === 0) {
      throw new BadRequestException('redirect_uris 不能为空');
    }
    // 动态注册允许 native 客户端本地回环回调（RFC 8252 §7.3：localhost），其余必须 https
    const LOOPBACK = ['localhost', '127.0.0.1', '::1'];
    for (const u of uris) {
      const p = parseUrl(u);
      if (!p) throw new BadRequestException(`redirect_uri 无效：${u}`);
      if (!LOOPBACK.includes(p.host) && p.scheme !== 'https') {
        throw new BadRequestException(`redirect_uri 必须是 https：${u}`);
      }
    }
    const clientId = randomBytes(16).toString('base64url');
    await this.prisma.mcpOAuthClient.create({
      data: {
        id: clientId,
        name: input.client_name?.slice(0, 191) ?? null,
        redirectUris: uris,
      },
    });
    return {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: uris,
      grant_types: ['authorization_code'],
      // RFC 7591 客户端元数据中 token_endpoint_auth_method 是字符串；Claude Code SDK 校验注册响应期望字符串
      token_endpoint_auth_method: 'none',
    };
  }

  private readRedirectUris(json: unknown): string[] {
    if (Array.isArray(json)) return json as string[];
    if (typeof json === 'string') {
      try {
        const a = JSON.parse(json);
        return Array.isArray(a) ? (a as string[]) : [];
      } catch {
        return [];
      }
    }
    return [];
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
    await this.assertClient(input.clientId, input.redirectUri);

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
    // RFC 9207：授权响应携带 iss，等于 authorization server issuer（Claude Code v2.1.323+ 校验）
    redirect += `&iss=${encodeURIComponent(issUrl())}`;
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