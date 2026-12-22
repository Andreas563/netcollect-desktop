/* ============================== Push changes: everything that is changed on a switch ==============================
   Edits made anywhere in the app (an interface's VLANs / 802.1X / spanning-tree / description / shutdown in Devices,
   a hostname, a management IP) are kept as PENDING changes - the switch is not touched. The "Push changes" button at
   the top shows how many there are. On the Push changes page you review every line for every switch (with warnings
   where a change can affect traffic), tick and type the number of switches, and only then the program runs each
   switch through the same fixed steps as Push VLANs (change.rs, kind "config"): connect, pre-check (the switch must
   still be as collected), save, arm rollback, apply, reconnect, post-check (every change is there, nothing else
   broke), confirm. Hardware facts (MAC, serial, model, vendor of a collected switch) are never editable. */

const CHG_VENDORS = ['cisco', 'aruba', 'arubacx', 'fortinet', 'comware'];
const chgOk = S => APP && S && S.data && S.ip && CHG_VENDORS.includes(S.vendor) && (!S.kind || S.kind === 'switch') && !S.stub && !(typeof devLocked === 'function' && devLocked(S)) && !(typeof fortiPushBlock === 'function' && fortiPushBlock(S));
/** the management IP / VLAN / gateway can be moved from the install wizard (not on FortiSwitch) */
const chgIpOk = S => chgOk(S) && S.vendor !== 'fortinet';
const CHG_WHO = 'collected Cisco, ArubaOS-Switch, AOS-CX, H3C / HPE Comware and standalone FortiSwitch switches';

/** the one-time clock set is offered where the switch has an exec-mode command for it */
const chgClockOk = S => S.vendor === 'arubacx' || S.vendor === 'comware' || (S.vendor === 'cisco' && pushOs(S) !== 'nxos');

/* ---------- the pending list (kept in the project) ---------- */
const pendAll = () => (P.pending ||= []);
const pendSite = (sid = P.activeSiteId) => pendAll().filter(x => x.siteId === sid);
const pendFor = S => pendAll().filter(x => x.swId === S.id);
const pendGet = (S, type, key, field) => pendAll().find(x => x.swId === S.id && x.type === type && (x.key || '') === (key || '') && x.field === field);
const pendSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** add / update / drop (when set back to the original) one pending change */
function pendSet(S, type, key, field, from, to, label) {
  const L = pendAll(), i = L.findIndex(x => x.swId === S.id && x.type === type && (x.key || '') === (key || '') && x.field === field);
  if (i >= 0) { if (pendSame(L[i].from, to)) L.splice(i, 1); else { L[i].to = to; L[i].at = new Date().toISOString(); } }
  else if (!pendSame(from, to)) L.push({ id: uid(), siteId: S.siteId, swId: S.id, type, key: key || '', field, from, to, label: label || '', at: new Date().toISOString() });
  save(); pendBadge();
}
/** for other pages (Suggestions, scripts): add a block of configuration-mode commands for one switch as a pending change.
    { sw: switch id, title, lines: [...], source: 'Suggestions', sev: 'warn'|'crit'|'info', key: optional id (same key replaces) }
    Returns the entry, or null (with a reason in .why) when the switch cannot be changed from NETCOLLECT. */
function addPendingChange({ sw, title, lines, source = '', sev = 'warn', key = '', setClock = false, saveCfg = false } = {}) {
  const S = swById(sw);
  if (!S) return null;
  if (saveCfg) {   // save the running-config (no configuration lines): the install wizard saves it, with the usual checks around it
    if (!chgOk(S)) { toast(`${esc(S.hostname)}: changes can only be pushed to ${CHG_WHO} from the desktop app.`, { err: true }); return null; }
    if (S.vendor === 'fortinet') { toast(`${esc(S.hostname)}: a FortiSwitch saves its configuration by itself.`, { err: true }); return null; }
    const A = pendAll(), i = A.findIndex(x => x.swId === S.id && x.type === 'save');
    const e = { id: i >= 0 ? A[i].id : uid(), siteId: S.siteId, swId: S.id, type: 'save', key: '', field: 'save', from: false, to: true, label: String(title || 'Save the running-config').slice(0, 120), source: String(source).slice(0, 40), at: new Date().toISOString() };
    if (i >= 0) A[i] = e; else A.push(e);
    save(); pendBadge();
    if (!lines || !lines.length) return e;
  }
  if (setClock) {   // a one-time clock set: the command is made by the program from this PC's clock when it runs
    if (!chgOk(S)) { toast(`${esc(S.hostname)}: changes can only be pushed to ${CHG_WHO} from the desktop app.`, { err: true }); return null; }
    if (!chgClockOk(S)) { toast(`${esc(S.hostname)}: setting the clock from here is offered for Cisco IOS / IOS-XE, AOS-CX and Comware.`, { err: true }); return null; }
    const A = pendAll(), i = A.findIndex(x => x.swId === S.id && x.type === 'clock');
    const e = { id: i >= 0 ? A[i].id : uid(), siteId: S.siteId, swId: S.id, type: 'clock', key: '', field: 'set', from: false, to: true, label: String(title || 'Set the clock').slice(0, 120), source: String(source).slice(0, 40), at: new Date().toISOString() };
    if (i >= 0) A[i] = e; else A.push(e);
    save(); pendBadge();
    if (!lines || !lines.length) return e;
  }
  if (!chgOk(S)) { toast(`${esc(S.hostname)}: changes can only be pushed to ${CHG_WHO} from the desktop app.`, { err: true }); return null; }
  const L = (lines || []).map(l => String(l)).filter(l => l.trim());
  if (!L.length) return null;
  if (L.some(l => l.length > 400 || /[\x00-\x08\x0b-\x1f]/.test(l))) { toast('A command line is too long or has control characters.', { err: true }); return null; }
  const k = key || uid(), A = pendAll(), i = A.findIndex(x => x.swId === S.id && x.type === 'script' && x.key === k);
  const e = { id: i >= 0 ? A[i].id : uid(), siteId: S.siteId, swId: S.id, type: 'script', key: k, field: 'lines', from: [], to: L, label: String(title || 'Command block').slice(0, 120), source: String(source).slice(0, 40), sev: ['crit', 'warn', 'info'].includes(sev) ? sev : 'warn', at: new Date().toISOString() };
  if (i >= 0) A[i] = e; else A.push(e);
  save(); pendBadge();
  return e;
}
function pendDrop(ids) { const set = new Set(ids); P.pending = pendAll().filter(x => !set.has(x.id)); save(); pendBadge(); }
/** the count on the header button */
function pendBadge() {
  const b = $('#btnPush'); if (!b) return;
  b.hidden = !APP;
  const n = pendSite().length;
  b.innerHTML = `${icon('push')}<span>Install wizard</span>${n ? ` <span class="badge warn">${n}</span>` : ''}`;
  b.classList.toggle('on', ui.tab === 'push');
  b.title = n ? `${n} change(s) waiting to be pushed to the switches – review and push them here` : 'Review and push changes to switches: pending edits, VLANs, custom commands, statistics reset, firmware';
  b.onclick = () => { if (pendSite().length) wizSt().do.pending = true; go('push'); };
}

/* ---------- VLAN lists ---------- */
function vlanList(txt) {   // "10,20,30-32" -> [10,20,30,31,32]; null when invalid
  const out = new Set();
  for (const p of String(txt || '').split(/[,\s]+/).filter(Boolean)) {
    const m = p.match(/^(\d{1,4})(?:-(\d{1,4}))?$/); if (!m) return null;
    const a = +m[1], b = +(m[2] || m[1]); if (a < 1 || b > 4094 || b < a || b - a > 4094) return null;
    for (let v = a; v <= b; v++) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}
function vlanText(l) {   // [10,11,12,20] -> "10-12,20"
  const a = [...l].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i + 1 ? `${a[i]}-${a[j]}` : j === i + 1 ? `${a[i]},${a[j]}` : `${a[i]}`); i = j; }
  return out.join(',');
}

/** Comware VLAN list: [10,11,12,20] -> "10 to 12 20" */
const cwVlans = l => vlanText(l).split(',').map(x => x.replace('-', ' to ')).join(' ');

