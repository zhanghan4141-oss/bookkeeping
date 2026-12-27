import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = process.env.BK_TOKEN;
const port = process.env.BK_PORT ?? '3001';
const base = `http://localhost:${port}/api/mcp`;
const api = `http://localhost:${port}/api`;

async function call(name, args = {}) {
  const transport = new StreamableHTTPClientTransport(new URL(base), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: 'bk-mcp-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const r = await client.callTool({ name, arguments: args });
    console.log(`--- ${name}:`, JSON.stringify(r.structuredContent ?? r.content));
  } finally {
    await client.close();
  }
}

async function apiPost(path, body) {
  const r = await fetch(`${api}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`API ${path} ${r.status}: ${await r.text()}`);
  return await r.json();
}

// 创建账本
const ledger = await apiPost('/ledgers', { name: 'MCP测试账本', type: 'daily', currency: 'CNY' });
console.log('created ledger:', ledger.id, ledger.name);
const ledgerId = ledger.id;

// 取类别
const cats = await fetch(`${api}/ledgers/${ledgerId}/categories`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json());
console.log('categories:', cats.map(c => `${c.type}:${c.name}`).join(', '));
const expenseCat = cats.find(c => c.type === 'expense');
const incomeCat = cats.find(c => c.type === 'income');

// 记一笔支出、一笔收入
await apiPost('/transactions', { ledgerId, categoryId: expenseCat.id, type: 'expense', amount: 30.5, note: '早餐', occurredAt: '2026-12-25T08:00:00Z' });
await apiPost('/transactions', { ledgerId, categoryId: incomeCat.id, type: 'income', amount: 5000, note: '工资', occurredAt: '2026-12-20T00:00:00Z' });

console.log('--- test data ready ---');

await call('ledger_list');
await call('ledger_summary', { period: 'month', date: '2026-12-15' });
await call('transaction_list', { ledgerId });
await call('category_list', { ledgerId });
await call('stat_summary', { period: 'month', date: '2026-12-15' });
await call('loan_repayments_upcoming', { days: 90 });
await call('space_list');