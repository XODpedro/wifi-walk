'use strict';
// Heatmap maths, grades, CSV export and saved walks.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../src/shared/walk');
const { Store } = require('../src/core/store');

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

// IDW
const pts = [{ x: 0, y: 0, down: 100 }, { x: 1, y: 0, down: 300 }];
near(W.idw(pts, 'down', 0, 0).v, 100);
near(W.idw(pts, 'down', 1, 0).v, 300);
near(W.idw(pts, 'down', 0.5, 0).v, 200);              // halfway: plain average
assert.ok(W.idw(pts, 'down', 0.2, 0).v < 200);          // closer to the 100 point
near(W.idw(pts, 'down', 0.5, 0.3).d, Math.hypot(0.5, 0.3));
// aspect: on a wide plan, x distances count more
const p3 = [{ x: 0.5, y: 0, down: 10 }, { x: 0, y: 0.5, down: 1000 }];
near(W.idw(p3, 'down', 0.25, 0.25, 1).v, 505);
// (0.25, 0.1) is nearer the first point, but on a 4:1 plan the x gap dominates and both weigh about the same
assert.ok(W.idw(p3, 'down', 0.25, 0.1, 4).v > W.idw(p3, 'down', 0.25, 0.1, 1).v);
// points without the metric are skipped
assert.strictEqual(W.idw([{ x: 0, y: 0, down: null }], 'down', 0.5, 0.5).v, null);

// field: coloured near points, transparent far away (no invented data)
const f = W.field([{ x: 0.1, y: 0.1, down: 400 }], 'down', 50, 50, 1);
const at = (i, j) => f[(j * 50 + i) * 4 + 3];
assert.ok(at(5, 5) > 100, 'near alpha ' + at(5, 5));
assert.strictEqual(at(45, 45), 0);
// green near a fast point
assert.ok(f[(5 * 50 + 5) * 4 + 1] > f[(5 * 50 + 5) * 4]);
assert.strictEqual(W.field([], 'down', 4, 4).every((x) => x === 0), true);

// scores and grades
assert.strictEqual(W.score('down', 500), 1); assert.strictEqual(W.score('down', 5), 0);
assert.ok(W.score('down', 50) > W.score('down', 20));
assert.ok(W.score('ping', 4) === 1 && W.score('ping', 100) === 0 && W.score('ping', 10) > W.score('ping', 30));
assert.strictEqual(W.score('loss', 0), 1); assert.strictEqual(W.score('loss', 5), 0);
assert.strictEqual(W.grade({ down: 400, up: 300, ping: 3, loss: 0 }).word, 'Great');
assert.strictEqual(W.grade({ down: 400, up: 300, ping: 3, loss: 8 }).word, 'Bad');
assert.strictEqual(W.grade({ down: 3, up: 2, ping: 90, loss: 0 }).word, 'Bad');
assert.strictEqual(W.grade({}).word, 'No result');
assert.deepStrictEqual(W.rgbAt(0), [207, 131, 131]); assert.deepStrictEqual(W.rgbAt(1), [127, 181, 149]); assert.deepStrictEqual(W.rgbAt(0.5), [199, 164, 100]);
assert.strictEqual(W.fmt('down', 4.26), '4.3'); assert.strictEqual(W.fmt('down', 212.4), '212'); assert.strictEqual(W.fmt('loss', null), '–');

// ping stats
const s = W.pingStats([10, 12, NaN, 11, 30], 5);
assert.strictEqual(s.loss, 20); near(s.ping, 11.5); near(s.jitter, (2 + 1 + 19) / 3);
assert.strictEqual(W.pingStats([NaN, NaN], 2).loss, 100);

// CSV
const walk = { name: 'Test', points: [
  { id: 'a', t: Date.UTC(2026, 11, 18, 18, 0), x: 0.5, y: 0.25, down: 212.44, up: 150, ping: 4.25, jitter: 1, loss: 0, device: 'iPhone' },
  { id: 'b', t: Date.UTC(2026, 11, 18, 18, 1), x: 1, y: 1, down: 3, up: null, ping: 80, jitter: 20, loss: 10, device: 'Phone, "big"' },
], router: { x: 0.1, y: 0.9 } };
const csv = W.toCsv(walk, { kind: 'grid', widthM: 10, heightM: 8 });
const lines = csv.trim().split('\r\n');
assert.strictEqual(lines[0], 'point,time,x,y,x_m,y_m,download_mbps,upload_mbps,latency_ms,jitter_ms,loss_pct,grade,device,note');
assert.strictEqual(lines[1], '1,2026-12-18T18:00:00.000Z,0.5,0.25,5,2,212.4,150,4.3,1,0,Great,iPhone,');
assert.ok(lines[2].includes(',,80,') && lines[2].endsWith('"Phone, ""big""",'));
assert.ok(lines[3].startsWith('router,,0.1,0.9,1,7.2'));
assert.strictEqual(lines.length, 4);
// image plans have no meters
assert.ok(W.toCsv(walk, { kind: 'image' }).split('\r\n')[1].includes(',0.5,0.25,,,'));

// saved plans and walks
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wifiwalk-'));
const st = new Store(dir);
const g = st.addGridPlan('Home', 12, 8, [{ x: 0.2, y: 0.2, text: 'Kitchen' }]);
assert.strictEqual(g.aspect, 1.5);
const w1 = st.newWalk(g);
assert.strictEqual(w1.name, 'Walk 1');
w1.points.push({ id: 'p', x: 0.5, y: 0.5, down: 100 }); st.saveWalk(w1);
const w2 = st.newWalk(g, 'After moving the router');
assert.strictEqual(st.walks().length, 2);
assert.strictEqual(st.walk(w1.id).points.length, 1);
assert.strictEqual(st.walks().find((x) => x.id === w1.id).count, 1);
st.setLabels(g, [{ x: 2, y: -1, text: '  Hall  ' }, { x: 0.5, y: 0.5, text: '' }]);
assert.deepStrictEqual(st.plan(g.id).labels, [{ x: 1, y: 0, text: 'Hall' }]);
const img = st.addImagePlan('floor', { data: Buffer.from('fakejpg'), ext: 'jpg', width: 800, height: 600 });
assert.strictEqual(st.planImage(img).mime, 'image/jpeg');
assert.strictEqual(st.planImage(g), null);
assert.strictEqual(st.walk('../../etc/passwd'), null);
st.deleteWalk(w1.id); assert.ok(st.plan(g.id), 'plan stays while a walk uses it');
st.deleteWalk(w2.id); assert.strictEqual(st.plan(g.id), null, 'unused plan goes');
fs.rmSync(dir, { recursive: true, force: true });

console.log('OK heat, csv, store');
