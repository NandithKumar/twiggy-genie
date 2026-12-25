import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { Readable } from 'node:stream';
import { handle } from './api.js';
import { serve } from './static.js';

export function localDB(file) {
  const sql = new DatabaseSync(file);
  if (!sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get())
    for (const path of readdirSync('drizzle')
      .filter((p) => p.endsWith('.sql'))
      .sort())
      sql.exec(readFileSync('drizzle/' + path, 'utf8'));
  return {
    prepare(q) {
      return {
        bind(...args) {
          const stmt = sql.prepare(q);
          return { first: () => stmt.get(...args), run: () => ({ meta: stmt.run(...args) }) };
        },
      };
    },
  };
}
export function launch(port, file) {
  const db = localDB(file);
  const assets = Object.fromEntries(
    readdirSync('public').map((f) => ['/' + f, readFileSync('public/' + f)]),
  );
  return createServer(async (req, res) => {
    try {
      const url = 'http://' + req.headers.host + req.url;
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' }),
      });
      const output = serve(request, assets) || (await handle(request, db));
      res.writeHead(output.status, Object.fromEntries(output.headers));
      if (!output.body) return res.end();
      const stream = Readable.fromWeb(output.body);
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch (e) {
      console.error(e.message);
      res.writeHead(500);
      res.end();
    }
  }).listen(port);
}
if (process.argv[1]?.endsWith('/local.js') || process.argv[1]?.endsWith('\\local.js')) {
  const port = Number(process.env.PORT || 3000);
  launch(port, process.env.DATABASE || 'twiggy.sqlite');
  console.log('Twiggy Genie listening on http://localhost:' + port);
}
