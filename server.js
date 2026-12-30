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

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (url === '/') url = '/index.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

ws.attach(server, '/ws', conn => {
  conn.on('message', msg => {
    try { rooms.handle(conn, msg); } catch (e) { console.error(e); conn.send({ t: 'error', msg: '服务器错误' }); }
  });
  conn.on('close', () => rooms.disconnected(conn));
});

process.on('SIGTERM', () => { server.close(); process.exit(0); });

server.listen(PORT, () => {
  console.log(`\n  沙海金途 已启动`);
  console.log(`  本机访问:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  局域网访问: http://${a.address}:${PORT}`);
  }
  console.log('');
});
