'use strict';
const { Game } = require('./game');
const { buildRules, flattenSettings, SETTING_FIELDS, BOOL_FIELDS, SELECT_FIELDS } = require('./rules');
const { getBuiltin, listBuiltin, validateMap, DEFAULT_MAP_ID } = require('./map');
const stats = require('./stats');
const { VERSION } = require('./version');
const PUBLIC_VERSION = { version: VERSION.version, commit: VERSION.commit, changelog: VERSION.changelog };

const TEAM_COLORS = ['#e8524a', '#3d8fe0', '#43b05c', '#f0a92b', '#9b5de5', '#1fb5a8', '#ec6fb0', '#8d6e63'];
const MAX_TEAMS = 8;
const rooms = new Map();

function randCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  do { s = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(s));
  return s;
}
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

class Room {
  constructor(hostPid) {
    this.code = randCode();
    this.hostPid = hostPid;
    this.players = new Map();     // pid -> { pid, name, teamId, conn }
    this.teams = [];              // 大厅中的队伍 { id, name, color }
    this.settings = flattenSettings(buildRules());
    this.mapId = DEFAULT_MAP_ID;   // 内置地图 id，或 'custom'
    this.customMap = null;          // 主持人上传的自定义地图（GameMap）
    this.game = null;
    this.chat = [];               // { id, scope, teamId, from, name, text, ts }
    this.deadline = 0;
    this.timer = null;
    this.resolving = false;
    this.lastActive = Date.now();
    this.createdAt = Date.now();
    this.teamSeq = 1;
    this.msgSeq = 1;
    rooms.set(this.code, this);
  }

  get phase() { return !this.game ? 'lobby' : this.game.phase === 'ended' ? 'ended' : 'playing'; }

  /* ----------------------------- 成员 ----------------------------- */
  addPlayer(pid, name, conn) {
    let p = this.players.get(pid);
    if (!p) { p = { pid, name, teamId: null, conn: null }; this.players.set(pid, p); }
    if (name) p.name = name;
    if (p.conn && p.conn !== conn) { try { p.conn.send({ t: 'kicked', msg: '你已在其他窗口登录' }); } catch { /* */ } p.conn.roomCode = null; }
    p.conn = conn;
    conn.roomCode = this.code;
    this.lastActive = Date.now();
    return p;
  }

  removePlayer(pid) {
    const p = this.players.get(pid);
    if (!p) return;
    if (this.phase === 'lobby') {
      this.players.delete(pid);
      this._pruneTeams();
    } else {
      p.conn = null;      // 游戏中保留席位，便于断线重连
    }
    if (this.hostPid === pid) {
      const next = [...this.players.values()].find(x => x.conn);
      if (next) this.hostPid = next.pid;
    }
  }

  _pruneTeams() {
    if (this.phase !== 'lobby') return;
    this.teams = this.teams.filter(t => [...this.players.values()].some(p => p.teamId === t.id));
  }

  createTeam(pid, name) {
    if (this.phase !== 'lobby') return '游戏已开始，无法新建队伍';
    if (this.teams.length >= MAX_TEAMS) return `最多 ${MAX_TEAMS} 支队伍`;
    name = clean(name, 12) || `第${this.teamSeq}队`;
    if (this.teams.some(t => t.name === name)) return '队名已存在';
    const used = new Set(this.teams.map(t => t.color));
    const color = TEAM_COLORS.find(c => !used.has(c)) || TEAM_COLORS[0];
    const team = { id: 't' + this.teamSeq++, name, color };
    this.teams.push(team);
    this.players.get(pid).teamId = team.id;
    this._pruneTeams();
    return null;
  }

  joinTeam(pid, teamId) {
    const p = this.players.get(pid);
    if (teamId == null) {
      if (this.phase !== 'lobby') return '游戏进行中不能离开队伍';
      p.teamId = null; this._pruneTeams(); return null;
    }
    if (!this.teams.some(t => t.id === teamId)) return '队伍不存在';
    if (this.phase !== 'lobby' && p.teamId && p.teamId !== teamId) return '游戏进行中不能更换队伍';
    p.teamId = teamId;
    this._pruneTeams();
    return null;
  }

  updateSettings(pid, s) {
    if (pid !== this.hostPid) return '只有主持人可以修改规则';
    if (this.phase !== 'lobby') return '游戏开始后无法修改规则';
    const rules = buildRules({ ...this.settings, ...s });
    this.settings = flattenSettings(rules);
    return null;
  }

