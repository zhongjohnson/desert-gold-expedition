// 沙海金途 · 管理后台
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'dg_admin_token';
  const store = { get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } }, set: v => { try { v ? sessionStorage.setItem(KEY, v) : sessionStorage.removeItem(KEY); } catch { /* */ } } };

  let token = store.get(), data = null, tab = 'online', timer = null;

  const PHASE = { lobby: '大厅中', playing: '进行中', ended: '已结束' };
  const GSTATUS = { playing: '进行中', ended: '已完成', abandoned: '未完成' };
  const TSTATUS = { active: '远征中', finished: '凯旋', dead: '覆没', stranded: '未归营', lobby: '组队中' };

  const pad = n => String(n).padStart(2, '0');
  function fmtTime(ts) {
    if (!ts) return '—';
    const d = new Date(ts), now = new Date();
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return d.toDateString() === now.toDateString() ? `今天 ${hm}` : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }
  function ago(ts) {
    if (!ts) return '—';
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return `${s} 秒前`;
    if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
    if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
    return `${Math.floor(s / 86400)} 天前`;
  }
  function dur(ms) {
    if (ms == null) return '—';
    const m = Math.floor(ms / 60000);
    if (m < 60) return `${m} 分钟`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时 ${m % 60} 分`;
    return `${Math.floor(h / 24)} 天 ${h % 24} 小时`;
  }

  /* ------------------------------ 网络 ------------------------------ */
  async function api(path, opts = {}) {
    const res = await fetch('/api/admin/' + path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== 'login') { logout(true); throw new Error(body.error || '请先登录'); }
    if (!res.ok) throw new Error(body.error || '请求失败');
    return body;
  }

  async function load() {
    try {
      data = await api('overview');
      $('#updated').textContent = '更新于 ' + fmtTime(data.now).replace('今天 ', '') + ':' + pad(new Date(data.now).getSeconds());
      render();
    } catch (e) { $('#updated').textContent = '刷新失败：' + e.message; }
  }

  function showLogin(msg) {
    $('#dash').classList.add('hidden'); $('#login').classList.remove('hidden');
    $('#login-err').textContent = msg || ''; $('#pw').value = ''; $('#pw').focus();
  }
  function showDash() {
    $('#login').classList.add('hidden'); $('#dash').classList.remove('hidden');
    load(); schedule();
  }
  function schedule() {
    clearInterval(timer);
    if ($('#auto').checked) timer = setInterval(() => { if (!document.hidden) load(); }, 5000);
  }
  function logout(expired) {
    if (!expired && token) api('logout', { method: 'POST' }).catch(() => {});
    token = null; store.set(null); clearInterval(timer);
    showLogin(expired ? '登录已过期，请重新登录' : '');
  }

  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    $('#login-err').textContent = '';
    try {
      const r = await api('login', { method: 'POST', body: JSON.stringify({ password: $('#pw').value }) });
      token = r.token; store.set(token); showDash();
    } catch (err) { $('#login-err').textContent = err.message; }
  });
  $('#logout').onclick = () => logout(false);
  $('#refresh').onclick = load;
  $('#auto').onchange = schedule;
  $('#q').oninput = render;
  $('#tabs').onclick = e => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
    render();
  };

  /* ------------------------------ 渲染 ------------------------------ */
  function render() {
    if (!data) return;
    const S = data.summary, srv = data.server;
    $('#ver').textContent = `v${srv.version}${srv.commit ? ' · ' + srv.commit : ''}`;
    const card = (v, l) => `<div class="adm-stat"><div class="v">${v}</div><div class="l">${l}</div></div>`;
    $('#cards').innerHTML = [
      card(S.online, '当前在线连接'), card(S.rooms, '房间'), card(S.playing, '正在进行的对局'),
      card(S.users, '累计用户'), card(S.activeToday, '今日活跃用户'), card(S.games, '累计对局'), card(S.finishedGames, '完整打完的对局'),
    ].join('');
    $('#note').innerHTML = `服务器已运行 ${dur(srv.uptime)}（${fmtTime(srv.startedAt)} 启动）· 统计起始于 ${fmtTime(data.since)} · 累计 WebSocket 连接 ${data.totalConnections} 次 · ${storageLine(data.storage)}`;
    const counts = { online: data.online.length, rooms: data.rooms.length, users: data.users.length, games: data.games.length };
    document.querySelectorAll('#tabs button').forEach(b => {
      const n = counts[b.dataset.tab];
      b.innerHTML = b.textContent.replace(/\d+$/, '').trim() + (n != null ? `<span class="n">${n}</span>` : '');
    });
    $('#tools').classList.toggle('hidden', tab === 'server');
    $('#storage-tools').classList.toggle('hidden', tab !== 'server');
    const q = $('#q').value.trim().toLowerCase();
    const hit = (...xs) => !q || xs.some(x => String(x ?? '').toLowerCase().includes(q));
    $('#panel').innerHTML = ({ online: renderOnline, rooms: renderRooms, users: renderUsers, games: renderGames, server: renderServer })[tab](hit);
  }

  const table = (head, rows, empty) => rows.length
    ? `<table><tr>${head.map(h => `<th${h.startsWith('#') ? ' class="num"' : ''}>${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr>${rows.join('')}</table>`
    : `<div class="empty">${empty}</div>`;

  function renderOnline(hit) {
    const rows = data.online.filter(c => hit(c.name, c.room, c.ip, c.device)).map(c => `<tr>
      <td>${esc(c.name)}</td><td>${c.room ? `<b>${esc(c.room)}</b>` : '<span class="muted">首页</span>'}</td>
      <td class="nowrap">${esc(c.device || '')}</td><td class="nowrap">${esc(c.ip || '')}</td>
      <td class="nowrap">${fmtTime(c.since)}</td><td class="num">${dur(data.now - c.since)}</td></tr>`);
    return table(['昵称', '所在房间', '设备', 'IP', '连接时间', '#在线时长'], rows, '当前没有在线连接');
  }

  function renderRooms(hit) {
    const rows = data.rooms.filter(r => hit(r.code, r.host, r.map, ...r.players.map(p => p.name))).map(r => {
      const teams = r.teams.map(t => `<div class="team-line"><span class="dot" style="background:${esc(t.color)}"></span>${esc(t.name)} <span class="st">${TSTATUS[t.status] || ''}</span> <span class="mem">${t.members.map(esc).join('、')}</span></div>`).join('') || '<span class="muted">还没有队伍</span>';
      const on = r.players.filter(p => p.online).length;
      const spect = r.players.filter(p => !p.team).map(p => esc(p.name) + (p.host ? '（主持）' : ''));
      return `<tr><td><b>${esc(r.code)}</b></td><td><span class="tag ${r.phase}">${PHASE[r.phase]}</span>${r.day ? `<div class="small muted">第 ${r.day}/${r.totalDays} 天</div>` : ''}</td>
        <td>${esc(r.map)}</td><td>${esc(r.host)}</td><td>${teams}${spect.length ? `<div class="mem">观战：${spect.join('、')}</div>` : ''}</td>
        <td class="num">${on}/${r.players.length}</td><td class="nowrap">${fmtTime(r.createdAt)}</td><td class="nowrap">${ago(r.lastActive)}</td></tr>`;
    });
    return table(['房间号', '状态', '地图', '主持人', '队伍与成员', '#在线/人数', '创建时间', '最近活动'], rows, '当前没有房间');
  }

  function renderUsers(hit) {
    const rows = data.users.filter(u => hit(u.name, ...(u.names || []), u.ip, u.device)).map(u => `<tr>
      <td>${esc(u.name || '（未取名）')}${u.names && u.names.length > 1 ? `<div class="mem">曾用名：${u.names.slice(1).map(esc).join('、')}</div>` : ''}</td>
      <td><span class="tag ${u.online ? 'on' : 'off'}">${u.online ? '在线' : '离线'}</span></td>
      <td class="nowrap">${esc(u.device || '')}</td><td class="nowrap">${esc(u.ip || '')}</td>
      <td class="num">${u.visits}</td><td class="num">${u.rooms}</td><td class="num">${u.games}</td><td class="num">${u.wins}</td><td class="num">${u.bestScore || 0}</td>
      <td class="nowrap">${fmtTime(u.firstSeen)}</td><td class="nowrap">${ago(u.lastSeen)}</td></tr>`);
    return table(['昵称', '状态', '设备', '最近 IP', '#访问', '#进房', '#参赛', '#夺冠', '#最高分', '首次访问', '最近访问'], rows, '还没有用户记录');
  }

  function renderGames(hit) {
    const total = data.summary.games;
    const rows = data.games.map((g, i) => ({ g, no: total - i })).filter(({ g }) => hit(g.room, g.map, g.host, ...g.teams.flatMap(t => [t.name, ...t.members]))).map(({ g, no }) => {
      const teams = [...g.teams].sort((a, b) => (b.score || 0) - (a.score || 0)).map(t => `<div class="team-line"><span class="dot" style="background:${esc(t.color)}"></span>${esc(t.name)}
        <span class="st">${TSTATUS[t.status] || t.status}${t.endDay ? ` · 第${t.endDay}天` : ''}</span>
        ${t.status === 'finished' ? `<span class="sc">${t.score}</span>` : g.status === 'playing' ? `<span class="st">💰${t.money} · 金${t.gold}</span>` : ''}
        <div class="mem">${t.members.map(esc).join('、') || '（无成员）'}${t.reason && t.status !== 'finished' ? ` · ${esc(t.reason)}` : ''}</div></div>`).join('');
      const wm = g.options?.weatherMode || (g.options?.regionalWeather ? 'tile' : 'global');
      const opts = [{ type: '同类地形天气相同', tile: '每个位置天气不同' }[wm] || '', g.options?.customWeather ? '自定义天气' : '', g.options?.dayTimer ? `每日 ${g.options.dayTimer} 秒` : '不限时'].filter(Boolean).join(' · ');
      return `<tr><td class="num">#${no}</td><td><b>${esc(g.room)}</b></td>
        <td><span class="tag ${g.status}">${GSTATUS[g.status]}</span><div class="small muted">第 ${g.day}/${g.totalDays} 天</div>${g.note ? `<div class="mem">${esc(g.note)}</div>` : ''}</td>
        <td>${esc(g.map)}<div class="mem">${esc(opts)}</div></td><td>${esc(g.host)}</td><td>${teams}${g.spectators?.length ? `<div class="mem">观战：${g.spectators.map(esc).join('、')}</div>` : ''}</td>
        <td class="nowrap">${fmtTime(g.startedAt)}</td><td class="num">${dur((g.endedAt || data.now) - g.startedAt)}</td></tr>`;
    });
    return table(['#编号', '房间', '状态', '地图', '主持人', '队伍 · 成员 · 成绩', '开始时间', '#用时'], rows, '还没有对局记录');
  }

  function renderServer() {
    const s = data.server;
    const kv = [
      ['版本', `v${s.version}`], ['提交', s.commit || '—'], ['Node.js', s.node], ['启动时间', new Date(s.startedAt).toLocaleString()],
      ['已运行', dur(s.uptime)], ['内存占用', `${s.memoryMB} MB`],
    ].map(([k, v]) => `<div class="k">${k}</div><div>${esc(v)}</div>`).join('');
    const st = data.storage || {};
    const BK = { postgres: 'Postgres 数据库', file: '本地文件', memory: '仅内存' };
    const skv = [
      ['存储方式', `${BK[st.backend] || st.backend} · ${st.label || ''}`],
      ['状态', st.lastError ? `❌ 同步失败（已连续 ${st.failures} 次），数据先保存在内存中，会自动重试` : st.loaded ? '✅ 正常' : '⏳ 正在连接…'],
      ['历史数据载入', st.loaded ? fmtTime(st.lastLoadAt) : '尚未载入（连接成功后会与内存中的数据合并）'],
      ['最近一次写入', st.lastSyncAt ? `${fmtTime(st.lastSyncAt)}（${ago(st.lastSyncAt)}）` : '—'],
      ['待写入变更', String(st.pending)],
      ...(st.dbCounts ? [['数据库中的记录', `用户 ${st.dbCounts.users} · 对局 ${st.dbCounts.games}（${ago(st.dbCounts.at)}核对）`]] : []),
      ...(st.resyncs ? [['自动修复', `${st.resyncs} 次 · ${st.note || ''}`]] : []),
    ].map(([k, v]) => `<div class="k">${k}</div><div>${esc(v)}</div>`).join('');
    const err = st.lastError ? `<div class="k">最近错误</div><div class="err">${esc(st.lastError)}（${fmtTime(st.lastErrorAt)}）</div>` : '';
    const log = (s.changelog || []).map(c => `<h4>v${esc(c.version)} <span class="muted small">${esc(c.date)}</span></h4><ul>${c.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('');
    return `<div class="kv">${kv}<h3>统计数据存储</h3>${skv}${err}</div><div class="changelog"><h3 style="margin:6px 0 0;color:var(--gold)">更新日志</h3>${log}</div>`;
  }

  function storageLine(st) {
    if (!st) return '';
    if (st.lastError) return `<span class="bad">⚠ 统计存储同步失败，数据暂存内存、自动重试中</span>`;
    if (st.backend === 'postgres') return `<span class="ok">● 统计已保存到 Postgres 数据库${st.lastSyncAt ? `（${ago(st.lastSyncAt)}同步）` : ''}</span>`;
    if (st.backend === 'file') return '<span class="warn">统计保存在服务器本地文件，免费实例重启或重新部署后会清空（可设置 DATABASE_URL 使用数据库）</span>';
    return '<span class="warn">统计仅保存在内存中</span>';
  }

  /* ------------------------------ 备份 ------------------------------ */
  $('#btn-export').onclick = async () => {
    try {
      const res = await fetch('/api/admin/export', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '下载失败');
      const blob = await res.blob();
      const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'desert-gold-stats.json';
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { $('#import-msg').textContent = '下载失败：' + e.message; }
  };
  $('#file-import').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const msg = $('#import-msg');
    try {
      const body = JSON.parse(await f.text());
      if (!confirm(`导入「${f.name}」？其中有 ${body.users?.length ?? '?'} 名用户、${body.games?.length ?? '?'} 局对局，会与现有数据合并。`)) return;
      msg.textContent = '导入中…';
      const r = await api('import', { method: 'POST', body: JSON.stringify(body) });
      msg.textContent = `导入完成：新增用户 ${r.users}、新增对局 ${r.games}（现共 ${r.totalUsers} 名用户、${r.totalGames} 局）`;
      load();
    } catch (err) { msg.textContent = '导入失败：' + err.message; }
  };

  if (token) showDash(); else showLogin();
})();
