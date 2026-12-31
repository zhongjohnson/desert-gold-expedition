// 沙海金途 —— 客户端主程序
import { SoundEngine } from './audio.js';
import { MapView, ICONS, drawCamel, drawThumb } from './render.js';
import { MapEditor } from './editor.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* */ } },
};
// 玩家身份与房间按标签页保存：同一浏览器可开多个标签页扮演不同玩家，刷新页面可自动重连
const tabStore = {
  get: (k, d = null) => { try { return sessionStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* */ } },
  del: k => { try { sessionStorage.removeItem(k); } catch { /* */ } },
};

const sound = new SoundEngine();
const WNAME = { sunny: '晴天', hot: '高温', storm: '沙尘暴', hotstorm: '高温沙暴' };
const ITEM_ORDER = ['water', 'food', 'tent', 'compass', 'gold', 'relic'];
const STATUS_TXT = { active: '远征中', finished: '已凯旋', dead: '全军覆没', stranded: '未能归营' };

/* ---------------------------- 天气图标 ---------------------------- */
function sunSvg(cx, cy, r, fill, ray) {
  let rays = '';
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, x1 = cx + Math.cos(a) * (r + 4), y1 = cy + Math.sin(a) * (r + 4), x2 = cx + Math.cos(a) * (r + 11), y2 = cy + Math.sin(a) * (r + 11);
    rays += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  }
  return `<g stroke="${ray}" stroke-width="4" stroke-linecap="round">${rays}</g><circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${ray}" stroke-width="2"/>`;
}
const SWIRL = `<g fill="none" stroke="#f6e2b8" stroke-width="4.5" stroke-linecap="round"><path d="M6 24c10-6 22-6 30 0s18 4 22-2"/><path d="M4 36c12-6 24-4 34 1s16 3 20-1"/><path d="M10 48c8-4 18-4 26 0s14 2 18-2"/></g><g fill="#f6e2b8"><circle cx="50" cy="14" r="2"/><circle cx="14" cy="14" r="1.6"/><circle cx="56" cy="44" r="1.8"/></g>`;
const WICON = {
  sunny: `<svg viewBox="0 0 64 64">${sunSvg(32, 32, 13, '#ffd34a', '#fff3b0')}</svg>`,
  hot: `<svg viewBox="0 0 64 64">${sunSvg(26, 24, 11, '#ff7b2e', '#ffd0a0')}<g fill="none" stroke="#fff0d0" stroke-width="3.5" stroke-linecap="round"><path d="M10 50c4-4 8 4 12 0s8 4 12 0 8 4 12 0 6 3 8 1"/></g><rect x="46" y="30" width="8" height="22" rx="4" fill="#fff" /><circle cx="50" cy="52" r="6" fill="#e8524a" stroke="#fff" stroke-width="2"/><rect x="48.5" y="36" width="3" height="14" fill="#e8524a"/></svg>`,
  storm: `<svg viewBox="0 0 64 64">${SWIRL}</svg>`,
  hotstorm: `<svg viewBox="0 0 64 64">${sunSvg(46, 16, 8, '#ff6a2a', '#ffc090')}${SWIRL}</svg>`,
};

// 地图天气图层用的图片（由上面的 SVG 生成）
const WCODE2KEY = { S: 'sunny', H: 'hot', T: 'storm', X: 'hotstorm' };
const WIMG = Object.fromEntries(Object.entries(WCODE2KEY).map(([c, k]) => {
  const im = new Image();
  im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(WICON[k].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
  return [c, im];
}));
const MAPICON = `<svg viewBox="0 0 64 64"><g fill="none" stroke="#bfe0ff" stroke-width="4" stroke-linejoin="round"><path d="M8 16l16-6 16 6 16-6v38l-16 6-16-6-16 6z"/><path d="M24 10v38M40 16v38"/></g></svg>`;

/* ---------------------------- 状态 ---------------------------- */
const S = {
  pid: tabStore.get('dg_pid'), map: null, fields: null, defaultRules: null, state: null,
  chat: [], shopQty: {}, waterQty: 1, tab: 'log', unread: { team: 0, room: 0 },
  clockOffset: 0, lastTick: null, settingsFor: null, dayOpen: false, endShown: null,
  prevInv: null, prevPhase: null, lastDayMsg: null, overlayDay: null,
};

/* ---------------------------- 访问计数 ---------------------------- */
// 使用 Vercount（免费、免注册，https://vercount.one）按域名统计浏览量与访客数。
// 本机与局域网地址不加载（否则会和所有人的 localhost 共用一个计数），加 ?counter=1 可强制开启以便测试。
// 脚本拿到数据后会填进两个 span；拿到数字才显示，最多等 20 秒，失败则保持隐藏。
(function watchVisitCount() {
  const box = $('#visit-count'); if (!box) return;
  const h = location.hostname;
  const local = h === 'localhost' || h.endsWith('.localhost') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/.test(h);
  if (local && !/[?&]counter=1\b/.test(location.search)) return;
  const sc = document.createElement('script');
  sc.src = 'https://events.vercount.one/js'; sc.defer = true;
  document.head.appendChild(sc);
  const pv = $('#vercount_value_site_pv'), uv = $('#vercount_value_site_uv');
  const ok = el => /^\d[\d,]*$/.test(el.textContent.trim());
  const check = () => {
    if (ok(pv)) box.classList.add('show');
    $('#visit-count .uv-part').classList.toggle('hidden', !ok(uv));
    return ok(pv) && ok(uv);
  };
  const mo = new MutationObserver(() => { if (check()) mo.disconnect(); });
  mo.observe(box, { childList: true, subtree: true, characterData: true });
  setTimeout(() => mo.disconnect(), 20000);
  check();
})();

/* ---------------------------- 网络 ---------------------------- */
let ws = null, retry = 0;
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => { retry = 0; setConn(true); send({ t: 'hello', pid: S.pid, room: tabStore.get('dg_room', '') }); };
  ws.onmessage = e => { try { onMsg(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  ws.onclose = () => { setConn(false); setTimeout(connect, Math.min(6000, 600 * 2 ** retry++)); };
}
function send(m) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  else { toast('网络未连接，正在重连…', 'err'); }
}
function setConn(on) {
  const el = $('#conn-state');
  el.className = 'conn-state ' + (on ? 'on' : 'off');
  el.textContent = on ? '已连接服务器' : '连接已断开，重连中…';
}

function onMsg(m) {
  switch (m.t) {
    case 'hello':
      S.pid = m.pid; tabStore.set('dg_pid', m.pid);
      S.maps = m.maps; S.fields = m.fields; S.defaultRules = m.rules;
      S.version = m.version || null;
      if (S.version) $('#ver-tag').textContent = `v${S.version.version}`;
      break;
    case 'state': {
      const prevRoom = S.state?.room?.code;
      S.state = m; S.clockOffset = m.now - Date.now();
      tabStore.set('dg_room', m.room.code);
      {
        const mp = m.room.map, sig = mp.id + ':' + mp.layout.join('/');
        if (sig !== S.mapSig) { S.mapSig = sig; S.map = mp; mapView.setMap(mp); lobbyMap.setMap(mp); S.mapListSig = null; }
      }
      if (prevRoom !== m.room.code) { S.chat = []; S.settingsFor = null; S.endShown = null; }
      render();
      break;
    }
    case 'started': sound.gong(); toast('远征开始！祝你们满载而归', 'good'); S.endShown = null; S.prevInv = null; S.overlayDay = null; break;
    case 'day': showDay(m); break;
    case 'chat': addChat(m.msg); break;
    case 'chat_history': S.chat = m.msgs || []; renderChat(); break;
    case 'error': toast(m.msg, 'err'); sound.error(); break;
    case 'ok':
      if (m.of === 'buy') sound.coin();
      else if (m.of === 'water') sound.water();
      else if (m.of === 'lock') { /* 由状态决定 */ }
      else if (m.of === 'finish') sound.victory();
      else if (m.of === 'map_upload') { sound.coin(); toast('自定义地图已应用到房间', 'good'); $('#modal-editor').classList.remove('show'); }
      else sound.click();
      break;
    case 'kicked': toast(m.msg, 'err'); S.state = null; showScreen('home'); break;
    case 'left': tabStore.del('dg_room'); S.state = null; S.chat = []; showScreen('home'); if (m.msg) toast(m.msg); break;
  }
}

/* ---------------------------- 工具 ---------------------------- */
function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 2900);
}
function confirmBox(text) {
  return new Promise(res => {
    $('#confirm-text').textContent = text;
    const m = $('#modal-confirm'); m.classList.add('show');
    const done = v => { m.classList.remove('show'); $('#confirm-yes').onclick = $('#confirm-no').onclick = null; res(v); };
    $('#confirm-yes').onclick = () => done(true);
    $('#confirm-no').onclick = () => done(false);
  });
}
function showScreen(name) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + name));
  if (name === 'game') requestAnimationFrame(() => mapView._layout());
  if (name !== 'game') { sound.setWind(0.08); }
}
function neighbors(c, r) {
  const d = (r & 1) ? [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]] : [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  return d.map(([dc, dr]) => ({ c: c + dc, r: r + dr })).filter(p => { const t = tileAt(p.c, p.r); return t && t.type !== 'rock'; });
}
function tileAt(c, r) { return S.map && S.map.tiles.find(t => t.c === c && t.r === r); }
function ovWeatherLine(tile) {
  const g = S.state?.game; if (!g || !S.overlayDay) return '';
  const codes = dayMapCodes(g, myTeam(), S.overlayDay), k = codes && WCODE2KEY[codes[tile.r * S.map.cols + tile.c]];
  return k ? `<br><span style="color:#bfe0ff">第 ${S.overlayDay} 天此处：${WNAME[k]}</span>` : '';
}
function tileName(pos) { const t = pos && tileAt(pos.c, pos.r); return t ? S.map.info[t.type].name : '未知'; }
function myTeam() { const st = S.state; return st?.game?.teams.find(t => t.id === st.me.teamId) || null; }
function priceAt(R, type, item) {
  const it = R.items[item];
  if (it.price == null) return null;
  if (type === 'base') return it.price;
  if (type === 'village' && it.village) return Math.round(it.price * R.villagePriceMultiplier);
  return null;
}
function invCount(t, item) { return item === 'tent' ? t.tents.length : item === 'compass' ? t.compasses.length : (t.inv[item] || 0); }

