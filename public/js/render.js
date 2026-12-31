// 沙海金途 —— 地图渲染（Canvas 程序化绘制，无外部图片）
const SQ3 = Math.sqrt(3);
const TAU = Math.PI * 2;

function rng(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function hexPath(ctx, x, y, s) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    const px = x + s * Math.cos(a), py = y + s * Math.sin(a);
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
}
function ellipse(ctx, x, y, rx, ry, rot = 0) { ctx.beginPath(); ctx.ellipse(x, y, Math.abs(rx), Math.abs(ry), rot, 0, TAU); }
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function lerp(a, b, t) { return a + (b - a) * t; }

/* ============================ 地块美术 ============================ */
function grad(ctx, x, y, s, c1, c2) {
  const g = ctx.createLinearGradient(x - s * 0.6, y - s, x + s * 0.6, y + s);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  return g;
}

function drawPalm(ctx, x, y, h, lean = 0.2) {
  ctx.save();
  ctx.strokeStyle = '#7a4b22'; ctx.lineWidth = h * 0.09; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + h * lean * 0.2, y - h * 0.5, x + h * lean, y - h); ctx.stroke();
  ctx.strokeStyle = 'rgba(60,30,10,.35)'; ctx.lineWidth = h * 0.02;
  for (let i = 1; i < 6; i++) { const t = i / 6; const px = x + h * lean * t * t, py = y - h * t; ctx.beginPath(); ctx.moveTo(px - h * 0.04, py); ctx.lineTo(px + h * 0.04, py + h * 0.02); ctx.stroke(); }
  const tx = x + h * lean, ty = y - h;
  const fronds = [[-1, 0.2], [-0.7, -0.35], [0, -0.55], [0.7, -0.35], [1, 0.2], [-0.4, 0.45], [0.45, 0.45]];
  for (const [dx, dy] of fronds) {
    ctx.fillStyle = dy > 0.3 ? '#3f7a2a' : '#5aa13a';
    ctx.beginPath(); ctx.moveTo(tx, ty);
    ctx.quadraticCurveTo(tx + dx * h * 0.35, ty + dy * h * 0.35 - h * 0.18, tx + dx * h * 0.55, ty + dy * h * 0.35 + h * 0.1);
    ctx.quadraticCurveTo(tx + dx * h * 0.3, ty + dy * h * 0.2, tx, ty);
    ctx.fill();
  }
  ctx.fillStyle = '#6b3d16'; ellipse(ctx, tx, ty + h * 0.03, h * 0.06, h * 0.05); ctx.fill();
  ctx.restore();
}

function drawRipples(ctx, x, y, s, r, col = 'rgba(150,95,40,.22)') {
  ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, s * 0.025); ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const yy = y - s * 0.55 + i * s * 0.35 + (r() - 0.5) * s * 0.1;
    const x0 = x - s * (0.55 + r() * 0.2), x1 = x + s * (0.55 + r() * 0.2);
    ctx.beginPath(); ctx.moveTo(x0, yy);
    ctx.bezierCurveTo(x0 + s * 0.4, yy - s * 0.18, x1 - s * 0.4, yy + s * 0.18, x1, yy);
    ctx.stroke();
  }
}

