'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const api = window.ww;
  const W = window.WW;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DPR = () => window.devicePixelRatio || 1;

  let meta = null, plan = null, walk = null, walks = [], pcLink = 'unknown', phone = null;
  let metric = 'down', mode = null, hover = null, flash = null;
  let planImg = null, planImgKey = null;   // HTMLImageElement of an image plan
  let rect = null;                         // where the plan sits on the canvas (CSS px)

  /* ---------- plan image ---------- */
  async function loadPlanImage() {
    if (!plan || plan.kind !== 'image') { planImg = null; planImgKey = null; return; }
    const key = plan.id + ':' + plan.image;
    if (key === planImgKey) return;
    planImgKey = key;
    const url = await api.planImage();
    if (!url) { planImg = null; return; }
    const img = new Image();
    await new Promise((r) => { img.onload = r; img.onerror = r; img.src = url; });
    if (planImgKey === key) { planImg = img.naturalWidth ? img : null; draw(); }
  }

  /* ---------- drawing ---------- */
  const usable = () => (walk ? walk.points.filter((p) => p[metric] != null && Number.isFinite(p[metric])) : []);

  /** Plan, heatmap, router and points into ctx, with the plan filling r = {x, y, w, h}. */
  function drawScene(ctx, r, opts = {}) {
    const k = opts.scale || 1;
    ctx.save();
    ctx.beginPath(); roundRect(ctx, r.x, r.y, r.w, r.h, 10 * k); ctx.clip();
    if (plan.kind === 'image' && planImg) {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(planImg, r.x, r.y, r.w, r.h);
      // Dim a bright plan a little so the colours read on top of it.
      ctx.fillStyle = 'rgba(13,14,14,0.38)'; ctx.fillRect(r.x, r.y, r.w, r.h);
    } else if (plan.kind === 'grid') {
      ctx.translate(r.x, r.y); W.drawGrid(ctx, { ...plan, labels: [] }, r.w, r.h); ctx.translate(-r.x, -r.y);
    } else { ctx.fillStyle = '#151817'; ctx.fillRect(r.x, r.y, r.w, r.h); }

    // heatmap: a small field of colours, scaled up smoothly
    const pts = usable();
    if (pts.length) {
      const cols = Math.max(20, Math.min(240, Math.round(r.w / (3 * k)))), rows = Math.max(12, Math.round(cols / plan.aspect));
      const data = W.field(pts, metric, cols, rows, plan.aspect, plan.kind === 'image' ? 0.66 : 0.74);
      const off = document.createElement('canvas'); off.width = cols; off.height = rows;
      off.getContext('2d').putImageData(new ImageData(data, cols, rows), 0, 0);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(off, r.x, r.y, r.w, r.h);
    }
    ctx.restore();

    // room labels above the heat
    const fs = Math.max(11 * k, Math.min(17 * k, r.w / 55));
    ctx.save(); ctx.translate(r.x, r.y);
    ctx.font = `600 ${Math.round(fs)}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const l of plan.labels || []) {
      ctx.lineWidth = 4 * k; ctx.strokeStyle = 'rgba(13,14,14,0.75)'; ctx.lineJoin = 'round';
      ctx.strokeText(l.text, l.x * r.w, l.y * r.h);
      ctx.fillStyle = '#c4cbc8'; ctx.fillText(l.text, l.x * r.w, l.y * r.h);
    }
    ctx.restore();

    // router
    if (walk && walk.router) drawRouter(ctx, r.x + walk.router.x * r.w, r.y + walk.router.y * r.h, k);

    // points
    const all = walk ? walk.points : [];
    all.forEach((p, i) => {
      const x = r.x + p.x * r.w, y = r.y + p.y * r.h;
      const s = W.score(metric, p[metric]);
      const hl = (hover && hover.id === p.id) || (flash && flash === p.id);
      const rad = (hl ? 9 : 7.5) * k;
      ctx.beginPath(); ctx.arc(x, y, rad + 2.5 * k, 0, Math.PI * 2); ctx.fillStyle = '#0d0e0e'; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fillStyle = s == null ? '#4b5250' : W.cssAt(s); ctx.fill();
      if (hl) { ctx.beginPath(); ctx.arc(x, y, rad + 6 * k, 0, Math.PI * 2); ctx.strokeStyle = '#d3d8d6'; ctx.lineWidth = 1.5 * k; ctx.stroke(); }
      ctx.fillStyle = '#0d0e0e'; ctx.font = `700 ${Math.round(9 * k)}px ${getComputedStyle(document.body).fontFamily}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), x, y + 0.5 * k);
      // value label
      const txt = W.fmt(metric, p[metric]);
      ctx.font = `600 ${Math.round(11.5 * k)}px ${getComputedStyle(document.body).fontFamily}`;
      const tw = ctx.measureText(txt).width;
      const lx = x + rad + 5 * k, ly = y;
      ctx.fillStyle = 'rgba(13,14,14,0.82)';
      ctx.beginPath(); roundRect(ctx, lx - 3 * k, ly - 8.5 * k, tw + 6 * k, 17 * k, 4 * k); ctx.fill();
      ctx.fillStyle = '#d3d8d6'; ctx.textAlign = 'left'; ctx.fillText(txt, lx, ly + 0.5 * k);
    });
  }

  function drawRouter(ctx, x, y, k) {
    ctx.save();
    ctx.beginPath(); roundRect(ctx, x - 13 * k, y - 13 * k, 26 * k, 26 * k, 7 * k);
    ctx.fillStyle = '#0d0e0e'; ctx.fill(); ctx.lineWidth = 2 * k; ctx.strokeStyle = '#7fb595'; ctx.stroke();
    ctx.strokeStyle = '#7fb595'; ctx.lineCap = 'round'; ctx.lineWidth = 1.8 * k;
    for (const [rr, a] of [[9, 0.8], [5.5, 0.8]]) { ctx.beginPath(); ctx.arc(x, y + 5 * k, rr * k, Math.PI * (1.5 - a / 2), Math.PI * (1.5 + a / 2)); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(x, y + 5 * k, 1.6 * k, 0, Math.PI * 2); ctx.fillStyle = '#7fb595'; ctx.fill();
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function draw() {
    const cv = $('#cv'), st = $('#stage');
    const w = st.clientWidth, h = st.clientHeight, d = DPR();
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!plan) { rect = null; return; }
    // Fit the plan, leaving room for the tools above and the legend below.
    const padX = 28, top = 60, bottom = 100;
    const aw = w - padX * 2, ah = h - top - bottom;
    let pw = aw, ph = aw / plan.aspect;
    if (ph > ah) { ph = ah; pw = ah * plan.aspect; }
    rect = { x: Math.round((w - pw) / 2), y: Math.round(top + (ah - ph) / 2), w: Math.round(pw), h: Math.round(ph) };
    ctx.strokeStyle = '#2c3130'; ctx.lineWidth = 1;
    ctx.beginPath(); roundRect(ctx, rect.x - 0.5, rect.y - 0.5, rect.w + 1, rect.h + 1, 10); ctx.stroke();
    drawScene(ctx, rect);
  }
  new ResizeObserver(() => draw()).observe($('#stage'));

  /* ---------- legend ---------- */
  function renderLegend() {
    const m = W.METRICS[metric];
    $('#legend').hidden = !plan;
    $('#lgTitle').textContent = `${m.label} (${m.unit})${metric === 'ping' || metric === 'loss' ? ' · lower is better' : ' · higher is better'}`;
    const mid = m.log ? Math.sqrt(Math.max(m.bad, 0.1) * Math.max(m.good, 0.1)) : (m.bad + m.good) / 2;
    $('#lgBad').textContent = (m.higher ? '≤ ' : '≥ ') + m.bad;
    $('#lgMid').textContent = Math.round(mid);
    $('#lgGood').textContent = (m.higher ? '≥ ' : '≤ ') + m.good;
  }

  /* ---------- side panel ---------- */
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const date = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });

  function renderSide() {
    $('#walkHead').hidden = !walk; $('#walkBox').hidden = !walk; $('#tools').hidden = !walk;
    $('#empty').hidden = !!plan;
    if (walk) {
      if (document.activeElement !== $('#walkName')) $('#walkName').value = walk.name;
      $('#walkSub').textContent = `${plan.name} · ${date(walk.created)}`;
      $('#tLabel').hidden = false;
      const pts = walk.points;
      $('#ptCount').textContent = pts.length ? pts.length + (pts.length === 1 ? ' point' : ' points') : '';
      const m = W.METRICS[metric];
      $('#points').innerHTML = pts.length ? pts.map((p, i) => {
        const s = W.score(metric, p[metric]);
        const others = ['down', 'up', 'ping', 'loss'].filter((x) => x !== metric).map((x) => `${x === 'down' ? '↓' : x === 'up' ? '↑' : ''}${W.fmt(x, p[x])}${x === 'ping' ? ' ms' : x === 'loss' ? '% loss' : ''}`).join(' · ');
        return `<li data-id="${esc(p.id)}" class="${hover && hover.id === p.id ? 'hl' : ''}${flash === p.id ? ' new' : ''}"><span class="n" style="background:${s == null ? '#4b5250' : W.cssAt(s)}">${i + 1}</span><div><div class="v">${W.fmt(metric, p[metric])}<small>${m.unit}</small></div><div class="o">${esc(others)}</div></div><span class="tm">${time(p.t)}</span><button class="link x" data-del="${esc(p.id)}" title="Remove this point">Remove</button></li>`;
      }).join('') : '<li class="none">No points yet. Scan the QR code, walk to a spot, tap where you are and press Measure here.</li>';
      $('#expPng').disabled = $('#expCsv').disabled = !pts.length;
    }
    $('#walks').innerHTML = walks.length ? walks.map((w) => `<li data-walk="${esc(w.id)}" class="${walk && w.id === walk.id ? 'cur' : ''}"><span class="t">${esc(w.name)}</span><span class="s">${esc(w.planName)} · ${w.count} ${w.count === 1 ? 'point' : 'points'} · ${date(w.updated || w.created)}</span><button class="link x" data-delwalk="${esc(w.id)}">Delete</button></li>`).join('')
      : '<li class="none">Your walks are saved here, so you can compare them later, for example before and after moving the router.</li>';
    $('#newPlan').hidden = !walks.length && !plan;
    renderLinkNote();
    renderLegend();
  }

  function renderLinkNote() {
    const el = $('#linkNote');
    const L = pcLink;
    el.hidden = !L || L === 'unknown';
    if (L === 'wifi') { el.className = 'note warn'; el.innerHTML = '<b>This computer is on Wi-Fi too</b>Each result measures both links: phone to router and router to computer. For a true map of your phone\'s Wi-Fi, plug the computer into the router with a cable.'; }
    else if (L === 'hotspot') { el.className = 'note warn'; el.innerHTML = '<b>Hotspot mode</b>Your phone is on this computer\'s own Wi-Fi, so the map shows this computer\'s hotspot coverage, not your router\'s.'; }
    else if (L === 'cable') { el.className = 'note ok'; el.innerHTML = '<b>Computer on a cable</b>Good: the results show only your phone\'s Wi-Fi.'; }
  }

  function renderPhone() {
    const el = $('#phonePill');
    el.className = 'phonepill' + (phone ? ' on' : '') + (phone && phone.busy ? ' busy' : '');
    $('#phoneTxt').textContent = !phone ? 'No phone yet' : phone.busy ? `${phone.name} · measuring ${phone.busy}…` : `${phone.name} connected`;
  }

  /* ---------- canvas interaction ---------- */
  const cv = $('#cv');
  function planPos(e) {
    if (!rect) return null;
    const b = cv.getBoundingClientRect();
    const x = (e.clientX - b.left - rect.x) / rect.w, y = (e.clientY - b.top - rect.y) / rect.h;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y, px: e.clientX - b.left, py: e.clientY - b.top } : null;
  }
  function pointAt(px, py) {
    if (!walk || !rect) return null;
    let best = null, bd = 14;
    for (const p of walk.points) { const d = Math.hypot(rect.x + p.x * rect.w - px, rect.y + p.y * rect.h - py); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  function labelAt(px, py) {
    if (!plan || !rect) return -1;
    return (plan.labels || []).findIndex((l) => Math.abs(rect.x + l.x * rect.w - px) < 50 && Math.abs(rect.y + l.y * rect.h - py) < 12);
  }
  cv.addEventListener('mousemove', (e) => {
    if (mode) return;
    const b = cv.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    const p = pointAt(px, py);
    if ((p && p.id) !== (hover && hover.id)) { hover = p; draw(); renderSide(); }
    const tip = $('#tip');
    if (!p) { tip.hidden = true; return; }
    const g = W.grade(p), i = walk.points.indexOf(p) + 1;
    tip.innerHTML = `<b>Point ${i}</b> <span class="g ${g.cls}">${g.word}</span><br>↓ ${W.fmt('down', p.down)} Mb/s · ↑ ${W.fmt('up', p.up)} Mb/s<br>${W.fmt('ping', p.ping)} ms latency · ${W.fmt('ping', p.jitter)} ms jitter · ${W.fmt('loss', p.loss)}% loss`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(px + 16, b.width - tw - 10) + 'px'; tip.style.top = (py + 16) + 'px';
  });
  cv.addEventListener('mouseleave', () => { $('#tip').hidden = true; if (hover) { hover = null; draw(); renderSide(); } });
  cv.addEventListener('click', async (e) => {
    const pos = planPos(e);
    if (mode === 'router') {
      if (!pos) return;
      apply(await api.setRouter({ x: pos.x, y: pos.y })); setMode(null); return;
    }
    if (mode === 'label') {
      if (!pos) return;
      const i = labelAt(pos.px, pos.py);
      openLabelInput(pos, i);
      return;
    }
  });

  function setMode(m) {
    mode = mode === m ? null : m;
    $('#tRouter').classList.toggle('on', mode === 'router');
    $('#tLabel').classList.toggle('on', mode === 'label');
    $('#stage').classList.toggle('pick', !!mode);
    $('#toolHint').textContent = mode === 'router' ? 'Click where your router is' + (walk && walk.router ? ' (or press Mark router again to keep it)' : '')
      : mode === 'label' ? 'Click to name a room, or click a name to change it. Leave it empty to remove it.' : '';
    if (!mode) $('#labelIn').hidden = true;
    $('#tip').hidden = true;
  }
  $('#tRouter').onclick = () => setMode('router');
  $('#tLabel').onclick = () => setMode('label');

  let labelEdit = null;
  function openLabelInput(pos, idx) {
    const f = $('#labelIn'), inp = $('#labelTxt');
    const l = idx >= 0 ? plan.labels[idx] : null;
    labelEdit = { idx, x: l ? l.x : pos.x, y: l ? l.y : pos.y };
    f.style.left = (l ? rect.x + l.x * rect.w : pos.px) + 'px'; f.style.top = (l ? rect.y + l.y * rect.h : pos.py) + 'px';
    f.hidden = false; inp.value = l ? l.text : ''; inp.focus(); inp.select();
  }
  async function saveLabel() {
    if (!labelEdit) return;
    const e = labelEdit; labelEdit = null;
    $('#labelIn').hidden = true;
    const text = $('#labelTxt').value.trim();
    const labels = (plan.labels || []).slice();
    if (e.idx >= 0) { if (text) labels[e.idx] = { ...labels[e.idx], text }; else labels.splice(e.idx, 1); }
    else if (text) labels.push({ x: e.x, y: e.y, text });
    else return;
    apply(await api.setLabels(labels));
  }
  $('#labelIn').onsubmit = (e) => { e.preventDefault(); saveLabel(); };
  $('#labelTxt').addEventListener('blur', () => saveLabel());
  $('#labelTxt').addEventListener('keydown', (e) => { if (e.key === 'Escape') { labelEdit = null; $('#labelIn').hidden = true; } });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#gridBox').hidden) { $('#gridBox').hidden = true; return; }
    if (!$('#planBox').hidden) { $('#planBox').hidden = true; return; }
    if (mode) setMode(null);
  });

  /* ---------- side panel actions ---------- */
  $('#metric').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    metric = b.dataset.m;
    for (const x of $('#metric').children) x.classList.toggle('on', x === b);
    draw(); renderSide();
  });
  $('#points').addEventListener('click', async (e) => {
    const d = e.target.closest('[data-del]');
    if (d) apply(await api.deletePoint(d.dataset.del));
  });
  $('#points').addEventListener('mouseover', (e) => {
    const li = e.target.closest('li[data-id]'); const p = li && walk.points.find((x) => x.id === li.dataset.id);
    if ((p && p.id) !== (hover && hover.id)) { hover = p || null; draw(); }
  });
  $('#points').addEventListener('mouseleave', () => { if (hover) { hover = null; draw(); } });
  $('#walks').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-delwalk]');
    if (del) {
      e.stopPropagation();
      if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Delete?'; setTimeout(() => { del.classList.remove('sure'); del.textContent = 'Delete'; }, 3000); return; }
      apply(await api.deleteWalk(del.dataset.delwalk)); return;
    }
    const li = e.target.closest('[data-walk]');
    if (li && !(walk && li.dataset.walk === walk.id)) apply(await api.openWalk(li.dataset.walk));
  });
  $('#walkName').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = walk.name; e.target.blur(); } });
  $('#walkName').addEventListener('blur', async (e) => { if (walk && e.target.value.trim() && e.target.value.trim() !== walk.name) apply(await api.renameWalk(e.target.value)); else if (walk) e.target.value = walk.name; });
  $('#newWalk').onclick = async () => apply(await api.newWalk());

  // plans
  const openGrid = () => { $('#planBox').hidden = true; $('#gridBox').hidden = false; $('#gW').focus(); $('#gW').select(); };
  const pickImage = async () => {
    $('#planBox').hidden = true;
    const r = await api.pickPlan();
    if (r && r.error) { alert(r.error); return; }
    if (r && !r.cancelled) apply(r);
  };
  $('#ePick').onclick = pickImage; $('#pPick').onclick = pickImage;
  $('#eGrid').onclick = openGrid; $('#pGrid').onclick = openGrid;
  $('#pNo').onclick = () => { $('#planBox').hidden = true; };
  $('#newPlan').onclick = () => { $('#planBox').hidden = false; };
  $('#gNo').onclick = () => { $('#gridBox').hidden = true; };
  $('#gridForm').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api.gridPlan({ widthM: +$('#gW').value, heightM: +$('#gH').value, name: $('#gName').value.trim() });
    $('#gridBox').hidden = true; $('#gName').value = '';
    apply(r);
    setMode('label');
  };

  /* ---------- export ---------- */
  function exportCanvas() {
    const k = 2, pad = 28 * k, head = 64 * k, foot = 70 * k;
    const pw = Math.round(Math.min(1800, Math.max(1000, planImg ? planImg.naturalWidth : 1400))), ph = Math.round(pw / plan.aspect);
    const c = document.createElement('canvas');
    c.width = pw + pad * 2; c.height = ph + head + foot + pad;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0d0e0e'; ctx.fillRect(0, 0, c.width, c.height);
    const ff = getComputedStyle(document.body).fontFamily;
    ctx.fillStyle = '#d3d8d6'; ctx.font = `600 ${22 * k}px ${ff}`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.fillText(walk.name, pad, pad + 20 * k);
    const m = W.METRICS[metric];
    ctx.fillStyle = '#7b8381'; ctx.font = `${13 * k}px ${ff}`;
    const linkTxt = walk.pcLink === 'wifi' ? ' · computer on Wi-Fi (both links measured)' : walk.pcLink === 'cable' ? ' · computer on a cable' : walk.pcLink === 'hotspot' ? " · computer's own hotspot" : '';
    ctx.fillText(`${plan.name} · ${new Date(walk.created).toLocaleDateString()} · ${walk.points.length} points · ${m.label} in ${m.unit}${linkTxt}`, pad, pad + 44 * k);
    drawScene(ctx, { x: pad, y: head + pad * 0.6, w: pw, h: ph }, { scale: k });
    // legend
    const ly = head + pad * 0.6 + ph + 26 * k;
    const g = ctx.createLinearGradient(pad, 0, pad + 260 * k, 0);
    g.addColorStop(0, '#cf8383'); g.addColorStop(0.5, '#c7a464'); g.addColorStop(1, '#7fb595');
    ctx.fillStyle = g; ctx.beginPath(); roundRect(ctx, pad, ly, 260 * k, 9 * k, 4.5 * k); ctx.fill();
    ctx.fillStyle = '#7b8381'; ctx.font = `${12 * k}px ${ff}`;
    ctx.textAlign = 'left'; ctx.fillText($('#lgBad').textContent + ' ' + m.unit, pad, ly + 28 * k);
    ctx.textAlign = 'right'; ctx.fillText($('#lgGood').textContent + ' ' + m.unit, pad + 260 * k, ly + 28 * k);
    ctx.fillStyle = '#4b5250'; ctx.fillText('Made with Wi-Fi Walk · github.com/XODpedro/wifi-walk', c.width - pad, ly + 28 * k);
    return c;
  }
  const expMsg = (r) => { $('#expMsg').textContent = r && r.ok ? 'Saved.' : r && r.error ? r.error : ''; if (r && r.ok) setTimeout(() => { $('#expMsg').textContent = ''; }, 4000); };
  $('#expPng').onclick = async () => { if (!walk || !walk.points.length) return; expMsg(await api.exportPng(exportCanvas().toDataURL('image/png'))); };
  $('#expCsv').onclick = async () => { if (!walk) return; expMsg(await api.exportCsv(W.toCsv(walk, plan))); };

  /* ---------- phone link ---------- */
  let lastUrl = null;
  function renderLink(link) {
    if (!link || !link.url) {
      $('#qr').className = 'qr off'; $('#qr').textContent = meta && meta.error ? meta.error : link === null ? 'Starting…' : 'Not connected to a network. Join Wi-Fi to use your phone.';
      $('#url').textContent = ''; lastUrl = null; return;
    }
    if (link.pcLink) { pcLink = link.pcLink; renderLinkNote(); }
    const hsOn = !!link.hotspot;
    $('#normBox').hidden = hsOn; $('#hsBox').hidden = !hsOn;
    const key = link.url + (hsOn ? '|' + link.hotspot.ssid + '|' + link.hotspot.passphrase : '');
    if (key === lastUrl) return;
    lastUrl = key;
    if (hsOn) {
      $('#hsQr').innerHTML = link.hotspot.qr; $('#hsSsid').textContent = link.hotspot.ssid; $('#hsPass').textContent = link.hotspot.passphrase;
      $('#hsUrlQr').innerHTML = link.qr; $('#hsUrl').textContent = link.url.replace(/\?k=.*/, '');
      return;
    }
    $('#qr').className = 'qr'; $('#qr').innerHTML = link.qr;
    $('#url').textContent = link.url.replace(/\?k=.*/, '');
  }
  setInterval(async () => renderLink(await api.refreshLink()), 15000);
  $('#fwBtn').onclick = async () => {
    $('#fwMsg').textContent = 'Windows will ask you to allow this…';
    const r = await api.fixFirewall();
    $('#fwMsg').textContent = r.ok ? 'Done. Scan the code again on your phone.' : r.error === 'Cancelled' ? 'Cancelled.' : r.error;
  };
  $('#hsOn').onclick = async () => {
    $('#hsOn').disabled = true; $('#hsMsg').textContent = 'Starting the hotspot…';
    const r = await api.hotspotOn();
    $('#hsOn').disabled = false;
    if (r.error) { $('#hsMsg').textContent = r.error; return; }
    $('#hsMsg').textContent = ''; renderLink(r.link);
  };
  $('#hsOff').onclick = async () => {
    $('#hsOff').disabled = true;
    const r = await api.hotspotOff();
    $('#hsOff').disabled = false; lastUrl = null; renderLink(r.link);
  };

  /* ---------- state ---------- */
  function apply(s) {
    if (!s) return;
    const planChanged = (s.plan && s.plan.id) !== (plan && plan.id);
    plan = s.plan; walk = s.walk; walks = s.walks || walks; if (s.pcLink) pcLink = s.pcLink;
    if (planChanged && mode) setMode(null);
    if (!walk && hover) hover = null;
    loadPlanImage();
    renderSide(); draw();
  }
  api.onState(apply);
  api.onPhone((p) => { phone = p; renderPhone(); });
  api.onPoint((id) => {
    flash = id; renderSide(); draw();
    const li = document.querySelector(`#points li[data-id="${CSS.escape(id)}"]`); if (li) li.scrollIntoView({ block: 'nearest' });
    setTimeout(() => { if (flash === id) { flash = null; draw(); } }, 2200);
  });
  api.onNetReady((r) => { if (meta) meta.error = r.error; renderLink(r.link); });

  (async () => {
    meta = await api.meta();
    document.body.classList.add(meta.platform === 'darwin' ? 'mac' : meta.platform === 'win32' ? 'win' : 'linux');
    $('#ver').textContent = 'v' + meta.version;
    $('#fw').hidden = meta.platform !== 'win32';
    $('#hsOffer').hidden = meta.platform !== 'win32';
    $('#isoTxt').hidden = meta.platform === 'win32';
    phone = meta.phone; renderPhone();
    renderLink(meta.link);
    apply(meta);
  })();
})();