/* ============================ 渲染入口 ============================ */
function render() {
  const st = S.state;
  if (!st || !st.room) { showScreen('home'); return; }
  if (st.room.phase === 'lobby') { showScreen('lobby'); renderLobby(st); $('#modal-end').classList.remove('show'); }
  else { showScreen('game'); renderGame(st); }
  updateSoundButtons();
}

/* ============================ 大厅 ============================ */
function renderLobby(st) {
  const { room, me } = st;
  $('#lobby-code').textContent = room.code;
  const host = room.players.find(p => p.pid === room.hostPid);
  const html = room.teams.map(t => {
    const mem = room.players.filter(p => p.teamId === t.id);
    const mine = me.teamId === t.id;
    return `<div class="team-card ${mine ? 'mine' : ''}" style="--c:${t.color}">
      <div class="tname"><span class="dot"></span>${esc(t.name)}</div>
      <ul>${mem.map(p => `<li class="${p.online ? '' : 'off'}">${p.pid === room.hostPid ? '👑 ' : '🐪 '}${esc(p.name)}${p.pid === me.pid ? '（我）' : ''}</li>`).join('')}</ul>
      ${mine ? `<button class="btn tiny ghost" data-act="team-leave">离开队伍</button>` : `<button class="btn tiny gold" data-act="team-join" data-id="${t.id}">加入该队</button>`}
    </div>`;
  }).join('');
  $('#team-list').innerHTML = html || `<p class="muted">还没有队伍，组建第一支探险队吧！每支队伍可有多名成员，共享资金与骆驼。</p>`;
  const free = room.players.filter(p => !p.teamId);
  $('#unassigned').innerHTML = free.length ? `观战 / 主持：${free.map(p => (p.pid === room.hostPid ? '👑' : '') + esc(p.name)).join('、')}` : '';
  $('#settings-hint').textContent = me.isHost ? '你是主持人，可调整规则' : `由主持人 ${host ? host.name : ''} 设定`;
  buildSettings(st);
  renderMapPanel(st);
  const startBtn = $('#btn-start');
  const ready = room.teams.some(t => room.players.some(p => p.teamId === t.id));
  startBtn.classList.toggle('hidden', !me.isHost);
  startBtn.disabled = !ready;
  $('#start-hint').textContent = me.isHost
    ? (ready ? (me.teamId ? '你将以队员身份参赛。' : '你未加入队伍，将以主持人身份观看全部队伍（上帝视角）。') : '至少需要一支有成员的队伍。')
    : '等待主持人开始远征…';
}

function renderMapPanel(st) {
  const { room, me } = st, cur = room.map, s = cur.stats;
  $('#lobby-map-hint').textContent = me.isHost ? '点击下方地图切换，或用编辑器自制' : '由主持人选择';
  $('#map-meta').innerHTML = `<div class="mname">${esc(cur.name)}${room.mapId === 'custom' ? ' <span class="muted small">（自定义）</span>' : ''}</div>
    <div class="muted">${esc(cur.desc || '')}</div>
    <div class="chips"><span>单程最短 ${s.shortest} 天</span>${s.tombs ? `<span>绕开王陵 ${s.avoidTomb != null ? s.avoidTomb + ' 天' : '无路'}</span>` : ''}
    <span>村庄 ${s.villages}</span><span>绿洲 ${s.oases}</span><span>王陵 ${s.tombs} 格</span><span>大山 ${s.mountains} 格</span>${cur.days ? `<span>推荐 ${cur.days} 天</span>` : ''}</div>`;
  const cards = S.maps.map(m => ({ ...m, sel: room.mapId === m.id }));
  if (room.mapId === 'custom') cards.push({ ...cur, id: 'custom', sel: true });
  const sig = cards.map(c => c.id + (c.sel ? '*' : '')).join(',') + me.isHost + S.mapSig;
  if (sig === S.mapListSig) return;
  S.mapListSig = sig;
  const list = $('#map-list');
  list.innerHTML = cards.map(c => `<button class="map-card ${c.sel ? 'sel' : ''} ${me.isHost && !c.sel ? 'can' : ''}" data-act="map-pick" data-id="${c.id}" title="${esc(c.desc || '')}">
    <canvas></canvas><div class="n">${esc(c.name)}</div><div class="d">单程 ${c.stats.shortest} 天${c.days ? ' · 推荐 ' + c.days + ' 天' : ''}</div></button>`).join('');
  list.querySelectorAll('canvas').forEach((cv, i) => drawThumb(cv, cards[i]));
  $('#btn-edit-current').textContent = me.isHost ? '✎ 编辑当前地图' : '✎ 以当前地图为模板';
}

function buildSettings(st) {
  const form = $('#settings-form');
  const { room, me } = st;
  const key = room.code + (me.isHost ? 'h' : 'g');
  if (S.settingsFor !== key) {
    S.settingsFor = key;
    const nums = S.fields.numbers.map(([k, label, min, max, step]) =>
      `<label>${esc(label)}<input type="number" data-key="${k}" min="${min}" max="${max}" step="${step}"></label>`).join('');
    const bools = S.fields.bools.map(([k, label]) => `<label class="check"><input type="checkbox" data-key="${k}">${esc(label)}</label>`).join('');
    const selects = (S.fields.selects || []).map(([k, label, opts]) =>
      `<label class="full sel">${esc(label)}<select data-key="${k}">${opts.map(([v, txt]) => `<option value="${esc(v)}">${esc(txt)}</option>`).join('')}</select></label>`).join('');
    form.innerHTML = selects + nums + bools +
      `<label class="full">自定义天气剧本（留空为随机。晴=晴天 热=高温 暴=沙尘暴 炎=高温沙暴，如「晴晴热暴晴…」）<input data-key="customWeather" maxlength="200" placeholder="随机"></label>`;
    form.querySelectorAll('input,select').forEach(inp => inp.addEventListener('change', () => {
      const k = inp.dataset.key;
      const v = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? Number(inp.value) : inp.value;
      send({ t: 'settings', settings: { [k]: v } });
    }));
  }
  form.querySelectorAll('input,select').forEach(inp => {
    inp.disabled = !me.isHost;
    if (document.activeElement === inp) return;
    const v = room.settings[inp.dataset.key];
    if (inp.type === 'checkbox') inp.checked = !!v; else inp.value = v ?? '';
  });
}

