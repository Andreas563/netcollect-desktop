/* ============================== NetBox export ==============================
   The topology as NetBox bulk-import CSV files (Import button on each NetBox list page, or "nbx" scripts),
   in the order NetBox needs them: sites → manufacturers → device roles → device types → devices → VLANs →
   interfaces → IP addresses → cables. Nothing talks to NetBox directly, so no NetBox API token is ever stored here.
   Column names follow NetBox 4.x's import forms (netbox/dcim/forms/bulk_import.py, ipam/forms/bulk_import.py).
   netboxFiles() only needs plain data (see nbModel), so node can test it: web/test-netbox.js */

const NB_MFR = { cisco: 'Cisco', ciscosb: 'Cisco', aruba: 'HPE Aruba Networking', arubacx: 'HPE Aruba Networking', fortinet: 'Fortinet',
  comware: 'H3C', juniper: 'Juniper', extreme: 'Extreme Networks', voss: 'Extreme Networks', unknown: 'Unknown', '': 'Unknown' };
const NB_ROLE = { core: ['Core switch', '3a2f5c'], distribution: ['Distribution switch', '1d5a8f'], access: ['Access switch', '2a8c81'], other: ['Switch', '607d8b'],
  router: ['Router', '7d5cc4'], firewall: ['Firewall', 'b8475e'], ap: ['Access point', '3c82c9'] };

