'use strict';
/**
 * 统计数据的持久化后端。两种实现，接口相同：
 *   load()                     → { meta, users[], games[] }，读不到时抛错
 *   write({ meta, users, games }) 写入（Postgres 只写变更的记录；文件则整份重写）
 *   check(limits)              → { users, games } 数据库中的条数，并清理超出上限的旧记录
 *
 * 选择规则：设置了 DATABASE_URL 用 Postgres，否则写本地文件 DATA_DIR/stats.json。
 * 任何存储错误都只会被记录下来，不会影响游戏本身。
 */
const fs = require('fs');
const path = require('path');

/* ================================ 本地文件 ================================ */
class FileStore {
  constructor(dir) {
    this.kind = 'file';
    this.dir = dir;
    this.file = path.join(dir, 'stats.json');
    this.label = `本地文件 ${this.file}`;
    this.full = true;            // 每次写入都需要完整数据
  }
  async load() {
    let d;
    try { d = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {
      if (e.code === 'ENOENT') return { meta: {}, users: [], games: [] };
      if (e instanceof SyntaxError) {
        // 文件损坏：改名留档，从空数据开始，避免一直卡在加载失败
        const bad = `${this.file}.bad-${Date.now()}`;
        try { fs.renameSync(this.file, bad); } catch { /* */ }
        console.warn(`统计文件已损坏，已改名为 ${bad}，从空数据开始`);
        return { meta: {}, users: [], games: [] };
      }
      throw e;
    }
    return { meta: { since: d.since, totalConnections: d.totalConnections, imports: d.imports || [] }, users: d.users || [], games: d.games || [] };
  }
  async write({ meta, users, games }) {
    fs.mkdirSync(this.dir, { recursive: true });
    const data = { ...meta, users, games };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(data));
    fs.renameSync(this.file + '.tmp', this.file);
  }
  async check() { return null; }
  async close() { }
}

/* ================================ Postgres ================================ */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS dg_meta  (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS dg_users (pid text PRIMARY KEY, data jsonb NOT NULL, last_seen timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS dg_games (id bigint PRIMARY KEY, data jsonb NOT NULL, started_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS dg_users_last_seen ON dg_users (last_seen DESC);
CREATE INDEX IF NOT EXISTS dg_games_started_at ON dg_games (started_at DESC);`;

// 这些错误码说明表或库被删掉了：重建表结构，并把内存中的全部数据重新写回
const SCHEMA_GONE = new Set(['42P01', '3F000', '3D000']);

class PgStore {
  constructor(url) {
    this.kind = 'postgres';
    this.full = false;
    let pg;
    try { pg = require('pg'); } catch { throw new Error('已设置 DATABASE_URL，但没有安装 pg 依赖，请先运行 npm install'); }
    const u = new URL(url);
    this.label = `Postgres ${u.hostname}${u.pathname}`;
    const params = u.searchParams;
    const sslmode = params.get('sslmode');
    // 连接串里的 sslmode 等参数会覆盖下面的 ssl 配置，统一去掉后自己决定
    for (const k of ['sslmode', 'channel_binding', 'sslrootcert', 'sslcert', 'sslkey']) params.delete(k);
    // Render 内网地址（主机名不含点）与本机不使用 SSL，其余（Neon、Supabase、Render 外网地址）使用 SSL
    const local = !u.hostname.includes('.') || /^(localhost|127\.0\.0\.1|::1)$/.test(u.hostname);
    const ssl = sslmode === 'disable' || (local && sslmode !== 'require') ? false : { rejectUnauthorized: false };
    this.pool = new pg.Pool({
      connectionString: u.toString(), ssl, max: 2,
      idleTimeoutMillis: 10000,        // 尽快释放空闲连接，让 Neon 之类的数据库可以自动休眠
      connectionTimeoutMillis: 10000, query_timeout: 15000,
      application_name: 'desert-gold-expedition',
    });
    this.pool.on('error', e => console.warn('数据库连接异常：', e.message));
    this.schemaReady = false;
  }

  async _q(sql, params) {
    try {
      if (!this.schemaReady) await this.ensureSchema();
      return await this.pool.query(sql, params);
    } catch (e) {
      if (SCHEMA_GONE.has(e.code)) { this.schemaReady = false; e.schemaGone = true; }
      throw e;
    }
  }
  async ensureSchema() { await this.pool.query(SCHEMA); this.schemaReady = true; }

  async load(limits = {}) {
    const meta = {};
    for (const r of (await this._q('SELECT key, value FROM dg_meta')).rows) meta[r.key] = r.value;
    const users = (await this._q('SELECT data FROM dg_users ORDER BY last_seen DESC LIMIT $1', [limits.users || 3000])).rows.map(r => r.data);
    const games = (await this._q('SELECT data FROM dg_games ORDER BY started_at DESC LIMIT $1', [limits.games || 500])).rows.map(r => r.data);
    return { meta, users, games };
  }

  async write({ meta, users, games }) {
    const c = await this.pool.connect();
    try {
      if (!this.schemaReady) await this.ensureSchema();
      await c.query('BEGIN');
      if (meta) {
        const keys = Object.keys(meta);
        await c.query(`INSERT INTO dg_meta (key, value) SELECT * FROM unnest($1::text[], $2::jsonb[])
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [keys, keys.map(k => JSON.stringify(meta[k]))]);
      }
      if (users && users.length) {
        await c.query(`INSERT INTO dg_users (pid, data, last_seen) SELECT * FROM unnest($1::text[], $2::jsonb[], $3::timestamptz[])
          ON CONFLICT (pid) DO UPDATE SET data = EXCLUDED.data, last_seen = EXCLUDED.last_seen`,
        [users.map(u => u.pid), users.map(u => JSON.stringify(u)), users.map(u => new Date(u.lastSeen || Date.now()))]);
      }
      if (games && games.length) {
        await c.query(`INSERT INTO dg_games (id, data, started_at) SELECT * FROM unnest($1::bigint[], $2::jsonb[], $3::timestamptz[])
          ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, started_at = EXCLUDED.started_at`,
        [games.map(g => g.id), games.map(g => JSON.stringify(g)), games.map(g => new Date(g.startedAt || Date.now()))]);
      }
      await c.query('COMMIT');
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch { /* */ }
      if (SCHEMA_GONE.has(e.code)) { this.schemaReady = false; e.schemaGone = true; }
      throw e;
    } finally { c.release(); }
  }

  /** 统计条数，并删除超出上限的旧记录 */
  async check(limits) {
    await this._q(`DELETE FROM dg_users WHERE pid IN (SELECT pid FROM dg_users ORDER BY last_seen DESC OFFSET $1)`, [limits.users]);
    await this._q(`DELETE FROM dg_games WHERE id IN (SELECT id FROM dg_games ORDER BY started_at DESC OFFSET $1)`, [limits.games]);
    const r = (await this._q('SELECT (SELECT count(*) FROM dg_users)::int AS users, (SELECT count(*) FROM dg_games)::int AS games')).rows[0];
    return { users: r.users, games: r.games };
  }

  async close() { try { await this.pool.end(); } catch { /* */ } }
}

function createStore({ url = process.env.DATABASE_URL, dir } = {}) {
  if (url) return new PgStore(url);
  return new FileStore(dir);
}

module.exports = { createStore, FileStore, PgStore };
