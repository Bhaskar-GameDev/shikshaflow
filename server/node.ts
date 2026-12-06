import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Handler } from './app.js';

/** Runs the web-standard handler inside a Node/Connect server (Vite dev and preview). */
export function nodeMiddleware(handler: Handler) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const path = req.url ?? '/';
    if (!path.startsWith('/api/') && path !== '/api') return next();
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const host = req.headers.host ?? 'localhost';
      const method = req.method ?? 'GET';
      const response = await handler(
        new Request(`http://${host}${path}`, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body }),
      );
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: String(e) }));
    }
  };
}
