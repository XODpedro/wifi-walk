'use strict';
// Is this computer on Wi-Fi or on a cable? It matters: on Wi-Fi, every result
// measures two Wi-Fi links (phone -> router -> computer), not just the phone's.
const fs = require('fs');
const { execFile } = require('child_process');

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: 8000, encoding: 'latin1' }, (err, out) => resolve(err ? '' : String(out || '')));
});

const WIFI_NAME = /(wi-?fi|wlan|wireless|wlp|wlx|^wl|airport)/i;

/** 'wifi' | 'cable' | 'hotspot' | 'unknown' for the network adapter with this name. */
async function linkKind(ifName, address) {
  if (!ifName) return 'unknown';
  if (address && /^192\.168\.137\./.test(address)) return 'hotspot';
  try {
    if (process.platform === 'linux') {
      if (fs.existsSync(`/sys/class/net/${ifName}/wireless`) || fs.existsSync(`/sys/class/net/${ifName}/phy80211`)) return 'wifi';
      return fs.existsSync(`/sys/class/net/${ifName}`) ? 'cable' : (WIFI_NAME.test(ifName) ? 'wifi' : 'unknown');
    }
    if (process.platform === 'darwin') {
      // "Hardware Port: Wi-Fi / Device: en0"
      const out = await run('networksetup', ['-listallhardwareports']);
      const blocks = out.split(/\n\s*\n/);
      for (const b of blocks) {
        const port = (b.match(/Hardware Port:\s*(.+)/) || [])[1] || '';
        const dev = (b.match(/Device:\s*(\S+)/) || [])[1] || '';
        if (dev === ifName) return /wi-?fi|airport/i.test(port) ? 'wifi' : 'cable';
      }
      return 'unknown';
    }
    if (process.platform === 'win32') {
      // netsh lists the Wi-Fi adapters by name ("Name : Wi-Fi"); labels change with the language, the name doesn't.
      const out = await run('netsh', ['wlan', 'show', 'interfaces']);
      const names = out.split(/\r?\n/).map((l) => l.match(/^\s*(Name|Nome|Nombre|Nom)\s*:\s*(.+?)\s*$/i)).filter(Boolean).map((m) => m[2]);
      if (names.includes(ifName)) return 'wifi';
      return WIFI_NAME.test(ifName) ? 'wifi' : 'cable';
    }
  } catch {}
  return WIFI_NAME.test(ifName) ? 'wifi' : 'unknown';
}

module.exports = { linkKind };