const TILE_ART = {
  desert(ctx, x, y, s, r) {
    ctx.fillStyle = grad(ctx, x, y, s, '#f6d79b', '#dba760'); ctx.fill();
    drawRipples(ctx, x, y, s, r);
    for (let i = 0; i < 6; i++) { ctx.fillStyle = `rgba(120,70,30,${0.15 + r() * 0.2})`; ellipse(ctx, x + (r() - 0.5) * s * 1.2, y + (r() - 0.5) * s * 1.2, s * 0.025, s * 0.018); ctx.fill(); }
    const k = r();
    if (k < 0.22) { // 枯灌木
      ctx.strokeStyle = '#7d5a2c'; ctx.lineWidth = s * 0.025;
      const bx = x + (r() - 0.5) * s * 0.6, by = y + (r() - 0.3) * s * 0.5;
      for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + (i - 2.5) * 0.35; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(a) * s * 0.16, by + Math.sin(a) * s * 0.16); ctx.stroke(); }
    } else if (k < 0.32) { // 兽骨
      const bx = x + (r() - 0.5) * s * 0.6, by = y + (r() - 0.2) * s * 0.4;
      ctx.fillStyle = '#f3ead2'; ellipse(ctx, bx, by, s * 0.08, s * 0.06); ctx.fill();
      ctx.fillStyle = '#5b3a1e'; ellipse(ctx, bx - s * 0.025, by - s * 0.005, s * 0.015, s * 0.015); ctx.fill(); ellipse(ctx, bx + s * 0.025, by - s * 0.005, s * 0.015, s * 0.015); ctx.fill();
      ctx.strokeStyle = '#f3ead2'; ctx.lineWidth = s * 0.02; ctx.beginPath(); ctx.moveTo(bx + s * 0.1, by + s * 0.05); ctx.lineTo(bx + s * 0.26, by + s * 0.08); ctx.stroke();
    } else if (k < 0.42) { // 小沙丘
      const bx = x + (r() - 0.5) * s * 0.5, by = y + s * 0.2;
      ctx.fillStyle = 'rgba(255,235,190,.55)'; ctx.beginPath(); ctx.moveTo(bx - s * 0.35, by); ctx.quadraticCurveTo(bx - s * 0.05, by - s * 0.3, bx + s * 0.35, by); ctx.fill();
      ctx.fillStyle = 'rgba(170,110,50,.35)'; ctx.beginPath(); ctx.moveTo(bx - s * 0.02, by - s * 0.15); ctx.quadraticCurveTo(bx + s * 0.15, by - s * 0.1, bx + s * 0.35, by); ctx.lineTo(bx + s * 0.05, by); ctx.fill();
    }
  },
  rock(ctx, x, y, s, r) {
    ctx.fillStyle = grad(ctx, x, y, s, '#7d5e48', '#3f2a1d'); ctx.fill();
    // 碎石
    for (let i = 0; i < 10; i++) { ctx.fillStyle = 'rgba(30,18,10,.35)'; ellipse(ctx, x + (r() - 0.5) * s * 1.5, y + (r() - 0.5) * s * 1.5, s * 0.04, s * 0.03); ctx.fill(); }
    const rocks = [[0.02, -0.28, 0.32], [-0.36, -0.02, 0.27], [0.36, 0.0, 0.29], [-0.12, 0.3, 0.3], [0.3, 0.42, 0.2], [-0.5, 0.4, 0.16]];
    rocks.sort((p, q) => p[1] - q[1]);
    for (const [dx, dy, rad] of rocks) {
      const bx = x + dx * s, by = y + dy * s, R0 = rad * s;
      const pts = [];
      for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; const k = 0.78 + r() * 0.3; pts.push([bx + Math.cos(a) * R0 * k, by + Math.sin(a) * R0 * k * 0.82]); }
      const path = () => { ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); };
      ctx.fillStyle = 'rgba(20,10,5,.45)'; ellipse(ctx, bx + R0 * 0.15, by + R0 * 0.75, R0 * 0.95, R0 * 0.25); ctx.fill();
      path(); ctx.fillStyle = '#8f7562'; ctx.fill();
      ctx.save(); path(); ctx.clip();
      ctx.fillStyle = '#5b4535'; ellipse(ctx, bx + R0 * 0.45, by + R0 * 0.5, R0 * 0.95, R0 * 0.8); ctx.fill();
      ctx.fillStyle = '#b39a84'; ellipse(ctx, bx - R0 * 0.35, by - R0 * 0.4, R0 * 0.5, R0 * 0.32, -0.4); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(30,18,10,.6)'; ctx.lineWidth = Math.max(1, s * 0.018);
      ctx.beginPath(); ctx.moveTo(bx - R0 * 0.1, by - R0 * 0.5); ctx.lineTo(bx + R0 * 0.05, by - R0 * 0.1); ctx.lineTo(bx - R0 * 0.08, by + R0 * 0.25); ctx.stroke();
      path(); ctx.strokeStyle = 'rgba(30,18,10,.5)'; ctx.stroke();
    }
  },
  base(ctx, x, y, s, r) {
    ctx.fillStyle = grad(ctx, x, y, s, '#fbe6b8', '#e2b674'); ctx.fill();
    drawRipples(ctx, x, y, s, r, 'rgba(150,95,40,.12)');
    // 篝火
    ctx.fillStyle = '#5b3a1e'; ellipse(ctx, x + s * 0.05, y + s * 0.42, s * 0.12, s * 0.04); ctx.fill();
    ctx.fillStyle = '#ff8a1e'; ctx.beginPath(); ctx.moveTo(x - s * 0.05, y + s * 0.42); ctx.quadraticCurveTo(x + s * 0.05, y + s * 0.18, x + s * 0.15, y + s * 0.42); ctx.fill();
    ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.moveTo(x + s * 0.0, y + s * 0.42); ctx.quadraticCurveTo(x + s * 0.06, y + s * 0.27, x + s * 0.1, y + s * 0.42); ctx.fill();
    const tent = (tx, ty, w, h, c) => {
      ctx.fillStyle = 'rgba(80,40,10,.25)'; ellipse(ctx, tx + w * 0.1, ty, w * 1.1, h * 0.12); ctx.fill();
      ctx.fillStyle = '#f5ecd8'; ctx.beginPath(); ctx.moveTo(tx - w, ty); ctx.lineTo(tx, ty - h); ctx.lineTo(tx + w, ty); ctx.fill();
      ctx.fillStyle = '#d6c6a4'; ctx.beginPath(); ctx.moveTo(tx, ty - h); ctx.lineTo(tx + w, ty); ctx.lineTo(tx + w * 0.3, ty); ctx.fill();
      ctx.strokeStyle = c; ctx.lineWidth = s * 0.04;
      ctx.beginPath(); ctx.moveTo(tx - w * 0.55, ty - h * 0.45); ctx.lineTo(tx + w * 0.55, ty - h * 0.45); ctx.stroke();
      ctx.fillStyle = '#4a2a12'; ctx.beginPath(); ctx.moveTo(tx - w * 0.22, ty); ctx.lineTo(tx, ty - h * 0.55); ctx.lineTo(tx + w * 0.22, ty); ctx.fill();
    };
    tent(x - s * 0.32, y + s * 0.1, s * 0.3, s * 0.42, '#c0392b');
    tent(x + s * 0.32, y + s * 0.02, s * 0.26, s * 0.36, '#2e6fb5');
    // 旗杆
    ctx.strokeStyle = '#5b3a1e'; ctx.lineWidth = s * 0.03;
    ctx.beginPath(); ctx.moveTo(x + s * 0.02, y - s * 0.05); ctx.lineTo(x + s * 0.02, y - s * 0.72); ctx.stroke();
    ctx.fillStyle = '#e8a317'; ctx.beginPath(); ctx.moveTo(x + s * 0.03, y - s * 0.72); ctx.quadraticCurveTo(x + s * 0.22, y - s * 0.68, x + s * 0.34, y - s * 0.62); ctx.quadraticCurveTo(x + s * 0.2, y - s * 0.56, x + s * 0.03, y - s * 0.52); ctx.fill();
  },
  village(ctx, x, y, s, r) {
    ctx.fillStyle = grad(ctx, x, y, s, '#f3d49a', '#d9a35c'); ctx.fill();
    drawPalm(ctx, x + s * 0.48, y + s * 0.3, s * 0.55, -0.25);
    const house = (hx, hy, w, h, dome) => {
      ctx.fillStyle = 'rgba(80,40,10,.25)'; ctx.fillRect(hx - w / 2 + w * 0.12, hy, w, h * 0.12);
      ctx.fillStyle = '#e7c08a'; ctx.fillRect(hx - w / 2, hy - h, w, h);
      ctx.fillStyle = '#c2925a'; ctx.fillRect(hx + w * 0.22, hy - h, w * 0.28, h);
      if (dome) { ctx.fillStyle = dome; ctx.beginPath(); ctx.arc(hx - w * 0.05, hy - h, w * 0.32, Math.PI, 0); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.arc(hx - w * 0.15, hy - h - w * 0.12, w * 0.08, 0, TAU); ctx.fill(); }
      ctx.fillStyle = '#5b3a1e'; roundRect(ctx, hx - w * 0.15, hy - h * 0.48, w * 0.18, h * 0.48, w * 0.08); ctx.fill();
      ctx.fillStyle = '#4a2a12'; ctx.fillRect(hx - w * 0.38, hy - h * 0.78, w * 0.12, w * 0.12);
    };
    house(x - s * 0.3, y + s * 0.05, s * 0.36, s * 0.32, '#f4f1e8');
    house(x + s * 0.12, y - s * 0.12, s * 0.38, s * 0.38, '#3b8fc4');
    house(x - s * 0.02, y + s * 0.42, s * 0.3, s * 0.24, null);
  },
  oasis(ctx, x, y, s, r) {
    ctx.fillStyle = grad(ctx, x, y, s, '#f1d398', '#d6a45e'); ctx.fill();
    ctx.fillStyle = 'rgba(110,160,60,.55)'; ellipse(ctx, x, y + s * 0.12, s * 0.62, s * 0.38); ctx.fill();
    const wg = ctx.createRadialGradient(x - s * 0.1, y + s * 0.05, s * 0.05, x, y + s * 0.12, s * 0.5);
    wg.addColorStop(0, '#8fe3f2'); wg.addColorStop(0.6, '#3aa6cf'); wg.addColorStop(1, '#1e6f9a');
    ctx.fillStyle = wg; ellipse(ctx, x, y + s * 0.12, s * 0.48, s * 0.27); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = s * 0.025;
    ctx.beginPath(); ctx.ellipse(x - s * 0.08, y + s * 0.05, s * 0.2, s * 0.06, 0, Math.PI * 1.1, Math.PI * 1.7); ctx.stroke();
    for (let i = 0; i < 7; i++) {
      const a = r() * TAU, gx = x + Math.cos(a) * s * 0.55, gy = y + s * 0.12 + Math.sin(a) * s * 0.32;
      ctx.strokeStyle = '#4f8f2c'; ctx.lineWidth = s * 0.02;
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + k * s * 0.04, gy - s * 0.09); ctx.stroke(); }
    }
    drawPalm(ctx, x - s * 0.42, y + s * 0.05, s * 0.62, 0.22);
    drawPalm(ctx, x + s * 0.36, y - s * 0.05, s * 0.52, -0.2);
  },
  tomb(ctx, x, y, s, r, extra) {
    ctx.fillStyle = grad(ctx, x, y, s, '#d2a777', '#8f6a58'); ctx.fill();
    ctx.fillStyle = 'rgba(90,50,90,.12)'; ctx.fill();
    // 散落石块
    for (let i = 0; i < 5; i++) { ctx.fillStyle = 'rgba(110,80,60,.5)'; ctx.fillRect(x + (r() - 0.5) * s * 1.1, y + (r() - 0.2) * s * 0.8, s * 0.07, s * 0.05); }
    const v = extra.variant;
    if (v === 0) { // 金字塔
      const bx = x, by = y + s * 0.42, w = s * 0.62, h = s * 0.78;
      ctx.fillStyle = 'rgba(60,30,30,.3)'; ctx.beginPath(); ctx.moveTo(bx - w, by); ctx.lineTo(bx + w * 1.5, by + s * 0.05); ctx.lineTo(bx + w, by); ctx.fill();
      ctx.fillStyle = '#eac68a'; ctx.beginPath(); ctx.moveTo(bx - w, by); ctx.lineTo(bx - w * 0.05, by - h); ctx.lineTo(bx + w * 0.2, by); ctx.fill();
      ctx.fillStyle = '#a97a4c'; ctx.beginPath(); ctx.moveTo(bx - w * 0.05, by - h); ctx.lineTo(bx + w, by); ctx.lineTo(bx + w * 0.2, by); ctx.fill();
      ctx.strokeStyle = 'rgba(90,55,30,.35)'; ctx.lineWidth = s * 0.012;
      for (let i = 1; i < 6; i++) { const t = i / 6; ctx.beginPath(); ctx.moveTo(lerp(bx - w, bx - w * 0.05, t), lerp(by, by - h, t)); ctx.lineTo(lerp(bx + w, bx - w * 0.05, t), lerp(by, by - h, t)); ctx.stroke(); }
      ctx.fillStyle = '#ffd86b'; ctx.beginPath(); ctx.moveTo(bx - w * 0.05, by - h); ctx.lineTo(bx - w * 0.14, by - h * 0.86); ctx.lineTo(bx + w * 0.06, by - h * 0.86); ctx.fill();
      ctx.fillStyle = '#3b2216'; ctx.beginPath(); ctx.moveTo(bx - w * 0.15, by); ctx.lineTo(bx - w * 0.05, by - s * 0.16); ctx.lineTo(bx + w * 0.05, by); ctx.fill();
    } else if (v === 1) { // 方尖碑与断柱
      ctx.fillStyle = '#e3bd85'; ctx.beginPath(); ctx.moveTo(x - s * 0.1, y + s * 0.45); ctx.lineTo(x - s * 0.06, y - s * 0.5); ctx.lineTo(x, y - s * 0.62); ctx.lineTo(x + s * 0.06, y - s * 0.5); ctx.lineTo(x + s * 0.1, y + s * 0.45); ctx.fill();
      ctx.fillStyle = '#a77a4e'; ctx.beginPath(); ctx.moveTo(x, y - s * 0.62); ctx.lineTo(x + s * 0.06, y - s * 0.5); ctx.lineTo(x + s * 0.1, y + s * 0.45); ctx.lineTo(x + s * 0.02, y + s * 0.45); ctx.fill();
      ctx.fillStyle = 'rgba(80,40,30,.55)'; for (let i = 0; i < 4; i++) ctx.fillRect(x - s * 0.04, y - s * 0.3 + i * s * 0.15, s * 0.05, s * 0.05);
      const col = (cx, h) => { ctx.fillStyle = '#d8b07a'; ctx.fillRect(cx - s * 0.06, y + s * 0.42 - h, s * 0.12, h); ctx.fillStyle = '#a77a4e'; ctx.fillRect(cx + s * 0.02, y + s * 0.42 - h, s * 0.04, h); ctx.fillStyle = '#c9a06a'; ctx.fillRect(cx - s * 0.09, y + s * 0.42 - h - s * 0.04, s * 0.18, s * 0.05); };
      col(x - s * 0.42, s * 0.42); col(x + s * 0.4, s * 0.26);
    } else { // 守护石像
      const bx = x, by = y + s * 0.38;
      ctx.fillStyle = '#c99d66'; roundRect(ctx, bx - s * 0.45, by - s * 0.18, s * 0.9, s * 0.2, s * 0.03); ctx.fill();
      ctx.fillStyle = '#e1b880'; ctx.beginPath(); ctx.moveTo(bx - s * 0.38, by - s * 0.18); ctx.quadraticCurveTo(bx - s * 0.1, by - s * 0.42, bx + s * 0.15, by - s * 0.3); ctx.lineTo(bx + s * 0.35, by - s * 0.18); ctx.fill();
      ctx.fillStyle = '#e8c48c'; roundRect(ctx, bx + s * 0.1, by - s * 0.62, s * 0.26, s * 0.36, s * 0.06); ctx.fill();
      ctx.fillStyle = '#3a7ab8'; ctx.fillRect(bx + s * 0.08, by - s * 0.62, s * 0.06, s * 0.34); ctx.fillRect(bx + s * 0.32, by - s * 0.62, s * 0.06, s * 0.34);
      ctx.fillStyle = '#4a2a12'; ctx.fillRect(bx + s * 0.17, by - s * 0.5, s * 0.04, s * 0.03); ctx.fillRect(bx + s * 0.26, by - s * 0.5, s * 0.04, s * 0.03);
    }
  },
  mountain(ctx, x, y, s, r) {
    ctx.fillStyle = grad(ctx, x, y, s, '#c99a5e', '#7e5632'); ctx.fill();
    const peak = (px, py, w, h) => {
      ctx.fillStyle = '#e0ac66'; ctx.beginPath(); ctx.moveTo(px - w, py); ctx.lineTo(px - w * 0.1, py - h); ctx.lineTo(px + w * 0.15, py); ctx.fill();
      ctx.fillStyle = '#8b5b31'; ctx.beginPath(); ctx.moveTo(px - w * 0.1, py - h); ctx.lineTo(px + w, py); ctx.lineTo(px + w * 0.15, py); ctx.fill();
      ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = s * 0.025; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px - w * 0.3, py - h * 0.3); ctx.lineTo(px - w * 0.12, py - h * 0.5); ctx.lineTo(px + w * 0.1, py - h * 0.45); ctx.stroke();
    };
    peak(x - s * 0.2, y + s * 0.4, s * 0.48, s * 0.85);
    peak(x + s * 0.32, y + s * 0.42, s * 0.36, s * 0.55);
    // 矿洞
    ctx.fillStyle = '#2b170b'; ctx.beginPath(); ctx.arc(x - s * 0.12, y + s * 0.42, s * 0.14, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#6b4220'; ctx.lineWidth = s * 0.04;
    ctx.beginPath(); ctx.moveTo(x - s * 0.27, y + s * 0.42); ctx.lineTo(x - s * 0.27, y + s * 0.24); ctx.lineTo(x + s * 0.03, y + s * 0.24); ctx.lineTo(x + s * 0.03, y + s * 0.42); ctx.stroke();
    // 金块
    for (let i = 0; i < 3; i++) {
      const gx = x + s * (0.15 + i * 0.12), gy = y + s * (0.5 - (i % 2) * 0.04);
      ctx.fillStyle = '#f5c518'; ctx.beginPath(); ctx.moveTo(gx - s * 0.05, gy); ctx.lineTo(gx - s * 0.03, gy - s * 0.05); ctx.lineTo(gx + s * 0.04, gy - s * 0.05); ctx.lineTo(gx + s * 0.06, gy); ctx.fill();
      ctx.fillStyle = '#fff3a0'; ctx.fillRect(gx - s * 0.02, gy - s * 0.045, s * 0.03, s * 0.012);
    }
  },
};

