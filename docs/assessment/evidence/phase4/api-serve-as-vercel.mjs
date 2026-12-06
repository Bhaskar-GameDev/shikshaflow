// Serves the compiled Vercel function the way Vercel does: /api/<x> is rewritten to /api/router?path=<x>.
import { createServer } from 'node:http';
import * as router from './api/router.js';
createServer(async (req, res) => {
  const u = new URL(req.url, 'http://local.test');
  if (!u.pathname.startsWith('/api/')) { res.writeHead(404).end('not api'); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const target = new URL('http://local.test/api/router'); target.searchParams.set('path', u.pathname.slice(5));
  for (const [k, v] of u.searchParams) target.searchParams.append(k, v);
  const handler = router[req.method];
  if (!handler) { res.writeHead(405).end('method not exported'); return; }
  const body = chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined;
  const r = await handler(new Request(target, { method: req.method, headers: req.headers, body }));
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(4300, () => console.log('listening 4300'));
