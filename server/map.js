'use strict';
/**
 * 六边形地图（尖顶朝上，奇数行右移 odd-r 偏移坐标）。每格代表一天路程，每天只能走到相邻一格。
 * 布局用字符串数组描述：
 *  B 大本营  V 村庄  O 绿洲  T 王陵  M 大山(金矿)  . 沙漠  # 岩脊(不可通行)  ~ 地图外
 */
const { BUILTIN_MAPS, DEFAULT_MAP_ID } = require('./maps');

const TILE_INFO = {
  B: { key: 'base',     name: '大本营', desc: '可购买水、食物、帐篷、指南针；可拜访神秘老人询问天气；风和日丽。' },
  V: { key: 'village',  name: '村庄',   desc: '只能买水和食物，价格是大本营的数倍；买不到帐篷和指南针。' },
  O: { key: 'oasis',    name: '绿洲',   desc: '可免费取水（受骆驼负重限制），没有食物。' },
  T: { key: 'tomb',     name: '王陵',   desc: '穿越王陵往往是捷径，但天气多变、常有随机事件。' },
  M: { key: 'mountain', name: '大山',   desc: '金矿所在。到达当天休息，次日起每天可挖金。' },
  '.': { key: 'desert', name: '沙漠',   desc: '茫茫黄沙。' },
  '#': { key: 'rock',   name: '岩脊',   desc: '陡峭岩脊，无法通行。' },
};
const VALID_CHARS = new Set([...Object.keys(TILE_INFO), '~']);
const LIMITS = { minCols: 4, maxCols: 22, minRows: 3, maxRows: 14 };

const KEY_TO_NAME = {};
for (const ch of Object.keys(TILE_INFO)) KEY_TO_NAME[TILE_INFO[ch].key] = TILE_INFO[ch].name;

function offsets(r) {
  return (r & 1)
    ? [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]]
    : [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
}

/** 把用户输入整理成等宽的行数组；返回 { layout } 或 { error } */
function normalizeLayout(input) {
  let rows = Array.isArray(input) ? input.map(String) : String(input || '').split(/\r?\n/);
  rows = rows.map(r => r.replace(/\s+$/, '').replace(/ /g, '~'));
  while (rows.length && !rows[0].replace(/~/g, '')) rows.shift();
  while (rows.length && !rows[rows.length - 1].replace(/~/g, '')) rows.pop();
  if (!rows.length) return { error: '地图是空的' };
  const cols = Math.max(...rows.map(r => r.length));
  if (rows.length < LIMITS.minRows || rows.length > LIMITS.maxRows) return { error: `行数需在 ${LIMITS.minRows}–${LIMITS.maxRows} 之间（当前 ${rows.length}）` };
  if (cols < LIMITS.minCols || cols > LIMITS.maxCols) return { error: `列数需在 ${LIMITS.minCols}–${LIMITS.maxCols} 之间（当前 ${cols}）` };
  rows = rows.map(r => r.padEnd(cols, '~'));
  for (const r of rows) for (const ch of r) if (!VALID_CHARS.has(ch)) return { error: `地图中有无效字符「${ch}」` };
  return { layout: rows };
}

