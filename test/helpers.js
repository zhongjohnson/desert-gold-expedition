'use strict';
// 测试共用：原始 socket 实现的 WebSocket 客户端、HTTP JSON 请求、启动/停止服务器
const { spawn } = require('child_process');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const assert = require('assert');

let PORT = 3999;
function setPort(p) { PORT = p; }

class Client {
  constructor(name) { this.name = name; this.inbox = []; this.waiters = []; this.buf = Buffer.alloc(0); this.state = null; }
  connect() {
    return new Promise((res, rej) => {
      const key = crypto.randomBytes(16).toString('base64');
      this.sock = net.connect(PORT, '127.0.0.1', () => {
        this.sock.write(`GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let handshake = true;
      this.sock.on('data', d => {
        this.buf = Buffer.concat([this.buf, d]);
        if (handshake) {
          const i = this.buf.indexOf('\r\n\r\n'); if (i < 0) return;
          assert.match(this.buf.slice(0, i).toString(), /101 Switching/);
          this.buf = this.buf.slice(i + 4); handshake = false; res();
        }
        this._parse();
      });
      this.sock.on('error', rej);
    });
  }
  _parse() {
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (b.length < off + len) return;
      const op = b[0] & 0x0f, payload = b.slice(off, off + len);
      this.buf = b.slice(off + len);
      if (op === 0x9) { this._send(0xA, payload); continue; }
      if (op !== 0x1) continue;
      const m = JSON.parse(payload.toString());
      m._seq = this.seq = (this.seq || 0) + 1;
      if (m.t === 'state') this.state = m;
      this.inbox.push(m);
      this.waiters = this.waiters.filter(w => { if (w.pred(m)) { w.res(m); return false; } return true; });
    }
  }
  _send(op, payload) {
    const mask = crypto.randomBytes(4), p = Buffer.from(payload);
    for (let i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
    let h;
    if (p.length < 126) h = Buffer.from([0x80 | op, 0x80 | p.length]);
    else { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 0x80 | 126; h.writeUInt16BE(p.length, 2); }
    this.sock.write(Buffer.concat([h, mask, p]));
  }
  send(obj) { this._send(0x1, JSON.stringify(obj)); }
  wait(pred, ms = 4000) {
    const hit = this.inbox.find(pred);
    if (hit) { this.inbox.splice(this.inbox.indexOf(hit), 1); return Promise.resolve(hit); }
    return new Promise((res, rej) => {
      const w = { pred, res: m => { this.inbox.splice(this.inbox.indexOf(m), 1); clearTimeout(w.to); res(m); } };
      w.to = setTimeout(() => rej(new Error(`${this.name} 等待消息超时`)), ms);
      this.waiters.push(w);
    });
  }
  async req(obj, okType = obj.t) {
    this.inbox = [];
    this.send(obj);
    const m = await this.wait(x => (x.t === 'ok' && x.of === okType) || x.t === 'error');
    if (m.t === 'error') throw new Error(`${this.name} ${obj.t} 失败：${m.msg}`);
    const st = await this.wait(x => x.t === 'state' && x._seq > m._seq);
    this.state = st;
    return this.state;
  }
  close() { this.sock.destroy(); }
}

function httpJson(method, url, body, token) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, r => {
      let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(b) }); } catch (e) { rej(e); } });
    });
    req.on('error', rej); if (data) req.write(data); req.end();
  });
}

/** 启动 server.js，等到「已启动」再返回 */
function startServer(port, env = {}) {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(port), ...env }, stdio: 'pipe' });
  let out = '';
  proc.stdout.on('data', d => { out += d; });
  proc.stderr.on('data', d => { out += d; });
  const ready = new Promise((res, rej) => {
    const iv = setInterval(() => { if (out.includes('已启动')) { clearInterval(iv); res(); } }, 50);
    proc.on('exit', code => { clearInterval(iv); rej(new Error('服务器提前退出：' + code + '\n' + out)); });
  });
  return { proc, ready, log: () => out, stop: () => new Promise(r => { if (proc.exitCode != null) return r(); proc.on('exit', r); proc.kill('SIGTERM'); }) };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 8000, step = 100) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } await sleep(step); }
  throw new Error('等待条件超时' + (last instanceof Error ? '：' + last.message : ''));
}

module.exports = { Client, httpJson, startServer, setPort, sleep, until };