/* ============================ 骆驼棋子 ============================ */
function drawCamel(ctx, x, y, s, color, facing, walk, dead, sil = false) {
  const K = c => (sil ? color : c);
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = K('rgba(50,25,8,.35)'); ellipse(ctx, 0, s * 0.62, s * 0.62, s * 0.13); ctx.fill();
  ctx.scale(facing * s, s);
  if (dead) {
    // 沙丘下的残旗
    ctx.fillStyle = K('#c9a46a'); ctx.beginPath(); ctx.moveTo(-0.7, 0.6); ctx.quadraticCurveTo(0, -0.05, 0.7, 0.6); ctx.fill();
    ctx.strokeStyle = K('#4a2a12'); ctx.lineWidth = 0.05; ctx.beginPath(); ctx.moveTo(0.05, 0.3); ctx.lineTo(0.2, -0.65); ctx.stroke();
    ctx.fillStyle = color; ctx.globalAlpha = 0.75; ctx.beginPath(); ctx.moveTo(0.2, -0.65); ctx.lineTo(0.62, -0.45); ctx.lineTo(0.16, -0.36); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = K('#f2e8d0'); ellipse(ctx, -0.25, 0.38, 0.13, 0.1); ctx.fill();
    ctx.fillStyle = K('#3b2412'); ellipse(ctx, -0.29, 0.37, 0.03, 0.03); ctx.fill(); ellipse(ctx, -0.21, 0.37, 0.03, 0.03); ctx.fill();
    ctx.restore(); return;
  }
  const body = '#b47b45', dark = '#86542a', sw = Math.sin(walk) * 0.13, bob = Math.abs(Math.sin(walk)) * -0.03;
  ctx.translate(0, bob);
  const leg = (lx, col, ph) => {
    ctx.fillStyle = K(col); ctx.save(); ctx.translate(lx, 0.08); ctx.rotate(ph);
    roundRect(ctx, -0.045, 0, 0.09, 0.52, 0.04); ctx.fill();
    ctx.fillStyle = K('#4a2a12'); ctx.fillRect(-0.055, 0.48, 0.11, 0.05);
    ctx.restore();
  };
  leg(-0.34, dark, sw); leg(0.26, dark, -sw);
  ctx.strokeStyle = K(dark); ctx.lineWidth = 0.05; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-0.48, -0.05); ctx.quadraticCurveTo(-0.62, 0.05, -0.58, 0.25); ctx.stroke();
  ctx.fillStyle = K(body); ellipse(ctx, -0.02, -0.02, 0.5, 0.25); ctx.fill();
  ellipse(ctx, -0.06, -0.24, 0.27, 0.21); ctx.fill();
  // 颈与头
  ctx.beginPath(); ctx.moveTo(0.3, -0.12); ctx.quadraticCurveTo(0.6, -0.15, 0.6, -0.6); ctx.lineTo(0.76, -0.64);
  ctx.quadraticCurveTo(0.76, -0.2, 0.46, 0.1); ctx.closePath(); ctx.fill();
  ellipse(ctx, 0.8, -0.64, 0.18, 0.09, 0.15); ctx.fill();
  ctx.fillStyle = K(dark); ellipse(ctx, 0.66, -0.74, 0.04, 0.06, -0.4); ctx.fill();
  ctx.fillStyle = K('#2b170b'); ellipse(ctx, 0.78, -0.67, 0.022, 0.022); ctx.fill();
  ctx.fillStyle = K('rgba(255,240,210,.25)'); ellipse(ctx, -0.12, -0.34, 0.14, 0.07, -0.3); ctx.fill();
  // 鞍毯
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(-0.38, -0.18); ctx.quadraticCurveTo(-0.08, -0.52, 0.24, -0.18); ctx.lineTo(0.2, 0.04); ctx.lineTo(-0.34, 0.04); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = K('rgba(0,0,0,.25)'); ctx.lineWidth = 0.025; ctx.stroke();
  ctx.fillStyle = K('#ffd54a');
  for (let i = 0; i < 6; i++) { ellipse(ctx, -0.32 + i * 0.1, 0.07, 0.025, 0.035); ctx.fill(); }
  ctx.strokeStyle = K('rgba(255,255,255,.55)'); ctx.lineWidth = 0.03;
  ctx.beginPath(); ctx.moveTo(-0.3, -0.06); ctx.quadraticCurveTo(-0.08, -0.32, 0.16, -0.06); ctx.stroke();
  // 货包
  ctx.fillStyle = K('#d9c39a'); roundRect(ctx, -0.5, -0.12, 0.16, 0.2, 0.05); ctx.fill();
  leg(-0.26, body, -sw); leg(0.34, body, sw);
  // 旗帜
  ctx.strokeStyle = K('#4a2a12'); ctx.lineWidth = 0.035;
  ctx.beginPath(); ctx.moveTo(-0.08, -0.42); ctx.lineTo(-0.08, -1.15); ctx.stroke();
  const wave = Math.sin(walk * 0.7 + performance.now() / 300) * 0.05;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(-0.08, -1.15); ctx.quadraticCurveTo(0.12, -1.12 + wave, 0.36, -1.02); ctx.quadraticCurveTo(0.14, -0.95 - wave, -0.08, -0.86); ctx.fill();
  ctx.restore();
}

