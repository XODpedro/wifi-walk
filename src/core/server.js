'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');

const PHONE_PAGE = path.join(__dirname, '..', 'phone', 'index.html');
const SHARED_JS = path.join(__dirname, '..', 'shared', 'walk.js');
const DOWN_MAX_MS = 12_000;          // a download stream never runs longer than this
const UP_MAX_BYTES = 64 * 1024 * 1024; // one upload request at most

const sameKey = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function phoneName(ua = '') {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  return 'Browser';
}

const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** Clean up a result sent by the phone. Returns null if it isn't usable. */
function cleanResult(b) {
  if (!b || typeof b !== 'object') return null;
  const x = num(b.x, 0, 1), y = num(b.y, 0, 1);
  if (x == null || y == null) return null;
  return {
    x, y,
    ping: num(b.ping, 0, 60_000), jitter: num(b.jitter, 0, 60_000), loss: num(b.loss, 0, 100),
    down: num(b.down, 0, 100_000), up: num(b.up, 0, 100_000),
    samples: num(b.samples, 0, 1000),
    replace: typeof b.replace === 'string' ? b.replace.slice(0, 40) : null,
  };
}

/**
 * The phone side of Wi-Fi Walk. Serves the phone page and the plan image, answers
 * latency pings over a WebSocket, streams bytes for the download test, counts bytes
 * for the upload test, and passes results on to the window.
 * Everything needs the secret key from the QR code.
 */
class MeasureServer extends EventEmitter {
  constructor({ getState, getPlanImage } = {}) {
    super();
    this.getState = getState || (() => ({}));
    this.getPlanImage = getPlanImage || (() => null);
    this.phoneKey = crypto.randomBytes(12).toString('base64url');
    this.phone = null;            // { name, seen }
    this.busy = null;             // what the phone is doing right now
    this.random = crypto.randomBytes(1024 * 1024); // incompressible, reused for every download
    this.server = http.createServer((req, res) => this._handle(req, res).catch((e) => { if (!res.headersSent) json(res, 500, { error: String(e.message || e) }); else res.destroy(); }));
    this.server.requestTimeout = 60_000;
    this.server.headersTimeout = 30_000;
    this.server.keepAliveTimeout = 10_000;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
    this.wss.on('connection', (ws) => {
      ws.on('message', (data, isBinary) => { try { ws.send(data, { binary: isBinary }); } catch {} });
      ws.on('error', () => {});
    });
    this.server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname !== '/ws' || !sameKey(url.searchParams.get('k'), this.phoneKey)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
      }
      socket.setNoDelay(true);
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });
  }

  listen(port = 47831, tries = 10, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
      const attempt = (p, left) => {
        const onErr = (err) => { this.server.off('listening', onOk); if (err.code === 'EADDRINUSE' && left > 0) attempt(p + 1, left - 1); else reject(err); };
        const onOk = () => { this.server.off('error', onErr); this.port = p; resolve(p); };
        this.server.once('error', onErr); this.server.once('listening', onOk);
        this.server.listen(p, host);
      };
      attempt(port, tries);
    });
  }

  close() { for (const c of this.wss.clients) c.terminate(); this.wss.close(); this.server.close(); this.server.closeAllConnections?.(); }

  phoneStatus() { return this.phone && Date.now() - this.phone.seen < 8000 ? { name: this.phone.name, busy: this.busy } : null; }

  _seen(req) {
    const was = this.phoneStatus();
    this.phone = { name: phoneName(req.headers['user-agent']), seen: Date.now() };
    if (!was) this.emit('phone', this.phoneStatus());
  }

  async _handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      if (!sameKey(url.searchParams.get('k'), this.phoneKey)) { res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<meta name=viewport content="width=device-width"><body style="background:#0d0e0e;color:#d3d8d6;font:16px system-ui;padding:30px">Scan the QR code shown in Wi-Fi Walk on your computer.</body>'); }
      const host = String(req.headers.host || '').replace(/[^\w.:[\]-]/g, '');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'${host ? ` ws://${host}` : ''}`,
      });
      return fs.createReadStream(PHONE_PAGE).pipe(res);
    }
    // The shared maths and colours (no secrets in it).
    if (req.method === 'GET' && p === '/walk.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(SHARED_JS).pipe(res);
    }

    if (!p.startsWith('/api/')) return json(res, 404, { error: 'not found' });
    if (!sameKey(req.headers['x-key'] || url.searchParams.get('k'), this.phoneKey)) { req.resume(); return json(res, 403, { error: 'bad key' }); }
    this._seen(req);

    if (req.method === 'GET' && p === '/api/state') return json(res, 200, this.getState());
    if (req.method === 'GET' && p === '/api/ping') return json(res, 200, { t: Date.now() });
    if (req.method === 'GET' && p === '/api/plan') return this._plan(res);
    if (req.method === 'GET' && p === '/api/down') return this._down(req, res);
    if (req.method === 'POST' && p === '/api/up') return this._up(req, res);
    if (req.method === 'POST' && p === '/api/busy') {
      let b = {}; try { b = await readJson(req); } catch {}
      this.busy = typeof b.step === 'string' ? b.step.slice(0, 20) : null;
      this.emit('phone', this.phoneStatus());
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/result') {
      let b; try { b = await readJson(req); } catch { return json(res, 400, { error: 'bad result' }); }
      const r = cleanResult(b);
      if (!r) return json(res, 400, { error: 'bad result' });
      r.id = crypto.randomBytes(6).toString('hex');
      r.t = Date.now();
      r.device = this.phone.name;
      this.busy = null;
      this.emit('result', r);
      this.emit('phone', this.phoneStatus());
      return json(res, 200, { id: r.id });
    }
    if (req.method === 'POST' && p === '/api/undo') {
      let b = {}; try { b = await readJson(req); } catch {}
      this.emit('undo', typeof b.id === 'string' ? b.id.slice(0, 40) : null);
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: 'not found' });
  }

  _plan(res) {
    const img = this.getPlanImage();
    if (!img) return json(res, 404, { error: 'no plan' });
    res.writeHead(200, { 'Content-Type': img.mime, 'Content-Length': img.data.length, 'Cache-Control': 'no-store' });
    res.end(img.data);
  }

  /** Random bytes as fast as the link takes them, until the phone stops reading (or a time limit). */
  _down(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store, no-transform', 'Content-Encoding': 'identity' });
    const started = Date.now();
    let closed = false;
    res.on('close', () => { closed = true; });
    const pump = () => {
      while (!closed) {
        if (Date.now() - started > DOWN_MAX_MS) { res.end(); return; }
        if (!res.write(this.random)) { res.once('drain', pump); return; }
      }
    };
    pump();
  }

  /** Count the bytes of an upload and throw them away. */
  _up(req, res) {
    return new Promise((resolve) => {
      const t0 = process.hrtime.bigint();
      let n = 0, done = false;
      const finish = (code) => {
        if (done) return; done = true;
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        if (!res.headersSent && !res.destroyed) json(res, code, { bytes: n, ms });
        resolve();
      };
      req.on('data', (c) => { n += c.length; if (n > UP_MAX_BYTES) { finish(413); req.destroy(); } });
      req.on('end', () => finish(200));
      req.on('aborted', () => finish(400));
      req.on('error', () => finish(400));
    });
  }
}

module.exports = { MeasureServer, cleanResult, sameKey };
