'use strict';
/**
 * 沙海金途 —— 多人在线沙漠掘金沙盘
 * 启动：node server.js   （可用环境变量 PORT 指定端口，默认 3000）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const ws = require('./server/ws');
const rooms = require('./server/rooms');
const admin = require('./server/admin');
const stats = require('./server/stats');
const { VERSION } = require('./server/version');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (url === '/api/version') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ name: VERSION.name, version: VERSION.version, commit: VERSION.commit, startedAt: VERSION.startedAt, changelog: VERSION.changelog }));
    return;
  }
  if (url.startsWith('/api/admin/')) {
    admin.handle(req, res, url, rooms.rooms).catch(e => { console.error(e); res.writeHead(500); res.end(); });
    return;
  }
  if (url === '/admin' || url === '/admin/') url = '/admin.html';
  if (url === '/') url = '/index.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

ws.attach(server, '/ws', (conn, req) => {
  stats.connected(conn, req);
  conn.on('message', msg => {
    try { rooms.handle(conn, msg); } catch (e) { console.error(e); conn.send({ t: 'error', msg: '服务器错误' }); }
  });
  conn.on('close', () => rooms.disconnected(conn));
});

// 关机前尽量把统计写完（Render 发出 SIGTERM 后会等待 30 秒）
let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true;
  server.close();
  try { await stats.flush(8000); } catch { /* */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(PORT, () => {
  console.log(`\n  沙海金途 v${VERSION.version}${VERSION.commit ? ' (' + VERSION.commit + ')' : ''} 已启动`);
  console.log(`  本机访问:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  局域网访问: http://${a.address}:${PORT}`);
  }
  console.log(admin.banner());
  console.log('');
});
