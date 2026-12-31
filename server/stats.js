'use strict';
/**
 * 运营统计：记录玩家、连接与对局，供管理后台查看。
 *
 * 内存是唯一的「真相」：游戏只读写内存，从不等待存储，存储出任何问题都不影响游戏。
 * 后台把变更异步同步到存储（见 store.js）：
 *   - 设置了 DATABASE_URL → Postgres（Neon / Supabase / Render 等），只写有变更的记录；
 *   - 否则写本地文件 DATA_DIR/stats.json。
 * 容错：
 *   - 启动时数据库连不上：先在内存里照常记录，每 30 秒重试；连上后把数据库中的历史与内存合并再写回。
 *   - 运行中数据库被清空或表被删：自动重建表，并把内存中的全部数据重新写回。
 *   - 写入失败：变更保留在内存中，稍后重试。
 */
const crypto = require('crypto');
const path = require('path');
const { createStore } = require('./store');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const MAX_USERS = 3000, MAX_GAMES = 500;
const LIMITS = { users: MAX_USERS, games: MAX_GAMES };
const SYNC_MS = Number(process.env.STATS_SYNC_MS) || 3000;       // 变更后多久写入
const RETRY_MS = Number(process.env.STATS_RETRY_MS) || 30000;    // 失败后最长重试间隔
const CHECK_MS = Number(process.env.STATS_CHECK_MS) || 600000;   // 多久核对一次数据库是否被清空（只在有写入时顺带进行）

const state = { since: Date.now(), totalConnections: 0, users: new Map(), games: [], imports: [] };
const online = new Set();   // 当前 WebSocket 连接

/* ================================ 同步引擎 ================================ */
let store = null, initError = null;
try { store = createStore({ dir: DATA_DIR }); } catch (e) { initError = e.message; console.warn('统计存储不可用，仅保存在内存中：', e.message); }

const sync = {
  backend: store ? store.kind : 'memory', label: store ? store.label : '仅内存',
  loaded: false, lastLoadAt: null, lastSyncAt: null, lastError: initError, lastErrorAt: initError ? Date.now() : null,
  failures: 0, dbCounts: null, lastCheckAt: 0, resyncs: 0, note: null,
};
const dirty = { meta: false, users: new Set(), games: new Set(), all: false };
const hasDirty = () => dirty.all || dirty.meta || dirty.users.size > 0 || dirty.games.size > 0;
let timer = null, running = false;

function schedule(ms = SYNC_MS) {
  if (!store || timer) return;
  timer = setTimeout(() => { timer = null; run(); }, ms);
  if (timer.unref) timer.unref();
}
const markUser = u => { if (u) { dirty.users.add(u.pid); schedule(); } };
const markGame = g => { if (g) { dirty.games.add(g.id); schedule(); } };
const markMeta = () => { dirty.meta = true; schedule(); };
function markAll(reason) { dirty.all = true; if (reason) { sync.resyncs++; sync.note = reason; } schedule(0); }

function ok() { sync.failures = 0; sync.lastError = null; }
function fail(e) {
  sync.failures++; sync.lastError = e.message || String(e); sync.lastErrorAt = Date.now();
  if (sync.failures === 1 || sync.failures % 20 === 0) console.warn(`统计数据同步失败（第 ${sync.failures} 次）：`, sync.lastError);
}

async function run() {
  if (running) { schedule(); return; }
  running = true;
  try {
    if (!sync.loaded) await loadFromStore();
    if (sync.loaded) await writeDirty();
  } finally {
    running = false;
    if (!sync.loaded) schedule(RETRY_MS);
    else if (hasDirty()) schedule(sync.failures ? Math.min(RETRY_MS, SYNC_MS * 2 ** sync.failures) : SYNC_MS);
  }
}

const metaObj = () => ({ since: state.since, totalConnections: state.totalConnections, imports: state.imports });
const gameById = id => state.games.find(g => g.id === id);

async function writeDirty() {
  if (!hasDirty()) return;
  const all = dirty.all || store.full;
  const users = all ? [...state.users.values()] : [...dirty.users].map(p => state.users.get(p)).filter(Boolean);
  const games = all ? state.games.slice() : [...dirty.games].map(gameById).filter(Boolean);
  const meta = all || dirty.meta ? metaObj() : null;
  const saved = { meta: dirty.meta, users: new Set(dirty.users), games: new Set(dirty.games), all: dirty.all };
  dirty.meta = false; dirty.users.clear(); dirty.games.clear(); dirty.all = false;
  try {
    await store.write({ meta, users, games });
    ok(); sync.lastSyncAt = Date.now();
  } catch (e) {
    // 写入失败：把变更放回去，稍后重试；表被删掉则整体重写
    dirty.meta = dirty.meta || saved.meta; dirty.all = dirty.all || saved.all;
    for (const p of saved.users) dirty.users.add(p);
    for (const id of saved.games) dirty.games.add(id);
    fail(e);
    if (e.schemaGone) markAll('数据库中的表不见了，已重建并从内存写回全部数据');
    return;
  }
  if (Date.now() - sync.lastCheckAt > CHECK_MS) await checkStore();
}

