import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachRooms } from './rooms.mjs';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function headers(host, secure) {
  return {
    // Only this server's own files can run or be contacted. Nothing third-party.
    'content-security-policy': [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "font-src 'self'",
      "img-src 'self' blob:",
      `connect-src 'self' ${secure ? 'wss' : 'ws'}://${host}`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

export function lanAddress() {
  const all = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal);
  const rank = (a) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2);
  return all.map((i) => i.address).sort((a, b) => rank(a) - rank(b))[0];
}

export function start({ port = 3000, hosted = false, ...options } = {}) {
  const files = new Map(readdirSync(DIST).map((f) => ['/' + f, readFileSync(join(DIST, f))]));
  const server = createServer((req, res) => {
    const path = req.url.split(/[?#]/)[0];
    if (path === '/healthz') return res.end('ok');
    const version = path.match(/^\/(?:[ab]\d+|original)(?=\/?$)/)?.[0]; // design previews and the previous homepage
    const name = path === '/' ? '/index.html' : version ? `${version}.html` : path;
    const body = files.get(name);
    const host = /^[\w.:[\]-]+$/.test(req.headers.host || '') ? req.headers.host : 'invalid';
    const base = headers(host, hosted && req.headers['x-forwarded-proto'] === 'https');
    if (path === '/connect') {
      // The old address for typing a code. That is on the main page now.
      res.writeHead(302, { ...base, location: '/' });
      return res.end();
    }
    if (body && version && path !== version) {
      res.writeHead(302, { ...base, location: version }); // /a1/ is /a1
      return res.end();
    }
    if (!body || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { ...base, 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Nothing here. Try /');
    }
    const forever = /-[A-Z0-9]{8}\.\w+$/.test(name); // built files carry a hash in their name
    res.writeHead(200, {
      ...base,
      'content-type': TYPES[extname(name)] || 'application/octet-stream',
      'content-length': body.length,
      'cache-control': forever ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  return new Promise((resolve) => {
    server.listen(port, () => {
      const at = server.address().port;
      const lan = hosted ? null : lanAddress();
      const lanOrigin = lan ? `http://${lan}:${at}` : undefined;
      const rooms = attachRooms(server, { trustProxy: hosted, lanOrigin, ...options });
      resolve({
        port: at,
        lanOrigin,
        rooms,
        close: () => {
          rooms.close();
          server.closeAllConnections();
          return new Promise((done) => server.close(done));
        },
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Railway sets RAILWAY_ENVIRONMENT and puts the visitor's address in X-Real-IP.
  const hosted = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.TRUST_PROXY);
  const app = await start({
    port: Number(process.env.PORT || 3000),
    hosted,
    ...(process.env.CODE_TTL_MS ? { codeTtlMs: Number(process.env.CODE_TTL_MS) } : {}),
  });
  console.log(`Twocan is running on port ${app.port}`);
  if (app.lanOrigin) console.log(`On this network, open ${app.lanOrigin} on both devices`);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => app.close().then(() => process.exit(0)));
}
