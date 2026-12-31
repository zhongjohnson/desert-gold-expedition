'use strict';
/**
 * 运营统计：记录玩家、连接与对局，供管理后台查看。
 * 数据保存在内存中，并尽量写入 DATA_DIR/stats.json（默认 ./data）。
 * 注意：Render 等免费实例的磁盘在重启后会被清空。
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'stats.json');
const MAX_USERS = 3000, MAX_GAMES = 500;

const state = { since: Date.now(), totalConnections: 0, users: new Map(), games: [] };
const online = new Set();   // 当前 WebSocket 连接
let gameSeq = 1, saveTimer = null;

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state.since = d.since || state.since;
    state.totalConnections = d.totalConnections || 0;
    for (const u of d.users || []) state.users.set(u.pid, u);
    state.games = (d.games || []).map(g => g.status === 'playing' ? { ...g, status: 'abandoned', note: '服务器重启时仍在进行' } : g);
    gameSeq = state.games.reduce((m, g) => Math.max(m, g.id || 0), 0) + 1;
  } catch { /* 没有历史数据 */ }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const data = { since: state.since, totalConnections: state.totalConnections, users: [...state.users.values()], games: state.games };
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(data));
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) { console.warn('统计数据保存失败：', e.message); }
  }, 2000);
  if (saveTimer.unref) saveTimer.unref();
}
function flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify({ since: state.since, totalConnections: state.totalConnections, users: [...state.users.values()], games: state.games })); } catch { /* */ } }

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
  conn.on('close', () => online.delete(conn));
}

function touchUser(pid, name, conn) {
  if (!pid) return null;
  const now = Date.now();
  let u = state.users.get(pid);
  if (!u) {
    u = { pid, name: '', names: [], firstSeen: now, lastSeen: now, visits: 0, rooms: 0, games: 0, wins: 0, bestScore: 0 };
    state.users.set(pid, u);
    if (state.users.size > MAX_USERS) {
      const oldest = [...state.users.values()].sort((a, b) => a.lastSeen - b.lastSeen)[0];
      state.users.delete(oldest.pid);
    }
  }
  u.lastSeen = now;
  if (name && name !== u.name) { u.name = name; u.names = [name, ...u.names.filter(n => n !== name)].slice(0, 5); }
  if (conn && conn.meta) { u.ip = conn.meta.ip; u.device = conn.meta.device; }
  save();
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

function gameStarted(room) {
  const g = room.game;
  const rec = {
    id: gameSeq++, room: room.code, map: g.map.name, mapId: g.map.id,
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
  save();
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
    }
  }
  save();
}

function gameAbandoned(room, note) {
  const rec = findGame(room); if (!rec || rec.status !== 'playing') return;
  if (room.game) rec.teams = teamSummary(room);
  rec.status = 'abandoned'; rec.endedAt = Date.now(); rec.note = note;
  save();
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
  };
}

load();
module.exports = { connected, visit, joinedRoom, touchUser, gameStarted, gameProgress, gameAbandoned, snapshot, flush, DATA_DIR };
