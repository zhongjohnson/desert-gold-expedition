// 沙海金途 —— 地图编辑器
import { drawTile, drawLabel, decorateMap, hexPath, SQ3 } from './render.js';

export const BRUSHES = [
  { ch: '.', key: 'desert', name: '沙漠', tip: '普通沙漠格，可通行' },
  { ch: '#', key: 'rock', name: '岩脊', tip: '不可通行的障碍' },
  { ch: 'B', key: 'base', name: '大本营', tip: '起点与终点，只能有一个' },
  { ch: 'V', key: 'village', name: '村庄', tip: '可高价买水和食物' },
  { ch: 'O', key: 'oasis', name: '绿洲', tip: '免费取水' },
  { ch: 'T', key: 'tomb', name: '王陵', tip: '天气多变、有随机事件' },
  { ch: 'M', key: 'mountain', name: '大山', tip: '挖金地点，至少一座' },
  { ch: '~', key: null, name: '橡皮', tip: '移出地图（也可按住右键擦除）' },
];
const CH2KEY = Object.fromEntries(BRUSHES.map(b => [b.ch, b.key]));
const KEY2NAME = Object.fromEntries(BRUSHES.filter(b => b.key).map(b => [b.key, b.name]));
const LIMITS = { minCols: 4, maxCols: 22, minRows: 3, maxRows: 14 };
const STORE_KEY = 'dg_maps';

function neighbors(c, r) {
  const d = (r & 1) ? [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]] : [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  return d.map(([dc, dr]) => [c + dc, r + dr]);
}

/** 与服务器一致的地图校验与统计 */
export function analyzeLayout(grid) {
  const rows = grid.length, cols = rows ? grid[0].length : 0;
  const at = (c, r) => (r < 0 || r >= rows || c < 0 || c >= cols ? '~' : grid[r][c]);
  const pass = (c, r) => { const ch = at(c, r); return ch !== '~' && ch !== '#'; };
  let base = null, mountains = [], tiles = 0;
  const count = { V: 0, O: 0, T: 0, M: 0, B: 0 };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const ch = at(c, r);
    if (ch !== '~') tiles++;
    if (ch in count) count[ch]++;
    if (ch === 'B') base = [c, r];
    if (ch === 'M') mountains.push([c, r]);
  }
  const errors = [];
  if (count.B === 0) errors.push('需要放置一个大本营');
  if (count.B > 1) errors.push('只能有一个大本营');
  if (count.M === 0) errors.push('至少需要一座大山');
  if (tiles > 260) errors.push('地图太大（最多 260 格）');
  const dist = (avoidTomb) => {
    if (!base) return null;
    const D = new Map([[base.join(), 0]]), q = [base];
    while (q.length) {
      const [c, r] = q.shift();
      for (const [a, b] of neighbors(c, r)) {
        const k = a + ',' + b;
        if (D.has(k) || !pass(a, b) || (avoidTomb && at(a, b) === 'T')) continue;
        D.set(k, D.get(c + ',' + r) + 1); q.push([a, b]);
      }
    }
    const v = mountains.map(m => D.get(m.join())).filter(x => x != null);
    return v.length ? Math.min(...v) : null;
  };
  const shortest = dist(false), avoidTomb = dist(true);
  if (base && count.M && shortest == null) errors.push('从大本营无法到达任何大山');
  return { errors, shortest, avoidTomb, count, tiles, cols, rows };
}

/** 去掉四周空白行列，得到紧凑布局 */
function trimLayout(grid) {
  let rows = grid.map(r => r.join(''));
  while (rows.length && !rows[0].replace(/~/g, '')) rows.shift();
  while (rows.length && !rows[rows.length - 1].replace(/~/g, '')) rows.pop();
  return rows;
}

export function loadSavedMaps() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { return []; }
}
function saveMaps(list) { try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); } catch { /* */ } }

/** 解析分享代码：JSON 或纯文本布局 */
export function parseMapCode(text) {
  text = String(text || '').trim();
  if (!text) return null;
  if (text.startsWith('{')) {
    try { const o = JSON.parse(text); if (Array.isArray(o.layout) || typeof o.layout === 'string') return { name: o.name || '', desc: o.desc || '', days: o.days || '', layout: Array.isArray(o.layout) ? o.layout : o.layout.split(/\r?\n/) }; } catch { return null; }
    return null;
  }
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+$/, '')).filter(l => l.length);
  return lines.length ? { name: '', desc: '', days: '', layout: lines } : null;
}

