import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = 'http://localhost:3001/api/mcp';
const API = BASE.slice(0, -4);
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
  const b = JSON.parse(r.body);
  return b.accessToken ?? b.token ?? b;
}

async function callMCP(tok, name, args) {
  const transport = new StreamableHTTPClientTransport(new URL(BASE), {
    requestInit: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const client = new Client({ name: 'bk-mcp-write-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) return { isError: true, text: r.content?.[0]?.text ?? String(r) };
    return { isError: false, text: r.content?.[0]?.text ?? '', data: r.structuredContent };
  } finally {
    await client.close();
  }
}

async function listTools(tok) {
  const transport = new StreamableHTTPClientTransport(new URL(BASE), {
    requestInit: { headers: { Authorization: `Bearer ${tok}` } },
  });
  const client = new Client({ name: 'bk-mcp-write-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const r = await client.listTools();
    return r.tools.map((t) => t.name);
  } finally {
    await client.close();
  }
}

const WRITE_NAMES = [
  'transaction_create', 'transaction_update', 'transaction_delete', 'transaction_import',
  'loan_create', 'repayment_pay', 'repayment_undo', 'loan_prepay',
  'expense_plan_create', 'expense_plan_mark', 'expense_plan_undo',
];

const jwt = await login();
const created = await api('/mcp-tokens', {
  method: 'POST',
  headers: { Authorization: `Bearer ${jwt}` },
  body: JSON.stringify({ name: 'write-tool-verify', scopes: ['bookkeeping:admin'] }),
});
const createdBody = JSON.parse(created.body);
const adminTok = createdBody.token;
console.log('== 创建 admin token:', created.status, 'scopes:', createdBody.scopes);

const tools = await listTools(adminTok);
console.log('== tools/list 总数:', tools.length);
const writes = tools.filter((n) => WRITE_NAMES.includes(n));
console.log('== 写工具已注册:', writes.length, '/ 11');
console.log('   ', writes.join(', '));

const ledgers = await callMCP(adminTok, 'ledger_list', {});
const ledgerId = ledgers.data?.ledgers?.[0]?.id;
if (!ledgerId) { console.log('!! 无账本，中止'); process.exit(1); }
console.log('== 账本:', ledgerId);
const cats = await callMCP(adminTok, 'category_list', { ledgerId });
const cat = cats.data?.categories?.find((c) => c.type === 'expense');
console.log('== 支出类别:', cat?.name ?? '(无支出类别)');

// 1. transaction_create
const nc = await callMCP(adminTok, 'transaction_create', {
  ledgerId, categoryId: cat?.id, type: 'expense', amount: 12.5,
  note: 'MCP写工具验证-创建', occurredAt: '2026-12-28',
});
console.log('== transaction_create:', nc.isError ? 'ERROR ' + nc.text : 'ok id=' + nc.data?.transaction?.id);
const txnId = nc.data?.transaction?.id;

// 2. transaction_update
if (txnId) {
  const u = await callMCP(adminTok, 'transaction_update', {
    transactionId: txnId, note: 'MCP写工具验证-改备注', amount: 13.5,
  });
  console.log('== transaction_update:', u.isError ? 'ERROR ' + u.text : 'ok note=' + u.data?.transaction?.note + ' amount=' + u.data?.transaction?.amount);

  // 3. transaction_get 确认
  const g = await callMCP(adminTok, 'transaction_get', { transactionId: txnId });
  console.log('== transaction_get:', g.isError ? 'ERROR' : 'ok note=' + g.data?.note);

  // 4. transaction_delete
  const d = await callMCP(adminTok, 'transaction_delete', { transactionId: txnId });
  console.log('== transaction_delete:', d.isError ? 'ERROR ' + d.text : 'ok success=' + d.data?.success);

  // 5. 删后查不到
  const g2 = await callMCP(adminTok, 'transaction_get', { transactionId: txnId });
  console.log('== 删除后 transaction_get:', g2.isError ? 'isError(预期)' : '仍可读(异常)');
}

// 6. loan_create + repayment_pay + repayment_undo
const today = new Date();
const startDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
const nl = await callMCP(adminTok, 'loan_create', {
  ledgerId, name: 'MCP验证贷款', principal: 1000, annualRate: 3.6,
  startDate, termMonths: 3, repaymentDay: 15, repaymentMethod: 'custom',
  customPeriods: undefined, note: '写工具验证',
});
console.log('== loan_create:', nl.isError ? 'ERROR ' + nl.text : 'ok loan=' + nl.data?.loan?.name + ' periods=' + nl.data?.loan?.repayments?.length);
const loanId = nl.data?.loan?.id;
if (loanId) {
  const lr = await callMCP(adminTok, 'loan_detail', { loanId });
  const pending = lr.data?.repayments?.find((r) => r.status === 'pending');
  console.log('== loan_detail repayments:', lr.data?.repayments?.length, 'pending:', pending ? 'periodNo=' + pending.periodNo + ' total=' + pending.totalAmount : '无');
  if (pending) {
    const pay = await callMCP(adminTok, 'repayment_pay', {
      loanId, periodNo: pending.periodNo, amount: Number(pending.totalAmount),
    });
    console.log('== repayment_pay:', pay.isError ? 'ERROR ' + pay.text : 'ok status=' + pay.data?.repayment?.status);
    const undo = await callMCP(adminTok, 'repayment_undo', { loanId, periodNo: pending.periodNo });
    console.log('== repayment_undo:', undo.isError ? 'ERROR ' + undo.text : 'ok status=' + undo.data?.repayment?.status);
  }
}

console.log('== DONE');