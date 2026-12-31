'use strict';
// 联机端到端测试：启动服务器，两个 WebSocket 客户端完成一局。node test/online.test.js
const { spawn } = require('child_process');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const assert = require('assert');
const http = require('http');
const os = require('os');
const fs = require('fs');

const PORT = 3999;
const ADMIN_PW = 'test-admin-' + crypto.randomBytes(4).toString('hex');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-test-'));

function httpJson(method, url, body, token) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, r => {
      let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(b) }); } catch (e) { rej(e); } });
    });
    req.on('error', rej); if (data) req.write(data); req.end();
  });
}

class Client {
  constructor(name) { this.name = name; this.inbox = []; this.waiters = []; this.buf = Buffer.alloc(0); this.state = null; }
  connect() {
    return new Promise((res, rej) => {
      const key = crypto.randomBytes(16).toString('base64');
      this.sock = net.connect(PORT, '127.0.0.1', () => {
        this.sock.write(`GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let handshake = true;
      this.sock.on('data', d => {
        this.buf = Buffer.concat([this.buf, d]);
        if (handshake) {
          const i = this.buf.indexOf('\r\n\r\n'); if (i < 0) return;
          assert.match(this.buf.slice(0, i).toString(), /101 Switching/);
          this.buf = this.buf.slice(i + 4); handshake = false; res();
        }
        this._parse();
      });
      this.sock.on('error', rej);
    });
  }
  _parse() {
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (b.length < off + len) return;
      const op = b[0] & 0x0f, payload = b.slice(off, off + len);
      this.buf = b.slice(off + len);
      if (op === 0x9) { this._send(0xA, payload); continue; }
      if (op !== 0x1) continue;
      const m = JSON.parse(payload.toString());
      m._seq = this.seq = (this.seq || 0) + 1;
      if (m.t === 'state') this.state = m;
      this.inbox.push(m);
      this.waiters = this.waiters.filter(w => { if (w.pred(m)) { w.res(m); return false; } return true; });
    }
  }
  _send(op, payload) {
    const mask = crypto.randomBytes(4), p = Buffer.from(payload);
    for (let i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
    let h;
    if (p.length < 126) h = Buffer.from([0x80 | op, 0x80 | p.length]);
    else { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 0x80 | 126; h.writeUInt16BE(p.length, 2); }
    this.sock.write(Buffer.concat([h, mask, p]));
  }
  send(obj) { this._send(0x1, JSON.stringify(obj)); }
  wait(pred, ms = 4000) {
    const hit = this.inbox.find(pred);
    if (hit) { this.inbox.splice(this.inbox.indexOf(hit), 1); return Promise.resolve(hit); }
    return new Promise((res, rej) => {
      const w = { pred, res: m => { this.inbox.splice(this.inbox.indexOf(m), 1); clearTimeout(w.to); res(m); } };
      w.to = setTimeout(() => rej(new Error(`${this.name} 等待消息超时`)), ms);
      this.waiters.push(w);
    });
  }
  async req(obj, okType = obj.t) {
    this.inbox = [];
    this.send(obj);
    const m = await this.wait(x => (x.t === 'ok' && x.of === okType) || x.t === 'error');
    if (m.t === 'error') throw new Error(`${this.name} ${obj.t} 失败：${m.msg}`);
    const st = await this.wait(x => x.t === 'state' && x._seq > m._seq);
    this.state = st;
    return this.state;
  }
  close() { this.sock.destroy(); }
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD: ADMIN_PW, DATA_DIR }, stdio: 'pipe' });
  let out = '';
  srv.stdout.on('data', d => { out += d; });
  await new Promise(r => { const iv = setInterval(() => { if (out.includes('已启动')) { clearInterval(iv); r(); } }, 50); });
  const A = new Client('A'), B = new Client('B');
  try {
    await A.connect(); await B.connect();
    A.send({ t: 'hello', pid: 'pa' }); B.send({ t: 'hello', pid: 'pb' });
    const hello = await A.wait(m => m.t === 'hello'); await B.wait(m => m.t === 'hello');
    assert.ok(hello.maps.length >= 5);
    assert.strictEqual(hello.version.version, require('../package.json').version);
    assert.ok(hello.version.changelog.length >= 1);
    const ver = await httpJson('GET', '/api/version');
    assert.strictEqual(ver.status, 200); assert.strictEqual(ver.body.version, hello.version.version);

    A.send({ t: 'create', name: '主持' });
    const s1 = await A.wait(m => m.t === 'state');
    const code = s1.room.code;
    B.send({ t: 'join', code, name: '队员' });
    await B.wait(m => m.t === 'state');
    await A.req({ t: 'team_create', name: '红队' });
    await B.req({ t: 'team_create', name: '蓝队' });
    // 地图：选择内置地图会带入推荐天数；上传自定义地图需通过校验
    await A.req({ t: 'map_select', id: 'springs' });
    assert.strictEqual(A.state.room.map.id, 'springs');
    assert.strictEqual(A.state.room.settings.totalDays, 30);
    await assert.rejects(A.req({ t: 'map_upload', map: { layout: ['B...', '....', '....'] } }), /大山/);
    await assert.rejects(B.req({ t: 'map_select', id: 'maze' }), /主持人/);
    await A.req({ t: 'map_upload', map: { name: '测试图', layout: ['~#..V..#~~', '#.O#.#..#~', '#..#T#...M', 'B..TTT..MM', '#..#T#...M', '#.O#.#.O#~', '~#..O..#~~'] } });
    assert.strictEqual(A.state.room.mapId, 'custom');
    await B.wait(m => m.t === 'state' && m.room.map.name === '测试图');
    console.log('  ✓ 选择内置地图、上传并校验自定义地图');
    await A.req({ t: 'settings', settings: { totalDays: 10, customWeather: '晴暴晴晴晴晴晴晴晴晴', dayTimer: 0 } });
    assert.strictEqual(A.state.room.settings.totalDays, 10);
    await assert.rejects(B.req({ t: 'settings', settings: { totalDays: 30 } }), /主持人/);
    await A.req({ t: 'settings', settings: { weatherMode: 'type' } });
    assert.strictEqual(A.state.room.settings.weatherMode, 'type');
    assert.strictEqual(A.state.rules.regionalWeather, true);
    await A.req({ t: 'settings', settings: { weatherMode: 'global' } });
    assert.strictEqual(A.state.rules.regionalWeather, false);
    await A.req({ t: 'start' });
    assert.strictEqual(A.state.room.phase, 'playing');
    console.log('  ✓ 建房、加入、组队、主持人设置、开始游戏');

    // A 买齐补给与指南针；B 只买水和食物
    await A.req({ t: 'buy', item: 'water', qty: 6 });
    await A.req({ t: 'buy', item: 'food', qty: 10 });
    await A.req({ t: 'buy', item: 'compass', qty: 1 });
    await B.req({ t: 'buy', item: 'water', qty: 6 });
    await B.req({ t: 'buy', item: 'food', qty: 10 });
    const meA = A.state.game.teams.find(t => t.id === A.state.me.teamId);
    assert.strictEqual(meA.money, 1000 - 150 - 100 - 100);
    // 信息隐藏：A 看不到 B 的库存
    const bFromA = A.state.game.teams.find(t => t.id !== A.state.me.teamId);
    assert.strictEqual(bFromA.money, undefined);
    console.log('  ✓ 购买与资金扣除；他队库存对外不可见');

    // 第 1 天：两队都向东一步
    const step = { c: 1, r: 3 };
    await A.req({ t: 'plan', plan: { action: 'move', target: step } });
    await B.req({ t: 'plan', plan: { action: 'move', target: step } });
    await assert.rejects(A.req({ t: 'plan', plan: { action: 'move', target: { c: 5, r: 5 } } }), /相邻/);
    await A.req({ t: 'lock', locked: true });
    await B.req({ t: 'lock', locked: true });
    const d1 = await A.wait(m => m.t === 'day', 4000);
    assert.strictEqual(d1.day, 1); assert.strictEqual(d1.weather, 'sunny');
    assert.deepStrictEqual(d1.mine.to, step);
    console.log('  ✓ 全部锁定后自动结算第 1 天（晴天）');

    // 第 2 天：沙尘暴。A 有指南针可前进，B 什么都没有 → 覆没
    await A.wait(m => m.t === 'state');
    await A.req({ t: 'plan', plan: { action: 'move', target: { c: 0, r: 3 } } });
    await A.req({ t: 'lock', locked: true });
    await B.req({ t: 'lock', locked: true });
    const d2a = await A.wait(m => m.t === 'day'), d2b = await B.wait(m => m.t === 'day');
    assert.strictEqual(d2a.weather, 'storm');
    assert.strictEqual(d2a.mine.used, 'compass');
    assert.ok(d2b.mine.dead);
    assert.ok(d2a.others[B.state.me.teamId].dead);
    console.log('  ✓ 沙尘暴：指南针队伍前进，无装备队伍覆没');

    // A 回到大本营并结束远征 → 全局结束
    await A.wait(m => m.t === 'state');
    await A.req({ t: 'finish' });
    assert.strictEqual(A.state.game.phase, 'ended');
    const final = A.state.game.teams.find(t => t.id === A.state.me.teamId);
    assert.strictEqual(final.status, 'finished');
    assert.strictEqual(final.score, 650);
    assert.ok(A.state.game.fullWeather, '结束后公开天气剧本');
    console.log('  ✓ 返回大本营结束远征，计分 650，公开天气剧本');

    // 聊天：队内频道只有本队可见
    A.inbox = []; B.inbox = [];
    A.send({ t: 'chat', scope: 'team', text: '只给红队' });
    await A.wait(m => m.t === 'chat');
    await new Promise(r => setTimeout(r, 200));
    assert.ok(!B.inbox.some(m => m.t === 'chat' && m.msg.text === '只给红队'));
    console.log('  ✓ 队内频道隔离');

    // 断线重连
    B.close();
    const B2 = new Client('B2'); await B2.connect();
    B2.send({ t: 'hello', pid: 'pb', room: code });
    const back = await B2.wait(m => m.t === 'state');
    assert.strictEqual(back.room.code, code); assert.ok(back.me.teamId);
    B2.close();
    console.log('  ✓ 断线后凭身份自动回到房间');

    // 管理后台：未登录被拒绝；密码错误被拒绝；登录后可看到用户、房间与对局记录
    assert.strictEqual((await httpJson('GET', '/api/admin/overview')).status, 401);
    assert.strictEqual((await httpJson('POST', '/api/admin/login', { password: 'wrong' })).status, 401);
    const login = await httpJson('POST', '/api/admin/login', { password: ADMIN_PW });
    assert.strictEqual(login.status, 200); assert.ok(login.body.token);
    const ov = (await httpJson('GET', '/api/admin/overview', null, login.body.token)).body;
    assert.strictEqual(ov.server.version, hello.version.version);
    assert.deepStrictEqual(ov.users.map(u => u.name).sort(), ['主持', '队员']);
    assert.ok(ov.users.every(u => u.games === 1 && u.rooms === 1));
    assert.strictEqual(ov.users.find(u => u.name === '主持').wins, 1);
    const room = ov.rooms.find(r => r.code === code);
    assert.ok(room); assert.strictEqual(room.phase, 'ended'); assert.strictEqual(room.map, '测试图');
    assert.strictEqual(ov.games.length, 1);
    const rec = ov.games[0];
    assert.strictEqual(rec.status, 'ended'); assert.strictEqual(rec.room, code);
    assert.deepStrictEqual(rec.teams.map(t => [t.name, t.status, t.score, t.members]).sort(),
      [['红队', 'finished', 650, ['主持']], ['蓝队', 'dead', 0, ['队员']]]);
    assert.ok(ov.online.length >= 1);
    await httpJson('POST', '/api/admin/logout', null, login.body.token);
    assert.strictEqual((await httpJson('GET', '/api/admin/overview', null, login.body.token)).status, 401);
    console.log('  ✓ 版本信息；管理后台登录、用户/房间/对局记录、退出登录');

    await A.req({ t: 'lobby' });
    assert.strictEqual(A.state.room.phase, 'lobby');
    console.log('\n联机测试全部通过');
  } catch (e) {
    console.error('✗', e.message); process.exitCode = 1;
  } finally {
    A.close(); srv.kill();
    setTimeout(() => { try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ } }, 300);
  }
})();