  currentMap() {
    if (this.game) return this.game.map;
    if (this.mapId === 'custom' && this.customMap) return this.customMap;
    return getBuiltin(this.mapId);
  }

  _applyMapDays(map) {
    if (map.days) this.settings = flattenSettings(buildRules({ ...this.settings, totalDays: map.days }));
  }

  selectMap(pid, id) {
    if (pid !== this.hostPid) return '只有主持人可以选择地图';
    if (this.phase !== 'lobby') return '游戏开始后无法更换地图';
    if (id === 'custom') {
      if (!this.customMap) return '还没有上传自定义地图';
      this.mapId = 'custom';
    } else {
      if (!listBuiltin().some(m => m.id === id)) return '地图不存在';
      this.mapId = id;
    }
    const map = this.currentMap();
    this._applyMapDays(map);
    this.systemChat(`主持人选择了地图「${map.name}」`);
    return null;
  }

  uploadMap(pid, def) {
    if (pid !== this.hostPid) return '只有主持人可以上传地图';
    if (this.phase !== 'lobby') return '游戏开始后无法更换地图';
    const res = validateMap({ ...(def || {}), id: 'custom' });
    if (res.error) return res.error;
    this.customMap = res.map;
    this.mapId = 'custom';
    this._applyMapDays(res.map);
    this.systemChat(`主持人启用了自定义地图「${res.map.name}」`);
    return null;
  }

  start(pid) {
    if (pid !== this.hostPid) return '只有主持人可以开始游戏';
    if (this.phase !== 'lobby') return '游戏已经开始';
    const teams = this.teams.filter(t => [...this.players.values()].some(p => p.teamId === t.id));
    if (!teams.length) return '至少需要一支有成员的队伍';
    this.rules = buildRules(this.settings);
    this.game = new Game(this.rules, teams, Math.random, this.currentMap());
    this.systemChat(`远征开始！${teams.length} 支队伍从大本营出发，期限 ${this.rules.totalDays} 天。`);
    stats.gameStarted(this);
    this.broadcast({ t: 'started' });
    this._armTimer();
    return null;
  }

  backToLobby(pid) {
    if (pid !== this.hostPid) return '只有主持人可以操作';
    this._clearTimer();
    if (this.phase === 'playing') stats.gameAbandoned(this, '主持人中途返回大厅');
    this.game = null;
    for (const p of [...this.players.values()]) if (!p.conn) this.players.delete(p.pid);
    this._pruneTeams();
    return null;
  }

  /* ----------------------------- 计时 ----------------------------- */
  _clearTimer() { if (this.timer) clearTimeout(this.timer); this.timer = null; this.deadline = 0; }
  _armTimer() {
    this._clearTimer();
    if (!this.game || this.game.phase !== 'planning') return;
    const sec = this.rules.dayTimer;
    if (sec > 0) {
      this.deadline = Date.now() + sec * 1000;
      this.timer = setTimeout(() => this.resolve(), sec * 1000);
    }
  }

  checkAllLocked() {
    if (this.game && this.game.phase === 'planning' && this.game.allLocked() && !this.resolving) {
      this.resolving = true;
      this._clearTimer();
      setTimeout(() => { this.resolving = false; this.resolve(); }, 900);
    }
  }