export class MapEditor {
  /**
   * @param {object} o
   * @param {(def) => void} o.onApply 应用到房间（仅主持人）
   * @param {(msg, kind?) => void} o.toast
   * @param {() => Array} o.builtins 内置地图列表
   * @param {() => boolean} o.canApply
   */
  constructor(o) {
    Object.assign(this, o);
    this.modal = document.querySelector('#modal-editor');
    this.cv = document.querySelector('#ed-canvas');
    this.ctx = this.cv.getContext('2d');
    this.brush = '.';
    this.grid = [];
    this.undo = [];
    this.sprites = new Map();
    this.hover = null;
    this.painting = 0;
    this._buildTools();
    this._bind();
    new ResizeObserver(() => this._layout()).observe(this.cv.parentElement);
  }

  /* ----------------------------- 打开 / 载入 ----------------------------- */
  open(def) {
    this.modal.classList.add('show');
    this.load(def || { name: '我的地图', layout: ['B.....', '......', '.....M'] });
    this._refreshTemplates();
    requestAnimationFrame(() => this._layout());
  }
  load(def) {
    const rows = (def.layout || []).map(String);
    const cols = Math.max(LIMITS.minCols, ...rows.map(r => r.length));
    this.grid = rows.map(r => r.padEnd(cols, '~').split(''));
    while (this.grid.length < LIMITS.minRows) this.grid.push(Array(cols).fill('~'));
    this.$('#ed-name').value = def.name || '';
    this.$('#ed-desc').value = def.desc || '';
    this.$('#ed-days').value = def.days || '';
    this.undo = [];
    this._sync();
  }
  def() {
    const days = Number(this.$('#ed-days').value);
    return {
      name: this.$('#ed-name').value.trim() || '自定义地图',
      desc: this.$('#ed-desc').value.trim(),
      days: Number.isFinite(days) && days > 0 ? days : '',
      layout: trimLayout(this.grid),
    };
  }
  $(s) { return this.modal.querySelector(s); }

  /* ----------------------------- 工具栏 ----------------------------- */
  _buildTools() {
    const box = this.$('#ed-brushes');
    box.innerHTML = BRUSHES.map((b, i) => `<button class="brush ${b.ch === this.brush ? 'sel' : ''}" data-brush="${b.ch}" title="${b.tip}（快捷键 ${i + 1}）"><canvas width="44" height="44"></canvas><span>${b.name}</span></button>`).join('');
    box.querySelectorAll('.brush').forEach(btn => {
      const ch = btn.dataset.brush, c = btn.querySelector('canvas'), ctx = c.getContext('2d');
      if (CH2KEY[ch]) drawTile(ctx, 22, 22, 20, { c: 1, r: 1, type: CH2KEY[ch], variant: 0 });
      else { hexPath(ctx, 22, 22, 18); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(255,220,160,.7)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = 'rgba(255,220,160,.8)'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('✕', 22, 23); }
    });
  }
  _setBrush(ch) {
    this.brush = ch;
    this.$('#ed-brushes').querySelectorAll('.brush').forEach(b => b.classList.toggle('sel', b.dataset.brush === ch));
  }
  _refreshTemplates() {
    const sel = this.$('#ed-template');
    const saved = loadSavedMaps();
    sel.innerHTML = `<optgroup label="内置地图">${this.builtins().map(m => `<option value="b:${m.id}">${m.name}</option>`).join('')}</optgroup>` +
      (saved.length ? `<optgroup label="我的地图">${saved.map((m, i) => `<option value="s:${i}">${escapeHtml(m.name)}</option>`).join('')}</optgroup>` : '') +
      `<optgroup label="空白"><option value="blank">空白画布（10×7）</option></optgroup>`;
  }