/* ============================ 游戏 ============================ */
function renderGame(st) {
  const g = st.game, R = st.rules, me = st.me;
  const t = myTeam();
  $('#g-day').textContent = g.day; $('#g-total').textContent = R.totalDays; $('#g-code').textContent = st.room.code;
  $('#g-daybar').style.width = Math.min(100, (g.rawDay - 1) / R.totalDays * 100) + '%';
  renderWeatherStrip(g, R, t);

  // 地图
  mapView.setTeams(g.teams, me.teamId);
  const canPlan = t && t.status === 'active' && g.phase === 'planning' && !t.locked;
  mapView.setPlanning({
    reachable: canPlan && !t.lost ? neighbors(t.pos.c, t.pos.r) : [],
    target: t && t.status === 'active' && t.plan.action === 'move' ? t.plan.target : null,
    myPos: t ? t.pos : null, trail: t ? t.trail : [], color: t ? t.color : '#fff',
  });
  const lastJ = t?.journal?.length ? t.journal[t.journal.length - 1] : null;
  const lastW = g.regional ? (lastJ?.weather || 'sunny') : g.weatherHistory.length ? g.weatherHistory[g.weatherHistory.length - 1].w : 'sunny';
  if (!S.dayOpen) { mapView.setWeather(lastW, 0.3); sound.setWind(WIND[lastW] * 0.5); }
  const ovCodes = S.overlayDay ? dayMapCodes(g, t, S.overlayDay) : null;
  if (!ovCodes) S.overlayDay = null;
  mapView.setOverlay(ovCodes ? { codes: ovCodes, img: WIMG } : null);
  $('#map-hint').textContent = ovCodes
    ? `正在显示第 ${S.overlayDay} 天各地天气（再次点击天气条上的这一天关闭）`
    : canPlan
    ? (t.lost ? '队伍在墓道中迷失方向，今天只能原地徘徊' : t.plan.action === 'move' ? `已选择前往：${tileName(t.plan.target)}（可点击其他相邻格更改）` : '点击闪烁的相邻格子规划前进路线')
    : (t && t.locked && g.phase === 'planning' ? '计划已锁定，等待其他队伍…' : '');

  // 侧栏
  const side = [];
  if (t) {
    side.push(teamPanel(t, R));
    if (t.status === 'active' && g.phase === 'planning') { side.push(locationPanel(t, R)); side.push(planPanel(t, R, g)); }
    else side.push(outcomePanel(t, g));
  } else side.push(spectatorPanel(st));
  side.push(othersPanel(g, me));
  if (me.isHost) side.push(hostPanel(st));
  // 正在输入数量时收到状态更新：重绘后恢复焦点与光标，避免输入被打断、手机键盘收起
  const ae = document.activeElement;
  const keep = ae && ae.classList && ae.classList.contains('qty-in') ? { k: ae.dataset.qty, v: ae.value, s: ae.selectionStart, e: ae.selectionEnd } : null;
  $('#side-content').innerHTML = side.join('');
  if (keep) {
    const n = $(`#side-content .qty-in[data-qty="${keep.k}"]`);
    if (n) { n.value = keep.v; n.focus({ preventScroll: true }); try { n.setSelectionRange(keep.s, keep.e); } catch { /* */ } }
  }
  bumpInventory(t);
  renderJournal(t, g);

  if (g.phase === 'ended' && S.endShown !== st.room.code + g.rawDay && !S.dayOpen) {
    S.endShown = st.room.code + g.rawDay;
    setTimeout(() => showEnd(), 400);
  }
}

const WIND = { sunny: 0.06, hot: 0.05, storm: 0.55, hotstorm: 0.5 };

/** 逐格天气模式下某一天可查看的各地天气串（已过去的日子人人可看；未来需老人预报或上帝视角） */
function dayMapCodes(g, t, d) {
  if (!g.regional) return null;
  const past = g.weatherHistory.find(x => x.day === d);
  if (past) return past.map || null;
  if (g.fullWeather?.map?.[d]) return g.fullWeather.map[d];
  return t?.forecastMap?.[d] || null;
}

/** 同类地形模式：从逐格天气串里读出每类地形的天气，返回 [[地形名, 天气], ...] */
function typesFromCodes(codes) {
  if (!codes || !S.map) return [];
  const seen = new Map();
  for (const tl of S.map.tiles) {
    if (seen.has(tl.type)) continue;
    const k = WCODE2KEY[codes[tl.r * S.map.cols + tl.c]];
    if (k) seen.set(tl.type, k);
  }
  const order = ['base', 'desert', 'village', 'oasis', 'tomb', 'mountain'];
  return [...seen].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([type, k]) => [S.map.info[type]?.name || type, k]);
}
const typesLine = codes => typesFromCodes(codes).map(([n, k]) => `${n}${WNAME[k]}`).join(' · ');

function renderWeatherStrip(g, R, t) {
  const cells = [];
  const fc = (t && t.forecast) || {};
  const full = g.fullWeather;
  const lived = Object.fromEntries((t?.journal || []).map(j => [j.day, j.weather]));
  for (let d = 1; d <= R.totalDays; d++) {
    const past = g.weatherHistory.find(x => x.day === d);
    let inner, cls = 'wcell', title = `第 ${d} 天`;
    if (g.regional) {
      const codes = dayMapCodes(g, t, d);
      if (past) { inner = lived[d] ? WICON[lived[d]] : MAPICON; title += lived[d] ? `：你遇到了${WNAME[lived[d]]}` : ''; }
      else if (codes) { inner = MAPICON; cls += ' fc'; title += full?.map ? '（剧本）' : '（老人预报）'; }
      else inner = '<span class="q">?</span>';
      if (codes && g.weatherMode === 'type') title += `：${typesLine(codes)}`;
      if (codes) { cls += ' pick'; title += ' · 点击在地图上查看各地天气'; if (S.overlayDay === d) cls += ' sel'; }
      cells.push(`<div class="${cls}${d === g.day && g.phase === 'planning' ? ' today' : ''}" title="${title}"${codes ? ` data-act="wday" data-day="${d}"` : ''}>${inner}<span>${d}</span></div>`);
      continue;
    }
    if (past) { inner = WICON[past.w]; title += `：沙漠 ${WNAME[past.w]}，王陵 ${WNAME[past.tomb]}`; }
    else if (full && full.desert[d]) { inner = WICON[full.desert[d]]; cls += ' fc'; title += `（剧本）：${WNAME[full.desert[d]]}`; }
    else if (fc[d]) { inner = WICON[fc[d]]; cls += ' fc'; title += `（老人预报）：沙漠 ${WNAME[fc[d]]}`; }
    else inner = '<span class="q">?</span>';
    if (d === g.day && g.phase === 'planning') cls += ' today';
    cells.push(`<div class="${cls}" title="${title}">${inner}<span>${d}</span></div>`);
  }
  const strip = $('#weather-strip');
  const keepLeft = strip.scrollLeft;
  strip.innerHTML = cells.join('');
  // 只在天数变化时把「今天」滚到天气条中间。注意不能用 scrollIntoView：
  // 它会连带滚动整个页面，手机上每次刷新都会把页面拉回顶部
  const key = (S.state?.room?.code || '') + ':' + g.day;
  const today = strip.querySelector('.today');
  if (today && S.stripKey !== key) {
    S.stripKey = key;
    strip.scrollLeft = Math.max(0, today.offsetLeft - strip.offsetLeft - (strip.clientWidth - today.offsetWidth) / 2);
  } else strip.scrollLeft = keepLeft;
}

