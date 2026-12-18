'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };

contextBridge.exposeInMainWorld('ww', {
  meta: () => ipcRenderer.invoke('app:meta'),
  refreshLink: () => ipcRenderer.invoke('link:refresh'),
  planImage: () => ipcRenderer.invoke('plan:image'),
  pickPlan: () => ipcRenderer.invoke('plan:pick'),
  gridPlan: (o) => ipcRenderer.invoke('plan:grid', o),
  setLabels: (l) => ipcRenderer.invoke('plan:labels', l),
  newWalk: (name) => ipcRenderer.invoke('walk:new', name),
  openWalk: (id) => ipcRenderer.invoke('walk:open', id),
  deleteWalk: (id) => ipcRenderer.invoke('walk:delete', id),
  closeWalk: () => ipcRenderer.invoke('walk:close'),
  renameWalk: (n) => ipcRenderer.invoke('walk:rename', n),
  setRouter: (pos) => ipcRenderer.invoke('walk:router', pos),
  deletePoint: (id) => ipcRenderer.invoke('point:delete', id),
  exportPng: (dataUrl) => ipcRenderer.invoke('export:png', dataUrl),
  exportCsv: (csv) => ipcRenderer.invoke('export:csv', csv),
  show: (p) => ipcRenderer.invoke('show', p),
  hotspotOn: () => ipcRenderer.invoke('hotspot:start'),
  hotspotOff: () => ipcRenderer.invoke('hotspot:stop'),
  fixFirewall: () => ipcRenderer.invoke('firewall:fix'),
  openUrl: (u) => ipcRenderer.invoke('open:url', u),
  onState: on('state'), onPhone: on('phone'), onPoint: on('point'), onNetReady: on('net-ready'),
});
