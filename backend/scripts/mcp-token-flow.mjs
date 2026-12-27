import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = process.env.BK_TOKEN;
const port = process.env.BK_PORT ?? '3001';
const base = `http://localhost:${port}/api/mcp`;
const api = `http://localhost:${port}/api`;

async function apiCall(path, opts = {}) {
  const r = await fetch(`${api}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: r.status, body: await r.text() };
}

async function mcpList(tok) {
  const transport = new StreamableHTTPClientTransport(new URL(base), {
    requestInit: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const client = new Client({ name: 'bk-mcp-token-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const r = await client.listTools();
    return { n: r.tools.length, names: r.tools.map((t) => t.name) };
  } finally {
    await client.close();
  }
}

async function mcpLedgers(tok) {
  const transport = new StreamableHTTPClientTransport(new URL(base), {
    requestInit: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const client = new Client({ name: 'bk-mcp-token-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const r = await client.callTool({ name: 'ledger_list', arguments: {} });
    return JSON.stringify(r.structuredContent ?? r.content);
  } finally {
    await client.close();
  }
}

// 1. 创建 read token
const created = await apiCall('/mcp-tokens', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: JSON.stringify({ name: 'claude-desktop-test', scopes: ['bookkeeping:read'] }),
});
console.log('create status:', created.status);
const createdBody = JSON.parse(created.body);
const agentToken = createdBody.token;
console.log('created token prefix:', agentToken?.slice(0, 9) + '...', 'scopes:', createdBody.scopes);

// 2. 用 agent token 调 tools/list 和 ledger_list
const list = await mcpList(agentToken);
console.log('agent token tools/list:', list.n, 'tools');
const ledgers = await mcpLedgers(agentToken);
console.log('agent token ledger_list:', ledgers);

// 3. token 列表应有 1 条
const listRes = await apiCall('/mcp-tokens', { headers: { Authorization: `Bearer ${token}` } });
const rows = JSON.parse(listRes.body);
console.log('token list:', rows.length, 'rows, first name:', rows[0]?.name, 'revoked:', rows[0]?.revoked);
const tokenId = rows[0]?.id;

// 4. 撤销
const revoked = await apiCall(`/mcp-tokens/${tokenId}`, {
  method: 'DELETE',
  headers: { Authorization: `Bearer ${token}` },
});
console.log('revoke status:', revoked.status);

// 5. 撤销后再用 agent token → 应失败
try {
  const after = await mcpList(agentToken);
  console.log('after revoke tools/list (should fail):', after);
} catch (e) {
  console.log('after revoke failed as expected:', String(e.message ?? e).slice(0, 120));
}