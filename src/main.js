'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, session, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');
const { MeasureServer } = require('./core/server');
const { Store } = require('./core/store');
const { lanAddresses } = require('./core/util');
const { linkKind } = require('./core/link');
const hotspot = require('./core/hotspot');

const BG = '#0d0e0e';
const TCP_PORT = 47831;
const FAKE = !!process.env.WIFIWALK_FAKE;
let win = null, srv = null, store = null, settings = null;
let plan = null, walk = null;       // what the window shows and the phone measures into
let pcLink = 'unknown', netError = null;

// A separate profile: for tests, and so fake mode never touches real walks.
if (process.env.WIFIWALK_PROFILE) app.setPath('userData', path.resolve(process.env.WIFIWALK_PROFILE));
else if (FAKE) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'wifiwalk-fake-')));

// A short log in the data folder, to see what happened if the window never shows.
let logFile = null;
function log(...a) {
  try {
    if (!logFile) { logFile = path.join(app.getPath('userData'), 'log.txt'); if (fs.existsSync(logFile) && fs.statSync(logFile).size > 200_000) fs.rmSync(logFile); }
    fs.appendFileSync(logFile, `${new Date().toISOString()} [${process.pid}] ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
  } catch {}
}
process.on('uncaughtException', (e) => log('uncaught', e));
process.on('unhandledRejection', (e) => log('unhandled', e));

const firstCopy = app.requestSingleInstanceLock();
log('start', { version: app.getVersion(), firstCopy, platform: process.platform, fake: FAKE });
if (!firstCopy) app.quit();
// Opening Wi-Fi Walk again brings the running window back, even if it was hidden or minimized.
app.on('second-instance', () => {
  log('second-instance');
  if (!win || win.isDestroyed()) { if (store) createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
});

/* ---------- settings ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; } }
function saveSettings() { try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch {} }
function computerName() {
  const kind = process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'PC' : 'computer';
  const host = os.hostname().replace(/\.local$/, '');
  return /^(desktop|laptop)-[a-z0-9]+$/i.test(host) || !host ? `your ${kind}` : host;
}

/* ---------- window ---------- */
function createWindow() {
  const mac = process.platform === 'darwin';
  win = new BrowserWindow({
    width: 1180, height: 760, minWidth: 900, minHeight: 600,
    title: 'Wi-Fi Walk', backgroundColor: BG, show: false,
    titleBarStyle: mac ? 'hiddenInset' : 'hidden',
    titleBarOverlay: mac ? false : { color: BG, symbolColor: '#8a918f', height: 44 },
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => { win.show(); log('window shown'); });
  // Fallback: show it even if the page is slow to paint.
  setTimeout(() => { if (win && !win.isDestroyed() && !win.isVisible()) { log('show fallback'); win.show(); } }, 4000);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}
const push = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

/* ---------- walks ---------- */
function state() {
  return { plan, walk, walks: store.walks(), pcLink };
}
const pushState = () => push('state', state());

function openWalk(w) {
  const p = w && store.plan(w.planId);
  if (!w || !p) { plan = null; walk = null; settings.current = null; saveSettings(); return; }
  walk = w; plan = p;
  settings.current = w.id; saveSettings();
}

/** What the phone needs to draw the plan and the points measured so far. */
function phoneState() {
  return {
    name: computerName(), pcLink,
    plan: plan ? { id: plan.id, rev: plan.rev, kind: plan.kind, name: plan.name, aspect: plan.aspect, widthM: plan.widthM, heightM: plan.heightM, labels: plan.labels || [] } : null,
    walk: walk ? { id: walk.id, name: walk.name, router: walk.router, points: walk.points.map(({ id, x, y, down, up, ping, jitter, loss }) => ({ id, x, y, down, up, ping, jitter, loss })) } : null,
  };
}

/* ---------- phone link ---------- */
const qrSvg = (text) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0d0e0e', light: '#d3d8d6' } });
let hs = null;   // hotspot state while this PC shares its own Wi-Fi: { ssid, passphrase, ip, startedByUs }

async function phoneInfo() {
  const addrs = lanAddresses();
  const a = hs && hs.ip ? { address: hs.ip, name: 'hotspot' } : addrs[0];
  if (!a || !srv || !srv.port) { pcLink = 'unknown'; return { url: null, qr: null, addresses: [], pcLink }; }
  pcLink = hs ? 'hotspot' : process.env.WIFIWALK_FAKE_LINK || (FAKE ? 'cable' : await linkKind(a.name, a.address));
  const url = `http://${a.address}:${srv.port}/?k=${srv.phoneKey}`;
  const out = { url, qr: await qrSvg(url), ip: a.address, addresses: addrs.map((x) => x.address), pcLink };
  if (hs) out.hotspot = { ssid: hs.ssid, passphrase: hs.passphrase, qr: await qrSvg(hotspot.wifiQrText(hs.ssid, hs.passphrase)) };
  return out;
}

/** The address of this PC on its own hotspot (Windows uses 192.168.137.1). */
async function hotspotIp() {
  if (process.env.WIFIWALK_FAKE_HOTSPOT) return lanAddresses()[0] ? lanAddresses()[0].address : null;
  for (let i = 0; i < 20; i++) {
    const a = lanAddresses().find((x) => /^192\.168\.137\./.test(x.address));
    if (a) return a.address;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/* ---------- start-up ---------- */
async function startNetwork() {
  srv = new MeasureServer({ getState: phoneState, getPlanImage: () => (plan ? store.planImage(plan) : null) });
  srv.on('phone', (p) => push('phone', p));
  srv.on('result', (r) => {
    if (!walk) return;
    const { replace, ...pt } = r;
    pt.pcLink = pcLink;
    const i = replace ? walk.points.findIndex((p) => p.id === replace) : -1;
    if (i >= 0) walk.points[i] = pt; else walk.points.push(pt);
    if (!walk.pcLink) walk.pcLink = pcLink;
    store.saveWalk(walk);
    log('point', { down: pt.down, up: pt.up, ping: pt.ping, loss: pt.loss });
    pushState(); push('point', pt.id);
  });
  srv.on('undo', (id) => {
    if (!walk || !walk.points.length) return;
    const i = id ? walk.points.findIndex((p) => p.id === id) : walk.points.length - 1;
    if (i < 0) return;
    walk.points.splice(i, 1); store.saveWalk(walk); pushState();
  });
  setInterval(() => push('phone', srv.phoneStatus()), 3000);
  try { await srv.listen(TCP_PORT); } catch (e) { netError = 'Could not open port ' + TCP_PORT + ': ' + e.message; }
}

/* ---------- IPC ---------- */
ipcMain.handle('app:meta', async () => ({
  platform: process.platform, version: app.getVersion(), fake: FAKE, ...state(),
  phone: srv ? srv.phoneStatus() : null, link: srv && srv.port ? await phoneInfo() : null, error: netError,
}));
ipcMain.handle('link:refresh', () => phoneInfo());
ipcMain.handle('plan:image', () => {
  const img = plan && store.planImage(plan);
  return img ? `data:${img.mime};base64,${img.data.toString('base64')}` : null;
});

ipcMain.handle('plan:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a floor plan', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return { cancelled: true };
  const file = r.filePaths[0];
  let img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return { error: "That file couldn't be opened as a picture. Try a PNG or JPG." };
  // Big phone photos are scaled down: the phone has to load the plan too.
  let { width, height } = img.getSize();
  const MAX = 2400;
  if (Math.max(width, height) > MAX) { img = img.resize(width >= height ? { width: MAX, quality: 'best' } : { height: MAX, quality: 'best' }); ({ width, height } = img.getSize()); }
  const png = /\.png$/i.test(file);
  const data = png ? img.toPNG() : img.toJPEG(88);
  const p = store.addImagePlan(path.basename(file).replace(/\.[^.]+$/, ''), { data, ext: png ? 'png' : 'jpg', width, height });
  openWalk(store.newWalk(p)); log('image plan', { width, height });
  return state();
});
ipcMain.handle('plan:grid', (_e, o) => {
  const p = store.addGridPlan(o && o.name, o && o.widthM, o && o.heightM);
  openWalk(store.newWalk(p));
  return state();
});
ipcMain.handle('plan:labels', (_e, labels) => {
  if (!plan) return state();
  plan = store.setLabels(plan, labels);
  return state();
});
ipcMain.handle('walk:new', (_e, name) => { if (plan) openWalk(store.newWalk(plan, name)); return state(); });
ipcMain.handle('walk:open', (_e, id) => { const w = store.walk(id); if (w) openWalk(w); return state(); });
ipcMain.handle('walk:delete', (_e, id) => {
  store.deleteWalk(id);
  if (walk && walk.id === id) { const next = store.walks()[0]; openWalk(next ? store.walk(next.id) : null); }
  return state();
});
ipcMain.handle('walk:close', () => { openWalk(null); return state(); });
ipcMain.handle('walk:rename', (_e, name) => {
  const n = String(name || '').trim().slice(0, 60);
  if (walk && n) { walk.name = n; store.saveWalk(walk); }
  return state();
});
ipcMain.handle('walk:router', (_e, pos) => {
  if (!walk) return state();
  walk.router = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? { x: Math.max(0, Math.min(1, pos.x)), y: Math.max(0, Math.min(1, pos.y)) } : null;
  store.saveWalk(walk);
  return state();
});
ipcMain.handle('point:delete', (_e, id) => {
  if (!walk) return state();
  walk.points = walk.points.filter((p) => p.id !== id); store.saveWalk(walk);
  return state();
});

const safeFile = (s) => String(s || 'walk').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 80) || 'walk';
ipcMain.handle('export:png', async (_e, dataUrl) => {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return { error: 'Nothing to export' };
  const r = await dialog.showSaveDialog(win, { title: 'Save heatmap as PNG', defaultPath: path.join(app.getPath('documents'), `Wi-Fi Walk - ${safeFile(walk && walk.name)}.png`), filters: [{ name: 'PNG image', extensions: ['png'] }] });
  if (r.canceled || !r.filePath) return { cancelled: true };
  fs.writeFileSync(r.filePath, Buffer.from(dataUrl.slice(22), 'base64'));
  return { ok: true, path: r.filePath };
});
ipcMain.handle('export:csv', async (_e, csv) => {
  if (typeof csv !== 'string') return { error: 'Nothing to export' };
  const r = await dialog.showSaveDialog(win, { title: 'Save points as CSV', defaultPath: path.join(app.getPath('documents'), `Wi-Fi Walk - ${safeFile(walk && walk.name)}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return { cancelled: true };
  fs.writeFileSync(r.filePath, csv, 'utf8');
  return { ok: true, path: r.filePath };
});
ipcMain.handle('show', (_e, p) => { if (typeof p === 'string' && /\.(png|csv)$/i.test(p) && fs.existsSync(p)) shell.showItemInFolder(p); });

ipcMain.handle('hotspot:start', async () => {
  const r = await hotspot.run('start');
  log('hotspot start', { ok: r.ok, error: r.error, detail: r.detail, state: r.state });
  if (!r.ok) return { error: hotspot.explain(r) };
  const ip = await hotspotIp();
  if (!ip) { if (r.startedByUs) hotspot.run('stop'); return { error: "The hotspot started, but this computer didn't get its address on it. Try again." }; }
  hs = { ssid: r.ssid, passphrase: r.passphrase, ip, startedByUs: !!r.startedByUs };
  const link = await phoneInfo(); pushState();
  return { link };
});
ipcMain.handle('hotspot:stop', async () => {
  const mine = hs && hs.startedByUs;
  hs = null;
  if (mine) { const r = await hotspot.run('stop'); log('hotspot stop', { ok: r.ok, error: r.error }); }
  const link = await phoneInfo(); pushState();
  return { link };
});
// Windows: let devices on the local network reach Wi-Fi Walk. Removes old rules for this
// exe first (a dismissed firewall prompt leaves a "block" rule, and block always wins).
ipcMain.handle('firewall:fix', async () => {
  if (process.platform !== 'win32') return { error: 'Only needed on Windows' };
  const exe = process.execPath;
  if (/["%&|<>^\r\n]/.test(exe)) return { error: 'Unusual install path' };
  const script = path.join(os.tmpdir(), 'wifiwalk-firewall.cmd');
  fs.writeFileSync(script, [
    '@echo off',
    `netsh advfirewall firewall delete rule name=all program="${exe}"`,
    `netsh advfirewall firewall add rule name="Wi-Fi Walk" dir=in action=allow program="${exe}" enable=yes profile=any remoteip=localsubnet protocol=tcp`,
  ].join('\r\n'));
  const { execFile } = require('child_process');
  return new Promise((resolve) => {
    // Windows asks the person to approve (UAC); nothing happens without their yes.
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `try { $p = Start-Process -FilePath '${script.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode } catch { exit 1223 }`], { windowsHide: true }, (err) => {
      try { fs.rmSync(script, { force: true }); } catch {}
      log('firewall fix', err ? String(err.code) : 'ok');
      resolve(err ? { error: err.code === 1223 ? 'Cancelled' : 'Could not change the firewall' } : { ok: true });
    });
  });
});
ipcMain.handle('open:url', (_e, url) => { if (/^https:\/\/github\.com\/XODpedro\//.test(url)) shell.openExternal(url); });

/* ---------- app ---------- */
// The window itself never talks to the network; the phone talks to the server in this process.
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-background-networking');

app.whenReady().then(async () => {
  if (!firstCopy) return;
  settings = loadSettings();
  store = new Store(app.getPath('userData'));
  if (FAKE && !store.walks().length) { const f = require('./core/fake').seed(store); settings.current = f.walk.id; }
  const w = settings.current && store.walk(settings.current);
  if (w) openWalk(w);
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  log('ready', { walk: walk && walk.id });
  // Window first, so it always appears; the network starts right after.
  createWindow();
  try { await startNetwork(); log('network', { port: srv.port, error: netError, addresses: lanAddresses().map((a) => a.name + ' ' + a.address) }); }
  catch (e) { netError = String(e.message || e); log('network failed', e); }
  const link = srv && srv.port ? await phoneInfo() : null;
  log('link', { pcLink });
  push('net-ready', { link, error: netError });
  pushState();
});
app.on('window-all-closed', () => {
  log('quit');
  // Turn off the hotspot if Wi-Fi Walk turned it on.
  let stopping = null;
  if (hs && hs.startedByUs) { hs = null; stopping = hotspot.run('stop', 8000); }
  try { if (srv) srv.close(); } catch (e) { log('stop failed', e); }
  if (stopping) { stopping.finally(() => app.quit()); setTimeout(() => app.exit(0), 9000).unref(); return; }
  app.quit();
  // Never stay running without a window.
  setTimeout(() => app.exit(0), 1500).unref();
});
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