/* ---------------------------- 数量输入 ---------------------------- */
// key 为物品名，或 'oasis'（绿洲取水）。输入框可直接键入数字，−/+/⤒ 只改输入框，不重绘整个侧栏
const qtyGet = key => key === 'oasis' ? S.waterQty : S.shopQty[key];
const qtySet = (key, v) => { if (key === 'oasis') S.waterQty = v; else S.shopQty[key] = v; };
function stepper(key, q, max) {
  return `<div class="stepper" data-max="${max}"><button data-act="qty" data-qkey="${key}" data-d="-1" aria-label="减少">−</button><input class="qty-in" data-qty="${key}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" value="${q === '' ? '' : q}" title="可直接输入数量，按回车确认" aria-label="数量"><button data-act="qty" data-qkey="${key}" data-d="1" aria-label="增加">+</button><button data-act="qty-max" data-qkey="${key}" title="最大" aria-label="最大">⤒</button></div>`;
}
/** 重绘时显示的数量：不超过当前最多可买数（钱或负重变化后自动收回），正在输入的空值保留 */
function capQty(v, max) { if (v === '') return ''; v = Number(v) || 1; return max >= 1 ? Math.min(v, max) : v; }
function clampQty(v, max) { v = Math.floor(Number(v) || 0); if (max >= 1) v = Math.min(v, max); return Math.max(1, v); }
function stepQty(btn, d) {
  const box = btn.closest('.stepper'), inp = box.querySelector('.qty-in'), key = btn.dataset.qkey, max = Number(box.dataset.max);
  const v = d === Infinity ? Math.max(1, max) : clampQty((Number(inp.value) || 0) + d, max);
  inp.value = v; qtySet(key, v);
}
/** 购买/取水时读取数量：以输入框为准，空或 0 当作 1 */
function readQty(key) {
  const inp = $(`#side-content .qty-in[data-qty="${key}"]`);
  const v = Math.max(1, Math.floor(Number(inp ? inp.value : qtyGet(key)) || 1));
  qtySet(key, v); if (inp) inp.value = v;
  return v;
}
document.addEventListener('input', e => {
  const inp = e.target.closest && e.target.closest('.qty-in'); if (!inp) return;
  const digits = inp.value.replace(/\D/g, '').slice(0, 4);
  if (digits !== inp.value) inp.value = digits;
  qtySet(inp.dataset.qty, digits === '' ? '' : Number(digits));
});
document.addEventListener('change', e => {
  const inp = e.target.closest && e.target.closest('.qty-in'); if (!inp) return;
  const v = clampQty(inp.value, Number(inp.closest('.stepper').dataset.max));
  inp.value = v; qtySet(inp.dataset.qty, v);
});
document.addEventListener('keydown', e => {
  const inp = e.target.closest && e.target.closest('.qty-in'); if (!inp || e.key !== 'Enter') return;
  e.preventDefault();
  inp.closest('.shop-row')?.querySelector('[data-act="buy"],[data-act="water"]')?.click();
});

function teamPanel(t, R) {
  const cap = R.capacity, w = t.weight, pct = Math.min(100, w / cap * 100);
  const statusCls = t.status === 'active' ? '' : t.status === 'finished' ? 'done' : 'dead';
  const items = ITEM_ORDER.map(k => {
    const it = R.items[k], n = invCount(t, k);
    let l = `${it.name} · ${it.weight}磅`;
    if (k === 'tent' && n) l = `帐篷 · 余${t.tents.join('/')}次`;
    if (k === 'compass' && n && R.items.compass.uses > 1) l = `指南针 · 余${t.compasses.join('/')}次`;
    const canDrop = n > 0 && t.status === 'active' && !t.locked;
    return `<div class="inv-item" data-item="${k}" title="${esc(it.name)}：每${it.unit} ${it.weight} 磅${it.value ? `，价值 ${it.value}` : ''}">${ICONS[k]}<div><div class="n">${n}</div><div class="l">${esc(l)}</div></div>${canDrop ? `<button class="drop" data-act="drop" data-item="${k}" title="丢弃 1${it.unit}（Shift 丢弃 5）">×</button>` : ''}</div>`;
  }).join('');
  const C = R.consumption, SC = R.stormCompass;
  const wd = x => Math.floor(t.inv.water / x), fd = x => Math.floor(t.inv.food / x);
  const low = t.inv.water < C.hot.water || t.inv.food < SC.storm.food;
  return `<div class="panel">
    <div class="team-head" style="--c:${t.color}"><div class="flag"></div><div class="tname">${esc(t.name)}</div><div class="status ${statusCls}">${STATUS_TXT[t.status]}</div></div>
    <div class="stat-row"><div class="money">${ICONS.money}<span>${t.money}</span></div>
      <div class="weight"><div class="lbl"><span>骆驼负重</span><span>${w} / ${cap} 磅</span></div><div class="bar"><div style="width:${pct}%;background-position:${-pct * 2}px 0"></div></div></div></div>
    <div class="inv">${items}</div>
    ${t.status === 'active' ? `<div class="survive">💧 水可支撑：晴天 <b>${wd(C.sunny.water)}</b> 天 · 高温 <b>${wd(C.hot.water)}</b> 天 · 沙暴(指南针) <b>${wd(SC.storm.water)}</b> 天<br>
    🍞 食物可支撑：晴/高温 <b>${fd(C.sunny.food)}</b> 天 · 沙暴(指南针) <b>${fd(SC.storm.food)}</b> 天
    ${low ? '<br><span class="warn">⚠ 补给紧张：遇到恶劣天气可能撑不过今天！</span>' : ''}</div>` : ''}
  </div>`;
}

function locationPanel(t, R) {
  const tile = tileAt(t.pos.c, t.pos.r), type = tile.type, info = S.map.info[type];
  let body = '';
  if (type === 'base' || type === 'village') {
    const items = ['water', 'food', 'tent', 'compass'].filter(k => priceAt(R, type, k) != null);
    const free = R.capacity - t.weight;
    body += items.map(k => {
      const it = R.items[k], price = priceAt(R, type, k);
      const max = Math.max(0, Math.min(Math.floor(t.money / price), Math.floor(free / it.weight)));
      const q = capQty(S.shopQty[k], max);
      return `<div class="shop-row">${ICONS[k]}<div><div class="nm">${esc(it.name)} <span class="meta">${price} 金币 / ${it.weight} 磅${it.uses ? ` · 可用${it.uses}次` : ''}</span></div>
        <div class="meta">最多还能买 ${max} ${it.unit}</div></div>
        ${stepper(k, q, max)}
        <button class="btn tiny gold" data-act="buy" data-item="${k}" ${max < 1 ? 'disabled' : ''}>购买</button></div>`;
    }).join('');
    if (type === 'village') body += `<p class="loc-desc" style="margin-top:6px">村庄价格为大本营的 ${R.villagePriceMultiplier} 倍。</p>`;
  }
  if (type === 'oasis') {
    const max = Math.floor((R.capacity - t.weight) / R.items.water.weight);
    const q = capQty(S.waterQty, max);
    body += `<div class="shop-row">${ICONS.water}<div><div class="nm">免费取水</div><div class="meta">骆驼还能驮 ${max} 箱水</div></div>
      ${stepper('oasis', q, max)}
      <button class="btn tiny gold" data-act="water" ${max < 1 ? 'disabled' : ''}>取水</button></div>`;
  }
  if (type === 'base') {
    body += `<div style="margin-top:10px"><button class="btn red wide" data-act="finish">🏁 结束远征 · 清点财富</button>
      <p class="muted small" style="margin:4px 0 0">结束后成绩锁定为：资金 + 黄金 × ${R.items.gold.value} + 古玉 × ${R.items.relic.value}。</p></div>`;
  }
  if (type === 'mountain') body += `<p class="loc-desc">每块黄金 ${R.items.gold.weight} 磅，回到大本营价值 ${R.items.gold.value} 金币。挖金前请预留返程补给！</p>`;
  if (type === 'tomb') body += `<p class="loc-desc">⚠ 王陵每隔一天必有高温或沙尘暴，在此过夜可能触发随机事件。</p>`;
  return `<div class="panel"><h3 class="loc-title">📍 ${esc(info.name)} <span class="tag">当前位置</span></h3><p class="loc-desc">${esc(info.desc)}</p>${body}</div>`;
}

function planPanel(t, R, g) {
  const type = tileAt(t.pos.c, t.pos.r).type;
  const a = t.plan.action;
  const btn = (act, ic, label, sub, show = true) => show
    ? `<button class="btn act ${a === act ? 'sel' : ''}" data-act="plan" data-action="${act}" ${t.locked ? 'disabled' : ''}><span class="ic">${ic}</span><span>${label}<small>${sub}</small></span></button>` : '';
  const actions = [
    `<button class="btn act ${a === 'move' ? 'sel' : ''}" data-act="move-hint" ${t.locked || t.lost ? 'disabled' : ''}><span class="ic">🐪</span><span>前进<small>${a === 'move' ? '→ ' + esc(tileName(t.plan.target)) : '在地图上点选相邻格'}</small></span></button>`,
    btn('stay', '⛺', '原地休整', '停留一天'),
    btn('mine', '⛏️', '挖金', `每天 ${R.goldPerDay} 块`, type === 'mountain'),
    btn('oldman', '🧓', '拜访神秘老人', R.regionalWeather ? `透露 ${R.oldManForecastDays} 天各地天气` : `透露 ${R.oldManForecastDays} 天天气`, type === 'base' && R.oldManForecastDays > 0),
  ].join('');
  const pref = t.plan.stormPref;
  let summary;
  if (t.lost) summary = '🌀 队伍迷失方向，今天将原地徘徊';
  else if (a === 'move') summary = `今日计划：前往 <b>${esc(tileName(t.plan.target))}</b>`;
  else if (a === 'mine') summary = '今日计划：在大山 <b>挖金</b>';
  else if (a === 'oldman') summary = '今日计划：陪 <b>神秘老人</b> 聊天';
  else summary = '今日计划：<b>原地休整</b>';
  const noGear = !t.tents.length && !t.compasses.length;
  return `<div class="panel">
    <h3>🧭 第 ${g.day} 天 · 今日行动 <span class="muted small" style="font-weight:normal">天气将在结算时揭晓</span></h3>
    <div class="actions">${actions}</div>
    <div class="storm-pref">遇沙尘暴且计划前进时：
      <button class="btn tiny ${pref === 'compass' ? 'sel' : 'ghost'}" data-act="pref" data-pref="compass" ${t.locked ? 'disabled' : ''}>🧭 用指南针继续走</button>
      <button class="btn tiny ${pref === 'tent' ? 'sel' : 'ghost'}" data-act="pref" data-pref="tent" ${t.locked ? 'disabled' : ''}>⛺ 扎帐篷等待</button>
    </div>
    <div class="plan-summary">${summary}${noGear ? '<br><span style="color:#ff9a7a">⚠ 没有帐篷也没有指南针，遇到沙尘暴将全军覆没！</span>' : ''}</div>
    <button class="btn lock-btn ${t.locked ? 'locked' : 'gold'}" data-act="lock">${t.locked ? '✓ 计划已锁定（点击取消）' : '🔒 确认今日计划'}</button>
  </div>`;
}

