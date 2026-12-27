import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = process.env.BK_TOKEN;
const base = `http://localhost:3001/api/mcp`;

async function callOnce() {
  const transport = new StreamableHTTPClientTransport(new URL(base), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: 'bk-rate-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const r = await client.callTool({ name: 'ledger_list', arguments: {} });
    return r.isError !== undefined && r.isError ? `ERROR:${JSON.stringify(r.content)}` : 'ok';
  } catch (e) {
    return `EXC:${String(e.message ?? e).slice(0, 140)}`;
  } finally {
    await client.close();
  }
}

const results = [];
for (let i = 1; i <= 70; i++) {
  results.push(await callOnce());
}
// 统计：记录每个结果的序号
const ok = results.filter((r) => r === 'ok').length;
const err = results.filter((r) => r.startsWith('ERROR')).length;
const exc = results.filter((r) => r.startsWith('EXC')).length;
console.log('total 70, ok=', ok, 'error==', err, 'exc=', exc);
// 打印第一个非 ok 的位置
const firstErrIdx = results.findIndex((r) => r !== 'ok');
console.log('first non-ok at idx', firstErrIdx + 1, '=>', results[firstErrIdx]?.slice(0, 120));