import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { SCOPE_ADMIN, SCOPE_READ } from './mcp.types.js';
import { McpOAuthService } from './mcp-oauth.service.js';
import { hashToken } from './mcp.token.js';

function makeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

function makeService() {
  const prisma = {
    mcpOAuthRecord: {
      create: async () => ({}),
      findFirst: async () => null,
      update: async () => ({}),
    },
  } as unknown as PrismaService;
  return { svc: new McpOAuthService(prisma), prisma };
}

const CLIENT = 'https://claude.ai';
const REDIRECT = 'https://claude.ai/oauth/callback';

describe('McpOAuthService.assertClient（宽松域名校验）', () => {
  const { svc } = makeService();

  test('同域 https redirect 允许', () => {
    expect(() => svc.assertClient(CLIENT, REDIRECT)).not.toThrow();
  });

  test('localhost redirect 默认拒绝', () => {
    expect(() => svc.assertClient(CLIENT, 'http://localhost:5173/oauth/callback')).toThrow(
      BadRequestException,
    );
  });

  test('跨域 redirect 拒绝', () => {
    expect(() => svc.assertClient(CLIENT, 'https://evil.xyz/cb')).toThrow(BadRequestException);
  });

  test('非 https redirect 拒绝', () => {
    expect(() => svc.assertClient(CLIENT, 'http://claude.ai/cb')).toThrow(BadRequestException);
  });

  test('非 https client_id 拒绝', () => {
    expect(() => svc.assertClient('http://claude.ai', REDIRECT)).toThrow(BadRequestException);
  });
});

describe('McpOAuthService.confirm', () => {
  test('生成一次性授权码，返回 redirect 带 code+state', async () => {
    const { svc } = makeService();
    const out = await svc.confirm('user1', {
      clientId: CLIENT,
      redirectUri: REDIRECT,
      scope: SCOPE_ADMIN,
      state: 'abc123',
      codeChallenge: makeChallenge(randomBytes(32).toString('base64url')),
      codeChallengeMethod: 'S256',
    });
    expect(out.redirectUri).toContain('code=');
    expect(out.redirectUri).toContain('state=abc123');
    expect(out.redirectUri.startsWith(REDIRECT + '?')).toBe(true);
  });

  test('非法 scope 拒绝', async () => {
    const { svc } = makeService();
    await expect(
      svc.confirm('u', { clientId: CLIENT, redirectUri: REDIRECT, scope: 'admin', codeChallenge: makeChallenge('x'), codeChallengeMethod: 'S256' }),
    ).rejects.toThrow(BadRequestException);
  });

  test('非 S256 拒绝', async () => {
    const { svc } = makeService();
    await expect(
      svc.confirm('u', { clientId: CLIENT, redirectUri: REDIRECT, scope: SCOPE_READ, codeChallenge: makeChallenge('x'), codeChallengeMethod: 'plain' }),
    ).rejects.toThrow(BadRequestException);
  });

  test('codeChallenge 格式错误拒绝', async () => {
    const { svc } = makeService();
    await expect(
      svc.confirm('u', { clientId: CLIENT, redirectUri: REDIRECT, scope: SCOPE_READ, codeChallenge: 'short', codeChallengeMethod: 'S256' }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('McpOAuthService.exchangeToken', () => {
  test('正确的 verifier 签发 access token（bk_ 前缀 + 过期时间）', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const rec = {
      id: 'rec1',
      userId: 'user1',
      redirectUri: REDIRECT,
      scope: SCOPE_ADMIN,
      codeChallenge: makeChallenge(verifier),
      codeExpiresAt: new Date(Date.now() + 60_000),
      codeUsedAt: null,
    };
    const { svc, prisma } = makeService();
    prisma.mcpOAuthRecord.findFirst = async () => rec;
    const out = await svc.exchangeToken({
      grant_type: 'authorization_code',
      code: 'some-code',
      code_verifier: verifier,
      redirect_uri: REDIRECT,
    });
    expect(out.access_token).toMatch(/^bk_/);
    expect(out.token_type).toBe('Bearer');
    expect(out.expires_in).toBeGreaterThan(0);
  });

  test('错误的 verifier 拒绝', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const rec = {
      id: 'rec1', userId: 'u', redirectUri: REDIRECT, scope: SCOPE_READ,
      codeChallenge: makeChallenge(verifier),
      codeExpiresAt: new Date(Date.now() + 60_000), codeUsedAt: null,
    };
    const { svc, prisma } = makeService();
    prisma.mcpOAuthRecord.findFirst = async () => rec;
    await expect(
      svc.exchangeToken({ grant_type: 'authorization_code', code: 'x', code_verifier: 'a'.repeat(43), redirect_uri: REDIRECT }),
    ).rejects.toThrow(BadRequestException);
  });

  test('已使用的授权码拒绝（单次）', async () => {
    const rec = {
      id: 'rec1', userId: 'u', redirectUri: REDIRECT, scope: SCOPE_READ,
      codeChallenge: makeChallenge('x'), codeExpiresAt: new Date(Date.now() + 60_000), codeUsedAt: new Date(),
    };
    const { svc, prisma } = makeService();
    prisma.mcpOAuthRecord.findFirst = async () => rec;
    await expect(
      svc.exchangeToken({ grant_type: 'authorization_code', code: 'x', code_verifier: 'b'.repeat(43) }),
    ).rejects.toThrow(UnauthorizedException);
  });

  test('过期授权码拒绝', async () => {
    const rec = {
      id: 'rec1', userId: 'u', redirectUri: REDIRECT, scope: SCOPE_READ,
      codeChallenge: makeChallenge('x'), codeExpiresAt: new Date(Date.now() - 1000), codeUsedAt: null,
    };
    const { svc, prisma } = makeService();
    prisma.mcpOAuthRecord.findFirst = async () => rec;
    await expect(
      svc.exchangeToken({ grant_type: 'authorization_code', code: 'x', code_verifier: 'c'.repeat(43) }),
    ).rejects.toThrow(UnauthorizedException);
  });

  test('非 authorization_code grant_type 拒绝', async () => {
    const { svc } = makeService();
    await expect(
      svc.exchangeToken({ grant_type: 'refresh_token', code: 'x', code_verifier: 'd'.repeat(43) }),
    ).rejects.toThrow(BadRequestException);
  });
});