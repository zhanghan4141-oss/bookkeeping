import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const API = 'http://localhost:3001/api';
const MCP = API + '/mcp';
const EMAIL = process.env.BK_EMAIL ?? 'verify@example.com';
const PASSWORD = process.env.BK_PASSWORD ?? 'verify123456';

async function api(path, opts = {}) {
  const r = await fetch(`${API}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: r.status, body: await r.text() };
}

async function login() {
  const r = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  return JSON.parse(r.body).accessToken;
}

async function callToolWith(tok, name, args) {
  const tr = new StreamableHTTPClientTransport(new URL(MCP), {
    requestInit: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const c = new Client({ name: 'm4-accept', version: '1.0.0' });
  await c.connect(tr);
  try {
    const r = await c.callTool({ name, arguments: args });
    if (r.isError) return { err: r.content?.[0]?.text ?? 'error' };
    return { ok: r.structuredContent ?? r.content?.[0]?.text };
  } finally {
    await c.close();
  }
}

async function listToolsWith(tok) {
  const tr = new StreamableHTTPClientTransport(new URL(MCP), {
    requestInit: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const c = new Client({ name: 'm4-accept', version: '1.0.0' });
  await c.connect(tr);
  try {
    return (await c.listTools()).tools ?? [];
  } finally {
    await c.close();
  }
}

const jwt = await login();
const created = await api('/mcp-tokens', {
  method: 'POST',
  headers: { Authorization: `Bearer ${jwt}` },
  body: JSON.stringify({ name: 'm4-accept', scopes: ['bookkeeping:admin'] }),
});
const adminTok = JSON.parse(created.body).token;
console.log('== admin token ok');

const tools = await listToolsWith(adminTok);
console.log('== tools:', tools.length);
const bad = tools.filter((t) => Object.keys(t.outputSchema ?? {}).length === 0);
console.log('== 缺 outputSchema:', bad.length ? bad.map((t) => t.name) : 'none');

// 取账本与类别
const lr = await callToolWith(adminTok, 'ledger_list', {});
const lid = lr.ok?.ledgers?.[0]?.id;
const cr = await callToolWith(adminTok, 'category_list', { ledgerId: lid });
const expCat = cr.ok?.categories?.find((c) => c.type === 'expense')?.id;
const lnr = await callToolWith(adminTok, 'loan_list', { ledgerId: lid });
const firstLoan = lnr.ok?.loans?.[0];
console.log('== 账本:', lid, '支出类别:', expCat);

// 读工具全跑
const readChecks = [
  ['ledger_list', {}],
  ['space_list', {}],
  ['member_list', { ledgerId: lid }],
  ['category_list', { ledgerId: lid }],
  ['transaction_list', { ledgerId: lid }],
  ['stat_summary', { ledgerIds: [lid] }],
  ['loan_list', { ledgerId: lid }],
  ['expense_plan_list', { ledgerId: lid }],
];
for (const [n, a] of readChecks) {
  const r = await callToolWith(adminTok, n, a);
  console.log(r.err ? `✗ ${n}: ${r.err}` : `✓ ${n}`);
}
if (firstLoan) {
  const d = await callToolWith(adminTok, 'loan_detail', { loanId: firstLoan.id });
  console.log(d.err ? `✗ loan_detail: ${d.err}` : `✓ loan_detail`);
}
const up = await callToolWith(adminTok, 'loan_repayments_upcoming', { days: 30 });
console.log(up.err ? `✗ loan_repayments_upcoming: ${up.err}` : `✓ loan_repayments_upcoming`);

// 写工具闭环
const c1 = await callToolWith(adminTok, 'transaction_create', {
  ledgerId: lid, categoryId: expCat, type: 'expense', amount: 9.9, note: 'M4验收', occurredAt: '2026-12-28',
});
console.log(c1.err ? `✗ transaction_create: ${c1.err}` : `✓ transaction_create id=${c1.ok?.transaction?.id?.slice(-6)}`);
const tid = c1.ok?.transaction?.id;
if (tid) {
  const u = await callToolWith(adminTok, 'transaction_update', { transactionId: tid, note: 'M4验收-改' });
  console.log(u.err ? `✗ transaction_update: ${u.err}` : '✓ transaction_update');
  const d = await callToolWith(adminTok, 'transaction_delete', { transactionId: tid });
  console.log(d.err ? `✗ transaction_delete: ${d.err}` : '✓ transaction_delete');
}

// read 档调用写工具应拒绝
const rTokRes = await api('/mcp-tokens', {
  method: 'POST',
  headers: { Authorization: `Bearer ${jwt}` },
  body: JSON.stringify({ name: 'm4-read', scopes: ['bookkeeping:read'] }),
});
const rTokBody = JSON.parse(rTokRes.body);
const rTok = rTokBody.token;
const denied = await callToolWith(rTok, 'transaction_create', {
  ledgerId: lid, type: 'expense', amount: 1, occurredAt: '2026-12-28',
});
console.log(denied.err && denied.err.includes('权限不足') ? '✓ read 档调用写工具被拒绝' : `✗ scope 拒绝不生效: ${JSON.stringify(denied)}`);

// 撤销 token → 再调用应 401（先 list 拿真实 id）
const rows = JSON.parse((await api('/mcp-tokens', { headers: { Authorization: `Bearer ${jwt}` } })).body);
for (const row of rows.filter((r) => r.name === 'm4-accept' || r.name === 'm4-read')) {
  await api(`/mcp-tokens/${row.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${jwt}` } });
}
try {
  const after = await callToolWith(adminTok, 'ledger_list', {});
  console.log(after.err || after.ok ? `✗ 撤销后仍可用: ${JSON.stringify(after).slice(0, 120)}` : '✗ 撤销后仍可用');
} catch {
  console.log('✓ 撤销后调用被拒绝');
}
console.log('== DONE');