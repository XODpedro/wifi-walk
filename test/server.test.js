'use strict';
// The measurement server in-process: key protection, latency over the WebSocket,
// download, upload, results and undo, exactly as the phone page uses them.
const assert = require('assert');
const http = require('http');
const zlib = require('zlib');
const WebSocket = require('ws');
const { MeasureServer, sameKey, cleanResult } = require('../src/core/server');

const req = (port, method, p, headers = {}, body) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(c), headers: res.headers })); });
  r.on('error', reject); r.end(body);
});
const jsonOf = (r) => JSON.parse(r.body.toString());

(async () => {
  const plan = { id: 'abc123', rev: 2, kind: 'image', aspect: 1.5 };
  const png = Buffer.from('89504e470d0a1a0a0000', 'hex');
  let hasPlan = false;
  const S = new MeasureServer({ getState: () => ({ name: 'Desk', plan: hasPlan ? plan : null, walk: null, pcLink: 'cable' }), getPlanImage: () => (hasPlan ? { mime: 'image/png', data: png } : null) });
  const port = await S.listen(47950);
  // a second server on the same port moves to the next one
  const S2 = new MeasureServer();
  assert.strictEqual(await S2.listen(port), port + 1); S2.close();
  const k = S.phoneKey;
  const ua = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' };

  // key protection
  assert.ok(!sameKey('', '') && !sameKey('a', 'ab') && sameKey('xyz', 'xyz'));
  assert.strictEqual((await req(port, 'GET', '/')).status, 403);
  assert.strictEqual((await req(port, 'GET', '/?k=wrong')).status, 403);
  assert.strictEqual((await req(port, 'GET', '/api/state')).status, 403);
  assert.strictEqual((await req(port, 'GET', '/api/down')).status, 403);
  assert.strictEqual((await req(port, 'POST', '/api/up?k=nope', {}, Buffer.alloc(1000))).status, 403);
  assert.strictEqual((await req(port, 'POST', '/api/result', { 'x-key': k.slice(0, -1) + (k.endsWith('a') ? 'b' : 'a') }, '{}')).status, 403);
  await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws?k=bad`); w.on('open', res); w.on('error', rej); }));
  assert.strictEqual(S.phoneStatus(), null, 'a wrong key must not count as a phone');

  // phone page
  const page = await req(port, 'GET', '/?k=' + k, { ...ua, host: `192.168.1.5:${port}` });
  assert.strictEqual(page.status, 200);
  assert.ok(page.body.toString().includes('Measure here'));
  assert.ok(page.headers['content-security-policy'].includes(`ws://192.168.1.5:${port}`));
  assert.ok((await req(port, 'GET', '/walk.js')).body.toString().includes('pingStats'));

  // state and plan
  let st = jsonOf(await req(port, 'GET', '/api/state', { ...ua, 'x-key': k }));
  assert.strictEqual(st.plan, null);
  assert.deepStrictEqual(S.phoneStatus(), { name: 'iPhone', busy: null });
  assert.strictEqual((await req(port, 'GET', '/api/plan?k=' + k)).status, 404);
  hasPlan = true;
  st = jsonOf(await req(port, 'GET', '/api/state?k=' + k));
  assert.strictEqual(st.plan.id, 'abc123');
  const pl = await req(port, 'GET', '/api/plan?k=' + k);
  assert.strictEqual(pl.headers['content-type'], 'image/png'); assert.ok(pl.body.equals(png));

  // latency: 20 echoes over the WebSocket
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?k=${k}`);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  const rtts = [];
  for (let i = 0; i < 20; i++) {
    const t0 = process.hrtime.bigint();
    await new Promise((r) => { ws.once('message', (d) => { assert.strictEqual(String(d), 'p' + i); r(); }); ws.send('p' + i); });
    rtts.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  ws.close();
  const { pingStats } = require('../src/shared/walk');
  const ps = pingStats(rtts, 20);
  assert.strictEqual(ps.loss, 0); assert.ok(ps.ping < 50, 'local ping ' + ps.ping);
  console.log(`latency ${ps.ping.toFixed(2)} ms, jitter ${ps.jitter.toFixed(2)} ms`);

  // plain ping fallback
  assert.strictEqual((await req(port, 'GET', '/api/ping?k=' + k)).status, 200);

  // download: read for ~1 s, then stop reading
  const down = await new Promise((resolve, reject) => {
    const t0 = Date.now(); let n = 0; const sample = [];
    const r = http.get({ host: '127.0.0.1', port, path: '/api/down?k=' + k }, (res) => {
      assert.strictEqual(res.statusCode, 200);
      assert.ok(!res.headers['content-length'] && !res.headers['content-encoding'] || res.headers['content-encoding'] === 'identity');
      res.on('data', (c) => { n += c.length; if (sample.length < 4) sample.push(c); if (Date.now() - t0 > 1000) { r.destroy(); resolve({ n, ms: Date.now() - t0, sample: Buffer.concat(sample) }); } });
      res.on('error', () => {});
    });
    r.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
  assert.ok(down.n > 5 * 1024 * 1024, 'downloaded ' + down.n);
  assert.ok(zlib.gzipSync(down.sample).length > down.sample.length * 0.98, 'download bytes must not compress');
  console.log(`download ${(down.n * 8 / down.ms / 1000).toFixed(0)} Mb/s on loopback`);

  // upload: the server counts every byte
  const chunk = require('crypto').randomBytes(3 * 1024 * 1024);
  const up = jsonOf(await req(port, 'POST', '/api/up?k=' + k, { 'Content-Type': 'application/octet-stream' }, chunk));
  assert.strictEqual(up.bytes, chunk.length);
  let upTotal = 0; const t1 = Date.now();
  while (Date.now() - t1 < 600) upTotal += jsonOf(await req(port, 'POST', '/api/up', { 'x-key': k }, chunk)).bytes;
  console.log(`upload ${(upTotal * 8 / (Date.now() - t1) / 1000).toFixed(0)} Mb/s on loopback`);

  // busy step
  await req(port, 'POST', '/api/busy', { 'x-key': k, ...ua }, JSON.stringify({ step: 'download' }));
  assert.strictEqual(S.phoneStatus().busy, 'download');

  // results
  const got = [];
  S.on('result', (r) => got.push(r));
  const undos = [];
  S.on('undo', (id) => undos.push(id));
  const res = await req(port, 'POST', '/api/result', { 'x-key': k, ...ua }, JSON.stringify({ x: 0.25, y: 0.75, ping: 4.2, jitter: 1.1, loss: 0, down: 312.5, up: 201, samples: 20, evil: '<script>' }));
  assert.strictEqual(res.status, 200);
  const id = jsonOf(res).id;
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].id, id); assert.strictEqual(got[0].down, 312.5); assert.strictEqual(got[0].device, 'iPhone');
  assert.ok(!('evil' in got[0]));
  assert.strictEqual(S.phoneStatus().busy, null);
  assert.strictEqual((await req(port, 'POST', '/api/result', { 'x-key': k }, JSON.stringify({ x: 2, y: 0.5 }))).status, 400);
  assert.strictEqual((await req(port, 'POST', '/api/result', { 'x-key': k }, 'not json')).status, 400);
  assert.strictEqual(cleanResult({ x: 0.5, y: 0.5, down: -3, loss: 400 }).down, null);
  assert.strictEqual(cleanResult({ x: 0.5, y: 0.5, loss: 400 }).loss, null);
  await req(port, 'POST', '/api/undo', { 'x-key': k }, JSON.stringify({ id }));
  assert.deepStrictEqual(undos, [id]);

  S.close();
  console.log('OK server');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
