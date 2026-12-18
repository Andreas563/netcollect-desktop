/* =====================================================================================
   Device identity, duplicate merge, removed-device list and multi-select / bulk actions
   ===================================================================================== */

/* ---------- identity ---------- */
function newUuid() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) { }
  const b = new Uint8Array(16); crypto.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const normSerial = s => { const v = String(s || '').trim().toUpperCase(); return !v || v.length < 4 || /^(N\/?A|NONE|UNKNOWN|NOT ?SET|0+|-+|X+)$/.test(v) ? '' : v; };
const devSerial = sw => normSerial(sw?.serial || sw?.data?.serial);
const devBaseMac = sw => sw?.data?.baseMac || '';

/** every device gets a unique UUID; serial number and base MAC are kept on the device itself */
function ensureIdentity() {
  const seen = new Set();
  for (const sw of P.switches) {
    if (!sw.uuid || seen.has(sw.uuid)) sw.uuid = isUuid(sw.id) && !seen.has(sw.id) ? sw.id : newUuid();
    seen.add(sw.uuid);
    const sn = normSerial(sw.data?.serial); if (sn) sw.serial = sn;
    if (sw.data?.baseMac) sw.mac = sw.data.baseMac;
  }
}
/* ---------- FortiSwitch managed by a FortiGate (FortiLink) ----------
   A managed FortiSwitch gets its whole configuration from the FortiGate: a change made on the switch is overwritten.
   It is still collected and analysed, but nothing in this app may change it (no push, no install, locked fields).
   Standalone FortiSwitches (switch-mgmt-mode local) are edited like Cisco and Aruba. The flag comes from the parser
   (data.fortiManaged: true / false / null = could not tell, e.g. collected with an older version). */
function fortiManaged(sw) { return !!sw && sw.vendor === 'fortinet' && sw.data?.fortiManaged === true; }
/** the FortiSwitch management state: 'managed' | 'standalone' | 'unknown' ('' for other vendors) */
function fortiMgmtState(sw) { if (!sw || sw.vendor !== 'fortinet') return ''; const f = sw.data?.fortiManaged; return f === true ? 'managed' : f === false ? 'standalone' : 'unknown'; }
/** a FortiSwitch is only changed when the collected data shows it is standalone (switch-mgmt-mode local, no FortiLink).
    Managed or unknown: never pushed to ('' = it may be). */
function fortiPushBlock(sw) {
  if (!sw || sw.vendor !== 'fortinet') return '';
  const st = fortiMgmtState(sw);
  if (st === 'standalone') return '';
  if (st === 'managed') return devLocked(sw) || 'Managed by a FortiGate – make changes on the FortiGate.';
  return 'Could not confirm that this FortiSwitch is standalone (switch-mgmt-mode local) – collect it again. Nothing is pushed to a FortiSwitch that may be managed by a FortiGate.';
}
/** why this device's configuration must not be changed from the app ('' = it may be) */
function devLocked(sw) {
  if (!fortiManaged(sw)) return '';
  const fg = sw.data.forti?.fortigate;
  return `Managed by a FortiGate${fg ? ' (' + fg + ')' : ''} – make changes on the FortiGate. Changes made on the switch are overwritten.`;
}
/** device fields that come from the switch itself and are locked while it is managed by a FortiGate */
const LOCKED_FIELDS = ['hostname', 'ip', 'vendor', 'model'];
function fieldLocked(sw, f) { return !!devLocked(sw) && LOCKED_FIELDS.includes(f); }
/** attributes for an input / select of field f: disabled with the reason as tooltip when locked */
function lockAttr(sw, f) { return fieldLocked(sw, f) ? ` disabled title="${esc(devLocked(sw))}"` : ''; }
/** a small badge: managed by FortiGate / standalone (FortiSwitch only) */
function fortiBadge(sw) {
  const st = fortiMgmtState(sw);
  return st === 'managed' ? `<span class="badge warn" title="${esc(devLocked(sw))}">FortiGate managed</span>`
    : st === 'standalone' ? '<span class="badge ok" title="Standalone FortiSwitch (switch-mgmt-mode local) – can be changed like Cisco and Aruba">standalone</span>'
    : st === 'unknown' && sw.data ? '<span class="badge" title="Collect again with this version to see whether a FortiGate manages this switch">FortiLink ?</span>' : '';
}

