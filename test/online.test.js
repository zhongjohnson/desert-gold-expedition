'use strict';
// 联机端到端测试：启动服务器，两个 WebSocket 客户端完成一局。node test/online.test.js
const crypto = require('crypto');
const path = require('path');
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const { Client, httpJson, startServer, setPort } = require('./helpers');

const PORT = 3999;
setPort(PORT);
const ADMIN_PW = 'test-admin-' + crypto.randomBytes(4).toString('hex');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-test-'));

(async () => {
  // 显式清空 DATABASE_URL：本测试只用本地文件存储
  const srv = startServer(PORT, { ADMIN_PASSWORD: ADMIN_PW, DATA_DIR, DATABASE_URL: '' });
  await srv.ready;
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
    A.close(); await srv.stop();
    setTimeout(() => { try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ } }, 300);
  }
})();