/* ============================ 地图公共绘制 ============================ */
function hexNeighbors(c, r) {
  const d = (r & 1) ? [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]] : [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  return d.map(([dc, dr]) => [c + dc, r + dr]);
}
/** 为地块分配美术变体与地名标签：王陵/大山按连通区域只标注一次，标在区域中心 */
export function decorateMap(map) {
  const byKey = new Map(map.tiles.map(t => [t.c + ',' + t.r, t]));
  const seen = new Set();
  for (const t of map.tiles) {
    t.label = false; t.variant = 0;
    if (t.type === 'base' || t.type === 'village' || t.type === 'oasis') t.label = true;
  }
  for (const t of map.tiles) {
    if ((t.type !== 'tomb' && t.type !== 'mountain') || seen.has(t)) continue;
    const group = [t]; seen.add(t);
    for (let i = 0; i < group.length; i++) {
      for (const [c, r] of hexNeighbors(group[i].c, group[i].r)) {
        const n = byKey.get(c + ',' + r);
        if (n && n.type === t.type && !seen.has(n)) { seen.add(n); group.push(n); }
      }
    }
    const cx = group.reduce((a, g) => a + g.c + (g.r & 1) * 0.5, 0) / group.length;
    const cy = group.reduce((a, g) => a + g.r, 0) / group.length;
    let best = group[0], bd = Infinity;
    for (const g of group) { const d = (g.c + (g.r & 1) * 0.5 - cx) ** 2 + ((g.r - cy) * 0.87) ** 2; if (d < bd) { bd = d; best = g; } }
    best.label = true;
    if (t.type === 'tomb') { let k = 0; for (const g of group) g.variant = g === best ? 0 : (k++ % 2) + 1; }
  }
  return map;
}
/** 绘制一块完整地块（裁剪、美术、描边） */
export function drawTile(ctx, x, y, s, t) {
  ctx.save();
  hexPath(ctx, x, y, s * 0.985);
  ctx.save(); ctx.clip();
  TILE_ART[t.type](ctx, x, y, s, rng(t.c * 31 + t.r * 17 + 3), t);
  ctx.restore();
  hexPath(ctx, x, y, s * 0.985);
  ctx.lineWidth = Math.max(1, s * 0.03); ctx.strokeStyle = 'rgba(90,48,18,.55)'; ctx.stroke();
  hexPath(ctx, x, y - s * 0.02, s * 0.9);
  ctx.lineWidth = Math.max(1, s * 0.02); ctx.strokeStyle = 'rgba(255,240,205,.28)'; ctx.stroke();
  ctx.restore();
}
export function drawLabel(ctx, x, y, s, name) {
  ctx.save();
  ctx.font = `bold ${Math.max(9, Math.round(s * 0.24))}px "KaiTi","STKaiti","Microsoft YaHei",serif`;
  const tw = ctx.measureText(name).width + s * 0.24, th = Math.max(12, s * 0.32);
  const ly = y + s * 0.6;
  ctx.fillStyle = 'rgba(48,22,8,.72)'; roundRect(ctx, x - tw / 2, ly - th / 2, tw, th, th / 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,120,.6)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#ffe9b8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(name, x, ly + 1);
  ctx.restore();
}
export { hexPath, SQ3 };

