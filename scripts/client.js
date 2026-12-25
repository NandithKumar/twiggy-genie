import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
export async function connect(base, token) {
  const client = new Client({ name: 'twiggy-smoke-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(process.env.MCP_PATH || '/mcp', base), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  });
  await client.connect(transport);
  return client;
}
export async function request(base, path, body, token) {
  const r = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 160));
  if (path !== 'chat') return r.json();
  const events = (await r.text())
    .split('\n\n')
    .filter(Boolean)
    .map((chunk) => {
      const [name, data] = chunk.split('\n');
      return [name.slice(7), JSON.parse(data.slice(6))];
    });
  if (events.at(-1)?.[0] !== 'done') throw Error(events.at(-1)?.[1].message || 'Missing done');
  return { ...events.at(-1)[1], calls: events.filter(([name]) => name === 'tool').map(([, v]) => v) };
}
