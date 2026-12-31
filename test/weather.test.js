'use strict';
// 「各地天气不同」选项自测：node test/weather.test.js
const assert = require('assert');
const { Game } = require('../server/game');
const { buildRules, flattenSettings, WDECODE } = require('../server/rules');
const { getBuiltin } = require('../server/map');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓', name); }
const MAP = getBuiltin('classic');
const teams = [{ id: 'a', name: 'A', color: '#f00' }, { id: 'b', name: 'B', color: '#00f' }];
const desertTiles = MAP.tiles.filter(t => t.type === 'desert');

test('默认关闭：天气全图统一，与以前一致', () => {
  const g = new Game(buildRules(), teams, Math.random, MAP);
  assert.strictEqual(g.tileWeather, null);
  assert.strictEqual(g.viewFor('a').regional, false);
  assert.strictEqual(buildRules().regionalWeather, false);
});

test('开启后每天每格都有天气；不可通行处为「.」，大本营始终晴天，第 1 天全图晴', () => {
  const g = new Game(buildRules({ regionalWeather: true }), teams, Math.random, MAP);
  assert.strictEqual(g.tileWeather.length, g.rules.totalDays + 1);
  let mixedDays = 0;
  for (let d = 1; d <= g.rules.totalDays; d++) {
    const s = g.tileWeather[d];
    assert.strictEqual(s.length, MAP.cols * MAP.rows);
    for (let r = 0; r < MAP.rows; r++) for (let c = 0; c < MAP.cols; c++) {
      const ch = s[r * MAP.cols + c];
      if (!MAP.passable(c, r)) assert.strictEqual(ch, '.');
      else assert.ok(WDECODE[ch], `第 ${d} 天 (${c},${r}) 天气无效：${ch}`);
    }
    assert.strictEqual(s[MAP.base.r * MAP.cols + MAP.base.c], 'S');
    if (d === 1) assert.ok([...s].every(ch => ch === 'S' || ch === '.'));
    if (new Set(desertTiles.map(t => s[t.r * MAP.cols + t.c])).size > 1) mixedDays++;
  }
  assert.ok(mixedDays >= g.rules.totalDays / 2, `同一天不同位置的天气应当不同（混合天数 ${mixedDays}）`);
});

test('同一天两支队伍按各自所在格子的天气结算', () => {
  const g = new Game(buildRules({ regionalWeather: true }), teams, Math.random, MAP);
  const [x, y] = desertTiles;
  const day = 1, row = g.tileWeather[day].split('');
  row[x.r * MAP.cols + x.c] = 'T';     // A 所在格：沙尘暴
  row[y.r * MAP.cols + y.c] = 'H';     // B 所在格：高温
  g.tileWeather[day] = row.join('');
  for (const [id, p] of [['a', x], ['b', y]]) {
    const t = g.team(id); t.pos = { c: p.c, r: p.r }; t.inv.water = 10; t.inv.food = 10;
  }
  const res = g.resolveDay();
  assert.strictEqual(res.regional, true);
  assert.strictEqual(res.results.a.weather, 'storm');
  assert.ok(res.results.a.dead, '沙尘暴中无装备应覆没');
  assert.strictEqual(res.results.b.weather, 'hot');
  assert.deepStrictEqual(res.results.b.cons, g.rules.consumption.hot);
  assert.strictEqual(g.team('b').status, 'active');
});

test('神秘老人透露未来各地天气；历史与上帝视角带逐格天气', () => {
  const R = buildRules({ regionalWeather: true, oldManForecastDays: 5 });
  const g = new Game(R, teams, Math.random, MAP);
  for (const id of ['a', 'b']) { g.buy(id, 'water', 4); g.buy(id, 'food', 4); }
  g.setPlan('a', { action: 'oldman' });
  g.resolveDay();
  const a = g.team('a');
  assert.deepStrictEqual(Object.keys(a.forecastMap).map(Number), [2, 3, 4, 5, 6]);
  for (const d of [2, 6]) assert.strictEqual(a.forecastMap[d], g.tileWeather[d]);
  assert.deepStrictEqual(a.forecast, {});
  assert.match(a.journal[0].notes[0], /各地的天气/);
  const va = g.viewFor('a'), vb = g.viewFor('b');
  assert.strictEqual(va.regional, true);
  assert.strictEqual(va.weatherHistory[0].map, g.tileWeather[1]);
  assert.ok(va.teams.find(t => t.id === 'a').forecastMap[3]);
  assert.strictEqual(vb.teams.find(t => t.id === 'a').forecastMap, undefined, '他队看不到老人的预报');
  assert.strictEqual(vb.fullWeather, undefined);
  assert.strictEqual(g.viewFor(null, true).fullWeather.map.length, R.totalDays + 1);
});