/** 地图缩略图（纯色六边形） */
const THUMB_COLORS = { desert: '#e7bd78', rock: '#5e4332', base: '#fff3c4', village: '#c97f3f', oasis: '#3aa6cf', tomb: '#9a7088', mountain: '#e0aa1c' };
export function drawThumb(canvas, map) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 160, h = canvas.clientHeight || 100;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const s = Math.min((w - 8) / (SQ3 * (map.cols + 0.5)), (h - 8) / (1.5 * (map.rows - 1) + 2));
  const ox = (w - SQ3 * s * (map.cols + 0.5)) / 2, oy = (h - (1.5 * (map.rows - 1) + 2) * s) / 2;
  for (const t of map.tiles) {
    const x = ox + SQ3 * s * (t.c + 0.5 * (t.r & 1) + 0.5), y = oy + s + 1.5 * s * t.r;
    hexPath(ctx, x, y, s * 0.94); ctx.fillStyle = THUMB_COLORS[t.type]; ctx.fill();
    if (t.type === 'base') { ctx.fillStyle = '#d63b2f'; ctx.beginPath(); ctx.arc(x, y, s * 0.4, 0, TAU); ctx.fill(); }
  }
}

const OVERLAY_TINT = { S: 'rgba(255,225,100,.16)', H: 'rgba(255,110,40,.32)', T: 'rgba(110,80,50,.46)', X: 'rgba(170,55,25,.5)' };

