import { BadRequestException } from '@nestjs/common';
import { generateAgentToken, hashToken, TOKEN_PREFIX } from './mcp.token.js';
import { normalizeScopes } from './mcp-tokens.service.js';
import {
  SCOPE_ADMIN,
  SCOPE_READ,
  SCOPE_WRITE,
  SCOPES_ADMIN,
  SCOPES_READ,
  SCOPES_WRITE,
} from './mcp.types.js';

describe('mcp.token', () => {
  test('generateAgentToken 带 bk_ 前缀并足够长', () => {
    const t = generateAgentToken();
    expect(t.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(t.length).toBeGreaterThan(30);
  });

  test('hashToken 是 sha256 hex 且不含明文', () => {
    const t = generateAgentToken();
    const h = hashToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
  });

  test('同一明文 hash 一致、不同明文不同', () => {
    expect(hashToken('abc')).toBe(hashToken('abc'));
    expect(hashToken('abc')).not.toBe(hashToken('abd'));
  });
});

describe('normalizeScopes', () => {
  test('read 幂等返回 read', () => {
    expect(normalizeScopes([SCOPE_READ])).toEqual(SCOPES_READ);
  });

  test('write 隐含 read', () => {
    expect(normalizeScopes([SCOPE_WRITE])).toEqual(SCOPES_WRITE);
    expect(normalizeScopes([SCOPE_READ, SCOPE_WRITE])).toEqual(SCOPES_WRITE);
  });

  test('admin 隐含全部', () => {
    expect(normalizeScopes([SCOPE_ADMIN])).toEqual(SCOPES_ADMIN);
    expect(normalizeScopes([SCOPE_ADMIN, SCOPE_READ])).toEqual(SCOPES_ADMIN);
  });

  test('非法 scope 拒绝', () => {
    expect(() => normalizeScopes(['shop:read'])).toThrow(BadRequestException);
  });

  test('空数组拒绝', () => {
    expect(() => normalizeScopes([])).toThrow(BadRequestException);
  });
});