/** 核对数据库：记录数比内存少（被清空或删除过）→ 从内存整体写回；同时清理超出上限的旧记录 */
async function checkStore() {
  sync.lastCheckAt = Date.now();
  try {
    const c = await store.check(LIMITS);
    if (!c) return;
    sync.dbCounts = { ...c, at: Date.now() };
    if (c.users < Math.min(state.users.size, MAX_USERS) || c.games < Math.min(state.games.length, MAX_GAMES)) {
      markAll(`数据库记录少于内存（用户 ${c.users}/${state.users.size}，对局 ${c.games}/${state.games.length}），已从内存写回`);
    }
  } catch (e) {
    fail(e);
    if (e.schemaGone) markAll('数据库中的表不见了，已重建并从内存写回全部数据');
  }
}

async function loadFromStore() {
  try {
    const d = await store.load(LIMITS);
    const hadMemory = state.users.size > 0 || state.games.length > 0 || state.totalConnections > 0;
    const interrupted = merge(d, { sum: true });
    sync.loaded = true; sync.lastLoadAt = Date.now(); ok();
    // 启动前已经在内存里记录了数据（数据库当时连不上），合并后整体写回
    if (hadMemory) markAll('数据库恢复连接，已把期间记录的数据与历史合并写回');
    for (const g of interrupted) markGame(g);
    sync.lastCheckAt = 0;
  } catch (e) { fail(e); }
}

/* ================================ 合并（加载 / 导入） ================================ */
function mergeUser(a, b) {
  // a、b 是同一玩家在两段时间内的记录：计数相加，时间取范围，资料取较新的一份
  const newer = (b.lastSeen || 0) >= (a.lastSeen || 0) ? b : a;
  return {
    ...a, ...newer,
    firstSeen: Math.min(a.firstSeen || Infinity, b.firstSeen || Infinity),
    lastSeen: Math.max(a.lastSeen || 0, b.lastSeen || 0),
    visits: (a.visits || 0) + (b.visits || 0), rooms: (a.rooms || 0) + (b.rooms || 0),
    games: (a.games || 0) + (b.games || 0), wins: (a.wins || 0) + (b.wins || 0),
    bestScore: Math.max(a.bestScore || 0, b.bestScore || 0),
    names: [...new Set([...(newer.names || []), ...((newer === a ? b : a).names || [])])].slice(0, 5),
  };
}

/** 把外部数据（数据库或备份）合并进内存；返回被标记为「中断」的对局 */
function merge(d, { sum }) {
  const meta = d.meta || {};
  if (meta.since) state.since = Math.min(state.since, Number(meta.since) || state.since);
  if (sum && meta.totalConnections) state.totalConnections += Number(meta.totalConnections) || 0;
  if (Array.isArray(meta.imports)) state.imports = [...new Set([...state.imports, ...meta.imports])].slice(-50);
  for (const u of d.users || []) {
    if (!u || typeof u.pid !== 'string') continue;
    const cur = state.users.get(u.pid);
    state.users.set(u.pid, cur ? mergeUser(u, cur) : u);
  }
  trimUsers();
  const interrupted = [];
  const known = new Set(state.games.map(g => g.id));
  for (const g of d.games || []) {
    if (!g || g.id == null || known.has(g.id)) continue;
    // 服务器重启时仍在进行的对局（不在内存里的 playing 记录）标记为未完成
    const rec = g.status === 'playing' ? { ...g, status: 'abandoned', note: '服务器重启时仍在进行', endedAt: g.endedAt || null } : g;
    if (rec !== g) interrupted.push(rec);
    state.games.push(rec); known.add(g.id);
  }
  state.games.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  if (state.games.length > MAX_GAMES) state.games.length = MAX_GAMES;
  return interrupted.filter(g => state.games.includes(g));
}

function trimUsers() {
  if (state.users.size <= MAX_USERS) return;
  const keep = [...state.users.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, MAX_USERS);
  state.users = new Map(keep.map(u => [u.pid, u]));
}