/* ============================ 地图视图 ============================ */
export class MapView {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.map = null; this.tokens = new Map(); this.particles = [];
    this.weather = 'sunny'; this.intensity = 0.35; this.targetIntensity = 0.35;
    this.hover = null; this.reachable = []; this.target = null; this.myPos = null;
    this.trail = []; this.trailColor = '#fff'; this.floaters = []; this.flash = 0;
    this.onTileClick = null; this.onHover = null;
    this.last = performance.now();
    new ResizeObserver(() => this._layout()).observe(canvas.parentElement);
    canvas.addEventListener('mousemove', e => this._mouse(e));
    canvas.addEventListener('mouseleave', () => { this.hover = null; this.onHover && this.onHover(null); });
    canvas.addEventListener('click', e => { const t = this._hit(e); if (t && this.onTileClick) this.onTileClick(t); });
    const loop = (t) => { this._frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setMap(map) {
    this.map = map;
    this.tileByKey = new Map(map.tiles.map(t => [t.c + ',' + t.r, t]));
    decorateMap(map);
    this.tokens.clear();
    this._layout();
  }

  _layout() {
    if (!this.map) return;
    const box = this.cv.parentElement.getBoundingClientRect();
    const w = Math.max(200, box.width), h = Math.max(200, box.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = w; this.H = h; this.dpr = dpr;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px';
    const { cols, rows } = this.map, pad = 18;
    const size = Math.min((w - pad * 2) / (SQ3 * (cols + 0.5)), (h - pad * 2 - 20) / (1.5 * (rows - 1) + 2));
    this.size = size;
    this.ox = (w - SQ3 * size * (cols + 0.5)) / 2;
    this.oy = (h - (1.5 * (rows - 1) + 2) * size) / 2 + 6;
    this._renderStatic();
    this._placeTokens(true);
  }

  center(c, r) { const s = this.size; return { x: this.ox + SQ3 * s * (c + 0.5 * (r & 1) + 0.5), y: this.oy + s + 1.5 * s * r }; }

  _hit(e) {
    if (!this.map) return null;
    const b = this.cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
    let best = null, bd = Infinity;
    for (const t of this.map.tiles) { const p = this.center(t.c, t.r); const d = (p.x - mx) ** 2 + (p.y - my) ** 2; if (d < bd) { bd = d; best = t; } }
    return bd < (this.size * 0.92) ** 2 ? best : null;
  }
  _mouse(e) {
    const t = this._hit(e);
    if (t !== this.hover) {
      this.hover = t;
      const clickable = t && this.reachable.some(p => p.c === t.c && p.r === t.r);
      this.cv.style.cursor = clickable ? 'pointer' : 'default';
      this.onHover && this.onHover(t, e);
    } else if (t && this.onHover) this.onHover(t, e);
  }

  _renderStatic() {
    const cv = this.stat = this.stat || document.createElement('canvas');
    cv.width = this.cv.width; cv.height = this.cv.height;
    const ctx = cv.getContext('2d'), W = this.W, H = this.H, s = this.size;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // 沙海背景
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#e9b56d'); bg.addColorStop(1, '#b8763c');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const R = rng(7);
    for (let k = 0; k < 9; k++) {
      const base = H * (k / 8) + 10, amp = 14 + R() * 24, f = 0.004 + R() * 0.006, ph = R() * 10;
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) ctx.lineTo(x, base + Math.sin(x * f + ph) * amp + Math.sin(x * f * 2.3 + ph) * amp * 0.3);
      ctx.lineTo(W, H); ctx.closePath();
      const g = ctx.createLinearGradient(0, base - amp, 0, base + 60);
      g.addColorStop(0, 'rgba(255,225,165,.55)'); g.addColorStop(0.25, 'rgba(230,170,100,.25)'); g.addColorStop(1, 'rgba(160,95,45,.25)');
      ctx.fillStyle = g; ctx.fill();
    }
    for (let i = 0; i < (W * H) / 120; i++) { ctx.fillStyle = `rgba(${R() < 0.5 ? '255,240,200' : '90,50,20'},${0.05 + R() * 0.06})`; ctx.fillRect(R() * W, R() * H, 1, 1); }

    // 地图底座阴影
    ctx.save();
    ctx.shadowColor = 'rgba(60,25,5,.55)'; ctx.shadowBlur = s * 0.6; ctx.shadowOffsetY = s * 0.18;
    ctx.fillStyle = '#9c6a3a';
    for (const t of this.map.tiles) { const p = this.center(t.c, t.r); hexPath(ctx, p.x, p.y, s * 1.03); ctx.fill(); }
    ctx.restore();

    // 地块与地名
    for (const t of this.map.tiles) { const p = this.center(t.c, t.r); drawTile(ctx, p.x, p.y, s, t); }
    for (const t of this.map.tiles) if (t.label) { const p = this.center(t.c, t.r); drawLabel(ctx, p.x, p.y, s, this.map.info[t.type].name); }
    // 罗盘装饰
    const cx = W - 46, cy = H - 46, cr = 30;
    ctx.save(); ctx.globalAlpha = 0.85;
    ctx.fillStyle = 'rgba(60,30,10,.35)'; ctx.beginPath(); ctx.arc(cx, cy, cr + 4, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#f7dca0'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, cr, 0, TAU); ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 - Math.PI / 2;
      ctx.fillStyle = i === 0 ? '#e8524a' : '#f7dca0';
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * cr * 0.95, cy + Math.sin(a) * cr * 0.95);
      ctx.lineTo(cx + Math.cos(a + 1.3) * cr * 0.2, cy + Math.sin(a + 1.3) * cr * 0.2);
      ctx.lineTo(cx + Math.cos(a - 1.3) * cr * 0.2, cy + Math.sin(a - 1.3) * cr * 0.2); ctx.fill();
    }
    ctx.fillStyle = '#f7dca0'; ctx.font = 'bold 11px serif'; ctx.textAlign = 'center'; ctx.fillText('N', cx, cy - cr - 8);
    ctx.restore();
    // 暗角
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(50,20,5,.45)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }

  /* ----------------------------- 数据接口 ----------------------------- */
  setTeams(teams, myTeamId) {
    this.myTeamId = myTeamId;
    const seen = new Set();
    for (const t of teams) {
      if (!t.pos) continue;
      seen.add(t.id);
      let tk = this.tokens.get(t.id);
      if (!tk) { tk = { id: t.id, x: null, y: null, walk: 0, facing: 1 }; this.tokens.set(t.id, tk); }
      tk.name = t.name; tk.color = t.color; tk.pos = t.pos; tk.dead = t.status === 'dead'; tk.status = t.status; tk.locked = t.locked;
    }
    for (const id of [...this.tokens.keys()]) if (!seen.has(id)) this.tokens.delete(id);
    this._placeTokens(false);
  }
  _placeTokens(snap) {
    if (!this.size) return;
    const groups = new Map();
    for (const tk of this.tokens.values()) { const k = tk.pos.c + ',' + tk.pos.r; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(tk); }
    for (const list of groups.values()) {
      list.sort((a, b) => a.id.localeCompare(b.id));
      const n = list.length;
      list.forEach((tk, i) => {
        const p = this.center(tk.pos.c, tk.pos.r);
        let dx = 0, dy = 0;
        if (n === 2) dx = (i ? 0.34 : -0.34) * this.size;
        else if (n > 2) { const a = -Math.PI / 2 + i * TAU / n; dx = Math.cos(a) * this.size * 0.4; dy = Math.sin(a) * this.size * 0.32; }
        tk.tx = p.x + dx; tk.ty = p.y + dy - this.size * 0.12;
        tk.scale = n > 2 ? 0.36 : n === 2 ? 0.46 : 0.56;
        tk.li = n > 1 ? i % 2 : 0;
        if (snap || tk.x == null) { tk.x = tk.tx; tk.y = tk.ty; }
      });
    }
  }
  setPlanning({ reachable = [], target = null, myPos = null, trail = [], color = '#fff' }) {
    this.reachable = reachable; this.target = target; this.myPos = myPos; this.trail = trail; this.trailColor = color;
  }
  /** 逐格天气图层：{ codes: 每格一个字符的天气串, img: { S|H|T|X: Image } }，传 null 关闭 */
  setOverlay(ov) { this.overlay = ov || null; }

  setWeather(kind, intensity = 0.35) {
    if (kind !== this.weather) this.particles = [];
    this.weather = kind || 'sunny'; this.targetIntensity = intensity;
  }
  pulse() { this.flash = 1; }
  floater(pos, text, color = '#ffe27a') {
    const p = this.center(pos.c, pos.r);
    this.floaters.push({ x: p.x, y: p.y - this.size * 0.5, text, color, life: 0 });
  }

