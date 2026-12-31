'use strict';
// 统计存储的容错测试：node test/storage.test.js
//   - 本地文件模式：总会运行（重启后数据仍在；文件损坏时自动从空数据开始）
//   - Postgres 模式：设置 TEST_DATABASE_URL 时运行（重启保留、表被删/数据被清后自动写回、
//     启动时数据库不可用游戏照常进行并在恢复后合并、备份导出与防重复导入）
//     测试会删除并重建 dg_meta / dg_users / dg_games 三张表，请勿指向正式数据库。
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { Client, httpJson, startServer, setPort, until, sleep } = require('./helpers');

const PORT = 3998;
setPort(PORT);
const ADMIN_PASSWORD = 'storage-test-pw';
const FAST = { STATS_SYNC_MS: '150', STATS_RETRY_MS: '400', STATS_CHECK_MS: '300', ADMIN_PASSWORD };
let passed = 0;
const ok = name => { passed++; console.log('  ✓', name); };

async function admin() {
  const t = (await httpJson('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body.token;
  assert.ok(t, '管理后台登录失败');
  return { overview: async () => (await httpJson('GET', '/api/admin/overview', null, t)).body, token: t };
}

/** 新开一个客户端，用指定身份访问首页并创建房间（相当于一位玩家来玩） */
async function play(pid, name, { start = false } = {}) {
  const c = new Client(name); await c.connect();
  c.send({ t: 'hello', pid }); await c.wait(m => m.t === 'hello');
  c.send({ t: 'create', name }); await c.wait(m => m.t === 'state');
  if (start) {
    await c.req({ t: 'team_create', name: name + '队' });
    await c.req({ t: 'start' });
    assert.strictEqual(c.state.room.phase, 'playing');
  }
  return c;
}

async function fileMode() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-store-'));
  const env = { ...FAST, DATA_DIR, DATABASE_URL: '' };
  let s = startServer(PORT, env); await s.ready;
  let c = await play('f1', '文件甲');
  await until(() => fs.existsSync(path.join(DATA_DIR, 'stats.json')) && JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stats.json'), 'utf8')).users.some(u => u.pid === 'f1'));
  c.close(); await s.stop();
  s = startServer(PORT, env); await s.ready;
  const ov = await (await admin()).overview();
  assert.strictEqual(ov.storage.backend, 'file');
  assert.ok(ov.users.some(u => u.name === '文件甲' && u.visits === 1), '重启后用户记录应当还在');
  await s.stop();
  ok('本地文件：重启后统计仍在');

  fs.writeFileSync(path.join(DATA_DIR, 'stats.json'), '{ 坏掉的 json');
  s = startServer(PORT, env); await s.ready;
  c = await play('f2', '文件乙');
  const ov2 = await (await admin()).overview();
  assert.ok(ov2.storage.loaded && !ov2.storage.lastError);
  assert.ok(ov2.users.some(u => u.name === '文件乙'));
  assert.ok(fs.readdirSync(DATA_DIR).some(f => f.startsWith('stats.json.bad-')), '损坏的文件应改名留档');
  c.close(); await s.stop();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  ok('本地文件：文件损坏时改名留档，从空数据继续');
}

async function pgMode(url) {
  const { Client: PgClient } = require('pg');
  const db = new PgClient({ connectionString: url });
  await db.connect();
  const q = async (sql) => (await db.query(sql)).rows;
  const dbUsers = async () => { try { return (await q('SELECT pid, data FROM dg_users')).map(r => r.data); } catch { return []; } };
  await q('DROP TABLE IF EXISTS dg_meta, dg_users, dg_games');
  const env = { ...FAST, DATABASE_URL: url, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'dg-store-')) };

  // 1. 写入数据库，重启后读回
  let s = startServer(PORT, env); await s.ready;
  let c1 = await play('u1', '玩家甲', { start: true });
  await until(async () => (await dbUsers()).some(u => u.pid === 'u1') && (await q('SELECT count(*)::int n FROM dg_games'))[0].n === 1);
  c1.close(); await s.stop();
  s = startServer(PORT, env); await s.ready;
  let A = await admin();
  let ov = await until(async () => { const o = await A.overview(); return o.storage.loaded && o; });
  assert.strictEqual(ov.storage.backend, 'postgres');
  assert.deepStrictEqual(ov.users.map(u => [u.pid, u.visits, u.games]), [['u1', 1, 1]]);
  assert.strictEqual(ov.games.length, 1);
  assert.strictEqual(ov.games[0].status, 'abandoned', '重启时仍在进行的对局应标记为未完成');
  await until(async () => (await q(`SELECT data->>'status' s FROM dg_games`))[0].s === 'abandoned');
  ok('Postgres：重启后用户与对局记录读回，中断的对局标记为未完成并写回');

  // 2. 运行中把表全删掉 → 有新活动时自动重建并整体写回
  await q('DROP TABLE dg_meta, dg_users, dg_games');
  const c2 = await play('u2', '玩家乙');
  await until(async () => { const us = await dbUsers(); return us.some(u => u.pid === 'u1') && us.some(u => u.pid === 'u2'); });
  assert.strictEqual((await q('SELECT count(*)::int n FROM dg_games'))[0].n, 1);
  ov = await A.overview();
  assert.ok(ov.storage.resyncs >= 1 && !ov.storage.lastError);
  ok('Postgres：表被删除后自动重建，内存中的全部数据写回');

  // 3. 表还在但数据被清空 → 定期核对发现记录变少，整体写回
  await q('TRUNCATE dg_users, dg_games');
  const c3 = await play('u3', '玩家丙');
  await sleep(400);
  const c3b = await play('u3', '玩家丙');   // 再来一次活动，触发核对
  await until(async () => { const us = await dbUsers(); return us.length === 3 && us.find(u => u.pid === 'u3').visits === 2 && (await q('SELECT count(*)::int n FROM dg_games'))[0].n === 1; });
  ok('Postgres：数据被清空后，核对发现缺失并从内存写回');
  c2.close(); c3.close(); c3b.close(); await s.stop();

  // 4. 启动时数据库不可用：游戏照常；管理后台能看；恢复后与历史合并
  const real = new URL(url);
  const proxyPort = 5598;
  const down = new URL(url); down.hostname = '127.0.0.1'; down.port = String(proxyPort);
  s = startServer(PORT, { ...env, DATABASE_URL: down.toString() }); await s.ready;
  const c4 = await play('u4', '玩家丁', { start: true });
  A = await admin();
  ov = await A.overview();
  assert.strictEqual(ov.storage.loaded, false);
  assert.ok(ov.storage.lastError, '应显示数据库错误');
  assert.deepStrictEqual(ov.users.map(u => u.pid), ['u4']);
  assert.strictEqual(ov.rooms[0].phase, 'playing');
  ok('Postgres：启动时数据库不可用，游戏照常进行，管理后台正常显示并提示错误');

  const proxy = net.createServer(sock => {
    const up = net.connect(Number(real.port || 5432), real.hostname);
    sock.pipe(up); up.pipe(sock);
    const end = () => { sock.destroy(); up.destroy(); };
    sock.on('error', end); up.on('error', end);
  });
  await new Promise(r => proxy.listen(proxyPort, '127.0.0.1', r));
  ov = await until(async () => { const o = await A.overview(); return o.storage.loaded && o; });
  assert.deepStrictEqual(ov.users.map(u => u.pid).sort(), ['u1', 'u2', 'u3', 'u4']);
  assert.strictEqual(ov.users.find(u => u.pid === 'u3').visits, 2);
  assert.strictEqual(ov.games.length, 2, JSON.stringify({ games: ov.games.map(g => [g.id, g.host, g.status]), storage: ov.storage }));
  await until(async () => (await dbUsers()).length === 4 && (await q('SELECT count(*)::int n FROM dg_games'))[0].n === 2);
  const meta = (await q(`SELECT value FROM dg_meta WHERE key = 'totalConnections'`))[0].value;
  assert.ok(meta >= ov.totalConnections - 1);
  ok('Postgres：数据库恢复后自动载入历史，与期间数据合并并写回');

  // 5. 备份导出 / 防重复导入
  const exp = (await httpJson('GET', '/api/admin/export', null, A.token)).body;
  assert.strictEqual(exp.kind, 'desert-gold-stats'); assert.strictEqual(exp.users.length, 4);
  await httpJson('POST', '/api/admin/import', { ...exp, exportId: 'other-' + exp.exportId }, A.token);
  const dup = await httpJson('POST', '/api/admin/import', { ...exp, exportId: 'other-' + exp.exportId }, A.token);
  assert.strictEqual(dup.status, 400); assert.match(dup.body.error, /已经导入过/);
  const bad = await httpJson('POST', '/api/admin/import', { hello: 1 }, A.token);
  assert.strictEqual(bad.status, 400);
  ok('备份导出；同一份备份不能重复导入；无效文件被拒绝');

  c4.close(); await s.stop(); proxy.close();
  await q('DROP TABLE IF EXISTS dg_meta, dg_users, dg_games');
  await db.end();
}

(async () => {
  try {
    await fileMode();
    const url = process.env.TEST_DATABASE_URL;
    if (url) await pgMode(url);
    else console.log('  - 未设置 TEST_DATABASE_URL，跳过 Postgres 测试');
    console.log(`\n存储测试全部通过（${passed} 项）`);
  } catch (e) {
    console.error('✗', e.stack || e.message); process.exitCode = 1;
  }
  setTimeout(() => process.exit(), 100);
})();