function outcomePanel(t, g) {
  let msg;
  if (t.status === 'active') msg = '远征已结束。';
  else if (t.status === 'finished') msg = `🏆 已于第 ${t.endDay || g.day} 天结束远征。${g.phase === 'ended' ? `最终得分 <b style="color:var(--gold)">${t.score}</b>` : '等待其他队伍归来，最终排名将在全部结束后公布。'}`;
  else msg = `☠ ${esc(t.reason || '')}（第 ${t.endDay} 天）`;
  return `<div class="panel"><h3>远征结局</h3><p style="margin:0;line-height:1.7">${msg}</p>${g.phase === 'ended' ? '<button class="btn gold wide" style="margin-top:10px" data-act="show-end">查看最终排名</button>' : ''}</div>`;
}

function othersPanel(g, me) {
  const chips = g.teams.filter(t => t.id !== me.teamId).map(t => {
    const s = t.status === 'active' ? (t.locked ? '✓ 已锁定' : '… 思考中') : STATUS_TXT[t.status];
    const cls = t.status === 'active' ? (t.locked ? 'ok' : '') : (t.status === 'finished' ? 'ok' : 'gone');
    return `<span class="other-chip ${cls}" style="--c:${t.color}"><span class="dot"></span>${esc(t.name)} · ${s}</span>`;
  }).join('');
  return chips ? `<div class="panel"><h3>🏕 其他队伍</h3><div class="others">${chips}</div></div>` : '';
}

function spectatorPanel(st) {
  const g = st.game;
  const full = g.teams.filter(t => t.full);
  if (!full.length) return `<div class="panel"><h3>👀 观战中</h3><p class="muted">你没有加入队伍，只能看到各队的公开信息。</p></div>`;
  const rows = full.map(t => `<tr><td><span style="color:${t.color}">■</span> ${esc(t.name)}</td><td>${esc(tileName(t.pos))}</td><td>${t.money}</td><td>${t.inv.water}</td><td>${t.inv.food}</td><td>${t.tents.length}</td><td>${t.compasses.length}</td><td>${t.inv.gold}</td><td>${t.status === 'active' ? (t.locked ? '✓' : '…') : STATUS_TXT[t.status]}</td></tr>`).join('');
  return `<div class="panel"><h3>👑 主持人上帝视角</h3>
    <table class="host-table"><tr><th>队伍</th><th>位置</th><th>资金</th><th>水</th><th>食</th><th>帐</th><th>指</th><th>金</th><th>状态</th></tr>${rows}</table></div>`;
}

function hostPanel(st) {
  const g = st.game;
  return `<div class="panel"><h3>🎛 主持人控制</h3><div style="display:flex;gap:8px;flex-wrap:wrap">
    ${g.phase === 'planning' ? '<button class="btn tiny" data-act="force">⏩ 立即结算今天</button>' : ''}
    ${g.phase === 'ended' ? '<button class="btn tiny gold" data-act="lobby">↺ 返回大厅再来一局</button>' : ''}
  </div></div>`;
}

function bumpInventory(t) {
  if (!t) { S.prevInv = null; return; }
  const now = Object.fromEntries(ITEM_ORDER.map(k => [k, invCount(t, k)]));
  if (S.prevInv) for (const k of ITEM_ORDER) if (now[k] !== S.prevInv[k]) $(`.inv-item[data-item="${k}"]`)?.classList.add('bump');
  S.prevInv = now;
}

function renderJournal(t, g) {
  const entries = [];
  if (t) for (const j of t.journal) entries.push({ day: j.day, html: journalEntry(j), bad: j.dead });
  for (const p of g.publicLog) entries.push({ day: p.day, pub: true, html: `<div>${esc(p.text)}</div>`, bad: p.kind === 'death' });
  entries.sort((a, b) => b.day - a.day || (a.pub ? 1 : -1));
  $('#journal').innerHTML = entries.length ? entries.map(e => `<div class="jday ${e.pub ? 'pub' : ''} ${e.bad ? 'bad' : ''}">${e.html}</div>`).join('') : '<p class="muted">远征尚未开始记录。每天结算后，这里会记下你们的经历。</p>';
}
function journalEntry(j) {
  const cons = j.cons ? `💧-${j.cons.water} 🍞-${j.cons.food}` : '';
  return `<div class="jhead">${WICON[j.weather] || ''} 第 ${j.day} 天 · ${WNAME[j.weather] || ''} <span class="muted small">${cons}</span></div>${j.notes.map(n => `<div>${esc(n)}</div>`).join('')}`;
}

/* ============================ 每日结算 ============================ */
function typesFromTypes(types) {
  const order = ['base', 'desert', 'village', 'oasis', 'tomb', 'mountain'];
  return Object.entries(types).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([type, k]) => `<span title="${esc(WNAME[k])}">${WICON[k]}${esc(S.map?.info[type]?.name || type)}</span>`).join('');
}

function showDay(m) {
  S.lastDayMsg = m;
  const mine = m.mine;
  const w = mine?.weather || m.weather;
  const card = $('#day-card');
  const notes = mine ? mine.notes.map(n => {
    const cls = n.startsWith('【王陵事件】') ? 'ev' : /掩埋|耗尽|砸毁|损失|迷失|报废|装不下|无法/.test(n) ? 'bad' : /黄金|抵达|平安|古玉|补充|捡到/.test(n) ? 'good' : '';
    return `<div class="${cls}">${esc(n)}</div>`;
  }).join('') : '';
  const othersDead = Object.entries(m.others || {}).filter(([, r]) => r.dead).map(([id]) => S.state?.game?.teams.find(t => t.id === id)?.name).filter(Boolean);
  card.className = 'modal-card day-card' + (mine?.dead ? ' dead' : '');
  card.innerHTML = `
    <div class="weather-big"><div class="flip"><div class="face ${w}">${WICON[w]}</div></div></div>
    <h2>${mine?.dead ? '全军覆没' : m.regional && !mine ? '各地天气不同' : WNAME[w]}</h2>
    <div class="sub">${m.regional
      ? `第 ${m.day} 天 · ${mine ? `你们所在的${esc(tileName(mine.from))}：${WNAME[w]}` : m.mode === 'type' ? '各类地形天气不同' : '每个位置的天气各不相同'} <span class="tomb-line">｜点击天气条可查看各地天气</span>`
      : `第 ${m.day} 天 · 沙漠 ${WNAME[m.weather]}${m.tombWeather !== m.weather ? ` <span class="tomb-line">｜王陵 ${WNAME[m.tombWeather]}</span>` : ''}`}</div>
    ${m.mode === 'type' && m.types ? `<div class="type-weather">${typesFromTypes(m.types)}</div>` : ''}
    ${mine && mine.cons ? `<div class="cons-row"><span>${ICONS.water} −${mine.cons.water}</span><span>${ICONS.food} −${mine.cons.food}</span>${mine.used ? `<span>${ICONS[mine.used]} 使用1次</span>` : ''}</div>` : ''}
    ${notes ? `<div class="day-notes">${notes}</div>` : mine ? '' : '<div class="day-notes muted">你正在观战。</div>'}
    ${othersDead.length ? `<p class="bad" style="color:#ff8f80">☠ ${othersDead.map(esc).join('、')} 未能挺过这一天……</p>` : ''}
    <button class="btn gold big" id="day-ok">${m.ended ? '查看最终结果' : '继续远征'}</button>`;
  const modal = $('#modal-day');
  modal.classList.add('show'); S.dayOpen = true;
  mapView.setWeather(w, 1); mapView.pulse();
  sound.gong(); sound.weather(w); sound.setWind(WIND[w]);
  if (mine) {
    if (mine.dead) sound.death();
    else {
      if (mine.action === 'move') sound.footsteps(4);
      if (mine.action === 'mine') { sound.dig(); if (mine.gained?.gold) sound.gold(); }
      if (mine.event) sound.mystery();
      const p = mine.to || mine.from;
      setTimeout(() => {
        if (mine.cons) mapView.floater(p, `💧-${mine.cons.water}  🍞-${mine.cons.food}`, '#ffe1b0');
        if (mine.gained?.gold) setTimeout(() => mapView.floater(p, `+${mine.gained.gold} 黄金`, '#ffd34a'), 700);
        if (mine.gained?.relic) setTimeout(() => mapView.floater(p, '+1 古玉', '#7ff0c8'), 900);
      }, 900);
    }
  }
  const close = () => {
    if (!S.dayOpen) return;
    S.dayOpen = false; modal.classList.remove('show');
    clearTimeout(S.dayTimer);
    render();
  };
  $('#day-ok').onclick = () => { sound.click(); close(); };
  clearTimeout(S.dayTimer);
  S.dayTimer = setTimeout(close, 12000);
}