  /* ----------------------------- 每帧绘制 ----------------------------- */
  _frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    if (!this.stat || !this.map) return;
    const ctx = this.ctx, s = this.size, T = now / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.stat, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 足迹
    if (this.trail.length > 1) {
      ctx.save(); ctx.strokeStyle = this.trailColor; ctx.globalAlpha = 0.55; ctx.lineWidth = Math.max(2, s * 0.06);
      ctx.setLineDash([s * 0.08, s * 0.14]); ctx.lineCap = 'round';
      ctx.beginPath();
      this.trail.forEach((p, i) => { const q = this.center(p.c, p.r); i ? ctx.lineTo(q.x, q.y + s * 0.3) : ctx.moveTo(q.x, q.y + s * 0.3); });
      ctx.stroke(); ctx.restore();
    }
    // 可前往的格子
    const pul = 0.5 + 0.5 * Math.sin(T * 3.2);
    for (const p of this.reachable) {
      const q = this.center(p.c, p.r);
      ctx.save(); hexPath(ctx, q.x, q.y, s * 0.9);
      ctx.fillStyle = `rgba(255,226,110,${0.22 + pul * 0.18})`; ctx.fill();
      ctx.setLineDash([s * 0.12, s * 0.08]); ctx.lineDashOffset = -T * 20;
      ctx.strokeStyle = `rgba(255,250,215,${0.75 + pul * 0.25})`; ctx.lineWidth = 3; ctx.shadowColor = 'rgba(255,220,100,.9)'; ctx.shadowBlur = 10; ctx.stroke();
      ctx.restore();
    }
    if (this.hover) {
      const q = this.center(this.hover.c, this.hover.r);
      ctx.save(); hexPath(ctx, q.x, q.y, s * 0.94); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.restore();
    }
    // 各地天气图层（逐格天气模式）
    if (this.overlay) {
      const { codes, img } = this.overlay, cols = this.map.cols;
      for (const t of this.map.tiles) {
        const ch = codes[t.r * cols + t.c], tint = OVERLAY_TINT[ch];
        if (!tint) continue;
        const q = this.center(t.c, t.r);
        ctx.save(); hexPath(ctx, q.x, q.y, s * 0.93); ctx.fillStyle = tint; ctx.fill(); ctx.restore();
        const im = img && img[ch], z = s * 0.6;
        if (im && im.complete && im.naturalWidth) {
          ctx.save(); ctx.shadowColor = 'rgba(40,15,0,.8)'; ctx.shadowBlur = 6;
          ctx.drawImage(im, q.x - z / 2, q.y - s * 0.8, z, z); ctx.restore();
        }
      }
    }
    // 计划目标
    if (this.target && this.myPos) {
      const a = this.center(this.myPos.c, this.myPos.r), b = this.center(this.target.c, this.target.r);
      ctx.save();
      hexPath(ctx, b.x, b.y, s * 0.9);
      ctx.fillStyle = `rgba(255,200,60,${0.25 + pul * 0.15})`; ctx.fill();
      ctx.strokeStyle = '#ffd34a'; ctx.lineWidth = 3; ctx.stroke();
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - s * 0.4;
      ctx.strokeStyle = 'rgba(60,25,5,.7)'; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(mx, my, b.x, b.y); ctx.stroke();
      ctx.strokeStyle = '#ffd34a'; ctx.lineWidth = 3.5; ctx.setLineDash([10, 7]); ctx.lineDashOffset = -T * 30;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(mx, my, b.x, b.y); ctx.stroke();
      ctx.setLineDash([]);
      const ang = Math.atan2(b.y - my, b.x - mx);
      ctx.fillStyle = '#ffd34a'; ctx.beginPath();
      ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - Math.cos(ang - 0.5) * 16, b.y - Math.sin(ang - 0.5) * 16); ctx.lineTo(b.x - Math.cos(ang + 0.5) * 16, b.y - Math.sin(ang + 0.5) * 16); ctx.fill();
      ctx.restore();
    }

    // 棋子
    const toks = [...this.tokens.values()].sort((a, b) => a.y - b.y);
    for (const tk of toks) {
      const dx = tk.tx - tk.x, dy = tk.ty - tk.y, d = Math.hypot(dx, dy);
      const speed = s * 1.3;
      if (d > 0.8) {
        const st = Math.min(d, speed * dt);
        tk.x += dx / d * st; tk.y += dy / d * st; tk.walk += dt * 11;
        if (Math.abs(dx) > 1) tk.facing = dx > 0 ? 1 : -1;
      } else { tk.x = tk.tx; tk.y = tk.ty; tk.walk = tk.walk * 0.9; }
      const sc = s * tk.scale * (tk.id === this.myTeamId ? 1.12 : 1);
      if (tk.id === this.myTeamId && !tk.dead) {
        ctx.save(); ctx.strokeStyle = tk.color; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.4 + pul * 0.5;
        ellipse(ctx, tk.x, tk.y + sc * 0.62, sc * (0.9 + pul * 0.15), sc * (0.25 + pul * 0.04)); ctx.stroke(); ctx.restore();
      }
      ctx.save();
      if (tk.status === 'finished') ctx.globalAlpha = 0.85;
      drawCamel(ctx, tk.x, tk.y, sc, tk.color, tk.facing, tk.walk, tk.dead);
      ctx.restore();
      // 名牌
      ctx.save();
      ctx.font = `bold ${Math.max(10, Math.round(s * 0.17))}px "Microsoft YaHei",sans-serif`;
      const label = tk.name + (tk.locked ? ' ✓' : '') + (tk.status === 'finished' ? ' 🏁' : '');
      const tw = ctx.measureText(label).width + 10, th = Math.max(14, s * 0.24);
      const ly = tk.y - sc * 1.35 - (tk.li || 0) * (th + 2);
      ctx.fillStyle = tk.dead ? 'rgba(70,60,55,.85)' : tk.color; roundRect(ctx, tk.x - tw / 2, ly - th / 2, tw, th, th / 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, tk.x, ly + 1);
      ctx.restore();
    }

    this._weatherFx(ctx, dt, T);

    // 飘字
    for (const f of this.floaters) {
      f.life += dt;
      const a = f.life < 0.2 ? f.life / 0.2 : Math.max(0, 1 - (f.life - 1.2) / 0.8);
      ctx.save(); ctx.globalAlpha = a;
      ctx.font = `bold ${Math.round(s * 0.3)}px "Microsoft YaHei",sans-serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(50,20,5,.85)'; ctx.strokeText(f.text, f.x, f.y - f.life * 30);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - f.life * 30);
      ctx.restore();
    }
    this.floaters = this.floaters.filter(f => f.life < 2);
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255,245,220,${this.flash * 0.5})`; ctx.fillRect(0, 0, this.W, this.H);
      this.flash = Math.max(0, this.flash - dt * 1.5);
    }
  }

  _weatherFx(ctx, dt, T) {
    this.intensity += (this.targetIntensity - this.intensity) * Math.min(1, dt * 1.5);
    const I = this.intensity, W = this.W, H = this.H, w = this.weather;
    const storm = w === 'storm' || w === 'hotstorm', hot = w === 'hot' || w === 'hotstorm';
    ctx.save();
    if (hot || w === 'sunny') {
      const sx = W * 0.88, sy = H * 0.08;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * (hot ? 0.7 : 0.45));
      g.addColorStop(0, `rgba(255,250,215,${(hot ? 0.55 : 0.35) * I})`);
      g.addColorStop(0.3, `rgba(255,200,110,${(hot ? 0.25 : 0.1) * I})`);
      g.addColorStop(1, 'rgba(255,180,90,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.12 * I; ctx.fillStyle = '#fff8dc';
      for (let i = 0; i < 8; i++) {
        const a = T * 0.05 + i * TAU / 8;
        ctx.beginPath(); ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a - 0.05) * W, sy + Math.sin(a - 0.05) * W);
        ctx.lineTo(sx + Math.cos(a + 0.05) * W, sy + Math.sin(a + 0.05) * W); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (hot) {
      ctx.fillStyle = `rgba(255,110,20,${0.12 * I})`; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = `rgba(255,240,210,${0.1 * I})`; ctx.lineWidth = 2;
      for (let k = 0; k < 10; k++) {
        const y = (H - ((T * 40 + k * H / 10) % H));
        ctx.beginPath();
        for (let x = 0; x <= W; x += 12) ctx.lineTo(x, y + Math.sin(x * 0.03 + T * 3 + k) * 4);
        ctx.stroke();
      }
    }
    // 粒子
    const want = storm ? Math.round(260 * I + 40) : (w === 'sunny' ? 26 : 40);
    while (this.particles.length < want) this.particles.push(this._newParticle(true));
    if (this.particles.length > want) this.particles.length = want;
    if (storm) {
      ctx.fillStyle = `rgba(150,92,40,${0.38 * I})`; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 4; i++) {
        const cx = ((T * 90 + i * W / 3) % (W * 1.4)) - W * 0.2, cy = H * (0.2 + 0.22 * i) + Math.sin(T + i) * 30;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, W * 0.35);
        g.addColorStop(0, `rgba(190,130,70,${0.3 * I})`); g.addColorStop(1, 'rgba(190,130,70,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }
    }
    for (const p of this.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt + Math.sin(T * 2 + p.ph) * 0.3;
      if (p.x > W + 40 || p.y < -40 || p.y > H + 40) Object.assign(p, this._newParticle(false));
      if (storm) {
        ctx.strokeStyle = `rgba(${p.c},${p.a * (0.6 + I)})`; ctx.lineWidth = p.r;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04); ctx.stroke();
      } else {
        ctx.fillStyle = `rgba(255,245,215,${p.a * 0.6})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.8, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
  }
  _newParticle(anywhere) {
    const storm = this.weather === 'storm' || this.weather === 'hotstorm';
    const W = this.W || 800, H = this.H || 600;
    if (storm) return {
      x: anywhere ? Math.random() * W : -40 - Math.random() * 100, y: Math.random() * H,
      vx: 420 + Math.random() * 520, vy: (Math.random() - 0.4) * 80, r: 0.8 + Math.random() * 2.2,
      a: 0.25 + Math.random() * 0.45, c: Math.random() < 0.5 ? '120,70,30' : '230,190,130', ph: Math.random() * 6,
    };
    return { x: anywhere ? Math.random() * W : -10, y: Math.random() * H, vx: 10 + Math.random() * 25, vy: -3 - Math.random() * 6, r: 1 + Math.random() * 1.6, a: 0.2 + Math.random() * 0.4, ph: Math.random() * 6 };
  }
}

/* 供界面使用的小图标（SVG 字符串） */
export const ICONS = {
  water: `<svg viewBox="0 0 32 32"><defs><linearGradient id="gw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fe3f2"/><stop offset="1" stop-color="#1f78b4"/></linearGradient></defs><rect x="7" y="8" width="18" height="20" rx="3" fill="#8a5a2b"/><rect x="9" y="10" width="14" height="16" rx="2" fill="url(#gw)"/><path d="M16 12c3 4 4 6 4 8a4 4 0 0 1-8 0c0-2 1-4 4-8z" fill="#e8fbff" opacity=".85"/><rect x="11" y="4" width="10" height="5" rx="1.5" fill="#6b4220"/></svg>`,
  food: `<svg viewBox="0 0 32 32"><ellipse cx="16" cy="24" rx="12" ry="5" fill="#8a5a2b"/><path d="M5 22c0-7 5-12 11-12s11 5 11 12z" fill="#c98b3e"/><path d="M8 19c2-4 5-6 8-6s6 2 8 6" stroke="#f3d08a" stroke-width="2" fill="none"/><circle cx="11" cy="17" r="2.2" fill="#e65b3a"/><circle cx="20" cy="15" r="2.5" fill="#f2c94c"/><circle cx="15.5" cy="13" r="2" fill="#7cb342"/></svg>`,
  tent: `<svg viewBox="0 0 32 32"><path d="M3 27L16 5l13 22z" fill="#f2e6cc"/><path d="M16 5l13 22h-9z" fill="#cdb990"/><path d="M8 19h16" stroke="#c0392b" stroke-width="2.4"/><path d="M12.5 27L16 16l3.5 11z" fill="#4a2a12"/></svg>`,
  compass: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#b8860b"/><circle cx="16" cy="16" r="10.5" fill="#fbf3dc"/><path d="M16 7l3 9h-6z" fill="#d63b2f"/><path d="M16 25l-3-9h6z" fill="#34495e"/><circle cx="16" cy="16" r="1.6" fill="#b8860b"/></svg>`,
  gold: `<svg viewBox="0 0 32 32"><path d="M4 24l4-9h16l4 9z" fill="#d39e00"/><path d="M8 15l3-6h10l3 6z" fill="#ffd54a"/><path d="M11 9h10l3 6H8z" fill="#ffe680" opacity=".6"/><path d="M6 23l3-6" stroke="#fff6c0" stroke-width="1.5"/></svg>`,
  relic: `<svg viewBox="0 0 32 32"><path d="M16 3c6 3 9 8 9 13s-4 12-9 13c-5-1-9-8-9-13s3-10 9-13z" fill="#3fae8a"/><path d="M16 7c3 2 5 6 5 9" stroke="#bff2df" stroke-width="2" fill="none"/><circle cx="16" cy="17" r="3" fill="#226e57"/></svg>`,
  money: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#d39e00"/><circle cx="16" cy="16" r="9.5" fill="#ffd54a"/><rect x="13" y="13" width="6" height="6" fill="#d39e00"/></svg>`,
  camel: `<svg viewBox="0 0 32 32"><path d="M4 18c2-6 6-8 9-5 1-4 6-4 8 0 2-2 3-6 5-7l3 1-2 2c-1 3-2 7-4 9v7h-2v-6h-9v6H8v-7c-2 0-3 1-4 0z" fill="#b47b45"/></svg>`,
};
export { drawCamel };