const nbSlug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 100) || 'x';
const nbCell = v => { const s = v === true ? 'true' : v === false ? 'false' : String(v ?? ''); return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const nbCsv = (head, rows) => [head.join(','), ...rows.map(r => head.map(h => nbCell(r[h])).join(','))].join('\r\n') + '\r\n';

/** NetBox interface type from the port name, speed and transceiver */
function nbIfType(name, speed, xcvr, fiber) {
  const n = String(name || '').trim();
  if (/^(trk|lag|port-channel|po|ae|bagg|bridge-aggregation|aggregate|mlt|sharing)\s*\d/i.test(n)) return 'lag';
  if (/^(vlan|vl\d|svi|loopback|lo\d|tunnel|irb|vlanif|mgmt|null|interface-vlan|vme|me\d|em\d|fxp)/i.test(n)) return 'virtual';
  const sp = String(speed || '').toLowerCase(); let mb = parseFloat(sp) || 0;
  if (/g/.test(sp) && mb < 1000) mb *= 1000;
  const x = String(xcvr || '').toUpperCase();
  const optic = fiber || /SFP|QSFP|SR|LR|LC|DAC|FIBER|FIBRE|SX|LX/.test(x);
  if (!mb) {   // from the name
    if (/^(hu|hundredgig|100g|et-)/i.test(n)) mb = 100000; else if (/^(fo|fortygig|40g)/i.test(n)) mb = 40000; else if (/^(twe|twentyfivegig|25g)/i.test(n)) mb = 25000;
    else if (/^(te|tengig|xe-|10g)/i.test(n)) mb = 10000; else if (/^(mgi|mge-|multigig|tw|twogig)/i.test(n)) mb = 2500; else if (/^(gi|gigabit|ge-)/i.test(n)) mb = 1000; else if (/^(fa|fastethernet)/i.test(n)) mb = 100;
  }
  if (mb >= 100000) return '100gbase-x-qsfp28';
  if (mb >= 40000) return '40gbase-x-qsfpp';
  if (mb >= 25000) return '25gbase-x-sfp28';
  if (mb >= 10000) return optic || /^(te|xe-|tengig)/i.test(n) ? '10gbase-x-sfpp' : '10gbase-t';
  if (mb >= 5000) return '5gbase-t';
  if (mb >= 2500) return '2.5gbase-t';
  if (mb >= 1000) return optic ? '1000base-x-sfp' : '1000base-t';
  if (mb >= 100) return '100base-tx';
  return 'other';
}

/**
 * model: { sites: [{ name, description, devices: [device], cables: [cable], vlans: [{ vid, name }] }] }
 *   device: { name, vendor, kind, role, model, partNumber, serial, stub, comments,
 *             ifaces: [{ name, type?, speed, xcvr, fiber, enabled, desc, mode: access|tagged|'', lag }],
 *             ips: [{ address (a.b.c.d/nn), iface, primary }] }
 *   cable:  { a, aPort, b, bPort, label }   (device names; ports as in ifaces, matched loosely)
 * returns { files: [{ name, title, url, csv, rows }], warnings: [text] }
 */
function netboxFiles(model) {
  const warn = [];
  const sites = [], mfrs = new Map(), roles = new Map(), types = new Map(), devices = [], vlans = [], ifaces = [], ips = [], cables = [];
  const key = p => String(p || '').toLowerCase().replace(/\s+/g, '');
  const seenName = new Map(), dupAcross = [];
  const siteNames = new Set();
  for (const s0 of model.sites) {
    // NetBox site names are unique: a second site with the same name gets a number
    let sn = s0.name || 'Site', n = 2; while (siteNames.has(sn.toLowerCase())) sn = `${s0.name} (${n++})`;
    if (sn !== s0.name) warn.push(`Two sites are called “${s0.name}” – the second one is exported as “${sn}”.`);
    siteNames.add(sn.toLowerCase()); const s = { ...s0, name: sn };
    sites.push({ name: s.name, slug: nbSlug(s.name), status: 'active', description: s.description || '' });
    const byName = {};
    for (const d of s.devices) {
      const prev = seenName.get(d.name);
      if (prev && prev !== s.name) dupAcross.push(d.name);
      else if (prev === s.name) { warn.push(`“${d.name}” appears twice in “${s.name}” – the second one is left out.`); continue; }
      seenName.set(d.name, s.name);
      const mfr = NB_MFR[d.vendor || ''] || NB_MFR.unknown; mfrs.set(mfr, { name: mfr, slug: nbSlug(mfr) });
      const [role, color] = NB_ROLE[d.kind && d.kind !== 'switch' ? d.kind : d.role] || NB_ROLE.other; roles.set(role, { name: role, slug: nbSlug(role), color });
      const mdl = String(d.model || '').trim() || 'Unknown model';
      const tk = mfr + '|' + mdl;
      if (!types.has(tk)) types.set(tk, { manufacturer: mfr, model: mdl, slug: nbSlug(mfr + '-' + mdl), part_number: d.partNumber || '', u_height: d.kind === 'ap' ? 0 : 1 });
      devices.push({ name: d.name, role, manufacturer: mfr, device_type: mdl, site: s.name, status: d.stub ? 'planned' : 'active', serial: d.serial || '',
        description: d.stub ? 'Seen via LLDP, not collected' : '', comments: d.comments || '' });
      // interfaces: LAGs first (members point at them), then physical, then virtual
      const seen = new Set(); const list = [];
      const add = i => { const k = key(i.name); if (!i.name || seen.has(k)) return; seen.add(k); list.push(i); };
      for (const i of d.ifaces || []) add(i);
      for (const ip of d.ips || []) if (ip.iface) add({ name: ip.iface, type: 'virtual', enabled: true, desc: ip.ifaceDesc || '' });
      byName[d.name] = { list, seen, ifName: k => list.find(i => key(i.name) === k)?.name };
      const order = t => (t === 'lag' ? 0 : t === 'virtual' ? 2 : 1);
      const rows = list.map(i => ({ ...i, type: i.type || nbIfType(i.name, i.speed, i.xcvr, i.fiber) })).sort((x, y) => order(x.type) - order(y.type));
      const lagNames = new Set(rows.filter(i => i.type === 'lag').map(i => key(i.name)));
      for (const i of rows) ifaces.push({ device: d.name, name: i.name, type: i.type, enabled: i.enabled !== false, description: i.desc || '',
        mode: i.type === 'virtual' ? '' : i.mode || '', lag: i.lag && lagNames.has(key(i.lag)) ? rows.find(r => key(r.name) === key(i.lag)).name : '',
        mgmt_only: false });
      const ipSeen = new Set();
      for (const ip of d.ips || []) {
        if (!/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(ip.address) || ipSeen.has(ip.address)) continue; ipSeen.add(ip.address);
        ips.push({ address: ip.address, status: 'active', device: d.name, interface: ip.iface, is_primary: !!ip.primary, description: ip.primary ? 'Management' : '' });
      }
    }
    for (const v of s.vlans || []) { const vid = +v.vid; if (vid >= 1 && vid <= 4094) vlans.push({ site: s.name, vid, name: String(v.name || '').trim() || `VLAN${vid}`, status: 'active' }); }
    // cables: both ends must be interfaces; an interface takes one cable only
    const used = new Set();
    for (const c of s.cables) {
      const A = byName[c.a], B = byName[c.b]; if (!A || !B) continue;
      const end = (D, dev, port) => {
        if (!port) return null; const k = key(port); let nm = D.ifName(k) || D.list.find(i => i.alt && i.alt.some(x => key(x) === k))?.name;
        if (!nm) { nm = String(port).trim(); D.seen.add(k); D.list.push({ name: nm }); ifaces.push({ device: dev, name: nm, type: nbIfType(nm), enabled: true, description: '', mode: '', lag: '', mgmt_only: false }); }
        return nm;
      };
      const pa = end(A, c.a, c.aPort), pb = end(B, c.b, c.bPort);
      if (!pa || !pb) { warn.push(`Cable ${c.a} ↔ ${c.b} has no port on one side – left out.`); continue; }
      const ka = c.a + '|' + key(pa), kb = c.b + '|' + key(pb);
      if (used.has(ka) || used.has(kb)) { warn.push(`${c.a} ${pa} ↔ ${c.b} ${pb}: the port already has a cable – left out.`); continue; }
      used.add(ka); used.add(kb);
      cables.push({ side_a_site: s.name, side_a_device: c.a, side_a_type: 'dcim.interface', side_a_name: pa,
        side_b_site: s.name, side_b_device: c.b, side_b_type: 'dcim.interface', side_b_name: pb, type: '', status: 'connected', label: c.label || '' });
    }
  }
  if (dupAcross.length) warn.push(`${dupAcross.length} device name(s) are used in more than one site (${dupAcross.slice(0, 6).join(', ')}${dupAcross.length > 6 ? ' …' : ''}). NetBox finds devices by name in the interface, IP and cable files, so rename them or export one site at a time.`);
  const F = (name, title, url, head, rows) => ({ name, title, url, rows: rows.length, csv: nbCsv(head, rows) });
  const files = [
    F('01-sites.csv', 'Sites', 'dcim/sites/import/', ['name', 'slug', 'status', 'description'], sites),
    F('02-manufacturers.csv', 'Manufacturers', 'dcim/manufacturers/import/', ['name', 'slug'], [...mfrs.values()]),
    F('03-device-roles.csv', 'Device roles', 'dcim/device-roles/import/', ['name', 'slug', 'color'], [...roles.values()]),
    F('04-device-types.csv', 'Device types', 'dcim/device-types/import/', ['manufacturer', 'model', 'slug', 'part_number', 'u_height'], [...types.values()]),
    F('05-devices.csv', 'Devices', 'dcim/devices/import/', ['name', 'role', 'manufacturer', 'device_type', 'site', 'status', 'serial', 'description', 'comments'], devices),
    F('06-vlans.csv', 'VLANs', 'ipam/vlans/import/', ['site', 'vid', 'name', 'status'], vlans),
    F('07-interfaces.csv', 'Interfaces', 'dcim/interfaces/import/', ['device', 'name', 'type', 'enabled', 'mode', 'lag', 'mgmt_only', 'description'], ifaces),
    F('08-ip-addresses.csv', 'IP addresses', 'ipam/ip-addresses/import/', ['address', 'status', 'device', 'interface', 'is_primary', 'description'], ips),
    F('09-cables.csv', 'Cables', 'dcim/cables/import/', ['side_a_site', 'side_a_device', 'side_a_type', 'side_a_name', 'side_b_site', 'side_b_device', 'side_b_type', 'side_b_name', 'status', 'label'], cables),
  ].filter(f => f.rows);
  return { files, warnings: [...new Set(warn)] };
}

function netboxReadme(files, warnings, title) {
  return `NETCOLLECT → NetBox import · ${title}\r\n\r\n` +
    'Import the files in this order. In NetBox open the page below, click Import, then either paste the file\r\n' +
    '(Data tab, format CSV) or upload it (File tab). Lines that already exist in NetBox – for example a manufacturer or\r\n' +
    'device type you have from the community device-type library – fail as duplicates: delete those lines first.\r\n\r\n' +
    files.map(f => `  ${f.name.padEnd(22)} ${String(f.rows).padStart(4)} rows   <netbox>/${f.url}`).join('\r\n') + '\r\n\r\n' +
    'Devices seen only via LLDP (not collected) are imported with status "planned".\r\n' +
    'Written for NetBox 4.x. Older versions name some columns differently (3.x: device_role instead of role).\r\n' +
    (warnings.length ? '\r\nCheck before importing:\r\n' + warnings.map(w => '  - ' + w).join('\r\n') + '\r\n' : '');
}

/* ---------- minimal ZIP (stored, no compression) ---------- */
const NB_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function nbZip(entries) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  for (const e of entries) {
    const name = enc.encode(e.name), data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    let crc = 0xffffffff; for (const b of data) crc = NB_CRC[(crc ^ b) & 0xff] ^ (crc >>> 8); crc = (crc ^ 0xffffffff) >>> 0;
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, dt, 2], [12, dd, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]
      .forEach(([o, v, n]) => n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, dt, 2], [14, dd, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]]
      .forEach(([o, v, n]) => n === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    parts.push(new Uint8Array(h.buffer), name, data); central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, entries.length, 2], [10, entries.length, 2], [12, size, 4], [16, off, 4]].forEach(([o, v, n]) => n === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true));
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