/* ---------- one interface as the editor sees it ---------- */
const PORT_FIELDS = ['mode', 'desc', 'untagged', 'tagged', 'dot1x', 'edge', 'bpduGuard', 'shutdown'];
const PORT_LABEL = { mode: 'mode', desc: 'description', untagged: 'untagged VLAN', tagged: 'tagged VLANs', dot1x: '802.1X', edge: 'edge port', bpduGuard: 'BPDU guard', shutdown: 'disabled' };
/** the port's values from collected data d (S.data or a fresh reading) */
function portBase(S, d, key) {
  const c = d?.ports?.[key] || {}, vendor = S.vendor;
  let mode = c.mode || '', untagged = '', tagged = [], all = false;
  if (vendor === 'fortinet') {
    untagged = +(c.native || c.access || 1);
    all = !!c.allowedAll;
    tagged = all ? [] : vlanList(String(c.allowed || (c.tagged || [])[0] || '').replace(/\s/g, '')) || [];
    mode = all || tagged.length ? 'trunk' : 'access';
  } else if (vendor === 'aruba') {
    untagged = c.untagged?.length ? +c.untagged[0] : '';
    tagged = (c.tagged || []).map(Number).filter(Boolean).sort((a, b) => a - b);
    mode = tagged.length ? 'trunk' : 'access';
  } else if (vendor === 'comware' && mode === 'hybrid') {
    // Comware hybrid port: the PVID is the untagged VLAN, "port hybrid vlan X tagged" are the tagged ones
    untagged = +(c.native || 1);
    tagged = vlanList(String((c.tagged || [])[0] || '').replace(/\s/g, '')) || [];
  } else {
    if (!mode) mode = c.allowed || c.native ? 'trunk' : 'access';
    if (/trunk/.test(mode)) { mode = 'trunk'; untagged = +(c.native || 1); if (!c.allowed || /^all$/i.test(c.allowed)) all = true; else tagged = vlanList(String(c.allowed).replace(/\s/g, '')) || []; }
    else { mode = 'access'; untagged = +(c.access || 1); }
  }
  return { key, name: c.name || key, mode, untagged, tagged, all, lag: c.lag || '', routed: !!c.routed, desc: c.desc || '', dot1x: !!c.dot1x, edge: !!c.edge, bpduGuard: !!c.bpduGuard, shutdown: !!c.shutdown };
}
/** the same, with this switch's pending edits laid over it */
function portView(S, key) {
  const b = portBase(S, S.data, key), v = { ...b, pend: {} };
  for (const f of PORT_FIELDS) { const p = pendGet(S, 'port', key, f); if (p) { v[f] = p.to; v.pend[f] = p; } }
  return v;
}
/** why an access port cannot be made a trunk from here ('' = it can) */
function portTrunkWhy(S, b) {
  if (b.mode !== 'access') return b.mode === 'hybrid' ? 'hybrid port – change it with a script' : 'trunk → access is not offered here – change it with a script';
  if (b.lag) return 'member of a port-channel / LAG – change the channel itself';
  if (b.routed || (S.data?.l3?.ifs || []).some(x => x.routed && Parser.normPort(x.name) === b.key)) return 'routed port – not a switch port';
  if (/^(vlan|loopback|mgmt|null|tunnel|vlan-interface|lo\d|inband)/i.test(b.name || b.key)) return 'not a switch port';
  return '';
}
/** what a port may change (and why not). b is the port as the editor shows it (pending edits laid over it). */
function portEditable(S, b) {
  const os = pushOs(S), lagMember = !!b.lag;
  const base = b.pend?.mode ? { ...b, mode: b.pend.mode.from } : b;
  return {
    mode: portTrunkWhy(S, base),
    desc: '', shutdown: '',
    untagged: lagMember ? 'member of a port-channel / LAG – change the channel itself' : '',
    tagged: lagMember ? 'member of a port-channel / LAG – change the channel itself' : b.mode !== 'trunk' && b.mode !== 'hybrid' ? 'access port – set Mode to trunk first' : b.all ? 'this trunk allows all VLANs – change it with a script' : '',
    dot1x: os === 'nxos' ? 'not offered for NX-OS' : lagMember ? 'member of a port-channel / LAG – change the channel itself' : '',   // trunk / tagged ports too: access ports with tagged VLANs (phones, APs) often need 802.1X
    edge: lagMember ? 'member of a port-channel / LAG' : '', bpduGuard: lagMember ? 'member of a port-channel / LAG' : '',
  };
}

/* ---------- hostname / management IP: change on the switch, or only in NETCOLLECT ---------- */
function askRecordOrPush(S, field, from, to, apply) {
  const what = field === 'hostname' ? 'hostname' : 'management IP';
  return modal({ title: `Change the ${what}`, width: 620, body: `<p style="margin-top:0"><b>${esc(S.hostname)}</b>: ${esc(what)} <span class="mono">${esc(from)}</span> → <span class="mono">${esc(to)}</span></p>
    <p>Do you want to change it <b>on the switch</b> (it becomes a pending change you review and push in the Install wizard) or only <b>in NETCOLLECT</b> (the record was wrong, the switch already has it)?</p>
    ${field === 'ip' ? '<p class="muted">Changing the management IP on the switch moves your own connection to the new address. It must stay in the same subnet (the default gateway is not changed), and it needs the rollback timer: if the switch cannot be reached on the new address, it goes back by itself.</p>' : ''}`,
    buttons: [{ label: 'Cancel', onClick: () => apply('cancel') }, { label: 'Only in NETCOLLECT', onClick: () => apply('record') }, { label: 'On the switch (pending)', cls: 'primary', onClick: () => apply('push') }] });
}
/** the management-IP dialog for a switch that can be changed: new address, subnet, VLAN and default gateway */
function mgmtMoveDialog(S, value, rerender) {
  const mg = mgmtIf(S), d = S.data || {}, p = pendGet(S, 'ip', '', 'value'), m0 = p?.mv || {};
  const curGw = d.l3?.defaultGw || '', len0 = m0.len || mg?.len || 24, vl0 = m0.vlan || mg?.vlan || '';
  const ip0 = value || p?.to || S.ip;
  const oldIf = mg && (d.l3?.ifs || []).find(x => x.name === mg.name);
  const gwLike = !!(oldIf && ((oldIf.fhrp || []).length || (oldIf.helpers || []).length));
  const body = `<p style="margin-top:0"><b>${esc(S.hostname)}</b> is managed on <span class="mono">${esc(S.ip)}${mg ? '/' + mg.len + ' (' + esc(mg.name) + ')' : ''}</span>, default gateway <span class="mono">${esc(curGw || 'none')}</span>.</p>
    <div class="kv" style="grid-template-columns:190px 1fr;row-gap:8px;align-items:center">
      <div>New management IP</div><div><input type="text" id="mvIp" value="${esc(ip0)}" style="width:150px;font-family:var(--mono)"> / <input type="text" id="mvLen" value="${esc(len0)}" style="width:44px;font-family:var(--mono)"></div>
      <div>VLAN</div><div><input type="text" id="mvVlan" value="${esc(vl0)}" style="width:70px;font-family:var(--mono)"> <span class="muted" id="mvVlanNote"></span></div>
      <div>VLAN name (if new)</div><div><input type="text" id="mvVname" value="${esc(m0.vname || '')}" placeholder="optional" style="width:180px"></div>
      <div>Default gateway</div><div><input type="text" id="mvGw" value="${esc(m0.gw || curGw)}" style="width:150px;font-family:var(--mono)"></div>
      <div></div><div><label class="chk"><input type="checkbox" id="mvRm" ${(m0.removeOld ?? !gwLike) ? 'checked' : ''}> Remove the old address ${esc(S.ip)} from ${esc(mg?.name || 'the old interface')}</label>${gwLike ? '<div style="color:var(--amber);font-size:12px">The old interface is a gateway for other devices (helper / VRRP / HSRP) – keep its address.</div>' : ''}</div>
    </div>
    <p class="muted" style="margin-bottom:0">Nothing is sent now: this becomes a pending change. When you push it, the switch gets the new address (and VLAN / gateway) under the rollback timer, NETCOLLECT logs in on the new address to confirm, and only then the rollback is cancelled. If the new address cannot be reached, the switch goes back by itself.</p>`;
  const m = modal({ title: 'Change the management IP', width: 680, body, buttons: [{ label: 'Cancel', onClick: () => rerender() },
    { label: 'Only in NETCOLLECT', onClick: bg => { const ip = $('#mvIp', bg).value.trim(); if (!isIp(ip)) { toast('Not a valid IP address.', { err: true }); return false; } if (p) pendDrop([p.id]); setIpByHand(S, ip); save(); rerender(); } },
    { label: 'Add to the install wizard', cls: 'primary', onClick: bg => {
      const ip = $('#mvIp', bg).value.trim(), len = +$('#mvLen', bg).value.trim(), vlan = +$('#mvVlan', bg).value.trim(), gw = $('#mvGw', bg).value.trim(), vname = $('#mvVname', bg).value.trim(), removeOld = $('#mvRm', bg).checked;
      const err = !isIp(ip) ? 'Not a valid IP address.' : !(len >= 8 && len <= 30) ? 'The prefix length must be 8–30.' : !(Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094) ? 'The VLAN must be 1–4094.' : gw && !isIp(gw) ? 'The default gateway is not a valid IP address.' : gw && !sameNet(ip, gw, len) ? `The gateway ${gw} is not in ${ip}/${len}.` : gw === ip ? 'The gateway cannot be the switch itself.' : vname && !/^[A-Za-z0-9_.-]{1,32}$/.test(vname) ? 'The VLAN name may use letters, digits, _ . - (max 32).' : '';
      if (err) { toast(err, { err: true }); return false; }
      if (ip === S.ip && vlan === mg?.vlan && gw === curGw) { if (p) pendDrop([p.id]); rerender(); return; }
      pendSet(S, 'ip', '', 'value', S.ip, ip === S.ip ? ip + ' ' : ip, 'ip');
      const it = pendGet(S, 'ip', '', 'value'); if (it) { it.to = ip; it.mv = { len, vlan, vname, gw, gwOld: curGw, removeOld }; save(); pendBadge(); }
      rerender();
    } }] });
  const note = () => { const v = +$('#mvVlan', m.el).value; const ex = v && (String(v) in (d.vlanDefs || {}) || v in (d.vlanDefs || {})); $('#mvVlanNote', m.el).textContent = !v ? '' : v === mg?.vlan ? 'the current management VLAN' : ex ? 'exists on the switch' : 'new – it is created'; };
  $('#mvVlan', m.el).oninput = note; note();
  return m;
}
/** called by the Devices list and the device panel instead of writing the field directly */
function editHostOrIp(S, field, value, rerender) {
  value = String(value || '').trim();
  const cur = field === 'hostname' ? S.hostname : S.ip;
  const p = pendGet(S, field, '', 'value');
  if (value === (p ? p.to : cur)) return;
  if (!chgOk(S) || (field === 'ip' && !chgIpOk(S))) { if (field === 'ip') { if (!setIpByHand(S, value)) return rerender(); } else S.hostname = value; save(); return rerender(); }
  if (p && value === cur) { pendDrop([p.id]); toast(`Pending ${field} change removed.`); return rerender(); }
  if (field === 'hostname' && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(value)) { toast('A hostname may contain letters, digits, . _ - (max 63).', { err: true }); return rerender(); }
  if (field === 'ip' && !isIp(value)) { toast('Not a valid IP address.', { err: true }); return rerender(); }
  if (editHostOrIp.busy && document.body.contains(editHostOrIp.busy)) return;   // one question at a time
  if (field === 'ip') { editHostOrIp.busy = mgmtMoveDialog(S, value, rerender).el; return; }
  editHostOrIp.busy = askRecordOrPush(S, field, cur, value, how => {
    if (how === 'record') { if (p) pendDrop([p.id]); if (field === 'ip') setIpByHand(S, value); else S.hostname = value; save(); }
    if (how === 'push') pendSet(S, field, '', 'value', cur, value, field);
    rerender();
  }).el;
}