  resolve() {
    if (!this.game || this.game.phase !== 'planning') return;
    this._clearTimer();
    const res = this.game.resolveDay();
    if (!res) return;
    stats.gameProgress(this);
    // 每位玩家只收到自己队伍的结算明细
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      const omni = p.pid === this.hostPid && !p.teamId;
      const mine = p.teamId ? res.results[p.teamId] || null : null;
      const others = {};
      for (const [id, r] of Object.entries(res.results)) {
        if (id === p.teamId) continue;
        others[id] = omni || this.game.phase === 'ended'
          ? r
          : { dead: !!r.dead, to: this.rules.showOtherTeams ? r.to : null, from: this.rules.showOtherTeams ? r.from : null };
      }
      p.conn.send({ t: 'day', day: res.day, weather: res.weather, tombWeather: res.tombWeather, regional: res.regional, mode: res.mode, types: res.types, mine, others, ended: this.game.phase === 'ended' });
    }
    if (this.game.phase === 'ended') this.systemChat('远征结束！查看最终排名。');
    this._armTimer();
    this.broadcastState();
  }

  /* ----------------------------- 聊天 ----------------------------- */
  systemChat(text) { this.pushChat({ scope: 'room', from: null, name: '系统', text }); }
  pushChat(m) {
    m.id = this.msgSeq++; m.ts = Date.now();
    this.chat.push(m); if (this.chat.length > 200) this.chat.shift();
    for (const p of this.players.values()) if (p.conn && this._canSee(p, m)) p.conn.send({ t: 'chat', msg: m });
  }
  _canSee(p, m) { return m.scope === 'room' || (m.scope === 'team' && p.teamId && p.teamId === m.teamId); }

  /* ----------------------------- 广播 ----------------------------- */
  broadcast(msg) { for (const p of this.players.values()) if (p.conn) p.conn.send(msg); }

  stateFor(p) {
    const isHost = p.pid === this.hostPid;
    const room = {
      code: this.code, hostPid: this.hostPid, phase: this.phase,
      players: [...this.players.values()].map(x => ({ pid: x.pid, name: x.name, teamId: x.teamId, online: !!x.conn })),
      teams: this.teams.map(t => ({ ...t })),
      settings: this.settings,
      mapId: this.game ? this.game.map.id : this.mapId, map: this.currentMap().publicMap(),
    };
    const game = this.game ? this.game.viewFor(p.teamId, isHost && !p.teamId) : null;
    return {
      t: 'state', me: { pid: p.pid, name: p.name, teamId: p.teamId, isHost },
      room, game, deadline: this.deadline, now: Date.now(),
      rules: this.game ? this.rules : buildRules(this.settings),
    };
  }

  broadcastState() {
    this.lastActive = Date.now();
    for (const p of this.players.values()) if (p.conn) p.conn.send(this.stateFor(p));
  }
}

