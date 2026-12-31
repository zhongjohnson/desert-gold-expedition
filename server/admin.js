'use strict';
/**
 * 管理后台接口
 *   POST /api/admin/login   { password } → { token }
 *   GET  /api/admin/overview  (Authorization: Bearer <token>)
 *   POST /api/admin/logout
 *   GET  /api/admin/export    下载统计备份（JSON）
 *   POST /api/admin/import    导入统计备份（与现有数据合并）
 * 密码取自环境变量 ADMIN_PASSWORD；未设置时启动时随机生成并打印到日志。
 */
const crypto = require('crypto');
const stats = require('./stats');
const { VERSION } = require('./version');

const PASSWORD = process.env.ADMIN_PASSWORD || crypto.randomBytes(6).toString('base64url');
const GENERATED = !process.env.ADMIN_PASSWORD;
const TOKEN_TTL = 12 * 3600 * 1000;
const tokens = new Map();      // token -> 过期时间
const fails = new Map();       // ip -> { n, until }

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req, limit = 4096) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > limit) { req.destroy(); resolve(null); } });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function ipOf(req) { return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || ''; }
function authed(req) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization || '');
  const exp = m && tokens.get(m[1]);
  if (!exp) return null;
  if (exp < Date.now()) { tokens.delete(m[1]); return null; }
  return m[1];
}

/** 处理 /api/admin/*；返回 true 表示已处理 */
async function handle(req, res, url, rooms) {
  if (!url.startsWith('/api/admin/')) return false;
  const route = url.slice('/api/admin/'.length);

  if (route === 'login' && req.method === 'POST') {
    const ip = ipOf(req), f = fails.get(ip);
    if (f && f.until > Date.now()) return json(res, 429, { error: '尝试次数过多，请 10 分钟后再试' }), true;
    const body = await readBody(req);
    if (!body || typeof body.password !== 'string' || !safeEqual(body.password, PASSWORD)) {
      const n = (f && f.until > Date.now() - 600000 ? f.n : 0) + 1;
      fails.set(ip, { n, until: n >= 8 ? Date.now() + 600000 : 0 });
      return json(res, 401, { error: '密码错误' }), true;
    }
    fails.delete(ip);
    const token = crypto.randomBytes(24).toString('hex');
    tokens.set(token, Date.now() + TOKEN_TTL);
    return json(res, 200, { token, ttl: TOKEN_TTL }), true;
  }

  const token = authed(req);
  if (!token) return json(res, 401, { error: '请先登录' }), true;

  if (route === 'logout' && req.method === 'POST') { tokens.delete(token); return json(res, 200, { ok: true }), true; }
  if (route === 'export' && req.method === 'GET') {
    const d = stats.exportData();
    const name = `desert-gold-stats-${new Date(d.exportedAt).toISOString().slice(0, 10)}.json`;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"` });
    res.end(JSON.stringify(d));
    return true;
  }
  if (route === 'import' && req.method === 'POST') {
    const body = await readBody(req, 20 * 1024 * 1024);
    if (!body) return json(res, 400, { error: '文件无法解析或超过 20 MB' }), true;
    const r = stats.importData(body);
    return json(res, r.error ? 400 : 200, r), true;
  }
  if (route === 'overview' && req.method === 'GET') {
    const mem = process.memoryUsage();
    return json(res, 200, {
      server: { ...VERSION, uptime: Date.now() - VERSION.startedAt, memoryMB: Math.round(mem.rss / 1048576) },
      ...stats.snapshot(rooms),
    }), true;
  }
  return json(res, 404, { error: '接口不存在' }), true;
}

function banner() {
  return GENERATED
    ? `  管理后台:   /admin   （未设置 ADMIN_PASSWORD，本次随机密码：${PASSWORD}）`
    : '  管理后台:   /admin   （密码取自 ADMIN_PASSWORD）';
}

module.exports = { handle, banner };