/* ---------- the commands for one switch ---------- */
const maskOf = len => [0, 8, 16, 24].map(s => (len >= s + 8 ? 255 : len <= s ? 0 : 256 - (1 << (s + 8 - len)))).join('.');
const ipNum = ip => ip.split('.').reduce((a, b) => a * 256 + +b, 0);
const sameNet = (a, b, len) => Math.floor(ipNum(a) / 2 ** (32 - len)) === Math.floor(ipNum(b) / 2 ** (32 - len));
/** the switch's management interface: the L3 interface that holds its IP */
function mgmtIf(S) {
  const f = (S.data?.l3?.ifs || []).find(x => String(x.ip || '').split('/')[0] === S.ip && !x.secondary);
  if (!f) return null;
  const len = +(String(f.ip).split("/")[1] || 24), vl = (String(f.name).match(/vlan(?:-interface)?\s*(\d+)/i) || [])[1];
  return { name: f.name, len, vlan: vl ? +vl : null };
}
/** older Catalyst switches (ISL capable) refuse "switchport mode trunk" until the encapsulation is set to dot1q:
    the model says so, or another port of the switch already has the line in its running-config */
function ciscoNeedsEncap(S) {
  if (S.vendor !== 'cisco') return false;
  if (/\b(WS-)?C?(3560|3750|4500|45\d\d|49\d\d|65\d\d|6[58]\d\d)(?!-?CX)(?![0-9])/i.test([S.model, S.data?.model].join(' ')) && !/C(3560|3750)-?CX/i.test([S.model, S.data?.model].join(' '))) return true;
  const txt = typeof sugCfg === 'function' ? sugCfg(S) : '';
  return /^\s*switchport trunk encapsulation dot1q/m.test(txt);
}
/** commands + warnings for the pending changes of one switch. Lines are sent inside configuration mode. */
function chgPlan(S, items) {
  const os = pushOs(S), v = S.vendor, d = S.data || {}, L = [], warn = [], info = [], checks = [], block = [];
  const W = (sev, t) => warn.push({ sev, t });
  const nb = Object.fromEntries(pushNeighbours(S, d).map(x => [x.key, x]));
  const I = inst(S, curInst()), rootPort = I?.rootPort ? Parser.normPort(I.rootPort) : '';
  const mg = mgmtIf(S);
  const defs = d.vlanDefs || {};
  const need = new Set();   // VLANs that must exist first
  const ports = {};
  for (const it of items.filter(x => x.type === 'port')) (ports[it.key] ||= []).push(it);
  // ---- interfaces
  const per = [];   // [ [lines], ... ] per port (Cisco / AOS-CX: one interface block; ProVision: own contexts)
  for (const [key, its] of Object.entries(ports)) {
    const b = portBase(S, d, key), name = b.name, f = Object.fromEntries(its.map(x => [x.field, x]));
    const link = nb[key], up = key === rootPort, where = link ? ` (the link to ${link.nb || 'a neighbour'})` : up ? ' (the root port – the way to the spanning-tree root)' : '';
    const crit = !!(link && link.kind !== 'ap') || up;
    const add = f.tagged ? f.tagged.to.filter(x => !f.tagged.from.includes(x)) : [], rem = f.tagged ? f.tagged.from.filter(x => !f.tagged.to.includes(x)) : [];
    if (f.untagged) need.add(+f.untagged.to);
    add.forEach(x => need.add(x));
    const blk = [];
    // access -> trunk: the access VLAN (or the new untagged VLAN) becomes the native VLAN; Cisco / AOS-CX / Comware
    // also allow it on the trunk, so the allowed list is native + tagged. ProVision and FortiSwitch have no mode: the
    // port is a trunk as soon as it carries tagged VLANs.
    const toTrunk = !!(f.mode && f.mode.to === 'trunk' && b.mode === 'access');
    const modeCmd = toTrunk && ['cisco', 'arubacx', 'comware'].includes(v);
    const nat = toTrunk ? +(f.untagged ? f.untagged.to : b.untagged) || 1 : 0;
    const allow = toTrunk ? [...new Set([...(modeCmd ? [nat] : []), ...(f.tagged ? f.tagged.to : [])])].sort((x, y) => x - y) : [];
    if (toTrunk) {
      const why = portTrunkWhy(S, b);
      if (why) block.push(`${name}: cannot be made a trunk – ${why}.`);
      else if (!modeCmd && !(f.tagged && f.tagged.to.length)) block.push(`${name}: give at least one tagged VLAN – on ${v === 'aruba' ? 'ArubaOS-Switch' : 'FortiSwitch'} a port becomes a trunk by carrying tagged VLANs.`);
      else if (v === 'aruba' && f.tagged.to.includes(nat)) block.push(`${name}: VLAN ${nat} is the untagged VLAN – it cannot be tagged on the same port too.`);
      allow.filter(x => x !== +b.untagged).forEach(x => need.add(x));   // the access VLAN exists already
    }
    if (v === 'fortinet') {
      // FortiSwitchOS: one "config switch interface" / "edit port" block per port; status lives under physical-port
      const tl = f.tagged ? f.tagged.to : null;
      if (f.desc || f.untagged || f.tagged || f.edge || f.bpduGuard || f.dot1x) {
        blk.push('config switch interface', `edit ${name}`);
        if (f.desc) blk.push(f.desc.to ? `set description "${f.desc.to.replace(/"/g, '')}"` : 'unset description');
        if (f.untagged) blk.push(`set native-vlan ${f.untagged.to}`);
        if (tl) blk.push(tl.length ? `set allowed-vlans ${vlanText(tl)}` : 'unset allowed-vlans');
        if (f.edge) blk.push(`set edge-port ${f.edge.to ? 'enabled' : 'disabled'}`);
        if (f.bpduGuard) blk.push(`set stp-bpdu-guard ${f.bpduGuard.to ? 'enabled' : 'disabled'}`);
        if (f.dot1x) blk.push('config port-security', `set port-security-mode ${f.dot1x.to ? '802.1X' : 'none'}`, 'end');
        blk.push('next', 'end');
      }
      if (f.shutdown) blk.push('config switch physical-port', `edit ${name}`, `set status ${f.shutdown.to ? 'down' : 'up'}`, 'next', 'end');
    } else if (v === 'aruba') {
      if (f.desc || f.shutdown) { blk.push(`interface ${name}`); if (f.desc) blk.push(f.desc.to ? `name "${f.desc.to.replace(/"/g, '')}"` : 'no name'); if (f.shutdown) blk.push(f.shutdown.to ? 'disable' : 'enable'); blk.push('exit'); }
      if (f.untagged) blk.push(`vlan ${f.untagged.to}`, `untagged ${name}`, 'exit');
      for (const x of add) blk.push(`vlan ${x}`, `tagged ${name}`, 'exit');
      for (const x of rem) blk.push(`vlan ${x}`, `no tagged ${name}`, 'exit');
      if (f.dot1x) blk.push(`${f.dot1x.to ? '' : 'no '}aaa port-access authenticator ${name}`);
      if (f.edge) blk.push(`${f.edge.to ? '' : 'no '}spanning-tree ${name} admin-edge-port`);
      if (f.bpduGuard) blk.push(`${f.bpduGuard.to ? '' : 'no '}spanning-tree ${name} bpdu-protection`);
    } else if (v === 'comware') {
      // Comware: interface view, "undo" instead of "no", "quit" back to system view
      const hy = b.mode === 'hybrid';
      blk.push(`interface ${name}`);
      if (f.desc) blk.push(f.desc.to ? `description ${f.desc.to}` : 'undo description');
      if (modeCmd) { blk.push('port link-type trunk', `port trunk permit vlan ${cwVlans(allow)}`, `port trunk pvid vlan ${nat}`); if (!allow.includes(1)) blk.push('undo port trunk permit vlan 1'); }
      if (f.untagged && !modeCmd) blk.push(...(hy ? [`port hybrid vlan ${f.untagged.to} untagged`, `port hybrid pvid vlan ${f.untagged.to}`] : b.mode === 'trunk' ? [`port trunk pvid vlan ${f.untagged.to}`] : [`port access vlan ${f.untagged.to}`]));
      if (add.length && !modeCmd) blk.push(hy ? `port hybrid vlan ${cwVlans(add)} tagged` : `port trunk permit vlan ${cwVlans(add)}`);
      if (rem.length && !modeCmd) blk.push(hy ? `undo port hybrid vlan ${cwVlans(rem)}` : `undo port trunk permit vlan ${cwVlans(rem)}`);
      if (f.dot1x) blk.push(f.dot1x.to ? 'dot1x' : 'undo dot1x');
      if (f.edge) blk.push(f.edge.to ? 'stp edged-port' : 'undo stp edged-port');
      if (f.bpduGuard) blk.push(f.bpduGuard.to ? 'stp port bpdu-protection enable' : 'undo stp port bpdu-protection');
      if (f.shutdown) blk.push(f.shutdown.to ? 'shutdown' : 'undo shutdown');
      blk.push('quit');
    } else {
      blk.push(`interface ${name}`);
      if (f.desc) blk.push(f.desc.to ? `description ${f.desc.to}` : 'no description');
      if (modeCmd) {
        if (v === 'arubacx') blk.push(`vlan trunk native ${nat}`, `vlan trunk allowed ${vlanText(allow)}`);
        else { if (os !== 'nxos' && ciscoNeedsEncap(S)) blk.push('switchport trunk encapsulation dot1q'); blk.push(`switchport trunk native vlan ${nat}`, `switchport trunk allowed vlan ${vlanText(allow)}`, 'switchport mode trunk'); }
      }
      if (f.untagged && !modeCmd) blk.push(v === 'arubacx' ? (b.mode === 'trunk' ? `vlan trunk native ${f.untagged.to}` : `vlan access ${f.untagged.to}`) : (b.mode === 'trunk' ? `switchport trunk native vlan ${f.untagged.to}` : `switchport access vlan ${f.untagged.to}`));
      if (add.length && !modeCmd) blk.push(v === 'arubacx' ? `vlan trunk allowed ${vlanText(add)}` : `switchport trunk allowed vlan add ${vlanText(add)}`);
      if (rem.length && !modeCmd) blk.push(v === 'arubacx' ? `no vlan trunk allowed ${vlanText(rem)}` : `switchport trunk allowed vlan remove ${vlanText(rem)}`);
      if (f.dot1x) blk.push(...(v === 'arubacx' ? (f.dot1x.to ? ['aaa authentication port-access dot1x authenticator', 'enable', 'exit'] : ['no aaa authentication port-access dot1x authenticator']) : (f.dot1x.to ? ['authentication port-control auto', 'dot1x pae authenticator'] : ['no authentication port-control auto', 'no dot1x pae authenticator'])));
      if (f.edge) blk.push(v === 'arubacx' ? `${f.edge.to ? '' : 'no '}spanning-tree port-type admin-edge` : os === 'nxos' ? (f.edge.to ? `spanning-tree port type edge${b.mode === 'trunk' ? ' trunk' : ''}` : 'no spanning-tree port type') : (f.edge.to ? `spanning-tree portfast${b.mode === 'trunk' ? ' trunk' : ''}` : 'no spanning-tree portfast'));
      if (f.bpduGuard) blk.push(v === 'arubacx' ? `${f.bpduGuard.to ? '' : 'no '}spanning-tree bpdu-guard` : (f.bpduGuard.to ? 'spanning-tree bpduguard enable' : 'no spanning-tree bpduguard'));
      if (f.shutdown) blk.push(f.shutdown.to ? 'shutdown' : 'no shutdown');
      blk.push('exit');
    }
    per.push(blk);
    // ---- what it can do to traffic
    if (f.shutdown?.to) W(crit ? 'crit' : 'warn', `${name}${where}: the port is switched off${crit ? ' – this cuts the connection to everything behind it' : ''}.`);
    if (toTrunk) {
      W(crit ? 'crit' : 'warn', `${name}${where}: access → trunk. Untagged traffic stays in VLAN ${nat} (native); ${(f.tagged?.to || []).filter(x => x !== nat).length ? `tagged: VLAN ${vlanText((f.tagged?.to || []).filter(x => x !== nat))}` : 'no tagged VLANs yet'}. The device on the other end must be set up as a trunk with the same native VLAN.`);
      if (f.dot1x?.to ?? b.dot1x) W(v === 'cisco' ? 'crit' : 'warn', `${name}: 802.1X is on. ${v === 'cisco' ? 'Cisco IOS refuses "switchport mode trunk" while 802.1X / port-security is configured on the port – switch 802.1X off in the same change, or the push stops there.' : 'Check that 802.1X still works for the devices behind this trunk.'}`);
      if ((f.edge?.to ?? b.edge) && v === 'cisco') info.push(`${name}: "spanning-tree portfast" has no effect on a trunk (only "portfast trunk" does).`);
      if (modeCmd && v === 'cisco' && os !== 'nxos' && !ciscoNeedsEncap(S)) info.push(`${name}: if the switch answers that the trunk encapsulation is "Auto" (older Catalyst 3560 / 3750 / 4500 / 6500), add "switchport trunk encapsulation dot1q" before "switchport mode trunk" in the commands.`);
    }
    if (f.untagged && !toTrunk) W(b.mode === 'trunk' ? 'crit' : crit ? 'crit' : 'warn', b.mode === 'trunk' ? `${name}${where}: native VLAN ${f.untagged.from} → ${f.untagged.to}. Both ends of a trunk must use the same native VLAN – change the other end too, or untagged traffic is lost.` : `${name}${where}: moves to VLAN ${f.untagged.to} – the device on it gets an address in the new VLAN (it may need to reconnect).`);
    if (rem.length && !toTrunk) W(crit || (mg?.vlan && rem.includes(mg.vlan)) ? 'crit' : 'warn', `${name}${where}: VLAN ${vlanText(rem)} no longer crosses this port${mg?.vlan && rem.includes(mg.vlan) ? ` – VLAN ${mg.vlan} is the management VLAN` : ''}.`);
    if (f.dot1x?.to) W(crit ? 'crit' : 'warn', `${name}${where}: 802.1X on – the port only passes traffic after the device authenticates. 802.1X / RADIUS must already be set up globally on the switch${v === 'fortinet' ? ' (config user radius, config switch global / port-security settings)' : v === 'aruba' ? ' (aaa authentication port-access eap-radius, radius-server host)' : v === 'arubacx' ? ' (radius-server host, aaa authentication port-access dot1x authenticator enable)' : v === 'comware' ? ' (dot1x globally, a radius scheme and an ISP domain that uses it)' : ' (aaa new-model, dot1x system-auth-control, a RADIUS server)'}.`);
    if (f.edge?.to && crit) W('crit', `${name}${where}: edge port towards another switch – a loop is no longer caught by spanning-tree in time.`);
    if (f.bpduGuard?.to && crit) W('crit', `${name}${where}: BPDU guard towards another switch – the port shuts itself down at the first BPDU.`);
    if (f.dot1x?.to && (b.mode === 'trunk' || b.mode === 'hybrid')) W('warn', `${name}${where}: 802.1X on a port with tagged VLANs. ${v === 'cisco' ? 'Cisco IOS only accepts 802.1X on ports in switchport mode access (tagged voice VLAN is fine) – on a real trunk the switch refuses the command and the push stops there.' : 'Only the untagged VLAN is authenticated per device unless the RADIUS server assigns VLANs – check that phones / APs behind the port can still log in.'}`);
    if (f.dot1x?.to === false || f.edge?.to === false || f.bpduGuard?.to === false) info.push(`${name}: a protection is switched off.`);
    if (modeCmd) {
      // after the change the port must be a trunk with this native VLAN and exactly this allowed list
      checks.push({ key, field: 'mode', to: 'trunk', from: 'access', name }, { key, field: 'untagged', to: nat, from: b.untagged, name }, { key, field: 'tagged', to: allow, from: b.tagged, name });
      for (const it of its) if (!['mode', 'untagged', 'tagged'].includes(it.field)) checks.push({ key, field: it.field, to: it.to, from: it.from, name });
    } else for (const it of its) checks.push({ key, field: it.field, to: it.to, from: it.from, name });
  }
  // VLANs that do not exist yet are created first (otherwise the switch refuses or the port carries nothing)
  const create = [...need].filter(x => !(String(x) in defs) && !(x in defs));
  const pre = [];
  if (v === 'fortinet' && create.length) pre.push('config switch vlan', ...create.flatMap(x => [`edit ${x}`, 'next']), 'end');
  for (const x of create) { if (v !== 'fortinet') pre.push(`vlan ${x}`, v === 'comware' ? 'quit' : 'exit'); info.push(`VLAN ${x} does not exist on this switch – it is created first (without a name).`); }
  L.push(...pre, ...per.flat());
  // ---- hostname
  const hn = items.find(x => x.type === 'hostname');
  if (hn) { L.push(...(v === 'fortinet' ? ['config system global', `set hostname ${hn.to}`, 'end'] : [v === 'aruba' ? `hostname "${hn.to}"` : v === 'comware' ? `sysname ${hn.to}` : `hostname ${hn.to}`])); info.push(`The prompt changes to ${hn.to}; NETCOLLECT logs in again expecting the new name.`); checks.push({ field: 'hostname', to: hn.to, from: hn.from }); }
  // ---- command blocks added by other pages (Suggestions, scripts): sent as written, after the interface changes
  for (const sc of items.filter(x => x.type === 'script')) {
    const lines = (Array.isArray(sc.to) ? sc.to : []).map(l => String(l).replace(/\s+$/, '')).filter(l => l.trim());
    L.push(...lines);
    const timeOnly = lines.every(l => /^\s*(no\s+|undo\s+)?(ntp|sntp|clock|timesync|time(\s|$)|timezone)/i.test(l) || /^\s*(exit|quit|end|config\s+system\s+ntp|edit|next|set\s+(ntpsync|server|ntpserver|type|syncinterval|timezone)\b)/i.test(l));
    W(timeOnly ? 'info' : (sc.sev || 'warn'), `${sc.label || 'Command block'}${sc.source ? ` (from ${sc.source})` : ''}: ${lines.length} line(s) sent as written – read them before you approve.`);
  }
  // ---- management IP (always last: the connection moves to the new address)
  let ipAfter = '';
  // ---- one-time clock set (exec mode, after the configuration; the time is this PC's clock at that moment)
  // ---- save the running-config: the install wizard always saves before the change (and after it, with "save after")
  const sv = items.find(x => x.type === 'save');
  if (sv) {
    if (v === 'fortinet') block.push('A FortiSwitch saves its configuration by itself.');
    else info.push(`The running-config is saved (${PUSH_STEPS[os]?.save || 'write memory'}). The unsaved lines are shown before it is saved, and you can still stop there.`);
  }
  const clk = items.find(x => x.type === 'clock');
  let setClock = false;
  if (clk) {
    if (!chgClockOk(S)) block.push('Setting the clock from here is offered for Cisco IOS / IOS-XE, AOS-CX and Comware.');
    else { setClock = true; info.push(`The clock is set once to this PC's time (${new Date().toTimeString().slice(0, 8)} now – the exact time is taken when it runs).${S.data?.time?.ntp?.servers?.length ? ' This switch uses NTP, which will correct it again.' : ' Configure NTP so the clock stays right.'}`); }
  }
  const ipc = items.find(x => x.type === 'ip');
  let tail = 0;
  if (ipc) {
    const mv = ipc.mv || { len: mg?.len, vlan: mg?.vlan, gw: d.l3?.defaultGw || '', gwOld: d.l3?.defaultGw || '', removeOld: true };
    const ifo = mg && (d.l3?.ifs || []).find(x => x.name === mg.name);
    const routed = !!d.l3?.routing, gwOld = mv.gwOld || '', gw = mv.gw || '';
    const newVlan = mv.vlan !== mg?.vlan;
    const vExists = String(mv.vlan) in defs || mv.vlan in defs;
    if (os === 'nxos') block.push('Changing the management IP is not offered on NX-OS (it has no timed rollback).');
    else if (v === 'fortinet') block.push('Changing the management IP of a FortiSwitch is not offered from here – change it by hand (config system interface).');
    else if (v === 'comware' && mg && !/^vlan-interface/i.test(mg.name)) block.push(`${S.ip} is on ${mg.name}, not on a Vlan-interface – change it by hand.`);
    else if (!mg) block.push(`The interface that holds ${S.ip} was not found in the collected configuration – collect the switch again.`);
    else if (!mg.vlan) block.push(`${S.ip} is on ${mg.name}, not on a VLAN interface – change it by hand.`);
    else if (ifo?.vrf && !/^default$/i.test(ifo.vrf)) block.push(`${mg.name} is in VRF ${ifo.vrf} – change it by hand.`);
    else if (!gw && !sameNet(ipc.from, ipc.to, mv.len)) block.push(`${ipc.to}/${mv.len} is another subnet: give the default gateway of the new subnet.`);
    else if (newVlan && !pushNeighbours(S, d).some(n => { if (n.kind !== 'switch') return false; let c = d.ports?.[n.key]; if (c?.lag) c = d.ports[Parser.normPort(c.lag)] || c; if (!c) return false; if (v !== 'aruba' && (c.mode === 'trunk' || c.allowed) && (!c.allowed || /^all$/i.test(c.allowed))) return true; const r = pushCarried(c); return r.all || r.set.has(mv.vlan); }))
      block.push(`VLAN ${mv.vlan} is not carried on any link to another switch, so the switch could not reach ${gw || 'the gateway'} on the new address. Add VLAN ${mv.vlan} to the uplinks first (Add VLANs), push that, then move the management IP.`);
    else {
      ipAfter = ipc.to;
      const newIf = v === 'cisco' ? `interface Vlan${mv.vlan}` : v === 'comware' ? `interface Vlan-interface${mv.vlan}` : `interface vlan ${mv.vlan}`;
      const cw = v === 'comware', ex = cw ? 'quit' : 'exit', addr = (ip, len) => v === 'cisco' || cw ? `ip address ${ip} ${maskOf(len)}` : `ip address ${ip}/${len}`;
      const pre = [], fin = [];   // pre: sent line by line; fin: sent together at the end (they can end this session)
      // 1 · the new address (on a new VLAN: create the VLAN and its interface first)
      if (v === 'aruba') {
        if (newVlan) { pre.push(`vlan ${mv.vlan}`); if (mv.vname && !vExists) pre.push(`name "${mv.vname}"`); pre.push(`ip address ${ipc.to}/${mv.len}`, 'exit'); }
        else if (ipc.to !== ipc.from) pre.push(`vlan ${mg.vlan}`, `ip address ${ipc.to}/${mv.len}`, 'exit');
      } else {
        if (newVlan) { if (!vExists) { pre.push(`vlan ${mv.vlan}`); if (mv.vname) pre.push(`name ${mv.vname}`); pre.push(ex); } pre.push(newIf, addr(ipc.to, mv.len), cw ? 'undo shutdown' : 'no shutdown', ex); }
        else if (ipc.to !== ipc.from) fin.push(`interface ${mg.name}`, addr(ipc.to, mv.len), ex);   // replaces the address in place
      }
      // 2 · the default gateway
      if (gw && gw !== gwOld) {
        if (cw) {
          fin.push(`ip route-static 0.0.0.0 0 ${gw}`);
          if (gwOld) fin.push(`undo ip route-static 0.0.0.0 0 ${gwOld}`);
        } else if (v === 'arubacx' || routed) {
          fin.push(v === 'arubacx' ? `ip route 0.0.0.0/0 ${gw}` : `ip route 0.0.0.0 0.0.0.0 ${gw}`);
          if (gwOld) fin.push(v === 'arubacx' ? `no ip route 0.0.0.0/0 ${gwOld}` : `no ip route 0.0.0.0 0.0.0.0 ${gwOld}`);
        } else fin.push(`ip default-gateway ${gw}`);
      }
      // 3 · the old address
      if (mv.removeOld && (newVlan || v === 'aruba') && ipc.to !== ipc.from) {
        if (v === 'aruba') fin.push(`vlan ${mg.vlan}`, `no ip address ${ipc.from}/${mg.len}`, 'exit');
        else fin.push(`interface ${mg.name}`, cw ? `undo ip address ${ipc.from} ${maskOf(mg.len)}` : v === 'cisco' ? `no ip address ${ipc.from} ${maskOf(mg.len)}` : `no ip address ${ipc.from}/${mg.len}`, ex);
      }
      if (!fin.length && pre.length) fin.push(pre.pop());   // the engine needs at least one final line
      L.push(...pre, ...fin); tail = fin.length;
      if (newVlan && !vExists) info.push(`VLAN ${mv.vlan} does not exist on this switch – it is created${mv.vname ? ` as ${mv.vname}` : ''}.`);
      W('crit', `Management ${ipc.from}/${mg.len} on ${mg.name} → ${ipc.to}/${mv.len}${newVlan ? ` on VLAN ${mv.vlan}` : ''}${gw !== gwOld ? `, default gateway ${gwOld || 'none'} → ${gw}` : ''}. The last ${tail} line(s) are sent together because they move the switch away from this session. NETCOLLECT then logs in on ${ipc.to}; if that fails, the rollback restores the old configuration – keep the rollback timer on. Update DNS, monitoring, ACLs and jump hosts that use the old address.`);
      if (newVlan) W('warn', `Every switch between this one and ${gw || 'the gateway'} must carry VLAN ${mv.vlan}, and the gateway must have an address in ${ipc.to}/${mv.len}.`);
      if (!mv.removeOld && ipc.to !== ipc.from && newVlan) info.push(`${ipc.from} stays on ${mg.name}.`);
      checks.push({ field: 'ip', to: ipc.to, from: ipc.from });
    }
  }
  return { S, os, vendor: v, items, lines: L, warn, info, checks, block, ipAfter, tail, setClock, saveOnly: !!sv && v !== 'fortinet', hostnameAfter: hn ? hn.to : '', hostname: hn ? hn.from : S.hostname, ip: S.ip };
}

