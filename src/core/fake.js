'use strict';
// WIFIWALK_FAKE=1: a small apartment with two walks, so the window can be tried and screenshotted
// without walking around. The phone link is still real.

const W = 11, H = 7; // meters
const LABELS = [
  ['Kitchen', 2, 1.4], ['Hall', 5.6, 2.6], ['Bathroom', 8, 1.2], ['Office', 10, 1.6],
  ['Living room', 2.6, 5], ['Bedroom', 8.8, 5.2],
].map(([text, x, y]) => ({ text, x: x / W, y: y / H }));

function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

function measure(router, spots, seed, walls) {
  const r = rng(seed);
  const t0 = Date.parse('2026-12-18T18:05:00Z');
  return spots.map(([mx, my], i) => {
    const d = Math.hypot(mx - router[0], my - router[1]);
    const w = walls(mx, my);
    const q = Math.exp(-d / 3.4) * Math.pow(0.62, w) * (0.9 + r() * 0.2);
    const down = Math.max(2.5, 470 * q);
    const up = Math.max(1.5, 330 * q * (0.85 + r() * 0.2));
    const ping = 2.2 + 70 * Math.pow(1 - Math.min(1, q * 1.15), 3) + r() * 2;
    const jitter = ping * (0.12 + r() * 0.2);
    const loss = q < 0.05 ? Math.round(2 + r() * 6) : q < 0.12 ? (r() < 0.5 ? 1 : 0) * 5 : 0;
    return { id: 'f' + seed + i, x: mx / W, y: my / H, down, up, ping, jitter, loss, samples: 20, device: 'iPhone', t: t0 + i * 47_000 };
  });
}

/** Number of interior walls between the router area and a spot (rough). */
const wallsLiving = (x, y) => (y < 3 ? 1 : 0) + (x > 7 ? 1 : 0) + (x > 9 && y < 3 ? 1 : 0) + (x > 7 && x < 9 && y < 2.6 ? 1 : 0);
const wallsHall = (x, y) => (x < 4 && y < 3 ? 1 : 0) + (x > 9 && y < 3 ? 1 : 0) + (x > 7 && y > 3 ? 1 : 0) + (x > 7 && x < 9 && y < 2.6 ? 1 : 0);

function seed(store) {
  const plan = store.addGridPlan('Apartment, 2nd floor', W, H, LABELS);
  const after = store.newWalk(plan, 'After: router in the hall');
  after.router = { x: 6 / W, y: 3 / H };
  after.points = measure([6, 3], [[0.9, 2.3], [3.1, 2.3], [1.6, 5.9], [3.6, 4.4], [6.2, 5.6], [8.2, 4.3], [10.2, 6.1], [10.1, 2.4], [8.2, 2.0]], 7, wallsHall);
  after.pcLink = 'cable';
  store.saveWalk(after);
  const before = store.newWalk(plan, 'Before: router in the living room');
  before.router = { x: 0.8 / W, y: 6.3 / H };
  before.points = measure([0.8, 6.3], [
    [1.8, 5.9], [3.4, 6.2], [4.2, 4.2], [0.9, 2.3], [3.1, 2.3], [5.4, 1.2], [6.1, 4.3],
    [8.2, 2.0], [10.1, 2.4], [8.0, 4.3], [10.2, 6.1], [8.7, 6.3],
  ], 3, wallsLiving);
  before.pcLink = 'cable';
  store.saveWalk(before);
  return { plan, walk: before };
}

module.exports = { seed };