/* ============================ 终局 ============================ */
function showEnd() {
  const st = S.state; if (!st?.game) return;
  const g = st.game, R = st.rules;
  const teams = [...g.teams].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.wealth ?? 0) - (a.wealth ?? 0));
  const medal = i => ['🥇', '🥈', '🥉'][i] || (i + 1);
  const rows = teams.map((t, i) => `<tr class="r ${t.id === st.me.teamId ? 'me' : ''}">
    <td>${t.score > 0 ? medal(i) : '—'}</td>
    <td class="tn" style="--c:${t.color}"><span class="dot"></span><div>${esc(t.name)}<div class="why">${STATUS_TXT[t.status]}${t.reason ? ' · ' + esc(t.reason) : ''}</div></div></td>
    <td>${t.money ?? '-'}</td><td>${t.inv ? t.inv.gold : '-'}</td><td>${t.inv ? t.inv.relic : '-'}</td><td>${t.score ?? 0}</td></tr>`).join('');
  const wf = g.fullWeather;
  const wrow = g.regional ? '' : wf ? wf.desert.slice(1).map((w, i) => `<div class="wcell" title="第${i + 1}天：沙漠 ${WNAME[w]}，王陵 ${WNAME[wf.tomb[i + 1]]}">${WICON[w]}<span>${i + 1}</span></div>`).join('') : '';
  const mine = myTeam();
  $('#end-card').innerHTML = `<button class="close" data-close>×</button>
    <h2>远征落幕</h2>
    <p class="muted" style="text-align:center;margin:0">只有在 ${R.totalDays} 天内平安返回大本营的队伍才计入成绩 · 黄金每块 ${R.items.gold.value} · 古玉每件 ${R.items.relic.value}</p>
    <table class="rank"><tr><th>名次</th><th style="text-align:left">队伍</th><th>资金</th><th>黄金</th><th>古玉</th><th>最终成绩</th></tr>${rows}</table>
    ${wrow ? `<h3 style="text-align:center;color:var(--sand);margin:16px 0 0;font-size:14px">本局天气剧本</h3><div class="end-weather">${wrow}</div>` : ''}
    ${g.regional ? `<p class="muted" style="text-align:center;margin:14px 0 0">本局${g.weatherMode === 'type' ? '同类地形天气相同、不同地形各异' : '各地天气不同'}：关闭此窗口后，点击顶部天气条上的任意一天，即可在地图上回看当天各地的天气。</p>` : ''}
    <div class="end-actions">${st.me.isHost ? '<button class="btn gold" data-act="lobby">↺ 返回大厅再来一局</button>' : ''}<button class="btn ghost" data-close>查看地图</button></div>`;
  $('#modal-end').classList.add('show');
  if (mine && mine.status === 'finished' && mine.score > 0) sound.victory(); else sound.mystery();
}