/** two devices are certainly different hardware */
function differentHw(a, b) {
  const sa = devSerial(a), sb = devSerial(b); if (sa && sb && sa !== sb) return true;
  const ma = devBaseMac(a), mb = devBaseMac(b); if (ma && mb && ma !== mb) return true;
  return false;
}

/** the existing device that collected output `d` belongs to (serial > collected IP > base MAC > LLDP MAC > IP > name) */
function findDeviceForImport(sid, d) {
  const list = siteSw(sid);
  const me = { serial: d.serial, data: d };
  const ok = s => !differentHw(s, me);
  const sn = normSerial(d.serial), target = isIp(d.target) ? d.target : '';
  const macs = new Set([d.baseMac, ...Object.values(d.stp?.instances || {}).map(i => i.bridgeMac)].filter(Boolean));
  // serial and base MAC first, then the name. An IP can be wrong (moved, reused, typed wrong), so it only matches a
  // device that has no collected data yet (a scanned / manual entry) or one with the same name.
  const nm = shortName(d.hostname || '');
  const ipOk = s => !s.data || !nm || shortName(s.hostname) === nm || isIp(s.hostname);
  return (sn && list.find(s => devSerial(s) === sn)) ||
    (d.baseMac && list.find(s => ok(s) && swMacs(s).has(d.baseMac))) ||
    (nm && (() => { const c = list.filter(s => ok(s) && shortName(s.hostname) === nm); return c.length > 1 ? (c.find(s => s.ip === target) || c[0]) : c[0]; })()) ||   // same name twice (factory default): the one we collected
    list.find(s => ok(s) && !s.data && [...swMacs(s)].some(m => macs.has(m))) ||
    (target && list.find(s => ok(s) && ipOk(s) && s.ip === target)) ||
    (d.mgmtIp && list.find(s => ok(s) && ipOk(s) && s.ip === d.mgmtIp)) || null;
}

