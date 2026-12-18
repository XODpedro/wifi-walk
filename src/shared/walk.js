'use strict';
/**
 * Shared by the desktop window, the phone page and the tests:
 * metrics, colours, grades, the heatmap maths (inverse-distance weighting)
 * and the CSV export. No DOM or Node APIs except where a canvas is passed in.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.WW = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const RED = [207, 131, 131], AMBER = [199, 164, 100], GREEN = [127, 181, 149];

  /** What each metric means, and where it turns bad (red) or good (green). Log scale for speeds and latency. */
  const METRICS = {
    down: { label: 'Download', unit: 'Mb/s', higher: true, bad: 10, good: 200, log: true, digits: 0 },
    up: { label: 'Upload', unit: 'Mb/s', higher: true, bad: 10, good: 200, log: true, digits: 0 },
    ping: { label: 'Latency', unit: 'ms', higher: false, bad: 80, good: 5, log: true, digits: 0 },
    loss: { label: 'Loss', unit: '%', higher: false, bad: 5, good: 0, log: false, digits: 0 },
  };

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

  /** 0 = bad (red), 1 = good (green). */
  function score(metric, v) {
    const m = METRICS[metric];
    if (!m || v == null || !Number.isFinite(v)) return null;
    let t;
    if (m.log) {
      const f = (x) => Math.log(Math.max(x, 0.1));
      t = (f(v) - f(m.bad)) / (f(m.good) - f(m.bad));
    } else t = (v - m.bad) / (m.good - m.bad);
    return clamp(t);
  }

  function rgbAt(t) {
    t = clamp(t);
    const [a, b, u] = t < 0.5 ? [RED, AMBER, t / 0.5] : [AMBER, GREEN, (t - 0.5) / 0.5];
    return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * u));
  }
  const cssAt = (t) => `rgb(${rgbAt(t).join(',')})`;

  function fmt(metric, v) {
    if (v == null || !Number.isFinite(v)) return '–';
    const m = METRICS[metric];
    if (metric === 'loss') return v < 1 && v > 0 ? v.toFixed(1) : String(Math.round(v));
    if ((metric === 'down' || metric === 'up') && v < 10) return v.toFixed(1);
    if (metric === 'ping' && v < 10) return v.toFixed(1);
    return v.toFixed(m ? m.digits : 0);
  }

  /** One overall grade for a point: the weakest of speed, latency and loss. */
  function grade(p) {
    const parts = [score('down', p.down), score('up', p.up), score('ping', p.ping), score('loss', p.loss)].filter((x) => x != null);
    if (!parts.length) return { t: null, word: 'No result', cls: 'none' };
    // Speeds count fully; a single slow direction shouldn't hide a great other one, so use the mean of the two speeds.
    const sp = [score('down', p.down), score('up', p.up)].filter((x) => x != null);
    const speed = sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : 1;
    const t = Math.min(speed, score('ping', p.ping) ?? 1, score('loss', p.loss) ?? 1);
    if (t >= 0.75) return { t, word: 'Great', cls: 'ok' };
    if (t >= 0.5) return { t, word: 'Good', cls: 'ok' };
    if (t >= 0.25) return { t, word: 'Weak', cls: 'warn' };
    return { t, word: 'Bad', cls: 'bad' };
  }

  /**
   * Inverse-distance-weighted value at (x, y). Positions are normalised 0..1 on the plan;
   * aspect = width / height, so distances are measured in real proportions.
   * Returns { v, d } where d is the distance to the nearest point (in plan heights).
   */
  function idw(points, metric, x, y, aspect = 1, power = 2) {
    let num = 0, den = 0, dmin = Infinity;
    for (const p of points) {
      const v = p[metric];
      if (v == null || !Number.isFinite(v)) continue;
      const dx = (x - p.x) * aspect, dy = y - p.y;
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      if (d < dmin) dmin = d;
      if (d2 < 1e-12) return { v, d: 0 };
      const w = 1 / Math.pow(d2, power / 2);
      num += w * v; den += w;
    }
    return den ? { v: num / den, d: dmin } : { v: null, d: Infinity };
  }

  /** How far from a measured point the colour reaches before it fades out (in plan heights). */
  function reach(aspect = 1) {
    const diag = Math.sqrt(aspect * aspect + 1);
    return { full: 0.12 * diag, zero: 0.26 * diag };
  }

  /**
   * A cols x rows field of colours (RGBA bytes) for a metric. Far from any point it fades to
   * transparent, so empty parts of the plan stay empty instead of showing invented values.
   */
  function field(points, metric, cols, rows, aspect = 1, alpha = 0.72) {
    const out = new Uint8ClampedArray(cols * rows * 4);
    const usable = points.filter((p) => p[metric] != null && Number.isFinite(p[metric]));
    if (!usable.length) return out;
    // Interpolate scores (not raw values) so a log metric blends the way it looks.
    const pts = usable.map((p) => ({ x: p.x, y: p.y, s: score(metric, p[metric]) }));
    const r = reach(aspect);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = (i + 0.5) / cols, y = (j + 0.5) / rows;
        const { v, d } = idw(pts, 's', x, y, aspect);
        if (v == null) continue;
        let a = d <= r.full ? 1 : d >= r.zero ? 0 : 1 - (d - r.full) / (r.zero - r.full);
        a = a * a * (3 - 2 * a); // smoothstep
        const c = rgbAt(v), k = (j * cols + i) * 4;
        out[k] = c[0]; out[k + 1] = c[1]; out[k + 2] = c[2]; out[k + 3] = Math.round(255 * alpha * a);
      }
    }
    return out;
  }

  /** Draw a quick grid plan (meters) with room labels into a canvas context of w x h pixels. */
  function drawGrid(ctx, plan, w, h, opts = {}) {
    const mw = plan.widthM || 10, mh = plan.heightM || 8;
    const px = w / mw;
    ctx.fillStyle = opts.bg || '#151817';
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = Math.max(1, px / 60);
    for (let m = 0; m <= mw; m++) {
      ctx.strokeStyle = m % 5 === 0 ? '#2e3433' : '#212625';
      ctx.beginPath(); ctx.moveTo(Math.round(m * px) + 0.5, 0); ctx.lineTo(Math.round(m * px) + 0.5, h); ctx.stroke();
    }
    for (let m = 0; m <= mh; m++) {
      ctx.strokeStyle = m % 5 === 0 ? '#2e3433' : '#212625';
      ctx.beginPath(); ctx.moveTo(0, Math.round(m * px) + 0.5); ctx.lineTo(w, Math.round(m * px) + 0.5); ctx.stroke();
    }
    ctx.strokeStyle = '#3a4140'; ctx.lineWidth = Math.max(2, px / 22);
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
    // scale: 1 m
    const fs = Math.max(11, Math.min(18, px * 0.28));
    ctx.font = `600 ${Math.round(fs * 0.8)}px system-ui, sans-serif`;
    ctx.fillStyle = '#5b6361'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${mw} × ${mh} m · one square = 1 m`, Math.round(px * 0.15), h - Math.round(px * 0.12));
    drawLabels(ctx, plan.labels || [], w, h, fs);
  }

  function drawLabels(ctx, labels, w, h, fs) {
    ctx.font = `600 ${Math.round(fs)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const l of labels) {
      ctx.fillStyle = '#8a9290';
      ctx.fillText(String(l.text).slice(0, 40), l.x * w, l.y * h);
    }
  }

  /** CSV of a walk, one row per point. Plain, comma-separated, with a header. */
  function toCsv(walk, plan) {
    const q = (s) => { s = String(s ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const num = (v, d = 1) => (v == null || !Number.isFinite(v) ? '' : String(Number(v.toFixed(d))));
    const mw = plan && plan.kind === 'grid' ? plan.widthM : null, mh = plan && plan.kind === 'grid' ? plan.heightM : null;
    const head = ['point', 'time', 'x', 'y', 'x_m', 'y_m', 'download_mbps', 'upload_mbps', 'latency_ms', 'jitter_ms', 'loss_pct', 'grade', 'device', 'note'];
    const rows = [head.join(',')];
    (walk.points || []).forEach((p, i) => {
      rows.push([
        i + 1, new Date(p.t).toISOString(), num(p.x, 4), num(p.y, 4),
        mw ? num(p.x * mw, 2) : '', mh ? num(p.y * mh, 2) : '',
        num(p.down), num(p.up), num(p.ping), num(p.jitter), num(p.loss),
        grade(p).word, q(p.device || ''), q(p.note || ''),
      ].join(','));
    });
    if (walk.router) rows.push(['router', '', num(walk.router.x, 4), num(walk.router.y, 4), mw ? num(walk.router.x * mw, 2) : '', mh ? num(walk.router.y * mh, 2) : '', '', '', '', '', '', '', '', 'router'].join(','));
    return rows.join('\r\n') + '\r\n';
  }

  /** Latency stats from round-trip times (ms) and lost count. */
  function pingStats(rtts, sent) {
    const ok = rtts.filter((x) => Number.isFinite(x)).slice();
    const lost = sent - ok.length;
    if (!ok.length) return { ping: null, jitter: null, loss: 100, samples: sent };
    const sorted = ok.slice().sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    let j = 0;
    for (let i = 1; i < ok.length; i++) j += Math.abs(ok[i] - ok[i - 1]);
    return { ping: median, jitter: ok.length > 1 ? j / (ok.length - 1) : 0, loss: (lost / sent) * 100, samples: sent };
  }

  return { METRICS, score, rgbAt, cssAt, fmt, grade, idw, reach, field, drawGrid, drawLabels, toCsv, pingStats, clamp };
});