/* ================================ 备份导出 / 导入 ================================ */
function exportData() {
  return {
    kind: 'desert-gold-stats', format: 1, exportId: crypto.randomBytes(8).toString('hex'), exportedAt: Date.now(),
    meta: metaObj(), users: [...state.users.values()], games: state.games,
  };
}
function importData(d) {
  if (!d || d.kind !== 'desert-gold-stats' || !Array.isArray(d.users) || !Array.isArray(d.games)) return { error: '不是有效的统计备份文件' };
  if (d.exportId && state.imports.includes(d.exportId)) return { error: '这份备份已经导入过了，重复导入会让计数翻倍' };
  const before = { users: state.users.size, games: state.games.length };
  merge({ meta: { since: d.meta?.since, totalConnections: d.meta?.totalConnections }, users: d.users, games: d.games }, { sum: true });
  if (d.exportId) state.imports = [...state.imports, d.exportId].slice(-50);
  markAll('已导入备份');
  return { users: state.users.size - before.users, games: state.games.length - before.games, totalUsers: state.users.size, totalGames: state.games.length };
}

/** 尽量把未写入的变更写完（关机前调用），最多等 timeoutMs */
async function flush(timeoutMs = 5000) {
  if (!store) return;
  const deadline = Date.now() + timeoutMs;
  if (timer) { clearTimeout(timer); timer = null; }
  while (Date.now() < deadline) {
    if (!running) {
      if (!sync.loaded || !hasDirty()) break;
      const before = sync.failures;
      await run();
      if (sync.failures > before) break;
    } else await new Promise(r => setTimeout(r, 50));
  }
  if (timer) { clearTimeout(timer); timer = null; }
}

function storageStatus() {
  return {
    backend: sync.backend, label: sync.label, loaded: sync.loaded, lastLoadAt: sync.lastLoadAt, lastSyncAt: sync.lastSyncAt,
    lastError: sync.lastError, lastErrorAt: sync.lastErrorAt, failures: sync.failures, dbCounts: sync.dbCounts,
    resyncs: sync.resyncs, note: sync.note,
    pending: dirty.all ? '全部' : dirty.users.size + dirty.games.size + (dirty.meta ? 1 : 0),
  };
}