function sameDevice(a, b) {
  if (differentHw(a, b)) return false;
  const sa = devSerial(a); if (sa && sa === devSerial(b)) return true;
  const ma = devBaseMac(a); if (ma && ma === devBaseMac(b)) return true;
  // a manual / scanned entry and the collected device it was collected from
  const placeholder = (p, c) => !p.data && c.data && p.ip && (p.ip === c.ip || p.ip === c.data.target);
  if (placeholder(a, b) || placeholder(b, a)) return true;
  // an LLDP-discovered / scanned entry and a collected switch: the entry's MAC is one of the switch's MACs,
  // or an LLDP-discovered entry carries exactly the switch's name
  const entryOf = (p, c) => !p.data && c.data && ((p.mac && swMacs(c).has(normMac(p.mac))) || (p.stub && shortName(p.hostname) && shortName(p.hostname) === shortName(c.hostname)));
  if (entryOf(a, b) || entryOf(b, a)) return true;
  // both collected: the same STP bridge MAC is the same switch, whatever the name or IP
  if (a.data && b.data) {
    const ba = new Set(Object.values(a.data.stp?.instances || {}).map(i => i.bridgeMac).filter(Boolean));
    if (Object.values(b.data.stp?.instances || {}).some(i => i.bridgeMac && ba.has(i.bridgeMac))) return true;
  }
  // both collected, no serial or base MAC known: same name and same IP or same STP bridge MAC
  if (a.data && b.data && shortName(a.hostname) && shortName(a.hostname) === shortName(b.hostname)) {
    if (a.ip && a.ip === b.ip) return true;
    const ma2 = Object.values(a.data.stp?.instances || {}).map(i => i.bridgeMac).filter(Boolean);
    if (Object.values(b.data.stp?.instances || {}).some(i => ma2.includes(i.bridgeMac))) return true;
  }
  return false;
}
/** merges `dup` into `keep`: cables move over, the newest collected data wins, position and notes of `keep` stay */
function mergeDevice(keep, dup) {
  const newer = (dup.importedAt || '') > (keep.importedAt || '');
  if (dup.data && (!keep.data || newer)) { keep.data = dup.data; keep.importedAt = dup.importedAt; keep.hostname = dup.hostname || keep.hostname; keep.vendor = dup.vendor || keep.vendor; keep.model = dup.model || keep.model; }
  if (!keep.hostname || isIp(keep.hostname)) keep.hostname = dup.hostname || keep.hostname;
  if (dup.ipManual && !keep.ipManual && dup.ip) { keep.ip = dup.ip; keep.ipManual = true; } else keep.ip ||= dup.ip; keep.serial ||= dup.serial; keep.mac ||= dup.mac; keep.vendor ||= dup.vendor; keep.model ||= dup.model;
  if (dup.notes && !(keep.notes || '').includes(dup.notes)) keep.notes = [keep.notes, dup.notes].filter(Boolean).join('\n');
  if (keep.data) { keep.stub = false; keep.auto = false; }
  if (dup.kind && dup.kind !== 'switch' && !keep.data) keep.kind = dup.kind;
  for (const l of P.links) { if (l.a.sw === dup.id) l.a.sw = keep.id; if (l.b.sw === dup.id) l.b.sw = keep.id; }
  P.links = P.links.filter(l => l.a.sw !== l.b.sw);
  P.switches = P.switches.filter(s => s !== dup);
  if (ui.sel?.id === dup.id) ui.sel = { type: 'sw', id: keep.id };
  ui.multi?.delete(dup.id);
}
/** merges duplicate devices in a site (or all sites); returns the number merged */
function dedupeDevices(sid) {
  let n = 0;
  for (const st of sid ? [P.sites.find(s => s.id === sid)].filter(Boolean) : P.sites) {
    let again = true;
    while (again) {
      again = false;
      const list = siteSw(st.id);
      outer: for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if (sameDevice(list[i], list[j])) {
          // keep the one placed first (it carries the user's position, notes and cables)
          mergeDevice(list[i], list[j]); n++; again = true; break outer;
        }
      }
    }
    if (n) { const seen = new Set(); P.links = P.links.filter(l => { if (l.siteId !== st.id) return true; const k = (l.src === 'l3' ? 'l3:' : '') + linkKey(l.a.sw, l.a.port, l.b.sw, l.b.port); if (seen.has(k)) return false; seen.add(k); return true; }); }
  }
  return n;
}
/** run after loading or opening a project */
function normalizeProject() {
  for (const d of P.switches) if (d.data) try { Parser.linkStp(d.data); } catch (e) { console.error(e); }   // shared spanning-tree port info (memory)
  ensureIdentity();
  const n = dedupeDevices();
  if (n) setTimeout(() => toast(`${n} duplicate device(s) merged (same serial number, MAC or collected IP).`), 600);
  return n;
}

/* ---------- removed devices: LLDP / gateway devices you delete are not added again ---------- */
function deviceKeys(sw) {
  const k = [];
  const nm = shortName(String(sw.hostname || '').replace(/\.\.\.$/, '')); if (nm && !isIp(nm)) k.push('name:' + nm);
  for (const m of swMacs(sw)) k.push('mac:' + m);
  if (sw.ip) k.push('ip:' + sw.ip);
  const sn = devSerial(sw); if (sn) k.push('sn:' + sn);
  return k;
}
function neighborKeys(n) {
  const k = []; const nm = shortName((n.sysName || '').replace(/\.\.\.$/, ''));
  if (nm) k.push('name:' + nm);
  const m = n.chassisMac || normMac(n.chassis); if (m) k.push('mac:' + m);
  if (n.mgmt) k.push('ip:' + n.mgmt);
  return k;
}
function isRemoved(sid, keys) { const st = P.sites.find(s => s.id === sid); const r = st?.removed || []; return keys.some(k => r.some(x => x.keys.includes(k))); }
function rememberRemoved(sw) {
  const st = P.sites.find(s => s.id === sw.siteId); if (!st) return;
  st.removed ||= []; st.removed.push({ name: sw.hostname, ip: sw.ip || '', keys: deviceKeys(sw), at: new Date().toISOString() });
}
/** collecting a device again brings it back */
function unremove(sid, sw) { const st = P.sites.find(s => s.id === sid); if (!st?.removed) return; const ks = deviceKeys(sw); st.removed = st.removed.filter(x => !x.keys.some(k => ks.includes(k))); }