/* ---------- every line around the change (shown in the review) ---------- */
function chgScript(p, rb, saveAfter) {
  const x = PUSH_STEPS[p.os], L = [];
  L.push(`! 1 · Pre-check (read only): ${PUSH_PRE[p.vendor].join(', ')}`, '!     the switch must still be as collected – stop if anything differs');
  L.push('! 2 · Save the current configuration', x.save);
  if (rb) L.push(`! 3 · Arm the automatic rollback (${rb} min)`, ...x.arm(rb)); else L.push('! 3 · Automatic rollback: OFF');
  const forti = p.vendor === 'fortinet';
  const cw = p.vendor === 'comware';
  L.push('! 4 · The change', ...(forti ? [] : [p.vendor === 'aruba' ? 'configure' : cw ? 'system-view' : 'configure terminal']), ...(() => { let inBlk = false, depth = 0; const out = forti ? p.lines.map(l => { if (/^(end|next)$/.test(l)) { if (l === 'end') depth = Math.max(0, depth - 1); const r = '    '.repeat(depth) + (l === 'next' ? '' : '') + l; return r; } const r = '    '.repeat(depth) + l; if (/^config\s/.test(l)) depth++; return r; }) : p.lines.map(l => { if (/^(interface|vlan)\b/.test(l)) { inBlk = true; return l; } if (/^(exit|quit)\b/.test(l)) { inBlk = false; return l; } return (inBlk ? '  ' : '') + l; }); if (p.ipAfter && p.tail > 1) out.splice(out.length - p.tail, 0, `!   --- the next ${p.tail} lines are sent together (they move the switch away from this session) ---`); return out; })(), ...(p.ipAfter ? ['!   (the connection to the old address ends here – NETCOLLECT logs in on ' + p.ipAfter + ')'] : forti ? [] : [cw ? 'return' : 'end']),
    ...(p.setClock ? [p.vendor === 'arubacx' ? 'clock datetime <YYYY-MM-DD HH:MM:SS of this PC when it runs>' : cw ? 'clock datetime <HH:MM:SS MM/DD/YYYY of this PC when it runs>' : 'clock set <HH:MM:SS D Mon YYYY of this PC when it runs>', '!   (exec mode; if the switch refuses it, the change still counts – the clock is not part of the configuration)'] : []));
  L.push('! 5 · Validate: log in again, check every change above is in place, LLDP neighbours and the spanning-tree root are unchanged');
  L.push(rb ? '! 6 · Only if every check passes – cancel the automatic rollback' + (saveAfter ? ' and save' : '') : '! 6 · Only if every check passes' + (saveAfter ? ' – save' : ''));
  if (rb) L.push(...x.ok);
  if (saveAfter && !(forti && rb)) L.push(x.save);   // FortiSwitch: confirming already saves
  L.push(rb ? `! If a check fails or the switch cannot be reached: ${x.revert(rb)}` : '! If a check fails: the run stops; nothing is undone automatically');
  return L;
}
const SEV_TXT = { crit: 'May interrupt traffic', warn: 'Check', info: 'Note' };
const warnHtml = p => [...p.block.map(t => `<div class="ins crit" style="padding:6px 10px;margin:4px 0"><b>Cannot push:</b> ${esc(t)}</div>`),
  ...p.warn.map(w => `<div class="ins ${w.sev}" style="padding:6px 10px;margin:4px 0"><b>${SEV_TXT[w.sev]}:</b> ${esc(w.t)}</div>`),
  ...p.info.map(t => `<div class="muted" style="margin:2px 0">ℹ ${esc(t)}</div>`)].join('');

