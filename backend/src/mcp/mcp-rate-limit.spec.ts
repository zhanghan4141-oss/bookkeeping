import { McpRateLimitService } from './mcp-rate-limit.service.js';
import { McpAuthError } from './mcp.errors.js';

describe('McpRateLimitService', () => {
  test('read 档前 60 次放行，第 61 次超限', () => {
    const svc = new McpRateLimitService();
    const uid = 'user-rate-1';
    for (let i = 0; i < 60; i++) {
      expect(svc.consume(uid, 'read')).toBe(true);
    }
    expect(svc.consume(uid, 'read')).toBe(false);
    expect(svc.consume(uid, 'read')).toBe(false);
  });

  test('write/admin 档上限 10 次', () => {
    const svc = new McpRateLimitService();
    const uid = 'user-rate-2';
    for (let i = 0; i < 10; i++) {
      expect(svc.consume(uid, 'write')).toBe(true);
    }
    expect(svc.consume(uid, 'write')).toBe(false);
  });

  test('不同档位独立计数', () => {
    const svc = new McpRateLimitService();
    const uid = 'user-rate-3';
    for (let i = 0; i < 60; i++) svc.consume(uid, 'read');
    // read 超限不影响 write
    expect(svc.consume(uid, 'write')).toBe(true);
  });

  test('不同用户独立计数', () => {
    const svc = new McpRateLimitService();
    for (let i = 0; i < 60; i++) svc.consume('user-a', 'read');
    expect(svc.consume('user-b', 'read')).toBe(true);
  });

  test('assertQuota 超限抛 McpAuthError(403)', () => {
    const svc = new McpRateLimitService();
    const uid = 'user-rate-4';
    for (let i = 0; i < 60; i++) svc.consume(uid, 'read');
    expect(() => svc.assertQuota(uid, 'read')).toThrow(McpAuthError);
    try {
      svc.assertQuota(uid, 'read');
    } catch (e) {
      expect((e as McpAuthError).status).toBe(403);
    }
  });
});