import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { defineTool } from './mcp.tool-core.js';
import { McpAuthError } from './mcp.errors.js';
import { McpCaller } from './mcp.types.js';
import type { McpToolContext } from './mcp.context.js';
import { getCurrentUserId } from '../common/request-context.js';

/** 捕获 registerTool 的伪 server */
function captureServer() {
  const calls: { name: string; config: any; cb: any }[] = [];
  const server = {
    registerTool: (name: string, config: any, cb: any) => {
      calls.push({ name, config, cb });
    },
  } as McpServer;
  return { server, calls };
}

const CALLER: McpCaller = { userId: 'u1', scopes: ['bookkeeping:read'] };

function makeCtx(opts: { granted: string[] }) {
  const audits: any[] = [];
  const ctx = {
    auth: {
      require: (_extra: any, scope: string) => {
        // 模拟真实 McpAuthService.require：按 extra.authInfo.scopes 校验
        const scopes = _extra?.authInfo?.scopes ?? opts.granted;
        const granted =
          scope === 'read'
            ? scopes.includes('bookkeeping:read')
            : scope === 'write'
              ? scopes.includes('bookkeeping:write')
              : scopes.includes('bookkeeping:admin');
        if (!granted) {
          throw new McpAuthError(403, `权限不足：需要 scope ${scope}`);
        }
        return CALLER;
      },
    },
    audit: {
      log: async (o: any) => {
        audits.push(o);
      },
    },
  } as McpToolContext;
  return { ctx, audits };
}

/** 调用工具 handler 的 extra：默认持 read 档 */
const EXTRA = { authInfo: { extra: { userId: 'u1' }, scopes: ['bookkeeping:read'] } };

describe('defineTool', () => {
  test('注册时透传名称、description、inputSchema、outputSchema 与注解', () => {
    const { server, calls } = captureServer();
    const { ctx } = makeCtx({ granted: ['bookkeeping:read'] });
    defineTool(server, ctx, {
      name: 'tx_list',
      title: '流水列表',
      description: '列出流水',
      scope: 'read',
      annotations: { readOnly: true },
      inputSchema: { ledgerId: z.string() },
      outputSchema: { transactions: z.array(z.unknown()) },
      run: async () => ({ transactions: [] }),
    });
    const c = calls[0];
    expect(c.name).toBe('tx_list');
    expect(c.config.title).toBe('流水列表');
    expect(c.config.description).toBe('列出流水');
    expect(c.config.annotations.readOnlyHint).toBe(true);
    expect(c.config.inputSchema).toBeDefined();
    expect(c.config.outputSchema).toBeDefined();
  });

  test('scope 不足 → isError，且不审计', async () => {
    const { server, calls } = captureServer();
    const { ctx, audits } = makeCtx({ granted: ['bookkeeping:read'] });
    defineTool(server, ctx, {
      name: 'need_admin',
      description: '需要 admin',
      scope: 'admin',
      annotations: { readOnly: false, destructive: true },
      inputSchema: {},
      audit: {},
      run: async () => ({ ok: true }),
    });
    const cb = calls[0].cb;
    // read 档调用需要 admin 的工具 → auth.require 抛 McpAuthError → 结构化 isError，不审计
    const r = await cb({}, EXTRA);
    expect(r.isError).toBe(true);
    expect(audits.length).toBe(0);
    const text = r.content?.[0]?.text as string;
    expect(text).toContain('权限不足');
  });

  test('成功调用 → 审计 ok + structuredContent', async () => {
    const { server, calls } = captureServer();
    const { ctx, audits } = makeCtx({ granted: ['bookkeeping:read'] });
    defineTool(server, ctx, {
      name: 'ok_tool',
      description: 'ok',
      scope: 'read',
      annotations: { readOnly: true },
      inputSchema: {},
      audit: {},
      run: async (args) => ({ ledgers: [{ id: 'l1' }] }),
    });
    const cb = calls[0].cb;
    const r = await cb({}, EXTRA);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ ledgers: [{ id: 'l1' }] });
    expect(audits).toHaveLength(1);
    expect(audits[0].resultStatus).toBe('ok');
    expect(audits[0].tool).toBe('ok_tool');
    expect(audits[0].userId).toBe('u1');
  });

  test('运行抛错 → 审计 error + isError，不审计 McpAuthError', async () => {
    const { server, calls } = captureServer();
    const { ctx, audits } = makeCtx({ granted: ['bookkeeping:read'] });

    defineTool(server, ctx, {
      name: 'err_tool',
      description: 'err',
      scope: 'read',
      annotations: { readOnly: false, destructive: true },
      inputSchema: {},
      audit: {},
      run: async () => {
        throw new Error('xxx 坏了');
      },
    });
    const r1 = await calls[0].cb({}, EXTRA);
    expect(r1.isError).toBe(true);
    expect((r1.content?.[0]?.text as string)).toContain('xxx 坏了');
    expect(audits).toHaveLength(1);
    expect(audits[0].resultStatus).toBe('error');

    defineTool(server, ctx, {
      name: 'auth_tool',
      description: 'auth',
      scope: 'admin',
      annotations: { readOnly: false, destructive: true },
      inputSchema: {},
      audit: {},
      run: async () => ({ ok: true }),
    });
    await calls[1].cb({}, EXTRA); // 缺 admin scope → McpAuthError
    expect(audits).toHaveLength(1); // 仍只有 err_tool 一条，McpAuthError 不审计
  });

  test('run 内 getCurrentUserId 返回 caller.userId（批量审计 before 快照依赖）', async () => {
    const { server, calls } = captureServer();
    const { ctx } = makeCtx({ granted: ['bookkeeping:read'] });
    let seenUserId: string | undefined;
    defineTool(server, ctx, {
      name: 'ctx_tool',
      description: 'ctx',
      scope: 'read',
      annotations: { readOnly: true },
      inputSchema: {},
      run: async () => {
        seenUserId = getCurrentUserId();
        return { ok: true };
      },
    });
    await calls[0].cb({}, EXTRA);
    expect(seenUserId).toBe('u1');
  });

  test('写工具摘要含关键参数（ledgerId/金额/类型）', async () => {
    const { server, calls } = captureServer();
    const { ctx, audits } = makeCtx({ granted: ['bookkeeping:read'] });
    defineTool(server, ctx, {
      name: 'tx_create',
      description: 'create',
      scope: 'read',
      annotations: { readOnly: false, destructive: true },
      inputSchema: {},
      audit: {},
      run: async () => ({ transaction: {} }),
    });
    const cb = calls[0].cb;
    await cb(
      { ledgerId: 'ledger-12345678', amount: 12.5, type: 'expense' },
      EXTRA,
    );
    expect(audits[0].summary).toContain('账本=ledger-1');
    expect(audits[0].summary).toContain('金额=12.5');
    expect(audits[0].summary).toContain('类型=expense');
  });
});