import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
export function serve(port = 0, onPost) {
  const s = http.createServer((q, a) => {
    if (q.method === 'POST' && onPost) {
      const c = [];
      q.on('data', (d) => c.push(d));
      q.on('end', async () => {
        await onPost(q.url, Buffer.concat(c));
        a.end('ok');
      });
      return;
    }
    const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)),
      f = p.endsWith(path.sep) ? p + 'index.html' : p;
    if (!f.startsWith(ROOT + path.sep)) {
      a.writeHead(403).end();
      return;
    }
    fs.readFile(f, (e, d) =>
      e
        ? a.writeHead(404).end()
        : a.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(d),
    );
  });
  return new Promise((k) => s.listen(port, '127.0.0.1', () => k({ s, port: s.address().port })));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await serve(5178);
  console.log(`http://127.0.0.1:${port}/`);
}