const PEND_TXT = it => it.type === 'save' ? `${it.label || 'Save the running-config'}${it.source ? ' (' + it.source + ')' : ''}` : it.type === 'ip' && it.mv ? `management IP ${it.from} → ${it.to}/${it.mv.len} · VLAN ${it.mv.vlan}${it.mv.gw && it.mv.gw !== it.mv.gwOld ? ` · gateway ${it.mv.gwOld || 'none'} → ${it.mv.gw}` : ''}` : it.type === 'clock' ? `${it.label || 'Set the clock'}: once, to this PC's time${it.source ? ' (' + it.source + ')' : ''}` : it.type === 'script' ? `${it.label || 'command block'}${it.source ? ' (' + it.source + ')' : ''}: ${(it.to || []).length} line(s)` : it.type === 'hostname' ? `hostname ${it.from} → ${it.to}` : it.type === 'ip' ? `management IP ${it.from} → ${it.to}` :
  `${PORT_LABEL[it.field] || it.field}: ${fmtPend(it.field, it.from)} → ${fmtPend(it.field, it.to)}`;
const fmtPend = (f, v) => f === 'tagged' ? (v.length ? vlanText(v) : 'none') : typeof v === 'boolean' ? (v ? 'on' : 'off') : v === '' ? '(none)' : String(v);
/* ---------- review + approve (as on Push VLANs) ---------- */
// Lines that change who can log in or how (same list as guard.rs ACCESS). The program refuses them unless the
// user ticks "Allow login and management access changes"; 802.1X / port access and crypto key generate stay normal.
const ACCESS_RX = new RegExp('^\\s*(no\\s+)?(' + [
  'aaa\\s+new-model',
  'aaa\\s+authentication\\s+(login|enable|ssh|telnet|console|web|web-browser|minus|allow-vlan|mgmt|local-user|num-attempts|lockout|password|rest|https-server)\\b',
  'aaa\\s+authorization\\s+(exec|commands|console|config-commands|configuration|group|login|reverse-access)\\b',
  'aaa\\s+accounting\\s+(exec|commands|connection|system|all-mgmt)\\b',
  'aaa\\s+(server-group|group\\s+server)\\b.*\\b(tacacs|tacacs\\+)\\b',
  'username\\b', 'user\\s+\\S+', 'user-group\\b', 'enable\\s+(secret|password|algorithm-type)\\b',
  'password\\s+(manager|operator|all|minimum-length|complexity|configuration)\\b', 'password\\b',
  'tacacs(-server)?\\b', 'tacacs\\s+server\\b',
  'line\\s+(vty|con|console|aux)\\b', 'transport\\s+(input|output)\\b', 'access-class\\b', 'login(\\s|$)', 'exec-timeout\\b', 'privilege\\b',
  'ip\\s+ssh\\b', 'ssh\\s+server\\b', 'ip\\s+authorized-managers\\b', 'ipv6\\s+authorized-managers\\b', 'management-access\\b',
  'crypto\\s+key\\s+(zeroize|import)\\b', 'console\\s+(local-terminal|inactivity-timer)\\b'].join('|') + ')', 'i');
