'use strict';
// Plans and walks, saved as small JSON files (plus the plan image) in the app's data folder.
//   plans/<id>.json   plans/<id>.jpg|png   walks/<id>.json
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const newId = () => crypto.randomBytes(6).toString('hex');
const okId = (id) => typeof id === 'string' && /^[a-f0-9]{6,32}$/.test(id);

class Store {
  constructor(dir) {
    this.dir = dir;
    this.plansDir = path.join(dir, 'plans');
    this.walksDir = path.join(dir, 'walks');
    fs.mkdirSync(this.plansDir, { recursive: true });
    fs.mkdirSync(this.walksDir, { recursive: true });
    this._img = null; // { key, mime, data }
  }

  _read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
  _write(file, obj) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
    fs.renameSync(tmp, file);
  }

  /* ---------- plans ---------- */
  plan(id) { return okId(id) ? this._read(path.join(this.plansDir, id + '.json')) : null; }
  savePlan(p) { p.rev = (p.rev || 0) + 1; this._write(path.join(this.plansDir, p.id + '.json'), p); return p; }

  /** A plan from a picture. `image` is { data: Buffer, ext: 'png'|'jpg', width, height }. */
  addImagePlan(name, image) {
    const id = newId();
    const file = `${id}.${image.ext}`;
    fs.writeFileSync(path.join(this.plansDir, file), image.data);
    return this.savePlan({ id, name: String(name || 'Floor plan').slice(0, 60), kind: 'image', image: file, aspect: image.width / image.height, labels: [], created: Date.now() });
  }

  /** A blank grid in meters. */
  addGridPlan(name, widthM, heightM, labels = []) {
    const w = Math.max(2, Math.min(200, Math.round(Number(widthM) || 10)));
    const h = Math.max(2, Math.min(200, Math.round(Number(heightM) || 8)));
    return this.savePlan({ id: newId(), name: String(name || `${w} × ${h} m plan`).slice(0, 60), kind: 'grid', widthM: w, heightM: h, aspect: w / h, labels, created: Date.now() });
  }

  setLabels(plan, labels) {
    plan.labels = (Array.isArray(labels) ? labels : []).slice(0, 60).map((l) => ({ x: clamp01(l.x), y: clamp01(l.y), text: String(l.text || '').trim().slice(0, 40) })).filter((l) => l.text);
    return this.savePlan(plan);
  }

  planImage(plan) {
    if (!plan || plan.kind !== 'image' || !plan.image || !/^[a-f0-9]+\.(png|jpg)$/.test(plan.image)) return null;
    const key = plan.id + ':' + plan.image;
    if (this._img && this._img.key === key) return this._img;
    try {
      const data = fs.readFileSync(path.join(this.plansDir, plan.image));
      this._img = { key, mime: plan.image.endsWith('.png') ? 'image/png' : 'image/jpeg', data };
      return this._img;
    } catch { return null; }
  }

  /* ---------- walks ---------- */
  walk(id) { return okId(id) ? this._read(path.join(this.walksDir, id + '.json')) : null; }
  saveWalk(w) { w.updated = Date.now(); this._write(path.join(this.walksDir, w.id + '.json'), w); return w; }
  newWalk(plan, name) {
    const n = this.walks().filter((w) => w.planId === plan.id).length + 1;
    return this.saveWalk({ id: newId(), name: String(name || `Walk ${n}`).slice(0, 60), planId: plan.id, created: Date.now(), points: [], router: null, pcLink: null });
  }
  deleteWalk(id) {
    if (!okId(id)) return;
    const w = this.walk(id);
    fs.rmSync(path.join(this.walksDir, id + '.json'), { force: true });
    // A plan nothing uses any more goes too.
    if (w && !this.walks().some((x) => x.planId === w.planId)) {
      const p = this.plan(w.planId);
      if (p && p.image) fs.rmSync(path.join(this.plansDir, p.image), { force: true });
      fs.rmSync(path.join(this.plansDir, w.planId + '.json'), { force: true });
    }
  }
  /** Every saved walk, newest first, with a little summary for the list. */
  walks() {
    let files = [];
    try { files = fs.readdirSync(this.walksDir).filter((f) => f.endsWith('.json')); } catch {}
    const out = [];
    for (const f of files) {
      const w = this._read(path.join(this.walksDir, f));
      if (!w || !w.id) continue;
      const p = this.plan(w.planId);
      out.push({ id: w.id, name: w.name, planId: w.planId, planName: p ? p.name : '?', created: w.created, updated: w.updated, count: (w.points || []).length });
    }
    return out.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  }
}

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

module.exports = { Store, newId };
