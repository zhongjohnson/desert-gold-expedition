'use strict';
// 「各地天气不同」选项自测：node test/weather.test.js
const assert = require('assert');
const { Game } = require('../server/game');
const { buildRules, WDECODE } = require('../server/rules');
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

console.log(`\n各地天气测试全部通过（${passed} 项）`);
