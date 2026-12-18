'use strict';
const os = require('os');

/** LAN IPv4 addresses, best guess first. */
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (/^169\.254\./.test(a.address)) continue; // no DHCP
      // Virtual adapters (VPN, VirtualBox, WSL, Docker) go last.
      // Windows' own hotspot (192.168.137.x) also goes last: phones only use it in hotspot mode.
      const virtual = /(vbox|virtual|vmware|vethernet|wsl|docker|br-|veth|utun|tun|tap|zerotier|tailscale|hamachi|loopback)/i.test(name) || /^192\.168\.137\./.test(a.address);
      const priv = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      out.push({ name, address: a.address, netmask: a.netmask, score: (virtual ? 0 : 2) + (priv ? 1 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

module.exports = { lanAddresses };