class GameMap {
  /** @param {{id?, name?, desc?, days?, layout}} def 布局需已通过 validateMap */
  constructor(def) {
    this.id = def.id || 'custom';
    this.name = def.name || '自定义地图';
    this.desc = def.desc || '';
    this.days = def.days || null;
    this.layout = def.layout.slice();
    this.rows = this.layout.length;
    this.cols = this.layout[0].length;
    this.tiles = [];
    this.base = null;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const ch = this.layout[r][c];
        if (ch === '~') continue;
        this.tiles.push({ c, r, type: TILE_INFO[ch].key });
        if (ch === 'B') this.base = { c, r };
      }
    }
    this.stats = this._stats();
  }

  charAt(c, r) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return '~';
    return this.layout[r][c];
  }
  typeAt(c, r) { const ch = this.charAt(c, r); return ch === '~' ? null : TILE_INFO[ch].key; }
  passable(c, r) { const t = this.typeAt(c, r); return !!t && t !== 'rock'; }
  neighbors(c, r) {
    return offsets(r).map(([dc, dr]) => ({ c: c + dc, r: r + dr })).filter(p => this.passable(p.c, p.r));
  }
  isAdjacent(a, b) { return this.neighbors(a.c, a.r).some(p => p.c === b.c && p.r === b.r); }
  nameOf(type) { return KEY_TO_NAME[type] || ''; }

  /** 从 from 出发的最短天数表；avoid(type) 为真则不经过该类地块 */
  distances(from, avoid) {
    const key = p => p.c + ',' + p.r;
    const D = new Map([[key(from), 0]]);
    const q = [from];
    while (q.length) {
      const cur = q.shift();
      for (const n of this.neighbors(cur.c, cur.r)) {
        const k = key(n);
        if (D.has(k)) continue;
        if (avoid && avoid(this.typeAt(n.c, n.r))) continue;
        D.set(k, D.get(key(cur)) + 1);
        q.push(n);
      }
    }
    return D;
  }

  _stats() {
    const count = t => this.tiles.filter(x => x.type === t).length;
    const mountains = this.tiles.filter(t => t.type === 'mountain');
    const near = (D) => {
      const v = mountains.map(m => D.get(m.c + ',' + m.r)).filter(x => x != null);
      return v.length ? Math.min(...v) : null;
    };
    return {
      tiles: this.tiles.filter(t => t.type !== 'rock').length,
      villages: count('village'), oases: count('oasis'), tombs: count('tomb'), mountains: mountains.length,
      shortest: this.base ? near(this.distances(this.base)) : null,
      avoidTomb: this.base ? near(this.distances(this.base, t => t === 'tomb')) : null,
    };
  }

  /** 发送给客户端的地图描述 */
  publicMap() {
    const info = {};
    for (const ch of Object.keys(TILE_INFO)) info[TILE_INFO[ch].key] = { name: TILE_INFO[ch].name, desc: TILE_INFO[ch].desc };
    return {
      id: this.id, name: this.name, desc: this.desc, days: this.days,
      cols: this.cols, rows: this.rows, layout: this.layout, tiles: this.tiles, info, base: this.base, stats: this.stats,
    };
  }
}

/** 校验一份地图定义；成功返回 { map }，失败返回 { error } */
function validateMap(def) {
  if (!def || typeof def !== 'object') return { error: '地图数据无效' };
  const n = normalizeLayout(def.layout);
  if (n.error) return n;
  const layout = n.layout;
  const all = layout.join('');
  const bases = (all.match(/B/g) || []).length;
  if (bases !== 1) return { error: bases ? '只能有一个大本营' : '地图上需要一个大本营（B）' };
  if (!all.includes('M')) return { error: '地图上至少需要一座大山（M）' };
  const clean = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim();
  const map = new GameMap({
    id: def.id || 'custom', name: clean(def.name).slice(0, 16) || '自定义地图', desc: clean(def.desc).slice(0, 80),
    days: Number.isFinite(Number(def.days)) && def.days ? Math.max(10, Math.min(40, Math.round(def.days))) : null, layout,
  });
  if (map.stats.shortest == null) return { error: '从大本营无法到达任何一座大山' };
  if (map.tiles.length > 260) return { error: '地图太大了（最多 260 格）' };
  return { map };
}

const BUILTIN = new Map();
for (const def of BUILTIN_MAPS) {
  const res = validateMap(def);
  if (res.error) throw new Error(`内置地图 ${def.id} 无效：${res.error}`);
  BUILTIN.set(def.id, res.map);
}
function getBuiltin(id) { return BUILTIN.get(id) || BUILTIN.get(DEFAULT_MAP_ID); }
function listBuiltin() { return [...BUILTIN.values()].map(m => m.publicMap()); }

module.exports = { GameMap, TILE_INFO, LIMITS, validateMap, normalizeLayout, getBuiltin, listBuiltin, DEFAULT_MAP_ID };
