'use strict';
/**
 * 六边形地图（尖顶朝上，奇数行右移 odd-r 偏移坐标）。每格代表一天路程，每天只能走到相邻一格。
 *  B 大本营  V 村庄  O 绿洲  T 王陵  M 大山(金矿)  . 沙漠  # 岩脊(不可通行)  ~ 地图外
 *
 * 路线设计：中路穿越王陵最近（单程 8 天），北路经村庄、南路经绿洲单程约 11 天；大山附近另有一处绿洲可往返补水。
 */
const LAYOUT = [
  '~#..V..#~~',
  '#.O#.#..#~',
  '#..#T#...M',
  'B..TTT..MM',
  '#..#T#...M',
  '#.O#.#.O#~',
  '~#..O..#~~',
];

const TILE_INFO = {
  B: { key: 'base',     name: '大本营', desc: '可购买水、食物、帐篷、指南针；可拜访神秘老人询问天气；风和日丽。' },
  V: { key: 'village',  name: '村庄',   desc: '只能买水和食物，价格是大本营的数倍；买不到帐篷和指南针。' },
  O: { key: 'oasis',    name: '绿洲',   desc: '可免费取水（受骆驼负重限制），没有食物。' },
  T: { key: 'tomb',     name: '王陵',   desc: '穿越王陵是捷径，但天气多变、常有随机事件。' },
  M: { key: 'mountain', name: '大山',   desc: '金矿所在。到达当天休息，次日起每天可挖金。' },
  '.': { key: 'desert', name: '沙漠',   desc: '茫茫黄沙。' },
  '#': { key: 'rock',   name: '岩脊',   desc: '陡峭岩脊，无法通行。' },
};

const ROWS = LAYOUT.length;
const COLS = LAYOUT[0].length;

function charAt(c, r) {
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return '~';
  return LAYOUT[r][c];
}
function typeAt(c, r) {
  const ch = charAt(c, r);
  return ch === '~' ? null : TILE_INFO[ch].key;
}
function passable(c, r) {
  const t = typeAt(c, r);
  return !!t && t !== 'rock';
}
function neighbors(c, r) {
  const d = (r & 1)
    ? [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]]
    : [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  return d.map(([dc, dr]) => ({ c: c + dc, r: r + dr })).filter(p => passable(p.c, p.r));
}
function isAdjacent(a, b) {
  return neighbors(a.c, a.r).some(p => p.c === b.c && p.r === b.r);
}

let BASE = null;
const tiles = [];
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    const ch = charAt(c, r);
    if (ch === '~') continue;
    tiles.push({ c, r, type: TILE_INFO[ch].key });
    if (ch === 'B') BASE = { c, r };
  }
}

function nameOf(type) {
  const k = Object.keys(TILE_INFO).find(ch => TILE_INFO[ch].key === type);
  return k ? TILE_INFO[k].name : '';
}

/** 发送给客户端的地图描述 */
function publicMap() {
  const info = {};
  for (const k of Object.keys(TILE_INFO)) info[TILE_INFO[k].key] = { name: TILE_INFO[k].name, desc: TILE_INFO[k].desc };
  return { cols: COLS, rows: ROWS, tiles, info, base: BASE };
}

module.exports = { ROWS, COLS, BASE, nameOf, typeAt, passable, neighbors, isAdjacent, publicMap, TILE_INFO };