/* =============================== 消息处理 =============================== */
function handle(conn, raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  if (!m || typeof m.t !== 'string') return;
  const reply = (err) => { if (err) conn.send({ t: 'error', msg: err }); };

  if (m.t === 'hello') {
    conn.pid = clean(m.pid, 40) || ('p' + Math.random().toString(36).slice(2, 12));
    stats.visit(conn.pid, conn);
    conn.send({ t: 'hello', pid: conn.pid, version: PUBLIC_VERSION, maps: listBuiltin(), fields: { numbers: SETTING_FIELDS, bools: BOOL_FIELDS, selects: SELECT_FIELDS }, rules: buildRules() });
    // 尝试自动回到之前的房间
    const code = clean(m.room, 8).toUpperCase();
    const room = rooms.get(code);
    if (room && room.players.has(conn.pid)) { room.addPlayer(conn.pid, null, conn); room.broadcastState(); sendChatHistory(room, conn); }
    else if (code) conn.send({ t: 'left', msg: '原房间已不存在（服务器可能已重启）' });
    return;
  }
  if (!conn.pid) return;

  if (m.t === 'create') {
    const name = clean(m.name, 12); if (!name) return reply('请输入昵称');
    leave(conn);
    const room = new Room(conn.pid);
    room.addPlayer(conn.pid, name, conn);
    stats.joinedRoom(conn.pid, name, conn);
    room.systemChat(`${name} 创建了房间`);
    room.broadcastState();
    return;
  }
  if (m.t === 'join') {
    const name = clean(m.name, 12); if (!name) return reply('请输入昵称');
    const room = rooms.get(clean(m.code, 8).toUpperCase());
    if (!room) return reply('房间不存在，请检查房间号');
    if (room.players.size >= 40 && !room.players.has(conn.pid)) return reply('房间人数已满');
    if (conn.roomCode !== room.code) leave(conn);
    const isNew = !room.players.has(conn.pid);
    room.addPlayer(conn.pid, name, conn);
    if (isNew) stats.joinedRoom(conn.pid, name, conn); else stats.touchUser(conn.pid, name, conn);
    if (isNew) room.systemChat(`${name} 加入了房间`);
    room.broadcastState();
    sendChatHistory(room, conn);
    return;
  }

  const room = rooms.get(conn.roomCode);
  if (!room) return reply('你不在任何房间中');
  const p = room.players.get(conn.pid);
  if (!p || p.conn !== conn) return;
  room.lastActive = Date.now();
  const g = room.game;
  let err = null;

  switch (m.t) {
    case 'leave': leave(conn); conn.send({ t: 'left' }); return;
    case 'team_create': err = room.createTeam(p.pid, m.name); break;
    case 'team_join': err = room.joinTeam(p.pid, m.teamId ?? null); break;
    case 'settings': err = room.updateSettings(p.pid, m.settings || {}); break;
    case 'map_select': err = room.selectMap(p.pid, String(m.id || '')); break;
    case 'map_upload': err = room.uploadMap(p.pid, m.map); break;
    case 'start': err = room.start(p.pid); break;
    case 'lobby': err = room.backToLobby(p.pid); break;
    case 'force': if (p.pid !== room.hostPid) err = '只有主持人可以操作'; else { room.resolve(); return; } break;
    case 'chat': {
      const text = clean(m.text, 300); if (!text) return;
      const scope = m.scope === 'team' && p.teamId ? 'team' : 'room';
      room.pushChat({ scope, teamId: scope === 'team' ? p.teamId : null, from: p.pid, name: p.name, text });
      return;
    }
    default:
      if (!g) return reply('游戏尚未开始');
      if (!p.teamId) return reply('观战者无法操作');
      switch (m.t) {
        case 'buy': err = g.buy(p.teamId, m.item, m.qty); break;
        case 'sell': err = g.sell(p.teamId, m.item, m.qty); break;
        case 'drop': err = g.drop(p.teamId, m.item, m.qty); break;
        case 'water': err = g.takeWater(p.teamId, m.qty); break;
        case 'plan': err = g.setPlan(p.teamId, m.plan || {}); break;
        case 'lock':
          err = g.setLocked(p.teamId, m.locked);
          if (!err) {
            const tm = g.team(p.teamId);
            room.pushChat({ scope: 'team', teamId: p.teamId, from: null, name: '系统', text: `${p.name} ${m.locked ? '锁定' : '取消锁定'}了今日计划` });
            if (m.locked) setImmediate(() => room.checkAllLocked());
            void tm;
          }
          break;
        case 'finish':
          err = g.finish(p.teamId);
          if (!err) {
            stats.gameProgress(room);
            if (g.phase === 'ended') { room._clearTimer(); room.systemChat('所有队伍均已结束远征！'); }
            else setImmediate(() => room.checkAllLocked());
          }
          break;
        default: return;
      }
  }
  if (err) return reply(err);
  if (m.t !== 'chat') { conn.send({ t: 'ok', of: m.t, item: m.item, qty: m.qty }); room.broadcastState(); }
}

function sendChatHistory(room, conn) {
  const p = room.players.get(conn.pid);
  conn.send({ t: 'chat_history', msgs: room.chat.filter(m => room._canSee(p, m)) });
}

function leave(conn) {
  const room = rooms.get(conn.roomCode);
  conn.roomCode = null;
  if (!room) return;
  const p = room.players.get(conn.pid);
  if (p && p.conn === conn) {
    room.removePlayer(conn.pid);
    if (room.phase === 'lobby') room.systemChat(`${p.name} 离开了房间`);
    room.broadcastState();
  }
}

function disconnected(conn) {
  const room = rooms.get(conn.roomCode);
  if (!room) return;
  const p = room.players.get(conn.pid);
  if (p && p.conn === conn) {
    // 大厅中给 20 秒重连时间，游戏中保留席位
    p.conn = null;
    room.broadcastState();
    if (room.phase === 'lobby') {
      setTimeout(() => {
        if (!p.conn && room.players.get(p.pid) === p && room.phase === 'lobby') {
          room.players.delete(p.pid); room._pruneTeams();
          if (room.hostPid === p.pid) { const nx = [...room.players.values()].find(x => x.conn); if (nx) room.hostPid = nx.pid; }
          room.broadcastState();
        }
      }, 20000);
    }
  }
}

// 清理长时间无人的房间
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    const online = [...r.players.values()].some(p => p.conn);
    if (!online && now - r.lastActive > 30 * 60 * 1000) {
      if (r.phase === 'playing') stats.gameAbandoned(r, '房间长时间无人，已关闭');
      r._clearTimer(); rooms.delete(code);
    }
  }
}, 60000).unref();

module.exports = { handle, disconnected, rooms };
