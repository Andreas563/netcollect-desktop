/* ---------- MAC vendor lookup (IEEE registry, generated into OUI_DATA at build time) ---------- */
const OUI_TYPES = {
  network: 'Network equipment', firewall: 'Firewall / security', wifi: 'Wi-Fi', phone: 'IP phone / UC', camera: 'Camera / access control',
  printer: 'Printer', server: 'Server', virtual: 'Virtual machine', pc: 'PC / NIC', mobile: 'Phone / tablet / consumer', iot: 'IoT / building / industrial',
  av: 'Audio-video', ups: 'UPS / power', storage: 'Storage'
};
const OUI_ICON = { network: '⇄', firewall: '🛡', wifi: '📶', phone: '☎', camera: '📷', printer: '🖨', server: '🖥', virtual: '◫', pc: '💻', mobile: '📱', iot: '⚙', av: '🔊', ups: '🔋', storage: '🗄' };
let OUI_MAP = null;
function ouiLoad() {
  if (OUI_MAP) return OUI_MAP;
  OUI_MAP = { 6: new Map(), 7: new Map(), 9: new Map(), vendors: 0, prefixes: 0 };
  const src = typeof OUI_DATA === 'string' ? OUI_DATA : '';
  for (const line of src.split('\n')) {
    const f = line.split('\t'); if (f.length < 3) continue;
    const v = { name: f[0], type: f[1] }; OUI_MAP.vendors++;
    [[2, 6], [3, 7], [4, 9]].forEach(([i, w]) => { const s = f[i] || ''; for (let p = 0; p + w <= s.length; p += w) { OUI_MAP[w].set(s.substr(p, w), v); OUI_MAP.prefixes++; } });
  }
  return OUI_MAP;
}
/** { name, type, typeLabel, random } for a MAC address, or null */
function macVendor(mac) {
  const h = String(mac || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (h.length < 6) return null;
  const M = ouiLoad();
  const v = M[9].get(h.slice(0, 9)) || M[7].get(h.slice(0, 7)) || M[6].get(h.slice(0, 6));
  if (v) return { name: v.name, type: v.type, typeLabel: OUI_TYPES[v.type] || v.type, random: false };
  // second-lowest bit of the first byte: locally administered (randomised / private Wi-Fi address, VMs, containers)
  if (parseInt(h.slice(0, 2), 16) & 2) return { name: 'Private / random MAC', type: 'random', typeLabel: 'Locally administered address', random: true };
  return null;
}
function macVendorHtml(mac, withType = true) {
  const v = macVendor(mac); if (!v) return mac ? '<span class="dim">unknown vendor</span>' : '';
  return `<span title="${esc(v.typeLabel)}">${OUI_ICON[v.type] ? OUI_ICON[v.type] + ' ' : ''}${esc(v.name)}</span>${withType && !v.random ? ` <span class="muted">· ${esc(v.typeLabel)}</span>` : ''}`;
}
/** device MAC: base MAC from the collected output, else bridge MAC, else MAC from LLDP/scan */
/** NETCOLLECT vendor key (for the vendor field) from a MAC vendor */
function ouiToVendor(v) { if (!v) return ''; return /\bh3c\b/i.test(v.name) ? 'comware' : /aruba|^hp/i.test(v.name) ? 'aruba' : /^cisco/i.test(v.name) ? 'cisco' : /fortinet/i.test(v.name) ? 'fortinet' : /^juniper/i.test(v.name) ? 'juniper' : /^extreme networks/i.test(v.name) ? 'extreme' : ''; }
function devMac(sw) { return sw?.data?.baseMac || [...swMacs(sw)][0] || normMac(sw?.mac) || ''; }
