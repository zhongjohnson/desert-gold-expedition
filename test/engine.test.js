'use strict';
// 游戏引擎自测：node test/engine.test.js
const assert = require('assert');
const { Game: BaseGame } = require('../server/game');
const { buildRules } = require('../server/rules');
const { getBuiltin, listBuiltin, validateMap } = require('../server/map');
const MAP = getBuiltin('classic');
// 以下大部分用例基于「王陵捷径」地图的坐标
class Game extends BaseGame { constructor(r, t, rng = Math.random, map = MAP) { super(r, t, rng, map); } }

function bfsPath(from, to, avoidTomb) {
  const key = p => p.c + ',' + p.r;
  const prev = { [key(from)]: null };
  const q = [from];
  while (q.length) {
    const cur = q.shift();
    if (cur.c === to.c && cur.r === to.r) break;
    for (const n of MAP.neighbors(cur.c, cur.r)) {
      if (key(n) in prev) continue;
      if (avoidTomb && MAP.typeAt(n.c, n.r) === 'tomb') continue;
      prev[key(n)] = cur; q.push(n);
    }
  }
  const path = []; let c = to;
  while (c && key(c) !== key(from)) { path.unshift(c); c = prev[key(c)]; }
  return path;
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓', name); }

const allSunny = n => '晴'.repeat(n);

test('初始状态与购买/负重/资金校验', () => {
  const g = new Game(buildRules(), [{ id: 'a', name: 'A', color: '#f00' }]);
  const t = g.team('a');
  assert.deepStrictEqual(t.pos, MAP.base);
  assert.strictEqual(t.money, 1000);
  assert.strictEqual(g.buy('a', 'water', 10), null);
  assert.strictEqual(t.money, 750);
  assert.strictEqual(g.weight(t), 500);
  assert.match(g.buy('a', 'water', 11), /负重/);
  assert.match(g.buy('a', 'tent', 2), /资金/);
  assert.strictEqual(g.buy('a', 'food', 20), null);
  assert.strictEqual(g.weight(t), 700);
  assert.strictEqual(g.buy('a', 'compass', 1), null);
  assert.strictEqual(t.money, 450);
  assert.match(g.takeWater('a', 1), /绿洲/);
});

test('晴天消耗 1 水 1 食；高温 3 水 1 食；物资不足即失败', () => {
  const g = new Game(buildRules({ customWeather: '晴热热' }), [{ id: 'a', name: 'A', color: '#f00' }]);
  const t = g.team('a');
  g.buy('a', 'water', 4); g.buy('a', 'food', 5);
  const step = MAP.neighbors(t.pos.c, t.pos.r).find(n => MAP.typeAt(n.c, n.r) === 'desert');
  g.setPlan('a', { action: 'move', target: step });
  g.resolveDay();
  assert.strictEqual(t.inv.water, 3); assert.strictEqual(t.inv.food, 4);
  g.resolveDay(); // 高温（沙漠）
  assert.strictEqual(t.inv.water, 0); assert.strictEqual(t.inv.food, 3);
  g.resolveDay(); // 再高温：水不足
  assert.strictEqual(t.status, 'dead');
});

test('沙尘暴：无帐篷无指南针即失败；帐篷原地扎营；指南针继续前进', () => {
  const rules = buildRules({ customWeather: '晴暴暴暴' });
  const g = new Game(rules, [{ id: 'a', name: 'A', color: '#f00' }, { id: 'b', name: 'B', color: '#0f0' }, { id: 'c', name: 'C', color: '#00f' }]);
  for (const id of ['a', 'b', 'c']) { g.buy(id, 'water', 8); g.buy(id, 'food', 20); }
  g.buy('b', 'tent', 1); g.buy('c', 'compass', 2);
  const path = bfsPath(MAP.base, { c: 9, r: 3 }, true);
  for (const id of ['a', 'b', 'c']) g.setPlan(id, { action: 'move', target: path[0] });
  g.resolveDay();
  for (const id of ['a', 'b', 'c']) g.setPlan(id, { action: 'move', target: path[1] });
  g.resolveDay();
  assert.strictEqual(g.team('a').status, 'dead');
  const b = g.team('b'), c = g.team('c');
  assert.deepStrictEqual(b.pos, path[0]);             // 帐篷：原地
  assert.deepStrictEqual(b.tents, [2]);
  assert.strictEqual(b.inv.food, 18);                 // 帐篷按晴天消耗
  assert.deepStrictEqual(c.pos, path[1]);             // 指南针：前进
  assert.strictEqual(c.compasses.length, 1);
  assert.strictEqual(c.inv.water, 8 - 1 - 2); assert.strictEqual(c.inv.food, 20 - 1 - 5);
});

test('完整远征：去大山挖金并按时返回大本营', () => {
  const rules = buildRules({ customWeather: allSunny(25), tombEventChance: 0, startMoney: 5000 });
  rules.capacity = 5000;
  const g = new Game(rules, [{ id: 'a', name: 'A', color: '#f00' }]);
  const t = g.team('a');
  const mountain = { c: 8, r: 3 };
  const go = bfsPath(MAP.base, mountain, false);
  assert.ok(go.length <= 9, '王陵捷径单程应不超过 9 天，实际 ' + go.length);
  const around = bfsPath(MAP.base, mountain, true);
  assert.ok(around.length > go.length, '绕行应比穿越王陵远');
  assert.strictEqual(g.buy('a', 'water', 50), null); g.buy('a', 'food', 50);
  assert.strictEqual(g.buy('a', 'compass', 6), null);     // 王陵隔天必有恶劣天气，备指南针穿越
  for (const p of go) { g.setPlan('a', { action: 'move', target: p, stormPref: 'compass' }); g.resolveDay(); }
  assert.strictEqual(t.status, 'active', t.reason);
  assert.strictEqual(MAP.typeAt(t.pos.c, t.pos.r), 'mountain');
  let mined = 0;
  while (g.day + go.length < 25 && t.inv.water > go.length * 3 && g.freeCapacity(t) >= 50) {
    g.setPlan('a', { action: 'mine' }); g.resolveDay(); mined++;
  }
  assert.ok(t.inv.gold > 0, JSON.stringify({ day: g.day, inv: t.inv }));
  const back = bfsPath(t.pos, MAP.base, false);
  for (const p of back) { g.setPlan('a', { action: 'move', target: p }); g.resolveDay(); }
  assert.strictEqual(t.status, 'active', t.reason);
  assert.deepStrictEqual(t.pos, MAP.base);
  assert.strictEqual(g.finish('a'), null);
  assert.strictEqual(t.status, 'finished');
  assert.strictEqual(t.score, t.money + t.inv.gold * 1000);
  assert.strictEqual(g.phase, 'ended');
  console.log(`    （单程 ${go.length} 天，挖金 ${mined} 天，得分 ${t.score}）`);
});

test('期限到时未回大本营判定失败', () => {
  const g = new Game(buildRules({ totalDays: 10, customWeather: allSunny(10) }), [{ id: 'a', name: 'A', color: '#f00' }]);
  g.buy('a', 'water', 15); g.buy('a', 'food', 15);
  const n = MAP.neighbors(MAP.base.c, MAP.base.r)[0];
  g.setPlan('a', { action: 'move', target: n });
  for (let i = 0; i < 10; i++) g.resolveDay();
  assert.strictEqual(g.team('a').status, 'stranded');
  assert.strictEqual(g.team('a').score, 0);
  assert.strictEqual(g.phase, 'ended');
});

test('神秘老人透露未来天气；王陵隔天恶劣天气', () => {
  const g = new Game(buildRules(), [{ id: 'a', name: 'A', color: '#f00' }]);
  g.buy('a', 'water', 2); g.buy('a', 'food', 2);
  g.setPlan('a', { action: 'oldman' });
  g.resolveDay();
  const f = g.team('a').forecast;
  assert.strictEqual(Object.keys(f).length, 10);
  assert.strictEqual(f[2], g.weather[2]);
  for (let d = 2; d <= 25; d += 2) assert.notStrictEqual(g.tombWeather[d], 'sunny');
});

test('内置地图均有效，且能在推荐天数内往返', () => {
  const list = listBuiltin();
  assert.ok(list.length >= 5);
  for (const m of list) {
    assert.ok(m.stats.shortest != null, m.id);
    assert.ok(m.stats.shortest * 2 + 3 <= (m.days || 25), `${m.name} 推荐天数不足以往返`);
    const g = new Game(buildRules({ totalDays: m.days }), [{ id: 'a', name: 'A', color: '#f00' }], Math.random, getBuiltin(m.id));
    assert.deepStrictEqual(g.team('a').pos, m.base);
  }
});

test('默认地图为驼铃古道：王陵捷径 6 天，东西两线绕行', () => {
  const g = new BaseGame(buildRules(), [{ id: 'a', name: 'A', color: '#f00' }]);
  assert.strictEqual(g.map.id, 'caravan');
  assert.strictEqual(listBuiltin()[0].id, 'caravan');
  assert.strictEqual(g.map.stats.shortest, 6);
  assert.ok(g.map.stats.avoidTomb >= 11);
  assert.deepStrictEqual(g.map.base, { c: 7, r: 7 });
});

test('自定义地图校验', () => {
  assert.match(validateMap({ layout: ['....', '..M.', '....'] }).error, /大本营/);
  assert.match(validateMap({ layout: ['B...', '....', '...B'] }).error, /只能有一个/);
  assert.match(validateMap({ layout: ['B.#.', '..#M', '..#.'] }).error, /无法到达/);
  assert.match(validateMap({ layout: ['B..X', '...M', '....'] }).error, /无效字符/);
  const ok = validateMap({ name: '<b>小图</b>', layout: 'B...\n.O..\n...M' });
  assert.ok(ok.map, ok.error);
  assert.strictEqual(ok.map.name, 'b小图/b');
  assert.strictEqual(ok.map.stats.shortest, 4); // 六边形距离：(0,0)→(3,2)
  const g = new Game(buildRules(), [{ id: 'a', name: 'A', color: '#f00' }], Math.random, ok.map);
  assert.strictEqual(g.tileType(g.team('a')), 'base');
});

console.log(`\n引擎测试通过 ${passed} 项`);