/* ---------- delete (one or many) ---------- */
async function deleteDevices(ids) {
  const list = ids.map(swById).filter(Boolean); if (!list.length) return false;
  const cables = P.links.filter(l => list.some(s => l.a.sw === s.id || l.b.sw === s.id)).length;
  const names = list.slice(0, 12).map(s => `<li>${esc(s.hostname)}${s.ip ? ` <span class="muted">${esc(s.ip)}</span>` : ''}</li>`).join('') + (list.length > 12 ? `<li class="muted">… and ${list.length - 12} more</li>` : '');
  if (!await confirmBox(list.length === 1 ? 'Remove device' : `Remove ${list.length} devices`,
    `<ul style="margin:0 0 10px;padding-left:18px;max-height:220px;overflow:auto">${names}</ul>${cables} cable(s) are removed with them. They are not added again from LLDP or gateway data; collecting a device again brings it back. Site settings lists removed devices.${APP ? '<br><br>Their files in the data folder are deleted too: collected output, scan rows, scheduled-run results, log lines and saved logins.' : ''}`, 'Remove', true)) return false;
  const set = new Set(list.map(s => s.id));
  for (const sw of list) {
    rememberRemoved(sw);
    const st = P.sites.find(x => x.id === sw.siteId); if (st?.collectStatus && sw.ip) delete st.collectStatus[sw.ip];
  }
  P.switches = P.switches.filter(s => !set.has(s.id));
  P.links = P.links.filter(l => !set.has(l.a.sw) && !set.has(l.b.sw));
  if (ui.sel && set.has(ui.sel.id)) ui.sel = null;
  for (const id of set) ui.multi.delete(id);
  save(); render(); toast(`${list.length} device(s) removed.`);
  cleanupFiles(list[0].siteId, list, false);
  return true;
}

/* ---------- multi-select ---------- */
ui.multi = new Set();
const multiList = () => [...ui.multi].map(swById).filter(s => s && s.siteId === site().id);
function clearMulti(redraw = true) { if (!ui.multi.size) return; ui.multi.clear(); if (redraw) { if (ui.tab === 'topology') { drawTopo(); renderPanel(); } else renderMain(); } }
function toggleMulti(id) {
  if (ui.sel?.type === 'sw' && !ui.multi.size && ui.sel.id !== id) ui.multi.add(ui.sel.id);
  if (ui.multi.has(id)) ui.multi.delete(id); else ui.multi.add(id);
  ui.sel = ui.multi.size === 1 ? { type: 'sw', id: [...ui.multi][0] } : ui.multi.size ? { type: 'multi' } : null;
  if (ui.multi.size === 1) ui.multi.clear();
}
function selectIds(ids, add) {
  if (!add) ui.multi.clear();
  if (add && ui.sel?.type === 'sw') ui.multi.add(ui.sel.id);
  ids.forEach(i => ui.multi.add(i));
  if (ui.multi.size === 1) { ui.sel = { type: 'sw', id: [...ui.multi][0] }; ui.multi.clear(); }
  else ui.sel = ui.multi.size ? { type: 'multi' } : null;
}