  _bind() {
    this.$('#ed-brushes').addEventListener('click', e => { const b = e.target.closest('.brush'); if (b) this._setBrush(b.dataset.brush); });
    const resize = () => {
      const cols = clamp(Number(this.$('#ed-cols').value), LIMITS.minCols, LIMITS.maxCols);
      const rows = clamp(Number(this.$('#ed-rows').value), LIMITS.minRows, LIMITS.maxRows);
      this._push();
      const g = [];
      for (let r = 0; r < rows; r++) { g.push([]); for (let c = 0; c < cols; c++) g[r].push(this.grid[r]?.[c] ?? '~'); }
      this.grid = g; this._sync(); this._layout();
    };
    this.$('#ed-cols').addEventListener('change', resize);
    this.$('#ed-rows').addEventListener('change', resize);
    this.$('#ed-load').onclick = () => {
      const v = this.$('#ed-template').value;
      if (v === 'blank') this.load({ name: '新地图', layout: Array(7).fill('~'.repeat(10)) });
      else if (v.startsWith('b:')) { const m = this.builtins().find(x => x.id === v.slice(2)); if (m) this.load({ ...m, name: m.name + '（改）' }); }
      else if (v.startsWith('s:')) { const m = loadSavedMaps()[Number(v.slice(2))]; if (m) this.load(m); }
      this._layout();
    };
    this.$('#ed-fill').onclick = () => { this._push(); this.grid = this.grid.map(r => r.map(ch => (ch === '~' ? '.' : ch))); this._sync(); };
    this.$('#ed-clear').onclick = () => { this._push(); this.grid = this.grid.map(r => r.map(() => '~')); this._sync(); };
    this.$('#ed-undo').onclick = () => this._undo();
    this.$('#ed-save').onclick = () => {
      const d = this.def(), a = analyzeLayout(this.grid);
      if (a.errors.length) { this.toast('地图还有问题：' + a.errors[0], 'err'); return; }
      const list = loadSavedMaps(), i = list.findIndex(m => m.name === d.name);
      if (i >= 0) list[i] = d; else list.push(d);
      saveMaps(list); this._refreshTemplates();
      this.toast(`已保存到「我的地图」：${d.name}`, 'good');
    };
    this.$('#ed-delete').onclick = () => {
      const name = this.$('#ed-name').value.trim();
      const list = loadSavedMaps(), i = list.findIndex(m => m.name === name);
      if (i < 0) { this.toast('「我的地图」里没有同名地图'); return; }
      list.splice(i, 1); saveMaps(list); this._refreshTemplates();
      this.toast(`已删除：${name}`);
    };
    this.$('#ed-export').onclick = () => {
      const code = JSON.stringify(this.def());
      this.$('#ed-code').value = code;
      (navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject()).then(() => this.toast('地图代码已复制，可以发给其他人导入', 'good')).catch(() => this.toast('请手动复制下方代码'));
    };
    this.$('#ed-import').onclick = () => {
      const d = parseMapCode(this.$('#ed-code').value);
      if (!d) { this.toast('无法识别的地图代码', 'err'); return; }
      this.load(d); this._layout(); this.toast('已载入地图代码', 'good');
    };
    this.$('#ed-apply').onclick = () => {
      const a = analyzeLayout(this.grid);
      if (a.errors.length) { this.toast('地图还有问题：' + a.errors[0], 'err'); return; }
      this.onApply(this.def());
    };
    // 画布绘制
    this.cv.addEventListener('contextmenu', e => e.preventDefault());
    this.cv.addEventListener('pointerdown', e => {
      const cell = this._hit(e); if (!cell) return;
      this.cv.setPointerCapture(e.pointerId);
      this.painting = e.button === 2 ? 2 : 1;
      this._push();
      this.lastPt = this._pt(e);
      this._paint(cell);
    });
    this.cv.addEventListener('pointermove', e => {
      const cell = this._hit(e);
      const changed = (cell?.c !== this.hover?.c) || (cell?.r !== this.hover?.r);
      this.hover = cell;
      if (this.painting) {
        // 沿拖动轨迹插值，快速划过也不会漏格
        const p = this._pt(e), q = this.lastPt || p;
        const steps = Math.max(1, Math.ceil(Math.hypot(p.x - q.x, p.y - q.y) / (this.size * 0.4)));
        for (let i = 1; i <= steps; i++) {
          const c = this._cellAt(q.x + (p.x - q.x) * i / steps, q.y + (p.y - q.y) * i / steps);
          if (c) this._paint(c);
        }
        this.lastPt = p;
      } else if (changed) this._draw();
    });
    const stop = () => { if (this.painting) { this.painting = 0; this._sync(); } };
    this.cv.addEventListener('pointerup', stop);
    this.cv.addEventListener('pointercancel', stop);
    this.cv.addEventListener('pointerleave', () => { this.hover = null; this._draw(); });
    window.addEventListener('keydown', e => {
      if (!this.modal.classList.contains('show') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= BRUSHES.length) this._setBrush(BRUSHES[n - 1].ch);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this._undo(); }
    });
  }

  _push() { this.undo.push(this.grid.map(r => r.slice())); if (this.undo.length > 60) this.undo.shift(); }
  _undo() { const g = this.undo.pop(); if (g) { this.grid = g; this._sync(); this._layout(); } }

  _paint({ c, r }) {
    const ch = this.painting === 2 ? '~' : this.brush;
    if (this.grid[r][c] === ch) return;
    if (ch === 'B') for (const row of this.grid) for (let i = 0; i < row.length; i++) if (row[i] === 'B') row[i] = '.';
    this.grid[r][c] = ch;
    this._draw();
  }

  /* ----------------------------- 状态与绘制 ----------------------------- */
  _sync() {
    const a = analyzeLayout(this.grid);
    this.$('#ed-cols').value = a.cols; this.$('#ed-rows').value = a.rows;
    const st = this.$('#ed-status');
    const sug = a.shortest != null ? a.shortest * 2 + 7 : null;
    if (a.errors.length) st.innerHTML = a.errors.map(e => `<div class="bad">✗ ${e}</div>`).join('');
    else st.innerHTML = `<div class="good">✓ 地图有效</div>
      <div>大本营 → 最近大山：<b>${a.shortest}</b> 天${a.count.T ? `；绕开王陵：<b>${a.avoidTomb ?? '无路'}</b>${a.avoidTomb != null ? ' 天' : ''}` : ''}</div>
      <div>村庄 ${a.count.V} · 绿洲 ${a.count.O} · 王陵 ${a.count.T} 格 · 大山 ${a.count.M} 格 · 共 ${a.tiles} 格</div>
      <div class="muted">建议远征天数 ≥ ${sug}（往返 + 挖金）</div>`;
    this.$('#ed-days').placeholder = sug ? `推荐 ${sug}` : '推荐天数';
    this.$('#ed-apply').classList.toggle('hidden', !this.canApply());
    this._draw();
  }

  _layout() {
    const box = this.cv.parentElement.getBoundingClientRect();
    if (!box.width || !this.grid.length) return;
    const w = box.width, h = box.height, dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = w; this.H = h; this.dpr = dpr;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px';
    const rows = this.grid.length, cols = this.grid[0].length;
    this.size = Math.min((w - 24) / (SQ3 * (cols + 0.5)), (h - 24) / (1.5 * (rows - 1) + 2), 60);
    this.ox = (w - SQ3 * this.size * (cols + 0.5)) / 2;
    this.oy = (h - (1.5 * (rows - 1) + 2) * this.size) / 2;
    this.sprites.clear();
    this._draw();
  }
  center(c, r) { const s = this.size; return { x: this.ox + SQ3 * s * (c + 0.5 * (r & 1) + 0.5), y: this.oy + s + 1.5 * s * r }; }
  _pt(e) { const b = this.cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
  _hit(e) { const p = this._pt(e); return this._cellAt(p.x, p.y); }
  _cellAt(mx, my) {
    let best = null, bd = Infinity;
    for (let r = 0; r < this.grid.length; r++) for (let c = 0; c < this.grid[r].length; c++) {
      const p = this.center(c, r), d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d < bd) { bd = d; best = { c, r }; }
    }
    return bd < (this.size * 0.95) ** 2 ? best : null;
  }
  _sprite(t) {
    const s = this.size, seed = (t.c * 7 + t.r * 13) % 4;
    const key = `${t.type}|${t.variant}|${seed}`;
    let sp = this.sprites.get(key);
    if (!sp) {
      sp = document.createElement('canvas');
      const px = Math.ceil(s * 2 + 6);
      sp.width = px * this.dpr; sp.height = px * this.dpr;
      const ctx = sp.getContext('2d'); ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      drawTile(ctx, px / 2, px / 2, s, { c: seed, r: seed * 3, type: t.type, variant: t.variant });
      this.sprites.set(key, sp);
    }
    return sp;
  }
  _draw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      const ctx = this.ctx, s = this.size;
      if (!s) return;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.W, this.H);
      const tiles = [];
      this.grid.forEach((row, r) => row.forEach((ch, c) => { if (ch !== '~') tiles.push({ c, r, type: CH2KEY[ch] }); }));
      const map = decorateMap({ tiles });
      // 空格
      ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,220,160,.18)'; ctx.lineWidth = 1;
      this.grid.forEach((row, r) => row.forEach((ch, c) => { if (ch === '~') { const p = this.center(c, r); hexPath(ctx, p.x, p.y, s * 0.92); ctx.stroke(); } }));
      ctx.setLineDash([]);
      for (const t of map.tiles) {
        const p = this.center(t.c, t.r), sp = this._sprite(t), px = sp.width / this.dpr;
        ctx.drawImage(sp, p.x - px / 2, p.y - px / 2, px, px);
      }
      for (const t of map.tiles) if (t.label) { const p = this.center(t.c, t.r); drawLabel(ctx, p.x, p.y, s, KEY2NAME[t.type]); }
      if (this.hover) {
        const p = this.center(this.hover.c, this.hover.r);
        hexPath(ctx, p.x, p.y, s * 0.95);
        ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = 'rgba(255,226,122,.18)'; ctx.fill();
      }
    });
  }
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, Number.isFinite(v) ? Math.round(v) : a)); }
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