/* ============================ 规则 ============================ */
function versionHTML(v) {
  if (!v) return '<h2>ℹ 版本信息</h2><p class="muted">正在连接服务器…</p>';
  const log = (v.changelog || []).map(c => `<h3>v${esc(c.version)} <span class="muted small">${esc(c.date)}</span></h3><ul>${c.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('');
  return `<h2>ℹ 沙海金途 v${esc(v.version)}</h2>
  <p class="muted">${v.commit ? `构建 ${esc(v.commit)} · ` : ''}多人在线沙漠掘金团队沙盘</p>${log}`;
}

function rulesHTML(R) {
  const it = R.items, C = R.consumption, SC = R.stormCompass, vm = R.villagePriceMultiplier;
  return `<h2>📜 远征规则</h2>
  <p>各探险队从<b>大本营</b>出发，带着 <b>${R.startMoney}</b> 金币与一头负重 <b>${R.capacity}</b> 磅的骆驼，穿越沙漠前往<b>大山</b>挖掘黄金，并在 <b>${R.totalDays}</b> 天内返回大本营。最终财富最多的队伍获胜。</p>
  <div class="tip">核心考验：计划与执行、信息收集、风险评估与团队决策。各队同时决策，当天的天气在所有队伍确认计划后才揭晓。</div>
  <h3>🗺 地图与移动</h3>
  <ul><li>每一格代表一天的路程，每天只能移动到<b>相邻</b>一格，或原地停留。</li>
  <li><b>大本营</b>：可买水、食物、帐篷、指南针；风和日丽；可花一天拜访神秘老人，获知未来 ${R.oldManForecastDays} 天${R.regionalWeather ? '各地' : '沙漠'}天气。</li>
  <li><b>村庄</b>：只卖水和食物，价格为大本营的 ${vm} 倍。</li>
  <li><b>绿洲</b>：免费取水（受负重限制），没有食物。</li>
  <li><b>王陵</b>：穿越王陵是捷径，但天气多变——${R.tombHarshEveryOtherDay ? '每隔一天必然出现高温或沙尘暴，' : ''}在此过夜有 ${Math.round(R.tombEventChance * 100)}% 概率触发随机事件（古玉、古井、机关、迷路……）。</li>
  <li><b>大山</b>：金矿所在。<b>到达当天休息</b>，第二天起每天可挖 ${R.goldPerDay} 块黄金（每块 ${it.gold.weight} 磅）${R.miningMultiplier > 1 ? `，挖金当天消耗 ×${R.miningMultiplier}` : ''}。</li>
  <li>岩脊无法通行。</li></ul>
  <h3>🎒 物资</h3>
  <table><tr><th>物品</th><th>重量</th><th>大本营价格</th><th>村庄价格</th><th>说明</th></tr>
  <tr><td>水</td><td>${it.water.weight} 磅/箱</td><td>${it.water.price}</td><td>${Math.round(it.water.price * vm)}</td><td>绿洲免费</td></tr>
  <tr><td>食物</td><td>${it.food.weight} 磅/箱</td><td>${it.food.price}</td><td>${Math.round(it.food.price * vm)}</td><td></td></tr>
  <tr><td>帐篷</td><td>${it.tent.weight} 磅/顶</td><td>${it.tent.price}</td><td>—</td><td>每顶可用 ${it.tent.uses} 次</td></tr>
  <tr><td>指南针</td><td>${it.compass.weight} 磅/个</td><td>${it.compass.price}</td><td>—</td><td>每个可用 ${it.compass.uses} 次</td></tr>
  <tr><td>黄金</td><td>${it.gold.weight} 磅/块</td><td colspan="2">回到大本营价值 ${it.gold.value}</td><td>大山开采</td></tr>
  <tr><td>王陵古玉</td><td>${it.relic.weight} 磅/件</td><td colspan="2">回到大本营价值 ${it.relic.value}</td><td>王陵事件</td></tr></table>
  <p class="muted small">所有物资都计入骆驼负重，任何时候总重量不得超过 ${R.capacity} 磅；可随时丢弃物资。剩余的水、食物与装备不计入成绩。</p>
  <h3>☀ 天气与每日消耗（每队）</h3>
  <table><tr><th>天气</th><th>水</th><th>食物</th><th>说明</th></tr>
  <tr><td>晴天</td><td>${C.sunny.water}</td><td>${C.sunny.food}</td><td>正常行动</td></tr>
  <tr><td>高温</td><td>${C.hot.water}</td><td>${C.hot.food}</td><td>正常行动</td></tr>
  <tr><td rowspan="2">沙尘暴</td><td>${C.sunny.water}</td><td>${C.sunny.food}</td><td>使用帐篷：原地扎营（消耗一次帐篷）</td></tr>
  <tr><td>${SC.storm.water}</td><td>${SC.storm.food}</td><td>使用指南针：可按计划前进（消耗一次指南针）</td></tr>
  <tr><td rowspan="2">高温沙暴</td><td>${C.hot.water}</td><td>${C.hot.food}</td><td>使用帐篷：原地扎营</td></tr>
  <tr><td>${SC.hotstorm.water}</td><td>${SC.hotstorm.food}</td><td>使用指南针：可按计划前进</td></tr></table>
  <ul>${R.weatherMode === 'type' ? '<li><b>同类地形天气相同</b>：本局同一天所有沙漠的天气一样、所有村庄一样、所有绿洲一样……不同类型的地形各自随机。队伍按<b>当天出发时所在格子</b>的天气消耗与行动；老人会透露未来几天<b>各类地形</b>的天气，点击顶部天气条即可在地图上查看。</li>'
    : R.regionalWeather ? '<li><b>各地天气不同</b>：本局同一天每个位置的天气各自随机，队伍按<b>当天出发时所在格子</b>的天气消耗与行动；老人会透露未来几天<b>各地</b>的天气，点击顶部天气条即可在地图上查看。</li>' : ''}
  <li>遭遇沙尘暴时<b>既没有帐篷也没有指南针</b>，全队被黄沙掩埋。</li>
  <li>计划前进时可选择优先使用指南针或帐篷；计划停留则优先使用帐篷。沙暴中无法挖金。</li>
  <li>每天<b>先消耗、后补给</b>：当天的水或食物不足以支付消耗，全队葬身沙海。</li>
  <li>天气对所有队伍相同（大本营永远晴朗，王陵另有规律），事先无人知晓——除非你去拜访神秘老人。</li></ul>
  <h3>🏆 胜负</h3>
  <ul><li>回到大本营后可随时宣布结束远征，成绩 = 资金 + 黄金价值 + 古玉价值。</li>
  <li>第 ${R.totalDays} 天结束时仍未回到大本营的队伍、以及中途覆没的队伍，成绩为 0。</li>
  <li>每天的决策时限为 ${R.dayTimer ? R.dayTimer + ' 秒' : '不限'}，超时未锁定的队伍按当前计划执行（默认原地停留）。</li></ul>
  <div class="tip">规则数值依据培训中通行的「沙漠掘金」沙盘整理；各机构版本略有差异，主持人可在大厅中调整。</div>
  ${S.version ? `<p class="muted small" style="text-align:right;margin:10px 0 0"><button class="link small" data-open="version">沙海金途 v${esc(S.version.version)} · 更新日志</button></p>` : ''}`;
}

/* ============================ 聊天 ============================ */
function addChat(msg) {
  S.chat.push(msg); if (S.chat.length > 300) S.chat.shift();
  if (msg.from && msg.from !== S.pid) {
    sound.pop();
    const tab = msg.scope === 'team' ? 'team' : 'room';
    if (S.tab !== tab) S.unread[tab]++;
  }
  renderChat();
}
function chatHTML(list) {
  return list.map(m => m.from
    ? `<div class="chat-msg"><span class="who">${esc(m.name)}</span>${esc(m.text)}</div>`
    : `<div class="chat-msg sys">${esc(m.text)}</div>`).join('');
}
function renderChat() {
  const room = S.chat.filter(m => m.scope === 'room'), team = S.chat.filter(m => m.scope === 'team');
  for (const [sel, list] of [['#lobby-chat-log', room], ['#room-chat-log', room], ['#team-chat-log', team]]) {
    const el = $(sel); const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.innerHTML = chatHTML(list);
    if (atBottom || true) el.scrollTop = el.scrollHeight;
  }
  $$('.tab').forEach(tb => {
    const k = tb.dataset.tab, n = S.unread[k];
    tb.querySelector('.badge')?.remove();
    if (n) tb.insertAdjacentHTML('beforeend', `<span class="badge">${n}</span>`);
  });
}

/* ============================ 声音按钮 ============================ */
function updateSoundButtons() {
  $$('.sound-toggle').forEach(b => {
    const on = b.dataset.sound === 'music' ? sound.musicOn : sound.sfxOn;
    b.textContent = b.dataset.sound === 'music' ? (on ? '🎵' : '🎵̶') : (on ? '🔊' : '🔇');
    b.style.opacity = on ? 1 : 0.5;
    b.title = (b.dataset.sound === 'music' ? '背景音乐' : '音效') + (on ? '：开' : '：关');
  });
}

/* ============================ 事件绑定 ============================ */
const mapView = new MapView($('#map'));
const lobbyMap = new MapView($('#lobby-map'));
const editor = new MapEditor({
  builtins: () => S.maps || [],
  canApply: () => !!(S.state?.me?.isHost && S.state.room.phase === 'lobby'),
  onApply: def => send({ t: 'map_upload', map: def }),
  toast,
});
mapView.onTileClick = tile => {
  const t = myTeam(), g = S.state?.game;
  if (!t || !g || t.status !== 'active' || g.phase !== 'planning') return;
  if (t.locked) { toast('计划已锁定，请先取消锁定'); return; }
  if (tile.c === t.pos.c && tile.r === t.pos.r) { send({ t: 'plan', plan: { action: 'stay' } }); return; }
  if (neighbors(t.pos.c, t.pos.r).some(p => p.c === tile.c && p.r === tile.r)) {
    if (t.lost) { toast('迷失方向，今天无法前进', 'err'); return; }
    send({ t: 'plan', plan: { action: 'move', target: { c: tile.c, r: tile.r } } });
    if (tile.type === 'tomb') toast('王陵天气诡谲，记得备好帐篷或指南针');
  }
};
mapView.onHover = (tile, e) => {
  const tip = $('#tooltip');
  if (!tile || !S.map) { tip.classList.remove('show'); return; }
  const info = S.map.info[tile.type];
  const here = (S.state?.game?.teams || []).filter(t => t.pos && t.pos.c === tile.c && t.pos.r === tile.r);
  const t = myTeam();
  const reach = t && t.status === 'active' && !t.locked && neighbors(t.pos.c, t.pos.r).some(p => p.c === tile.c && p.r === tile.r);
  tip.innerHTML = `<b>${esc(info.name)}</b><br>${esc(info.desc)}${here.length ? `<br><span style="color:var(--sand)">此处：${here.map(x => `<span style="color:${x.color}">${esc(x.name)}</span>`).join('、')}</span>` : ''}${ovWeatherLine(tile)}${reach ? '<br><span style="color:var(--gold)">▶ 点击规划前往此处</span>' : ''}`;
  const box = $('#map-wrap').getBoundingClientRect();
  let x = e.clientX - box.left + 16, y = e.clientY - box.top + 16;
  if (x + 250 > box.width) x -= 270;
  if (y + 120 > box.height) y -= 130;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
  tip.classList.add('show');
};

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act],[data-open],[data-close],[data-sound],.tab');
  if (!el) return;
  if (el.matches('.btn, .tab, .link')) sound.click();
  if (el.dataset.open === 'version') { $('#rules-content').innerHTML = versionHTML(S.version); $('#modal-rules').classList.add('show'); return; }
  if (el.dataset.open === 'rules') { $('#rules-content').innerHTML = rulesHTML(S.state?.rules || S.defaultRules); $('#modal-rules').classList.add('show'); return; }
  if (el.hasAttribute('data-close')) { el.closest('.modal').classList.remove('show'); return; }
  if (el.dataset.sound) {
    if (el.dataset.sound === 'music') sound.setMusic(!sound.musicOn); else sound.setSfx(!sound.sfxOn);
    updateSoundButtons(); return;
  }
  if (el.classList.contains('tab')) {
    S.tab = el.dataset.tab; S.unread[S.tab] = 0;
    $$('.tab').forEach(t => t.classList.toggle('active', t === el));
    $$('.tab-body').forEach(b => b.classList.toggle('hidden', b.dataset.body !== S.tab));
    renderChat(); return;
  }
  const act = el.dataset.act, item = el.dataset.item;
  const t = myTeam();
  switch (act) {
    case 'team-join': send({ t: 'team_join', teamId: el.dataset.id }); sound.join(); break;
    case 'team-leave': send({ t: 'team_join', teamId: null }); break;
    case 'qty': stepQty(el, Number(el.dataset.d) * (e.shiftKey ? 5 : 1)); break;
    case 'qty-max': stepQty(el, Infinity); break;
    case 'buy': send({ t: 'buy', item, qty: readQty(item) }); break;
    case 'water': send({ t: 'water', qty: readQty('oasis') }); break;
    case 'drop': {
      const n = Math.min(e.shiftKey ? 5 : 1, invCount(t, item));
      if (item === 'gold' || item === 'relic') { if (!(await confirmBox(`确定要丢弃 ${n} ${S.state.rules.items[item].unit}${S.state.rules.items[item].name}吗？`))) return; }
      send({ t: 'drop', item, qty: n }); break;
    }
    case 'plan': send({ t: 'plan', plan: { action: el.dataset.action } }); break;
    case 'move-hint': toast('在地图上点击闪烁的相邻格子即可规划前进'); break;
    case 'pref': send({ t: 'plan', plan: { stormPref: el.dataset.pref } }); break;
    case 'lock': {
      const locking = !t.locked;
      if (locking && !t.tents.length && !t.compasses.length && t.plan.action !== 'oldman' && tileAt(t.pos.c, t.pos.r).type !== 'base') {
        if (!(await confirmBox('你们既没有帐篷也没有指南针，一旦遭遇沙尘暴将全军覆没。确定继续吗？'))) return;
      }
      send({ t: 'lock', locked: locking });
      locking ? sound.lock() : sound.unlock();
      break;
    }
    case 'finish':
      if (await confirmBox('确定结束远征吗？结束后本队成绩锁定，不能再行动。')) send({ t: 'finish' });
      break;
    case 'force': if (await confirmBox('立即结算今天？未锁定的队伍将按当前计划执行。')) send({ t: 'force' }); break;
    case 'lobby': send({ t: 'lobby' }); $('#modal-end').classList.remove('show'); break;
    case 'show-end': showEnd(); break;
    case 'wday': {
      const d = Number(el.dataset.day);
      S.overlayDay = S.overlayDay === d ? null : d;
      render();
      break;
    }
    case 'map-pick': if (S.state?.me?.isHost && !el.classList.contains('sel')) send({ t: 'map_select', id: el.dataset.id }); break;
  }
});

$$('.chat-form').forEach(f => f.addEventListener('submit', e => {
  e.preventDefault();
  const inp = f.querySelector('input'), text = inp.value.trim();
  if (!text) return;
  send({ t: 'chat', scope: f.dataset.scope, text }); inp.value = '';
}));

const nameIn = $('#in-name'), codeIn = $('#in-code');
nameIn.value = store.get('dg_name', '');
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) codeIn.value = urlRoom.toUpperCase();
const needName = () => {
  const n = nameIn.value.trim();
  if (!n) { toast('请先输入昵称', 'err'); sound.error(); nameIn.focus(); return null; }
  store.set('dg_name', n); return n;
};
$('#btn-create').onclick = () => { const n = needName(); if (n) send({ t: 'create', name: n }); };
$('#btn-join').onclick = () => {
  const n = needName(); if (!n) return;
  const c = codeIn.value.trim().toUpperCase();
  if (c.length !== 4) { toast('请输入 4 位房间号', 'err'); return; }
  send({ t: 'join', code: c, name: n });
};
codeIn.addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });
$('#btn-new-team').onclick = () => { send({ t: 'team_create', name: $('#in-team').value.trim() }); $('#in-team').value = ''; sound.join(); };
$('#in-team').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-new-team').click(); });
$('#btn-spectate').onclick = () => send({ t: 'team_join', teamId: null });
$('#btn-start').onclick = () => send({ t: 'start' });
$('#btn-editor').onclick = () => {
  editor.open({ name: '我的地图', desc: '', layout: ['~........~', '..........', '..........', 'B........M', '..........', '..........', '~........~'] });
};
$('#btn-edit-current').onclick = () => {
  const m = S.state.room.map;
  editor.open({ name: S.state.room.mapId === 'custom' ? m.name : m.name + '（改）', desc: m.desc, days: m.days || '', layout: m.layout });
};
$('#btn-leave').onclick = async () => { if (await confirmBox('确定离开房间吗？')) send({ t: 'leave' }); };
$('#btn-copy').onclick = () => {
  const url = `${location.origin}/?room=${S.state.room.code}`;
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('邀请链接已复制：' + url, 'good')).catch(() => prompt('复制邀请链接：', url));
};
$$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m && m.id !== 'modal-day' && m.id !== 'modal-confirm') m.classList.remove('show'); }));
$('#modal-day').addEventListener('click', e => { if (e.target.id === 'modal-day') $('#day-ok')?.click(); });

/* ---------------------------- 倒计时 ---------------------------- */
setInterval(() => {
  const st = S.state, el = $('#g-timer');
  if (!st?.game || st.game.phase !== 'planning' || !st.deadline) {
    el.classList.remove('urgent'); $('#timer-text').textContent = st?.game?.phase === 'planning' ? '∞' : '--';
    $('#timer-prog').style.strokeDashoffset = 0; return;
  }
  const left = Math.max(0, (st.deadline - (Date.now() + S.clockOffset)) / 1000);
  const total = st.rules.dayTimer || 1;
  $('#timer-text').textContent = Math.ceil(left);
  $('#timer-prog').style.strokeDashoffset = 106.8 * (1 - left / total);
  const urgent = left <= 10;
  el.classList.toggle('urgent', urgent);
  const sec = Math.ceil(left), t = myTeam();
  if (urgent && sec !== S.lastTick && sec > 0 && t && t.status === 'active' && !t.locked) { sound.tick(sec <= 3); }
  S.lastTick = sec;
}, 250);

/* ---------------------------- 首页动画背景 ---------------------------- */
(function homeBg() {
  const cv = $('#home-bg'), ctx = cv.getContext('2d');
  let W, H;
  const fit = () => { const d = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0); };
  fit(); addEventListener('resize', fit);
  const stars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random() * 0.45, r: Math.random() * 1.3 + 0.3, p: Math.random() * 6 }));
  const caravan = [0, 1, 2, 3, 4];
  function frame(now) {
    if (!$('#screen-home').classList.contains('active')) { requestAnimationFrame(frame); return; }
    const T = now / 1000;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1b0f2e'); sky.addColorStop(0.35, '#7a2f3a'); sky.addColorStop(0.6, '#f08a3c'); sky.addColorStop(0.75, '#ffcf6e');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    for (const s of stars) { ctx.fillStyle = `rgba(255,240,220,${0.3 + 0.4 * Math.sin(T * 1.5 + s.p) ** 2})`; ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 7); ctx.fill(); }
    const sx = W * 0.72, sy = H * 0.62;
    const sg = ctx.createRadialGradient(sx, sy, 10, sx, sy, H * 0.5);
    sg.addColorStop(0, 'rgba(255,240,180,1)'); sg.addColorStop(0.12, 'rgba(255,200,90,.9)'); sg.addColorStop(0.4, 'rgba(255,140,50,.25)'); sg.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);
    const layers = [
      { y: 0.66, a: 30, f: 0.004, sp: 6, c1: '#c96a2e', c2: '#8c3f1c' },
      { y: 0.74, a: 40, f: 0.003, sp: 12, c1: '#a5531f', c2: '#6b2e12' },
      { y: 0.84, a: 46, f: 0.0026, sp: 22, c1: '#7a3a16', c2: '#40180a' },
    ];
    layers.forEach((L, li) => {
      ctx.beginPath(); ctx.moveTo(0, H);
      const yf = x => H * L.y + Math.sin((x + T * L.sp) * L.f + li) * L.a + Math.sin((x + T * L.sp) * L.f * 2.7) * L.a * 0.3;
      for (let x = 0; x <= W; x += 6) ctx.lineTo(x, yf(x));
      ctx.lineTo(W, H); ctx.closePath();
      const g = ctx.createLinearGradient(0, H * L.y - L.a, 0, H); g.addColorStop(0, L.c1); g.addColorStop(1, L.c2);
      ctx.fillStyle = g; ctx.fill();
      if (li === 1) {
        // 驼队剪影
        caravan.forEach(i => {
          const x = ((T * 22 + i * 70) % (W + 500)) - 200;
          const y = yf(x) - 4;
          drawCamel(ctx, x, y - 30, 30, '#2a1208', 1, T * 6 + i, false, true);
        });
      }
    });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

// 剪影骆驼：覆盖颜色
updateSoundButtons();
connect();