/* ------------------------------ 连接与玩家 ------------------------------ */
function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return (xf || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
function device(ua) {
  ua = String(ua || '');
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '未知';
  const br = /MicroMessenger/.test(ua) ? '微信' : /DingTalk/.test(ua) ? '钉钉' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '其他';
  const mobile = /Mobile|Android|iPhone/.test(ua);
  return `${mobile ? '📱' : '💻'} ${os} · ${br}`;
}

function connected(conn, req) {
  conn.meta = { ip: clientIp(req), device: device(req.headers['user-agent']), at: Date.now() };
  online.add(conn);
  state.totalConnections++;
  markMeta();
  conn.on('close', () => online.delete(conn));
}

function touchUser(pid, name, conn) {
  if (!pid) return null;
  const now = Date.now();
  let u = state.users.get(pid);
  if (!u) {
    u = { pid, name: '', names: [], firstSeen: now, lastSeen: now, visits: 0, rooms: 0, games: 0, wins: 0, bestScore: 0 };
    state.users.set(pid, u);
    trimUsers();
  }
  u.lastSeen = now;
  if (name && name !== u.name) { u.name = name; u.names = [name, ...u.names.filter(n => n !== name)].slice(0, 5); }
  if (conn && conn.meta) { u.ip = conn.meta.ip; u.device = conn.meta.device; }
  markUser(u);
  return u;
}
function visit(pid, conn) { const u = touchUser(pid, null, conn); if (u) u.visits++; }
function joinedRoom(pid, name, conn) { const u = touchUser(pid, name, conn); if (u) u.rooms++; }

/* ------------------------------ 对局 ------------------------------ */
function teamSummary(room) {
  const g = room.game;
  return [...g.teams.values()].map(t => ({
    id: t.id, name: t.name, color: t.color,
    members: [...room.players.values()].filter(p => p.teamId === t.id).map(p => p.name),
    status: t.status, endDay: t.endDay, reason: t.reason,
    score: t.score, wealth: t.wealth ?? null, money: t.money, gold: t.inv.gold, relic: t.inv.relic, pos: t.pos,
  }));
}

// 对局编号用毫秒时间戳（保证递增、跨重启不重复，便于与数据库合并）
let lastGameId = 0;
function nextGameId() { const t = Date.now(); lastGameId = t > lastGameId ? t : lastGameId + 1; return lastGameId; }

function gameStarted(room) {
  const g = room.game;
  const rec = {
    id: nextGameId(), room: room.code, map: g.map.name, mapId: g.map.id,
    host: room.players.get(room.hostPid)?.name || '',
    startedAt: Date.now(), endedAt: null, status: 'playing',
    day: g.day, totalDays: room.rules.totalDays,
    options: { weatherMode: room.rules.weatherMode, regionalWeather: !!room.rules.regionalWeather, dayTimer: room.rules.dayTimer, customWeather: !!room.rules.customWeather },
    players: room.players.size,
    spectators: [...room.players.values()].filter(p => !p.teamId).map(p => p.name),
    teams: teamSummary(room),
  };
  state.games.unshift(rec);
  if (state.games.length > MAX_GAMES) state.games.length = MAX_GAMES;
  room.statsId = rec.id;
  for (const p of room.players.values()) if (p.teamId) { const u = touchUser(p.pid, p.name); if (u) u.games++; }
  markGame(rec);
}

function findGame(room) { return room.statsId ? state.games.find(g => g.id === room.statsId) : null; }

function gameProgress(room) {
  const rec = findGame(room); if (!rec || rec.status !== 'playing' || !room.game) return;
  rec.day = Math.min(room.game.day, rec.totalDays);
  rec.teams = teamSummary(room);
  if (room.game.phase === 'ended') {
    rec.status = 'ended'; rec.endedAt = Date.now();
    const best = Math.max(0, ...rec.teams.map(t => t.score || 0));
    for (const p of room.players.values()) {
      if (!p.teamId) continue;
      const t = rec.teams.find(x => x.id === p.teamId), u = state.users.get(p.pid);
      if (!t || !u) continue;
      if (t.score > 0 && t.score === best) u.wins++;
      u.bestScore = Math.max(u.bestScore || 0, t.score || 0);
      markUser(u);
    }
  }
  markGame(rec);
}

function gameAbandoned(room, note) {
  const rec = findGame(room); if (!rec || rec.status !== 'playing') return;
  if (room.game) rec.teams = teamSummary(room);
  rec.status = 'abandoned'; rec.endedAt = Date.now(); rec.note = note;
  markGame(rec);
}

/* ------------------------------ 后台视图 ------------------------------ */
function snapshot(rooms) {
  const now = Date.now();
  const onlineByPid = new Map();
  for (const c of online) if (c.pid) onlineByPid.set(c.pid, c);
  const liveRooms = [...rooms.values()].map(r => ({
    code: r.code, phase: r.phase, createdAt: r.createdAt, lastActive: r.lastActive,
    map: r.currentMap().name, day: r.game ? Math.min(r.game.day, r.rules.totalDays) : null, totalDays: r.game ? r.rules.totalDays : null,
    host: r.players.get(r.hostPid)?.name || '',
    teams: (r.game ? [...r.game.teams.values()] : r.teams).map(t => ({ name: t.name, color: t.color, status: t.status || 'lobby', members: [...r.players.values()].filter(p => p.teamId === t.id).map(p => p.name) })),
    players: [...r.players.values()].map(p => ({ name: p.name, online: !!p.conn, team: (r.teams.find(t => t.id === p.teamId) || {}).name || null, host: p.pid === r.hostPid })),
  })).sort((a, b) => b.lastActive - a.lastActive);
  const onlineList = [...online].map(c => {
    const u = c.pid ? state.users.get(c.pid) : null;
    return { name: u?.name || '（未取名）', room: c.roomCode || null, ip: c.meta?.ip, device: c.meta?.device, since: c.meta?.at };
  }).sort((a, b) => a.since - b.since);
  const users = [...state.users.values()].sort((a, b) => b.lastSeen - a.lastSeen).map(u => ({ ...u, online: onlineByPid.has(u.pid) }));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return {
    now, since: state.since, totalConnections: state.totalConnections,
    summary: {
      online: online.size, rooms: liveRooms.length, playing: liveRooms.filter(r => r.phase === 'playing').length,
      users: users.length, activeToday: users.filter(u => u.lastSeen >= today.getTime()).length,
      games: state.games.length, finishedGames: state.games.filter(g => g.status === 'ended').length,
    },
    online: onlineList, rooms: liveRooms, users, games: state.games.slice(0, 200),
    storage: storageStatus(),
  };
}

run();
module.exports = {
  connected, visit, joinedRoom, touchUser, gameStarted, gameProgress, gameAbandoned, snapshot,
  flush, exportData, importData, storageStatus, DATA_DIR,
};
