import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = process.env.BK_TOKEN;
const port = process.env.BK_PORT ?? '3001';
const base = `http://localhost:${port}/api/mcp`;
console.log('connect to', base);

const transport = new StreamableHTTPClientTransport(new URL(base), {
  requestInit: {
    headers: { Authorization: `Bearer ${token}` },
  },
});
const client = new Client({ name: 'bk-mcp-test', version: '1.0.0' });
await client.connect(transport);

console.log('--- connect ok');

const r1 = await client.listTools();
console.log('--- tools/list:', r1.tools.length, 'tools');
for (const t of r1.tools) {
  console.log(`  ${t.name}  [annotations=${JSON.stringify(t.annotations ?? null)}]`);
}

const ledgers = await client.callTool({ name: 'ledger_list', arguments: {} });
console.log('--- ledger_list:', JSON.stringify(ledgers.structuredContent ?? ledgers.content));

await client.close();