const accessLines = p => p.lines.filter(l => ACCESS_RX.test(l.trim()));
function chgNow(S, d, c) {
  if (c.field === 'hostname') return d.cfgHostname || d.hostname || '';
  return portBase(S, d, c.key)[c.field];
}
function chgVerify(plan, before, after) {
  const S = plan.S, out = [];
  for (const c of plan.checks) {
    if (c.field === 'ip' || c.field === 'touch') continue;   // reaching the switch on the new address is the check; 'touch': a port named in custom / edited lines
    const now = chgNow(S, after, c);
    if (c.field === 'tagged') { const miss = c.to.filter(v => !now.includes(v)), extra = c.from.filter(v => !c.to.includes(v) && now.includes(v)); if (miss.length || extra.length) out.push({ t: `${c.name}: tagged VLANs are ${vlanText(now) || 'none'}, expected ${vlanText(c.to) || 'none'}` }); }
    else if (!pendSame(c.field === 'hostname' ? String(now).toLowerCase() : now, c.field === 'hostname' ? String(c.to).toLowerCase() : c.to)) out.push({ t: `${c.name ? c.name + ': ' : ''}${PORT_LABEL[c.field] || c.field} is ${JSON.stringify(now)}, expected ${JSON.stringify(c.to)}` });
  }
  // ports that were not part of the change keep every VLAN they carried
  const touched = new Set(plan.checks.map(c => c.key).filter(Boolean));
  for (const [k, b] of Object.entries(before.ports || {})) {
    if (touched.has(k)) continue;
    const B = pushCarried(b); if (!B.all && !B.set.size) continue;
    const A = pushCarried(after.ports?.[k]); if (A.all) continue;
    const lost = B.all ? ['all'] : [...B.set].filter(v => !A.set.has(v));
    if (lost.length) out.push({ t: `${b.name || k} no longer carries VLAN ${pushCompact(lost)} – it was not part of the change` });
  }
  // the same LLDP neighbours (except on ports that were switched off or moved on purpose)
  const off = new Set(plan.checks.filter(c => c.key && (c.field === 'shutdown' || c.field === 'untagged' || c.field === 'dot1x' || c.field === 'touch')).map(c => c.key));
  const key = n => Parser.normPort(n.local) + '|' + String(n.sysName || n.chassis || '').toLowerCase();
  const now = new Set((after.lldp || []).map(key));
  const gone = (before.lldp || []).filter(n => !off.has(Parser.normPort(n.local)) && !now.has(key(n)));
  if (gone.length) out.push({ lldp: true, t: `LLDP neighbour(s) gone: ${gone.map(n => `${n.sysName || n.chassis} on ${n.local}`).join(', ')}` });
  for (const [id, I] of Object.entries(before.stp?.instances || {})) { const J = after.stp?.instances?.[id]; if (I.rootMac && J && J.rootMac && J.rootMac !== I.rootMac) out.push({ t: `spanning-tree root of ${id} changed (${I.rootMac} → ${J.rootMac})` }); }
  return out;
}