/** side panel for several selected devices */
function renderMultiPanel(el) {
  const list = multiList();
  if (list.length < 2) { ui.sel = list[0] ? { type: 'sw', id: list[0].id } : null; ui.multi.clear(); return renderPanel(); }
  const by = k => { const c = {}; list.forEach(s => { const v = k(s) || '–'; c[v] = (c[v] || 0) + 1; }); return Object.entries(c).map(([v, n]) => `${esc(v)} <span class="muted">${n}</span>`).join(' · '); };
  el.innerHTML = `<div class="presize" title="Drag to resize"></div><div class="panel-inner">
    <div class="ptop">
      <div class="pactions"><button class="btn sm" id="mEdit">✎ Edit…</button>
        ${APP ? `<button class="btn sm" id="mCollect">⟳ Collect</button><button class="btn sm" id="mLogin">🔑 Login…</button>` : ''}
        <button class="btn sm danger" id="mDel">✕ Remove</button></div>
      <button class="btn ghost sm" id="mClose" title="Clear selection">✕</button>
    </div>
    <h2>${list.length} devices selected</h2>
    <div class="muted" style="font-size:12px;margin-bottom:8px">Left-drag on empty space draws a selection box · Shift/Ctrl-click adds or removes a device · right-drag moves the map · Ctrl+A selects all · Esc clears</div>
    <div class="kv" style="margin:10px 0">
      <div>Types</div><div>${by(s => ({ switch: 'Switch', router: 'Router/GW', firewall: 'Firewall', ap: 'Access point' })[s.kind || 'switch'])}</div>
      <div>Vendors</div><div>${by(s => VENDORS[s.vendor] || s.vendor)}</div>
      <div>Roles</div><div>${by(s => s.role)}</div>
      <div>Collected</div><div>${list.filter(s => s.data).length} of ${list.length}</div>
    </div>
    <div class="who" style="display:flex;flex-wrap:wrap;gap:6px">${list.map(s => `<span class="chip" data-unpick="${s.id}" title="Remove from selection">${esc(s.hostname)} ✕</span>`).join('')}</div>
    <div class="row" style="margin-top:12px;gap:6px"><span class="muted" style="font-size:12px">Arrange:</span>
      <button class="btn sm" data-arr="row">In a row</button><button class="btn sm" data-arr="col">In a column</button><button class="btn sm" data-arr="grid">Grid</button></div>
  </div>`;
  $('#mClose', el).onclick = () => { ui.sel = null; clearMulti(); };
  $('#mDel', el).onclick = () => deleteDevices(list.map(s => s.id));
  $('#mEdit', el).onclick = () => bulkEditDialog(list);
  if ($('#mCollect', el)) $('#mCollect', el).onclick = () => startCollect(list.filter(s => s.ip));
  if ($('#mLogin', el)) $('#mLogin', el).onclick = () => bulkLoginDialog(list);
  $$('[data-unpick]', el).forEach(c => c.onclick = () => { ui.multi.delete(c.dataset.unpick); if (ui.multi.size < 2) { ui.sel = ui.multi.size ? { type: 'sw', id: [...ui.multi][0] } : null; ui.multi.clear(); } drawTopo(); renderPanel(); });
  $$('[data-arr]', el).forEach(b => b.onclick = () => arrange(list, b.dataset.arr));
}
function arrange(list, how) {
  const xs = list.map(s => s.x), ys = list.map(s => s.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const gx = Math.max(...list.map(nodeW)) + 40, gy = Math.max(...list.map(nodeH)) + 60;
  const sorted = list.slice().sort((a, b) => how === 'col' ? a.y - b.y : a.x - b.x || a.y - b.y);
  const cols = how === 'row' ? sorted.length : how === 'col' ? 1 : Math.ceil(Math.sqrt(sorted.length));
  sorted.forEach((s, i) => { s.x = Math.round(x0 + (i % cols) * gx); s.y = Math.round(y0 + Math.floor(i / cols) * gy); });
  save(); drawTopo();
}
function bulkEditDialog(list) {
  const keep = '<option value="">– keep –</option>';
  modal({ title: `Edit ${list.length} devices`, body: `<p class="muted" style="margin-top:0">Only the fields you change are applied to all selected devices.</p>
    <div class="form">
      <label>Type</label><select id="beKind">${keep}${[['switch', 'Switch'], ['router', 'Router/GW'], ['firewall', 'Firewall'], ['ap', 'Access point']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <label>Vendor</label><select id="beVendor">${keep}${Object.entries(VENDORS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
      <label>Role</label><select id="beRole">${keep}${ROLES.map(r => `<option>${r}</option>`).join('')}</select>
      <label>Move to site</label><select id="beSite">${keep}${P.sites.filter(s => s.id !== site().id).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
      <label>Notes</label><div><textarea id="beNotes" rows="3" placeholder="leave empty to keep" style="font-family:var(--sans)"></textarea>
        <label class="chk" style="margin-top:4px"><input type="checkbox" id="beAppend" checked> append to existing notes</label></div>
    </div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Apply', cls: 'primary', onClick: bg => {
      const v = id => $(id, bg).value; const notes = v('#beNotes').trim(), app = $('#beAppend', bg).checked;
      const moveTo = v('#beSite');
      for (const s of list) {
        if (v('#beKind')) s.kind = v('#beKind') === 'switch' ? '' : v('#beKind');
        if (v('#beVendor') && !fieldLocked(s, 'vendor')) s.vendor = v('#beVendor');
        if (v('#beRole')) s.role = v('#beRole');
        if (notes) s.notes = app && s.notes ? s.notes + '\n' + notes : notes;
      }
      if (moveTo) {
        const ids = new Set(list.map(s => s.id));
        // cables between moved devices go along, cables to devices that stay are removed
        P.links = P.links.filter(l => { const a = ids.has(l.a.sw), b = ids.has(l.b.sw); if (a && b) { l.siteId = moveTo; return true; } return !(a || b); });
        list.forEach(s => { s.siteId = moveTo; }); ui.sel = null; ui.multi.clear();
        toast(`${list.length} device(s) moved to ${esc(P.sites.find(s => s.id === moveTo).name)}.`);
      } else toast(`${list.length} device(s) updated.`);
      save(); render();
    } }] });
}
function bulkLoginDialog(list) {
  const withIp = list.filter(s => s.ip);
  if (!withIp.length) return toast('None of the selected devices has an IP address.', { err: true });
  modal({ title: `Login for ${withIp.length} devices`, body: `<p class="muted" style="margin-top:0">This login is saved for each selected device (encrypted in the local vault) and used instead of the default login.</p>
    <div class="form"><label>Username</label><input type="text" id="blUser" autocomplete="off"><label>Password</label><input type="password" id="blPw" autocomplete="new-password"><label>Enable password</label><input type="password" id="blEn" placeholder="optional" autocomplete="new-password"></div>`,
    buttons: [{ label: 'Remove saved logins', cls: 'danger', onClick: async () => { for (const s of withIp) { try { JOB.creds = await api('/api/creds', { key: s.ip, remove: true }); } catch (e) { } } toast('Saved logins removed – the default login is used.'); refreshAfterCreds(); } },
      { label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: bg => {
        const u = $('#blUser', bg).value.trim(), pw = $('#blPw', bg).value, en = $('#blEn', bg).value;
        if (!u || !pw) { toast('Username and password are required.', { err: true }); return false; }
        (async () => { let ok = 0; for (const s of withIp) { try { JOB.creds = await api('/api/creds', { key: s.ip, username: u, password: pw, enable: en, keep: true }); ok++; } catch (e) { } } toast(`Login saved for ${ok} device(s).`); refreshAfterCreds(); })();
      } }] });
}

/* ---------- removed devices list (site settings) ---------- */
function removedHtml(st) {
  const r = st.removed || []; if (!r.length) return '';
  return `<label>Removed devices</label><div><div class="muted" style="font-size:12px;margin-bottom:4px">Not added again from LLDP or gateway data.</div>
    <div style="max-height:140px;overflow:auto">${r.map((x, i) => `<div class="row" style="gap:6px;margin-bottom:3px"><span>${esc(x.name)}</span><span class="muted mono">${esc(x.ip)}</span><a href="#" data-restore="${i}" style="margin-left:auto">allow again</a></div>`).join('')}</div></div>`;
}

/* ---------- delete the local files of removed devices / sites (program only) ---------- */
async function cleanupFiles(siteId, devices, wholeSite, siteName, keepSites) {
  if (!APP) return;
  const st = P.sites.find(s => s.id === siteId);
  const keepIps = [...new Set(P.switches.map(s => s.ip).filter(Boolean))];   // IPs still used by other devices
  try {
    const r = await api('/api/cleanup', { siteId, siteName: siteName || st?.name || '', deleteSite: !!wholeSite, keepIps, keepSites: keepSites || P.sites.filter(x => x.id !== siteId).map(x => x.name), devices: devices.map(s => ({ ip: s.ip || '', hostname: s.hostname || '' })), revIds: devices.map(revKey).filter(Boolean) });
    const parts = [r.files && `${r.files} file(s)`, r.folders && `${r.folders} folder(s)`, r.lines && `${r.lines} line(s) in scans/logs`, r.logins && `${r.logins} saved login(s)`].filter(Boolean);
    if (parts.length) toast('Cleaned up in the data folder: ' + parts.join(', ') + '.');
  } catch (e) { toast('Clean-up of the data folder failed: ' + esc(e.message), { err: true }); }
}
