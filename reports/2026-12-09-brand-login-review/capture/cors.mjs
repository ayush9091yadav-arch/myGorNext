import http from 'node:http';
import fs from 'node:fs';
const T = JSON.parse(fs.readFileSync(process.env.TOK, 'utf8'));
const mode = () => { try { return fs.readFileSync(process.env.MODE, 'utf8').trim(); } catch { return 'owner'; } };
http.createServer((req, res) => {
  const h = { 'access-control-allow-origin': req.headers.origin ?? '*', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': '*', 'access-control-max-age': '600', 'cross-origin-resource-policy': 'cross-origin' };
  if (req.method === 'OPTIONS') { res.writeHead(204, h); return res.end(); }
  const hdrs = { ...req.headers, host: '127.0.0.1:3397' }; delete hdrs.origin; delete hdrs.referer;
  if (!hdrs.authorization && /^\/v1\/catalogue\/(photos|brand-art|hero-art)/.test(req.url)) { hdrs.authorization = 'Bearer ' + T[mode()]; hdrs['x-app-version'] ??= '1.1.0'; }
  const up = http.request({ host: '127.0.0.1', port: 3397, path: req.url, method: req.method, headers: hdrs }, (r) => { res.writeHead(r.statusCode, { ...r.headers, ...h }); r.pipe(res); });
  up.on('error', () => { res.writeHead(502, h); res.end(); });
  req.pipe(up);
}).listen(3398, '127.0.0.1');