/* ---------- a ping window that runs until it is closed ---------- */
/** the offer in every push review (Pending changes, Add VLANs): a ticked box, remembered for the session */
function pingWinOfferHtml(id) {
  if (!APP) return '';
  ui.pingWin ??= true;
  const n = pingWinIps().length, live = PINGRUN.st?.running;
  return `<div class="ins info" style="padding:8px 10px;margin-top:10px"><label class="chk"><input type="checkbox" id="${id}" ${ui.pingWin && n ? 'checked' : ''} ${n ? '' : 'disabled'}>
    <b>Ping all ${n} switch${n === 1 ? '' : 'es'} of the site in a separate window while pushing</b></label>
    <div class="muted" style="margin:2px 0 0 24px">${n ? `The window opens beside this one and keeps pinging in the background until you close it, so you can see at once if a switch stops answering.${live ? ' A ping is already running – it keeps going and keeps its statistics.' : ''}` : 'No switch in this site has a management IP to ping.'}</div></div>`;
}
function pingWinOfferTake(id, bg) { const c = $('#' + id, bg); if (!c || c.disabled) return; ui.pingWin = c.checked; if (c.checked) openPingWindow(); }
function pingWinIps() { return [...new Set(siteSw().filter(s => s.ip && isIp(s.ip)).map(s => s.ip))].slice(0, 1024); }
function openPingWindow() {
  const ips = pingWinIps();
  if (!ips.length) { toast('No devices with an IP in this site.', { err: true }); return Promise.resolve(); }
  // a run that already pings every switch of the site keeps going (and keeps its statistics): only show the window
  const cur = PINGRUN.st, have = new Set((cur?.rows || []).map(r => r.ip));
  const keep = cur?.running && ips.every(ip => have.has(ip));
  return (keep ? Promise.resolve(cur) : api('/api/ping/start', { ips, interval: 1, count: 0, timeout: 1000, size: 32 }))
    .then(st => { PINGRUN.st = st; pingPoll(true); return api('/api/window', { what: 'ping', siteId: P.activeSiteId }); })
    .then(() => toast(keep ? 'Ping window shown – the running ping keeps going until you close the window.' : `Ping window opened for ${ips.length} device(s) – it keeps pinging until you close it.`))
    .catch(e => toast('Could not open the ping window: ' + esc(e.message), { err: true }));
}