test('设置了天气剧本时，剧本覆盖各地随机天气', () => {
  const g = new Game(buildRules({ regionalWeather: true, customWeather: '晴暴热', tombHarshEveryOtherDay: false }), teams, Math.random, MAP);
  const at = (d, t) => g.tileWeather[d][t.r * MAP.cols + t.c];
  assert.ok(desertTiles.every(t => at(2, t) === 'T'));
  assert.ok(desertTiles.every(t => at(3, t) === 'H'));
});

test('天气分布设置：三选一，兼容旧的 regionalWeather 开关', () => {
  assert.strictEqual(buildRules().weatherMode, 'global');
  assert.strictEqual(buildRules({ weatherMode: 'type' }).regionalWeather, true);
  assert.strictEqual(buildRules({ weatherMode: 'tile' }).regionalWeather, true);
  assert.strictEqual(buildRules({ weatherMode: 'nope' }).weatherMode, 'global');
  assert.strictEqual(buildRules({ regionalWeather: true }).weatherMode, 'tile');
  assert.strictEqual(flattenSettings(buildRules({ weatherMode: 'type' })).weatherMode, 'type');
  assert.strictEqual(buildRules({ ...flattenSettings(buildRules({ weatherMode: 'type' })), totalDays: 20 }).weatherMode, 'type');
});

test('同类地形天气相同：同一天同类格子天气一致，不同类地形各自随机', () => {
  const M = getBuiltin('caravan');
  let differ = 0;
  for (let k = 0; k < 3; k++) {
    const g = new Game(buildRules({ weatherMode: 'type' }), teams, Math.random, M);
    assert.ok(g.typeWeather && g.tileWeather);
    for (let d = 1; d <= g.rules.totalDays; d++) {
      const by = {};
      for (const t of M.tiles) {
        if (!M.passable(t.c, t.r)) continue;
        (by[t.type] = by[t.type] || new Set()).add(g.tileWeather[d][t.r * M.cols + t.c]);
      }
      for (const [type, set] of Object.entries(by)) assert.strictEqual(set.size, 1, `第 ${d} 天 ${type} 应只有一种天气`);
      assert.ok(by.base.has('S'));
      if ([...by.desert][0] !== [...by.village][0]) differ++;
      assert.deepStrictEqual(g._typesOn(d), Object.fromEntries(Object.entries(by).map(([k2, v]) => [k2, WDECODE[[...v][0]]])));
    }
  }
  assert.ok(differ > 5, '沙漠与村庄的天气应当各自随机');
});

test('同类地形模式：结算带出各类地形天气，老人预报与视图正常', () => {
  const M = getBuiltin('caravan');
  const g = new Game(buildRules({ weatherMode: 'type', oldManForecastDays: 3 }), teams, Math.random, M);
  for (const id of ['a', 'b']) { g.buy(id, 'water', 4); g.buy(id, 'food', 4); }
  g.setPlan('a', { action: 'oldman' });
  const res = g.resolveDay();
  assert.strictEqual(res.mode, 'type');
  assert.deepStrictEqual(res.types, g._typesOn(1));
  assert.deepStrictEqual(Object.keys(g.team('a').forecastMap).map(Number), [2, 3, 4]);
  const v = g.viewFor('a');
  assert.strictEqual(v.weatherMode, 'type');
  assert.deepStrictEqual(v.weatherHistory[0].types, g._typesOn(1));
  // 全图统一模式下不带这些字段
  const g2 = new Game(buildRules(), teams, Math.random, M);
  g2.buy('a', 'water', 2); g2.buy('a', 'food', 2); g2.buy('b', 'water', 2); g2.buy('b', 'food', 2);
  assert.strictEqual(g2.resolveDay().types, null);
  assert.strictEqual(g2.typeWeather, null);
});

console.log(`\n各地天气测试全部通过（${passed} 项）`);