/* ---------- from the project to plain data (browser only) ---------- */
function nbModel(siteIds) {
  return { sites: siteIds.map(sid => {
    const s = P.sites.find(x => x.id === sid); const sws = siteSw(sid);
    const devices = sws.map(S => {
      const d = S.data || {}; const ifs = [];
      const pk = new Set([...Object.keys(d.ports || {}), ...Object.keys(d.ifs || {})]);
      for (const k of pk) {
        const p = d.ports?.[k] || {}, i = d.ifs?.[k] || {};
        const nm = p.name || i.port || k;
        ifs.push({ name: nm, alt: [i.port, k].filter(Boolean), speed: i.speed, xcvr: i.xcvr || i.type, fiber: i.fiber, enabled: !(p.shutdown || i.shutdown), desc: p.desc || i.desc || '',
          mode: p.mode === 'access' ? 'access' : p.mode === 'trunk' || (i.tagged || p.tagged || []).length ? 'tagged' : '', lag: p.lag || i.lag || '' });
      }
      const ipl = [];
      for (const l of d.l3?.ifs || []) if (l.ip) ipl.push({ address: l.ip, iface: l.name, primary: !!S.ip && l.ip.split('/')[0] === S.ip, ifaceDesc: l.vname || '' });
      if (S.ip && !ipl.some(x => x.primary)) ipl.push({ address: S.ip + '/32', iface: 'mgmt', primary: true, ifaceDesc: 'Management address (interface not known)' });
      const mn = modelName(S);
      return { name: S.hostname || S.ip || S.id, vendor: S.vendor || 'unknown', kind: S.kind || 'switch', role: S.role || 'other',
        model: mn || S.model || '', partNumber: mn && S.model && mn !== S.model ? S.model : '', serial: d.serial || '', stub: !!S.stub, comments: S.notes || '', ifaces: ifs, ips: ipl };
    });
    const nm = id => { const S = swById(id); return S ? S.hostname || S.ip || S.id : ''; };
    const cables = siteLinks(sid).map(l => ({ a: nm(l.a.sw), aPort: l.a.port, b: nm(l.b.sw), bPort: l.b.port, label: l.label || '' }));
    const vl = {};
    for (const S of sws) for (const [vid, name] of Object.entries(S.data?.vlanDefs || {})) if (!(vid in vl) || (!vl[vid] && name)) vl[vid] = name || '';
    return { name: s.name, description: P.name ? `${P.name} – exported by NETCOLLECT` : 'Exported by NETCOLLECT', devices, cables, vlans: Object.entries(vl).map(([vid, name]) => ({ vid, name })) };
  }) };
}
function netboxDialog() {
  const s = site(); const multi = P.sites.filter(x => siteSw(x.id).length).length > 1;
  const build = all => { const ids = all ? P.sites.filter(x => siteSw(x.id).length).map(x => x.id) : [s.id]; return { ...netboxFiles(nbModel(ids)), title: all ? P.name || 'All sites' : s.name }; };
  let R = build(false);
  const body = () => `
    <p class="muted" style="margin-top:0">CSV files for NetBox's <b>Import</b> pages, in the order NetBox needs them. Nothing is sent to NetBox from here and no NetBox token is stored.</p>
    ${multi ? `<div class="form"><label>Sites</label><select id="nbAll"><option value="0">This site – ${esc(s.name)}</option><option value="1" ${R.title !== s.name ? 'selected' : ''}>All sites</option></select></div>` : ''}
    <table class="tbl" style="width:100%;margin:8px 0"><tr><th>#</th><th>File</th><th style="text-align:right">Rows</th><th>Import page in NetBox</th><th></th></tr>
    ${R.files.map((f, i) => `<tr><td>${i + 1}</td><td>${esc(f.title)}</td><td style="text-align:right">${f.rows}</td><td class="mono" style="font-size:12px">/${esc(f.url)}</td><td style="white-space:nowrap"><button class="btn sm ghost" data-nbcopy="${i}" title="Copy, then paste on NetBox's Import page (Data tab)">Copy</button></td></tr>`).join('')}</table>
    ${R.warnings.length ? `<div class="card" style="border-color:#c98a2b;padding:8px 12px;margin:6px 0;max-height:150px;overflow:auto"><b>Check before importing</b><ul style="margin:4px 0 0 18px;padding:0">${R.warnings.slice(0, 8).map(w => `<li>${esc(w)}</li>`).join('')}${R.warnings.length > 8 ? `<li>… ${R.warnings.length - 8} more in README.txt</li>` : ''}</ul></div>` : ''}
    <p class="muted" style="font-size:12px;margin-bottom:0">For NetBox 4.x. A line that already exists in NetBox (e.g. a device type from the community library) fails as a duplicate – remove it from the file first. Devices only seen via LLDP get status “planned”.</p>`;
  const m = modal({ title: 'Export to NetBox', width: 720, body: body(),
    buttons: [{ label: 'Close' }, { label: 'Download all (.zip)', cls: 'primary', onClick: () => {
      const zip = nbZip([{ name: 'README.txt', data: netboxReadme(R.files, R.warnings, R.title) }, ...R.files.map(f => ({ name: f.name, data: f.csv }))]);
      download(`${safeName(R.title)}-netbox.zip`, new Blob([zip], { type: 'application/zip' }));
      return false;
    } }] });
  const bind = () => {
    const mb = m.el.querySelector('.mb');
    const sel = mb.querySelector('#nbAll'); if (sel) sel.onchange = () => { R = build(sel.value === '1'); mb.innerHTML = body(); bind(); };
    mb.querySelectorAll('[data-nbcopy]').forEach(b => b.onclick = () => { const f = R.files[+b.dataset.nbcopy]; navigator.clipboard?.writeText(f.csv).then(() => toast(`${esc(f.title)} copied – paste it on NetBox's Import page`), () => showFile(f.name, f.csv)); });
  };
  bind();
}

if (typeof module !== 'undefined') module.exports = { netboxFiles, netboxReadme, nbIfType, nbZip, nbSlug };