/* ---------- Devices: interface editor under each switch ---------- */
/** every port of a switch: from the interface table, the configuration and spanning tree */
function devIfKeys(S) {
  const d = S.data || {}, keys = new Set([...Object.keys(d.ifs || {}), ...Object.keys(d.ports || {})]);
  return [...keys].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
const DEV_BAD = /["\\|;<>`$]/;
/** win: in the device window on the topology, where the flags are a mark with a tooltip and the Suggestions list. Columns marked xw are only shown when the window is wide enough */
function devIfaceHtml(S, win) {
  const d = S.data || {}, ok = chgOk(S), id = curInst();
  const f = (ui.devIfFilter?.[S.id] || '').toLowerCase(), all = !!ui.devIfAll;
  const nbs = new Set(neighborsOf(S.id).map(x => normPort(x.me.port)));
  const keys = devIfKeys(S), rows = keys.map(k => ({ k, o: d.ifs?.[k] || {}, v: portView(S, k) }))
    .filter(r => all || r.o.link === 'up' || r.o.sev || nbs.has(r.k) || Object.keys(r.v.pend).length || (!r.o.link && !d.ifs))
    .filter(r => !f || [r.v.name, r.o.port, r.v.desc, r.v.untagged, vlanText(r.v.tagged || [])].join(' ').toLowerCase().includes(f));
  const why = ok ? '' : !APP ? 'Changing switches needs the desktop app.' : !S.data ? 'Collect this switch first.' : !CHG_VENDORS.includes(S.vendor) ? 'Changes can be pushed to Cisco, ArubaOS-Switch, AOS-CX, H3C / HPE Comware and standalone FortiSwitch switches.' : 'This device cannot be changed from here.';
  const pc = c => c ? ` class="pendv" title="pending: ${esc(String(c.from === '' ? '–' : Array.isArray(c.from) ? vlanText(c.from) || 'none' : c.from))} → ${esc(String(Array.isArray(c.to) ? vlanText(c.to) || 'none' : c.to))}"` : '';
  const dis = (r, fld) => { const e = r.ed[fld]; return !ok ? ` disabled title="${esc(why)}"` : e ? ` disabled title="${esc(e)}"` : ''; };
  const xw = win ? ' class="xw"' : '';
  const body = rows.map(r => {
    const v = r.v, o = r.o; r.ed = portEditable(S, v); const sp = stpPort(S, v.name, id) || stpPort(S, r.k, id);
    const box = fld => `<td${xw} style="text-align:center"><input type="checkbox" data-pe="${S.id}|${esc(r.k)}|${fld}" ${v[fld] ? 'checked' : ''}${dis(r, fld)}${pc(v.pend[fld])}></td>`;
    const err = (o.inErrors > 0 || o.outErrors > 0) ? `${fmtN(o.inErrors || 0)} / ${fmtN(o.outErrors || 0)}` : '';
    return `<tr style="${o.sev ? `background:${SEVBG[o.sev]}` : ''}">
      <td class="mono">${win && o.flags?.length ? `<span class="pflag ${o.sev === 'crit' ? 'crit' : ''}" title="${esc(o.flags.map(x => x.t).join(' · '))}">⚑</span> ` : ''}${esc(o.port || v.name)}${v.lag ? ` <span class="muted lag" title="${esc(v.lag)}">(${esc(v.lag)})</span>` : ''}</td>
      <td><input type="text" data-pe="${S.id}|${esc(r.k)}|desc" value="${esc(v.desc)}" style="width:150px"${dis(r, 'desc')}${pc(v.pend.desc)}></td>
      <td>${esc(o.link ? `${o.link}${o.speed ? ' ' + o.speed : ''}` : '')}</td>
      <td>${!r.ed.mode || v.pend.mode ? `<select data-pe="${S.id}|${esc(r.k)}|mode" style="width:78px"${dis(r, 'mode')}${pc(v.pend.mode)}><option value="access" ${v.mode === 'access' ? 'selected' : ''}>access</option><option value="trunk" ${v.mode === 'trunk' ? 'selected' : ''}>trunk</option></select>` : `<span title="${esc(r.ed.mode)}">${esc(v.mode)}</span>`}</td>
      <td><input type="text" data-pe="${S.id}|${esc(r.k)}|untagged" value="${esc(v.untagged)}" style="width:56px;font-family:var(--mono)"${dis(r, 'untagged')}${pc(v.pend.untagged)}></td>
      <td>${v.all ? '<span class="mono">all</span>' : `<input type="text" data-pe="${S.id}|${esc(r.k)}|tagged" value="${esc(vlanText(v.tagged || []))}" placeholder="${v.mode === 'trunk' ? 'none' : '–'}" style="width:120px;font-family:var(--mono)"${dis(r, 'tagged')}${pc(v.pend.tagged)}>`}</td>
      ${box('dot1x')}${box('edge')}${box('bpduGuard')}${box('shutdown')}
      <td${xw}>${sp ? `<span class="role ${esc(sp.role || '')}">${esc(sp.role || '')}</span> <span class="state-${esc(sp.state || '')}">${esc(sp.state || '')}</span>` : ''}</td>
      <td${xw}>${o.rxBytes != null ? fmtMB(o.rxBytes) : ''}</td><td${xw}>${o.txBytes != null ? fmtMB(o.txBytes) : ''}</td>
      <td${xw} style="${err ? 'color:#ff9b94;font-weight:700' : ''}">${err}</td><td${xw}>${o.crc > 0 ? `<span style="color:#ff9b94;font-weight:700">${fmtN(o.crc)}</span>` : ''}</td>
      ${win ? `<td class="xw">${o.rxDrops > 0 || o.txDrops > 0 ? `<span style="color:#f2c76b">${fmtN(o.rxDrops || 0)} / ${fmtN(o.txDrops || 0)}</span>` : ''}</td><td class="xw">${o.rxPower != null || o.txPower != null ? `${o.rxPower ?? '–'} / ${o.txPower ?? '–'}` : o.fiber ? 'no DOM' : ''}</td>` : ''}
      ${win ? '' : `<td style="white-space:normal;font-size:11.5px;color:${o.sev === 'crit' ? '#ff9b94' : '#f2c76b'}">${esc((o.flags || []).map(x => x.t).join(' · '))}</td>`}</tr>`;
  }).join('');
  const np = pendFor(S).length;
  return `<div class="devx"><div class="row" style="margin-bottom:6px;gap:10px">
      <input type="search" data-devf="${S.id}" placeholder="Filter ports…" value="${esc(ui.devIfFilter?.[S.id] || '')}" style="width:180px">
      <label class="chk"><input type="checkbox" data-devall ${all ? 'checked' : ''}> include ports that are down</label>
      <span class="muted">${rows.length} port(s)${why ? ' · ' + esc(why) : ' · edits become pending changes – nothing is sent until you push them'}</span>
      ${win ? '<button class="btn sm" data-pbig title="Make the window larger to see and change every column">More columns</button>' : ''}
      ${np ? `<button class="btn sm primary" data-devpush="${S.id}" style="margin-left:auto">⇪ Review ${np} pending change(s)</button>` : ''}
      <a href="#" data-devfull style="${np ? '' : 'margin-left:auto'}">full interface table →</a></div>
    <div class="twrap"><table class="ptbl"><tr><th>Port</th><th>Description</th><th>Link</th><th>Mode</th><th>Untagged</th><th>Tagged</th>${['802.1X', 'Edge', 'BPDU guard', 'Disabled', 'STP', 'RX', 'TX', 'Errors in / out', 'CRC', ...(win ? ['Drops rx / tx', 'Optics Rx / Tx dBm'] : ['Flags'])].map(h => `<th${xw}>${h}</th>`).join('')}</tr>
    ${body || `<tr><td colspan="18" class="muted" style="padding:12px;white-space:normal">${keys.length && !all && !f ? `No active ports. Tick “include ports that are down” to see all ${keys.length}.` : 'No ports to show.'}</td></tr>`}</table></div></div>`;
}
function devIfaceBind(root, rerender) {
  $$('[data-pe]', root).forEach(inp => inp.onchange = () => {
    const [sid, key, fld] = inp.dataset.pe.split('|'), S = swById(sid); if (!S || !chgOk(S)) return;
    const base = portBase(S, S.data, key), name = base.name;
    let val;
    if (inp.type === 'checkbox') val = inp.checked;
    else if (fld === 'mode') {
      val = inp.value; if (!['access', 'trunk'].includes(val)) return rerender();
      if (val === 'trunk' && portTrunkWhy(S, base)) { toast(esc(portTrunkWhy(S, base)), { err: true }); return rerender(); }
      if (val === base.mode) { const t = pendGet(S, 'port', key, 'tagged'); if (t) pendDrop([t.id]); }   // back to access: no tagged VLANs
      else if (['aruba', 'fortinet'].includes(S.vendor)) toast(`${esc(name)}: add the tagged VLANs in the Tagged column – the port becomes a trunk by carrying them.`);
      else toast(`${esc(name)} becomes a trunk: VLAN ${esc(base.untagged)} stays untagged (native). Add tagged VLANs in the Tagged column.`);
    }
    else if (fld === 'desc') { val = inp.value.trim(); if (DEV_BAD.test(val) || val.length > 64) { toast('A description may not contain " \\ | ; < > ` $ and must be at most 64 characters.', { err: true }); return rerender(); } }
    else if (fld === 'untagged') { val = +inp.value.trim(); if (!Number.isInteger(val) || val < 1 || val > 4094) { toast('The untagged VLAN must be a number from 1 to 4094.', { err: true }); return rerender(); } }
    else if (fld === 'tagged') { val = vlanList(inp.value); if (!val) { toast('Tagged VLANs: write them like 10,20,30-35.', { err: true }); return rerender(); } }
    else return;
    pendSet(S, 'port', key, fld, base[fld], val, `${name} ${PORT_LABEL[fld]}`);
    rerender();
  });
  $$('[data-devf]', root).forEach(inp => inp.oninput = () => {
    (ui.devIfFilter ||= {})[inp.dataset.devf] = inp.value; rerender();
    const n = $(`[data-devf="${inp.dataset.devf}"]`); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
  });
  $$('[data-devall]', root).forEach(c => c.onchange = () => { ui.devIfAll = c.checked; rerender(); });
  $$('[data-devfull]', root).forEach(a => a.onclick = e => { e.preventDefault(); go('ifaces'); });
  $$('[data-devpush]', root).forEach(b => b.onclick = () => { wizSt().do.pending = true; go('push'); });
}
/** a caret in each collected switch's row that opens its interfaces below the row */
function devExpand(pg, rerender) {
  const open = (ui.devOpen ||= new Set());
  const tbl = $('table[data-tkey="sw"]', pg); if (!tbl) return;
  $$('[data-pick]', tbl).forEach(c => {
    const S = swById(c.dataset.pick); if (!S || !S.data || S.stub) return;
    const tr = c.closest('tr'), td = c.closest('td'), n = pendFor(S).length, isOpen = open.has(S.id);
    const a = document.createElement('a'); a.href = '#'; a.className = 'devcaret'; a.title = isOpen ? 'Hide interfaces' : 'Show and change interfaces (VLANs, 802.1X, spanning tree, statistics)';
    a.innerHTML = `${isOpen ? '▾' : '▸'}${n ? ` <span class="badge warn">${n}</span>` : ''}`;
    a.onclick = e => { e.preventDefault(); isOpen ? open.delete(S.id) : open.add(S.id); rerender(); };
    td.style.whiteSpace = 'nowrap'; td.prepend(a, ' ');
    if (isOpen) {
      const x = document.createElement('tr'); x.className = 'devif';
      x.innerHTML = `<td colspan="${tr.children.length}" style="padding:6px 10px 14px 28px">${devIfaceHtml(S)}</td>`;
      tr.after(x);
    }
  });
  devIfaceBind(pg, rerender);
}
