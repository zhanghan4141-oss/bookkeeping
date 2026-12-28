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
    mcpOAuthClient: {
      findUnique: async () => null,
      create: async () => ({}),
    },
  } as unknown as PrismaService;
  return { svc: new McpOAuthService(prisma), prisma };
}

const CLIENT = 'https://claude.ai';
const REDIRECT = 'https://claude.ai/oauth/callback';

describe('McpOAuthService.assertClient（宽松域名校验）', () => {
  const { svc } = makeService();

  test('同域 https redirect 允许', async () => {
    await expect(svc.assertClient(CLIENT, REDIRECT)).resolves.toBeUndefined();
  });

  test('localhost redirect 默认拒绝', async () => {
    await expect(svc.assertClient(CLIENT, 'http://localhost:5173/oauth/callback')).rejects.toThrow(
      BadRequestException,
    );
  });

  test('跨域 redirect 拒绝', async () => {
    await expect(svc.assertClient(CLIENT, 'https://evil.xyz/cb')).rejects.toThrow(BadRequestException);
  });

  test('非 https redirect 拒绝', async () => {
    await expect(svc.assertClient(CLIENT, 'http://claude.ai/cb')).rejects.toThrow(BadRequestException);
  });

  test('非 https client_id 拒绝', async () => {
    await expect(svc.assertClient('http://claude.ai', REDIRECT)).rejects.toThrow(BadRequestException);
  });
});

describe('McpOAuthService.registerClient / 动态客户端', () => {
  test('注册返回 client_id + 绑定 redirect_uris（token 端点 auth none）', async () => {
    const { svc } = makeService();
    const out = await svc.registerClient({
      client_name: 'claude-desktop',
      redirect_uris: ['https://claude.ai/oauth/callback'],
      token_endpoint_auth_method: 'none',
    });
    expect(out.client_id).toBeTruthy();
    expect(out.redirect_uris).toEqual(['https://claude.ai/oauth/callback']);
    expect(out.token_endpoint_auth_method).toContain('none');
  });

  test('兼容 RFC 7591 数组形式的 token_endpoint_auth_method（客户端实际发送 ["none"]）', async () => {
    const { svc } = makeService();
    const out = await svc.registerClient({
      redirect_uris: ['http://127.0.0.1:41415/callback'],
      token_endpoint_auth_method: ['none'],
    });
    expect(out.client_id).toBeTruthy();
    expect(out.token_endpoint_auth_method).toEqual(['none']);
  });

  test('兼容数组内含非 none 的 token_endpoint_auth_method 拒绝', async () => {
    const { svc } = makeService();
    await expect(
      svc.registerClient({
        redirect_uris: ['http://127.0.0.1:41415/callback'],
        token_endpoint_auth_method: ['none', 'client_secret_basic'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  test('拒绝非 none 的 token_endpoint_auth_method', async () => {
    const { svc } = makeService();
    await expect(
      svc.registerClient({
        redirect_uris: ['https://claude.ai/cb'],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  test('拒绝空 redirect_uris', async () => {
    const { svc } = makeService();
    await expect(svc.registerClient({ redirect_uris: [] })).rejects.toThrow(BadRequestException);
  });

  test('允许本地回环 redirect_uri（Claude Code 原生回调）', async () => {
    const { svc } = makeService();
    const out = await svc.registerClient({
      redirect_uris: ['http://localhost:5173/oauth/redirect'],
    });
    expect(out.client_id).toBeTruthy();
  });

  test('非 https 且非回环 redirect_uri 拒绝', async () => {
    const { svc } = makeService();
    await expect(
      svc.registerClient({ redirect_uris: ['http://example.com/cb'] }),
    ).rejects.toThrow(BadRequestException);
  });

  test('动态 client_id：已注册 redirect 允许、未注册拒绝', async () => {
    const { svc, prisma } = makeService();
    prisma.mcpOAuthClient.findUnique = async ({ where }: any) =>
      where.id === 'abc123' ? { id: 'abc123', redirectUris: ['https://claude.ai/oauth/callback'] } : null;
    await expect(svc.assertClient('abc123', 'https://claude.ai/oauth/callback')).resolves.toBeUndefined();
    await expect(svc.assertClient('abc123', 'https://other.io/cb')).rejects.toThrow(BadRequestException);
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
    // RFC 9207：授权回跳须携带 iss，等于 authorization server issuer
    expect(out.redirectUri).toContain(`iss=${encodeURIComponent('https://bookkeeping.zhangyuning.xyz')}`);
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