/* ============================== Push VLANs: the only page that changes switches ==============================
   Plan (here, from the collected data) -> the user reads every command and approves -> the program runs each switch
   through fixed steps (change.rs): connect, pre-check, save, arm rollback, apply, reconnect, post-check, confirm.
   Commands are limited to: create VLAN, name it, add it to ports that already are trunks (never replace a list,
   never turn an access port into a trunk). Port-channels / LAGs are changed on the channel, never on a member. */

const PUSH_VENDORS = ['cisco', 'arubacx', 'aruba', 'fortinet', 'comware'];
const PUSH_PRE = {
  cisco: ['show running-config', 'show startup-config', 'show vlan brief', 'show vtp status', 'show lldp neighbors detail', 'show cdp neighbors detail', 'show spanning-tree'],
  arubacx: ['show running-config', 'show startup-config', 'show vlan', 'show lldp neighbor-info', 'show spanning-tree'],
  aruba: ['show running-config', 'show config', 'show vlans', 'show lldp info remote-device', 'show spanning-tree'],
  fortinet: ['get system status', 'get system global', 'get system flan-cloud-mgr connection-info', 'show', 'get switch interface', 'show full-configuration switch interface', 'get switch vlan', 'get switch lldp neighbors-detail', 'diagnose stp instance list'],
  comware: ['display current-configuration', 'display saved-configuration', 'display vlan brief', 'display lldp neighbor-information verbose', 'display lldp neighbor-information', 'display stp brief'],
};
const PUSH_STEPS = {   // what the program sends besides the approved commands (shown in the review and under "Commands")
  ios: { save: 'write memory', arm: m => [`reload in ${m}`, "!   (answers [confirm]; checked with 'show reload')"], ok: ['reload cancel', "!   (checked with 'show reload' – the reload must be gone)"], revert: m => `the reload is NOT cancelled – the switch reloads after ${m} min with the config saved before the change` },
  nxos: { save: 'copy running-config startup-config', arm: () => ['checkpoint netcollect-<id>', '!   (NX-OS has no timed rollback)'], ok: ['!   (nothing to cancel on NX-OS)'], revert: () => 'rollback running-config checkpoint netcollect-<id> while still connected; a lost connection needs manual action (console / out-of-band)' },
  arubacx: { save: 'write memory', arm: m => [`checkpoint auto ${m}`], ok: ['checkpoint auto confirm'], revert: m => `the checkpoint is NOT confirmed – the switch restores it after ${m} min` },
  comware: { save: 'save force', arm: m => [`scheduler reboot delay ${m}`, "!   (answers Y; checked with 'display scheduler reboot')"], ok: ['undo scheduler reboot', "!   (checked with 'display scheduler reboot' – the reboot must be gone)"], revert: m => `the reboot is NOT cancelled – the switch reboots after ${m} min with the config saved before the change` },
  aruba: { save: 'write memory', arm: m => [`reload after ${m}`, '!   (answers y)'], ok: ['no reload'], revert: m => `the reload is NOT cancelled – the switch reloads after ${m} min with the config saved before the change` },
  fortinet: { save: 'execute cfg save', arm: m => ['config system global', `set cfg-revert-timeout ${m * 60}`, 'set cfg-save revert', 'end', "!   (the old cfg-save mode is read first with 'get system global' and put back afterwards)"], ok: ['execute cfg save', 'config system global', 'set cfg-save <the mode it had before>', 'end', 'execute cfg save'], revert: m => `nothing is saved – with cfg-save revert the switch goes back to the saved configuration after ${m} min (FortiSwitchOS may restart for it)` },
};
/** every line the program sends to one switch, in order. Lines starting with '!' explain; they are not sent. */
function pushScript(p, rb, saveAfter) {
  const x = PUSH_STEPS[p.os], L = [];
  L.push(`! 1 · Pre-check (read only): ${PUSH_PRE[p.S.vendor].join(', ')}`, '!     compare with this plan – stop if anything differs');
  L.push('! 2 · Save the current configuration', x.save);
  if (rb) L.push(`! 3 · Arm the automatic rollback (${rb} min)`, ...x.arm(rb));
  else L.push('! 3 · Automatic rollback: OFF');
  L.push('! 4 · The change', ...(p.create?.length ? [`!   create on this switch: VLAN ${p.create.map(c => c.id + (c.rename ? ' (exists as ' + c.rename + ' – renamed to ' + c.name + ')' : c.exists ? ' (exists already)' : '')).join(', ')}`] : []), ...(p.ports.length ? ['!   per port (existing VLANs stay):'] : ['!   no port needs tagging']), ...p.ports.flatMap(x => [`!   ${x.ifName} → ${x.nb || ''}`, `!       ADD:            ${x.vlans.join(',')}`, `!       already tagged: ${x.tagTxt}${x.tagN ? ` (${x.tagN} VLAN${x.tagN > 1 ? 's' : ''} – all stay)` : ''}`, ...(x.unt ? [`!       ${(x.untLabel + ':').padEnd(16)}${x.unt} (not changed)`] : [])]), ...p.cmds);
  L.push('! 5 · Validate: log in again, check the new VLAN, that every port kept its old VLANs, LLDP neighbours + STP root');
  L.push(rb ? '! 6 · Only if every check passes – cancel the automatic rollback' + (saveAfter ? ' and save' : '') : '! 6 · Only if every check passes' + (saveAfter ? ' – save' : ''));
  if (rb) L.push(...x.ok);
  if (saveAfter && !(p.os === 'fortinet' && rb)) L.push(x.save); else if (!rb) L.push('!   (nothing – saving after success is off)');
  L.push(rb ? `! If a check fails or the connection is lost: ${x.revert(rb)}` : '! If a check fails: the run stops; nothing is undone automatically');
  return L;
}
const pushScriptHtml = L => L.map(l => l.startsWith('!') ? `<span style="color:var(--muted)">${esc(l)}</span>` : esc(l)).join('\n');
const pushOs = S => S.vendor === 'cisco' ? (/nx-?os|nexus|^n\dk|^n[3579]\d{3}/i.test([S.data?.version, S.model, S.data?.model].join(' ')) ? 'nxos' : 'ios') : S.vendor;
function vlanSpecHas(spec, v) {
  if (!spec) return false;
  return String(spec).split(/[,\s]+/).some(p => { const m = p.trim().match(/^(\d+)(?:-(\d+))?$/); return m && v >= +m[1] && v <= +(m[2] || m[1]); });
}
const pbadge = (t, c = '') => `<span class="badge ${c}">${esc(t)}</span>`;
const pushName = n => String(n || '').trim();
const pushNameOk = n => /^[A-Za-z0-9_.\-]{1,32}$/.test(n);
function pushSt() {
  ui.push ||= { vlans: [{ id: '', name: '' }], aps: false, sel: {}, excl: {}, rollback: 10, saveAfter: true, batch: 1, continueOnFail: false, open: {}, run: null };
  return ui.push;
}

/** the LAG interface a member port belongs to */
function pushLag(vendor, os, d, lag) {
  const n = (String(lag).match(/(\d+)$/) || [])[1]; if (!n) return null;
  if (vendor === 'fortinet') { const k = Parser.normPort(lag); return { key: k, name: d.ports[k]?.name || String(lag) }; }
  if (vendor === 'aruba') { const k = 'trk' + n; return { key: k, name: d.ports[k]?.name || 'Trk' + n }; }
  if (vendor === 'arubacx') { const k = Parser.normPort('lag ' + n); return { key: k, name: d.ports[k]?.name || 'lag ' + n }; }
  if (vendor === 'comware') { const k = Parser.normPort('Bridge-Aggregation' + n); return { key: k, name: d.ports[k]?.name || 'Bridge-Aggregation' + n }; }
  const k = Parser.normPort('Port-channel' + n); return { key: k, name: d.ports[k]?.name || (os === 'nxos' ? 'port-channel' + n : 'Port-channel' + n) };
}

/** ports of S that face other switches (uplinks / downlinks) or access points, from the cables and LLDP */
function pushNeighbours(S, d) {
  const out = []; const add = (port, nb, kind, why) => { if (!port) return; const k = Parser.normPort(port); if (!out.some(x => x.key === k)) out.push({ port, key: k, nb, kind, why }); };
  const sws = siteSw(S.siteId);
  for (const l of siteLinks(S.siteId)) {
    const me = l.a.sw === S.id ? l.a : l.b.sw === S.id ? l.b : null; if (!me || !me.port) continue;
    const other = swById(me === l.a ? l.b.sw : l.a.sw); if (!other) continue;
    const kind = other.kind === 'ap' ? 'ap' : (!other.kind || other.kind === 'switch') ? 'switch' : null;
    if (kind) add(me.port, other.hostname, kind, kind === 'ap' ? 'access point' : 'switch');
  }
  const names = new Map(sws.map(x => [String(x.hostname || '').toLowerCase().split('.')[0], x]));
  for (const n of d.lldp || []) {
    const nm = String(n.sysName || '').toLowerCase().split('.')[0], o = names.get(nm);
    if (o && o.id !== S.id) add(n.local, o.hostname, o.kind === 'ap' ? 'ap' : 'switch', 'LLDP');
    else if (!o && /\bW\b|wlan|access ?point/i.test(String(n.caps || '') + ' ' + (n.sysDescr || ''))) add(n.local, n.sysName, 'ap', 'LLDP (access point)');
  }
  return out;
}

/** the plan for one switch: which ports get the VLANs, and the exact commands. d = parsed data (collected or fresh). */
/** VLAN list as ranges: [1,10,11,12,20] -> "1,10-12,20" */
function pushRanges(list) {
  const v = [...new Set(list.map(Number).filter(n => n > 0))].sort((a, b) => a - b), out = [];
  for (let i = 0; i < v.length; i++) { let j = i; while (j + 1 < v.length && v[j + 1] === v[j] + 1) j++; out.push(j > i ? `${v[i]}-${v[j]}` : `${v[i]}`); i = j; }
  return out.join(',');
}
/** the tagged / allowed VLANs a port carries now (numbers) */
function pushCarriedTagged(vendor, c) {
  if (!c) return [];
  const txt = vendor === 'aruba' ? (c.tagged || []).join(',') : (c.allowed || '');
  const out = [];
  for (const t of String(txt).split(/[,\s]+/)) { const m = t.match(/^(\d+)(?:-(\d+))?$/); if (m) for (let v = +m[1]; v <= +(m[2] || m[1]) && v <= 4094; v++) out.push(v); }
  return out;
}
/** what the port carries now, in parts: tagged list (text + count) and the untagged / native VLAN */
function pushNowParts(vendor, c) {
  if (!c) return { tagTxt: '?', tagN: 0, untLabel: '', unt: '' };
  const trunk = vendor === 'aruba' || c.mode === 'trunk' || !!c.allowed;
  const all = vendor !== 'aruba' && trunk && /^(all|none)$/i.test(c.allowed || 'all');
  const list = pushCarriedTagged(vendor, c);
  return {
    tagTxt: all ? (c.allowed || 'all') : list.length ? pushRanges(list) : 'none', tagN: all ? 0 : list.length,
    untLabel: vendor === 'aruba' ? 'untagged' : trunk ? 'native' : 'access',
    unt: vendor === 'aruba' ? (c.untagged || []).join(',') : trunk ? (c.native || '1') : (c.access || ''),
  };
}
/** what the port carries now, as text: "tagged 10,20 · untagged 1" */
function pushNow(vendor, c) {
  if (!c) return '';
  const unt = vendor === 'aruba' ? (c.untagged || []).join(',') : (c.mode === 'trunk' || c.allowed ? (c.native || '1') : c.access);
  const tag = vendor === 'aruba' ? pushRanges(pushCarriedTagged(vendor, c)) : (c.mode === 'trunk' || c.allowed ? (/^(all|none)$/i.test(c.allowed || 'all') ? (c.allowed || 'all') : pushRanges(pushCarriedTagged(vendor, c))) : '');
  return [tag ? `tagged ${tag}` : vendor === 'aruba' ? 'tagged –' : '', unt ? `${vendor === 'aruba' ? 'untagged' : (c.mode === 'trunk' || c.allowed ? 'native' : 'access')} ${unt}` : ''].filter(Boolean).join(' · ');
}
function pushPlanFor(S, d, vlans, opts) {
  const vendor = S.vendor, os = pushOs(S), excl = opts.excl || {};
  const r = { S, vendor, os, ports: [], skipped: [], warn: [], block: [], cmds: [], same: [] };
  if (devLocked(S)) { r.block.push(devLocked(S)); return r; }
  if (fortiPushBlock(S)) { r.block.push(fortiPushBlock(S)); return r; }
  if (!PUSH_VENDORS.includes(vendor)) { r.block.push(`VLAN push is not supported for ${VENDORS[vendor] || vendor || 'this device'}`); return r; }
  if (!d) { r.block.push('not collected yet'); return r; }
  if (!d.vlanDefs) r.warn.push('collected with an older version – existing VLANs are read again before the change');
  const defs = d.vlanDefs || {};
  const vtpClient = vendor === 'cisco' && d.vtpMode === 'client';
  const create = [];
  for (const v of vlans) {
    const have = Object.prototype.hasOwnProperty.call(defs, v.id) ? defs[v.id] : null;
    if (vtpClient) { if (have == null) r.block.push(`VTP client: VLAN ${v.id} must first be created on the VTP server`); continue; }
    if (d.vtpMode === 'server') r.warn.push(`VTP server: VLAN ${v.id} is also sent to the VTP clients of this domain`);
    // a VLAN that exists with the same name (or no name was asked for) needs nothing: it is not sent again
    const norm = x => String(x ?? '').trim().replace(/^"(.*)"$/, '$1').toLowerCase();
    const rename = !!(have != null && v.name && norm(have) !== norm(v.name));
    if (have != null && !rename) { r.same.push(v.id); continue; }
    if (rename) r.warn.push(`VLAN ${v.id} exists as '${have || '(no name)'}' – it is renamed to '${v.name}'`);
    create.push({ id: v.id, name: v.name || '', exists: have != null, rename: rename ? (have || '(no name)') : '' });
  }
  r.create = create;
  // ports: uplinks / downlinks always, access points when chosen
  const seen = new Set();
  for (const n of pushNeighbours(S, d)) {
    if (n.kind === 'ap' && !opts.aps) continue;
    let c = d.ports[n.key], ifKey = n.key, ifName = c?.name || n.port, via = '';
    if (c?.lag) { const L = pushLag(vendor, os, d, c.lag); if (L) { ifKey = L.key; ifName = L.name; c = d.ports[L.key] || { name: L.name, tagged: [], allowed: '', mode: 'trunk' }; via = ` (member ${n.port})`; } }
    if (seen.has(ifKey)) continue; seen.add(ifKey);
    const item = { key: ifKey, ifName, nb: n.nb, kind: n.kind, why: n.why + via, vlans: [], now: pushNow(vendor, c), ...pushNowParts(vendor, c) };
    if (excl[S.id + '|' + ifKey]) { r.skipped.push({ ...item, reason: 'unticked by you' }); continue; }
    if (!c) { r.skipped.push({ ...item, reason: 'port not found in the configuration' }); continue; }
    if (c.shutdown) { r.skipped.push({ ...item, reason: 'port is shut down' }); continue; }
    if (vendor === 'fortinet') {
      // FortiSwitch: native-vlan (untagged) + allowed-vlans (tagged); a port without allowed VLANs is an access port
      if (c.allowedAll) { r.skipped.push({ ...item, reason: 'port allows all VLANs – no tagging needed; it carries the VLAN once the VLAN exists on this switch (it is created below)' }); continue; }
      if (!c.allowed) { r.skipped.push({ ...item, reason: `access port (native VLAN ${c.native || c.access || 1}) – not changed` }); continue; }
      item.vlans = vlans.filter(v => !vlanSpecHas(c.allowed, v.id)).map(v => v.id);
    } else if (vendor === 'aruba') {
      const tagged = (c.tagged || []).map(String);
      if (!tagged.length) { r.skipped.push({ ...item, reason: c.untagged?.length ? `access port (untagged VLAN ${c.untagged.join(',')}) – not changed` : 'not a member of any tagged VLAN – not changed' }); continue; }
      item.vlans = vlans.filter(v => !tagged.includes(String(v.id))).map(v => v.id);
    } else {
      const trunk = c.mode === 'trunk' || !!c.allowed;
      if (!trunk) { r.skipped.push({ ...item, reason: c.access ? `access port (VLAN ${c.access}) – not changed` : 'not a trunk port – not changed' }); continue; }
      if (!c.allowed || /^all$/i.test(c.allowed)) { r.skipped.push({ ...item, reason: 'trunk allows all VLANs – no tagging needed; it carries the VLAN once the VLAN exists on this switch (it is created below)' }); continue; }
      if (/none/i.test(c.allowed)) { r.skipped.push({ ...item, reason: "trunk allows 'none' – not changed" }); continue; }
      item.vlans = vlans.filter(v => !vlanSpecHas(c.allowed, v.id)).map(v => v.id);
    }
    if (!item.vlans.length) { r.skipped.push({ ...item, reason: 'already carries the VLAN(s)' }); continue; }
    item.after = pushRanges([...pushCarriedTagged(vendor, c), ...item.vlans]);
    item.mode = c.mode || '';
    r.ports.push(item);
  }
  if (!create.length && !r.ports.length && !r.block.length) r.block.push('nothing to do');
  // commands
  if (vendor === 'fortinet') {
    // FortiSwitchOS has no VLAN name: the description is used as one. "set allowed-vlans" replaces the list, so it is
    // the full list (the VLANs the port carries now + the new ones); the pre-check stops the run if the port changed.
    const mk = create.filter(cr => !cr.exists || cr.rename);
    if (mk.length) { r.cmds.push('config switch vlan'); for (const cr of mk) { r.cmds.push(`edit ${cr.id}`); if (cr.name) r.cmds.push(`set description ${cr.name}`); r.cmds.push('next'); } r.cmds.push('end'); }
    if (r.ports.length) { r.cmds.push('config switch interface'); for (const p of r.ports) r.cmds.push(`edit ${p.ifName}`, `set allowed-vlans ${p.after}`, 'next'); r.cmds.push('end'); }
    if (!r.cmds.length && !r.block.length) r.block.push('nothing to do');
  } else if (vendor === 'aruba') {
    r.cmds.push('configure');
    for (const v of vlans) {
      const cr = create.find(x => x.id === v.id), tag = r.ports.filter(p => p.vlans.includes(v.id)).map(p => p.ifName);
      if (!cr && !tag.length) continue;
      r.cmds.push(`vlan ${v.id}`); if (cr?.name) r.cmds.push(`name ${cr.name}`); if (tag.length) r.cmds.push(`tagged ${tag.join(',')}`); r.cmds.push('exit');
    }
    r.cmds.push('end');
  } else if (vendor === 'comware') {
    // Comware: "port trunk permit vlan" ADDS to the permitted VLANs; a hybrid port gets the VLAN tagged
    r.cmds.push('system-view');
    for (const cr of create) { r.cmds.push(`vlan ${cr.id}`); if (cr.name) r.cmds.push(`name ${cr.name}`); r.cmds.push('quit'); }
    for (const p of r.ports) r.cmds.push(`interface ${p.ifName}`, p.mode === 'hybrid' ? `port hybrid vlan ${p.vlans.join(' ')} tagged` : `port trunk permit vlan ${p.vlans.join(' ')}`, 'quit');
    r.cmds.push('return');
  } else {
    r.cmds.push('configure terminal');
    for (const cr of create) { r.cmds.push(`vlan ${cr.id}`); if (cr.name) r.cmds.push(`name ${cr.name}`); r.cmds.push('exit'); }
    for (const p of r.ports) { r.cmds.push(`interface ${p.ifName}`, vendor === 'arubacx' ? `vlan trunk allowed ${p.vlans.join(',')}` : `switchport trunk allowed vlan add ${p.vlans.join(',')}`, 'exit'); }
    r.cmds.push('end');
  }
  return r;
}

/** edge switches first, the core (spanning-tree root, or the best connected switch) last */
function pushOrder(list) {
  if (list.length < 2) return list;
  const sid = list[0].siteId, sws = siteSw(sid).filter(s => !s.kind || s.kind === 'switch');
  const adj = new Map(sws.map(s => [s.id, new Set()]));
  for (const l of siteLinks(sid)) if (adj.has(l.a.sw) && adj.has(l.b.sw) && l.a.sw !== l.b.sw) { adj.get(l.a.sw).add(l.b.sw); adj.get(l.b.sw).add(l.a.sw); }
  const root = sws.find(s => Object.values(s.data?.stp?.instances || {}).some(I => I.isRoot)) || [...sws].sort((a, b) => adj.get(b.id).size - adj.get(a.id).size)[0];
  const dist = new Map([[root.id, 0]]); const q = [root.id];
  while (q.length) { const x = q.shift(); for (const y of adj.get(x) || []) if (!dist.has(y)) { dist.set(y, dist.get(x) + 1); q.push(y); } }
  return [...list].sort((a, b) => (dist.get(b.id) ?? 99) - (dist.get(a.id) ?? 99) || String(a.hostname).localeCompare(String(b.hostname)));
}

function pushVlans() {
  const st = pushSt(), errs = [], out = [];
  for (const v of st.vlans) {
    const id = String(v.id).trim(), name = pushName(v.name);
    if (!id && !name) continue;
    if (!/^\d{1,4}$/.test(id) || +id < 2 || +id > 4094) { errs.push(`VLAN ID '${id}' must be 2–4094`); continue; }
    if (+id >= 1002 && +id <= 1005) { errs.push(`VLAN ${id} is reserved on Cisco`); continue; }
    if (name && !pushNameOk(name)) { errs.push(`VLAN ${id}: the name may only use letters, digits, _ . - (max 32)`); continue; }
    if (out.some(x => x.id === +id)) { errs.push(`VLAN ${id} twice`); continue; }
    out.push({ id: +id, name });
  }
  return { vlans: out, errs };
}

/** the VLANs a switch gets created (a trunk that allows all VLANs only carries a VLAN that exists on the switch) */
function pushCreateHtml(p) {
  if ((!p.create?.length && !p.same?.length) || p.block.length) return '';
  const nw = p.create.filter(c => !c.exists), ex = p.create.filter(c => c.exists);
  return `<div style="font-size:12px;margin:0 0 6px;padding:4px 8px;border-left:3px solid var(--accent);border-radius:0 6px 6px 0;white-space:normal">
    ${nw.length ? `<b>Creates VLAN ${esc(nw.map(c => c.id + (c.name ? ' ' + c.name : '')).join(', '))}</b> on this switch` : ''}${p.create.filter(c => c.rename).map(c => `<div><b>Renames VLAN ${esc(c.id)}</b> <span class="mono">${esc(c.rename)}</span> → <span class="mono">${esc(c.name)}</span></div>`).join('')}${p.same?.length ? `<div class="muted">VLAN ${esc(p.same.join(', '))} already exists with this name – nothing to install</div>` : ''}
    ${!p.ports.length && p.skipped.some(x => /allows all/.test(x.reason)) ? '<div class="muted">No port needs tagging: the trunks allow all VLANs, so the VLAN only has to exist here.</div>' : ''}</div>`;
}
/** one port in the switch list: the VLANs added (green), then what the port already has (kept) */
function pushPortHtml(x) {
  const long = x.tagTxt.length > 70, short = long ? x.tagTxt.slice(0, x.tagTxt.lastIndexOf(',', 70)) + ' …' : x.tagTxt;
  const row = (lab, val, st) => `<div style="display:flex;gap:8px;align-items:baseline"><span style="width:118px;flex:none;white-space:nowrap;font-size:11px;text-transform:uppercase;letter-spacing:.04em;${st || 'color:var(--muted)'}">${lab}</span>${val}</div>`;
  return `<div style="font-size:12px;margin:2px 0 8px 22px;padding:4px 8px;border-left:3px solid var(--green);background:color-mix(in srgb,var(--green) 6%,transparent);border-radius:0 6px 6px 0;white-space:normal">
    ${row('+ adds', `<b class="mono" style="color:var(--green);font-size:13px">${esc(x.vlans.join(', '))}</b>`, 'color:var(--green);font-weight:700')}
    ${row('already tagged', `<span class="mono" title="${esc(x.tagTxt)}">${esc(short)}</span>${x.tagN ? ` <span class="muted">(${x.tagN} VLAN${x.tagN > 1 ? 's' : ''}, all stay)</span>` : ''}`)}
    ${x.unt ? row(x.untLabel, `<span class="mono">${esc(x.unt)}</span> <span class="muted">(not changed)</span>`) : ''}</div>`;
}
/** redraw without jumping to the top of the page (the page is rebuilt, so the scroll position is put back) */
function keepScroll(draw) {
  const v = $('#main .view'), top = v ? v.scrollTop : 0, left = v ? v.scrollLeft : 0;
  draw();
  const w = $('#main .view'); if (w) { w.scrollTop = top; w.scrollLeft = left; }
}
/** the Push changes page: one place for everything that is sent to switches */
const PUSH_MODES = [['pending', 'Pending changes'], ['vlans', 'Add VLANs'], ['stats', 'Clear statistics']];
function renderPush(pg) {
  const n = pendSite().length;
  ui.pushMode ||= n ? 'pending' : 'vlans';
  pg.innerHTML = `<h2>Install wizard · ${esc(site().name)}</h2>
    <div style="border:1px solid var(--amber);border-radius:10px;padding:10px 14px;margin:6px 0 12px;max-width:1100px">
      <b style="color:var(--amber)">This page changes switches.</b> Nothing is sent until you have read every line for every switch, ticked that you read them and typed the number of switches.
      Each switch runs through fixed steps: read it again and compare with what was collected → save → arm an automatic rollback → apply → log in again → check every change and that nothing else broke → cancel the rollback and save.</div>
    <div class="row" style="gap:6px;margin-bottom:12px">${PUSH_MODES.map(([k, l]) => `<button class="btn ${ui.pushMode === k ? 'on' : ''}" data-pmode="${k}">${l}${k === 'pending' && n ? ` <span class="badge warn">${n}</span>` : ''}</button>`).join('')}
      ${APP ? `<span style="margin-left:auto"></span><button class="btn sm" id="pushPing" title="A separate window that pings every switch of the site in the background until you close it">Open ping window${PINGRUN.st?.running ? ' <span class="badge ok">running</span>' : ''}</button>` : ''}</div>
    <div id="pushBody"></div>`;
  $$('[data-pmode]', pg).forEach(b => b.onclick = () => { ui.pushMode = b.dataset.pmode; renderMain(); });
  if ($('#pushPing', pg)) $('#pushPing', pg).onclick = () => openPingWindow().then(() => { if (ui.tab === 'push') renderMain(); });
  const body = $('#pushBody', pg);
  if (ui.pushMode === 'pending') return renderPending(body, pg);
  if (ui.pushMode === 'stats') return renderStatsMode(body);
  return renderPushVlans(body);
}
function renderStatsMode(el) {
  el.innerHTML = `<div class="card" style="max-width:1100px"><h3 style="margin-top:0">Clear statistics</h3>
    <p>Zeroes the interface and spanning-tree counters on the switches you pick, so you get a fresh view to find bad ports and rogue switches. Only counters are cleared: no configuration change, nothing is saved. Afterwards each switch is read again (read-only) to show the fresh counters.</p>
    <p class="muted">Cisco IOS / NX-OS, ArubaOS-Switch, AOS-CX and standalone FortiSwitch. You review the exact lines for every switch before anything runs.</p>
    <button class="btn primary" id="stPick">Pick switches…</button></div>`;
  $('#stPick', el).onclick = () => resetStatsDialog(null);
}
function renderPushVlans(pg) {
  const st = pushSt();
  const { vlans, errs } = pushVlans();
  const all = siteSw().filter(s => (!s.kind || s.kind === 'switch') && s.data && !s.stub);
  const opts = { aps: st.aps, excl: st.excl };
  const plans = pushOrder(all).map(S => pushPlanFor(S, S.data, vlans, opts));
  const selPlans = plans.filter(p => st.sel[p.S.id] && !p.block.length);
  const running = st.run && st.run.state === 'running';
  const stepTxt = s => ({ connect: 'connecting', pre: 'pre-check', save: 'saving', arm: 'arming rollback', apply: 'applying', reconnect: 'reconnecting', post: 'post-check', confirm: 'confirming', done: 'done', failed: 'FAILED', stopped: 'stopped', dry: 'dry run OK', skipped: 'skipped' })[s] || s || '';
  const rs = id => st.run?.sw?.[id];
  pg.innerHTML = `<div style="display:none"></div>
    <p class="muted" style="margin:0 0 12px;max-width:1100px">Creates the VLANs on every switch and adds them to ports that already are trunks (existing VLANs stay). Switches are done one by one, edge switches first; the run stops at the first problem.</p>
    ${!APP ? '<p class="muted">Pushing needs the desktop program.</p>' : ''}
    <div class="grid2" style="max-width:1100px;align-items:start">
      <div class="card"><h3 style="margin-top:0">1 · New VLANs</h3>
        <table class="t" style="width:auto"><thead><tr><th>VLAN ID</th><th>Name</th><th></th></tr></thead><tbody>
        ${st.vlans.map((v, i) => `<tr><td><input type="text" data-pv="${i}" value="${esc(v.id)}" style="width:80px" placeholder="e.g. 120" ${running ? 'disabled' : ''}></td><td><input type="text" data-pn="${i}" value="${esc(v.name)}" style="width:200px" placeholder="e.g. GUEST-WIFI" ${running ? 'disabled' : ''}></td><td>${st.vlans.length > 1 && !running ? `<button class="btn sm ghost" data-pdel="${i}">✕</button>` : ''}</td></tr>`).join('')}
        </tbody></table>
        ${!running ? '<button class="btn sm" id="pAdd" style="margin-top:6px">+ VLAN</button>' : ''}
        ${errs.length ? `<div style="color:var(--red);margin-top:6px">${errs.map(esc).join('<br>')}</div>` : ''}</div>
      <div class="card"><h3 style="margin-top:0">2 · Options</h3>
        <label class="chk"><input type="checkbox" checked disabled> Tag on uplinks and downlinks (ports to other switches, from the cables / LLDP)</label><br>
        <label class="chk"><input type="checkbox" id="pAps" ${st.aps ? 'checked' : ''} ${running ? 'disabled' : ''}> Also tag on access point ports (only ports that already are trunks)</label><br>
        <label style="display:inline-flex;gap:6px;align-items:center;margin-top:6px">Automatic rollback if not confirmed within
          <select id="pRb" ${running ? 'disabled' : ''}>${[0, 5, 10, 15, 20, 30].map(m => `<option value="${m}" ${+st.rollback === m ? 'selected' : ''}>${m ? m + ' min' : 'off (not recommended)'}</option>`).join('')}</select></label>
        <div class="muted" style="font-size:12px;margin:2px 0 6px">IOS / ProVision: the switch reloads with the config saved just before the change. AOS-CX: restores its checkpoint. NX-OS: no timer – a checkpoint is rolled back while connected.</div>
        <label class="chk"><input type="checkbox" id="pSave" ${st.saveAfter ? 'checked' : ''} ${running ? 'disabled' : ''}> Save the configuration after a successful check</label>
        <label style="display:flex;gap:6px;align-items:center;margin-top:8px">Push
          <input type="number" id="pBatch" min="1" max="99" value="${Math.max(1, +st.batch || 1)}" style="width:56px" ${running ? 'disabled' : ''}> switch(es) at a time</label>
        <div class="muted" style="font-size:12px;margin:2px 0 0">1 = one after another, edge first (safest). More run in parallel, still started edge first.</div>
        <label class="chk" style="margin-top:8px"><input type="checkbox" id="pCont" ${st.continueOnFail ? 'checked' : ''} ${running ? 'disabled' : ''}> Continue to the next switch if one fails</label>
        <div class="muted" style="font-size:12px;margin:2px 0 0">Off (default): the run stops starting new switches at the first problem. On: it keeps going and reports which switches failed. Either way, a switch that fails is rolled back on its own and the rest are never half-changed.</div>
      </div>
    </div>
    <h3 class="tch">3 · Switches <span class="muted" style="font-weight:400">(in push order: edge first)</span></h3>
    <div class="row pbar" style="gap:8px;flex-wrap:wrap;align-items:center">
      ${running ? `<button class="btn danger" id="pStop">Stop (let running switches finish)</button>` : `<button class="btn" id="pDry" ${selPlans.length ? '' : 'disabled'}>Dry run selected (${selPlans.length})</button><button class="btn primary" id="pGo" ${selPlans.length ? '' : 'disabled'}>Review and push selected (${selPlans.length})…</button>`}
      <button class="btn ghost" id="pLogs">Change logs</button>
      <span style="flex:1"></span>
      ${!running ? `<button class="btn sm" id="pAll">Select all that can be pushed</button><button class="btn sm ghost" id="pNone">None</button>` : ''}
      <span class="muted">${selPlans.length} selected</span></div>
    <div class="tbl-wrap" style="max-height:none;overflow:visible"><table class="t pushtbl"><thead><tr><th></th><th>#</th><th>Switch</th><th>Type</th><th>Ports that get the VLAN(s)</th><th>Not changed</th><th>Status</th><th></th></tr></thead><tbody>
    ${plans.map((p, i) => { const S = p.S, R = rs(S.id), can = !p.block.length && !errs.length && vlans.length;
      return `<tr${R?.state === 'failed' ? ' style="background:color-mix(in srgb,var(--red) 9%,transparent)"' : R?.state === 'done' ? ' style="background:color-mix(in srgb,var(--green) 7%,transparent)"' : ''}>
        <td><input type="checkbox" style="width:auto" data-psel="${S.id}" ${st.sel[S.id] && can ? 'checked' : ''} ${!can || running ? 'disabled' : ''}></td><td>${i + 1}</td>
        <td>${swLink(S)} <span class="mono muted">${esc(S.ip || '')}</span></td><td>${esc(p.os === 'nxos' ? 'Cisco NX-OS' : VENDORS[S.vendor] || S.vendor || '')}</td>
        <td>${pushCreateHtml(p)}${p.ports.map(x => `<div style="white-space:nowrap" title="${esc(x.why)}"><label style="cursor:pointer"><input type="checkbox" data-pport="${S.id}|${x.key}" checked ${running ? 'disabled' : ''} style="vertical-align:middle;width:auto;margin:0 4px 0 0"> <span class="mono">${esc(x.ifName)}</span> → ${esc(x.nb || '')} ${x.kind === 'ap' ? pbadge('AP', 'info') : ''} <span class="muted">· ${esc(x.why)}</span></label>${pushPortHtml(x)}</div>`).join('') || (p.create?.length && !p.block.length ? '' : '<span class="muted">–</span>')}</td>
        <td style="font-size:12px">${p.skipped.map(x => `<div>${x.reason === 'unticked by you' ? `<label style="cursor:pointer"><input type="checkbox" data-pport="${S.id}|${x.key}" ${running ? 'disabled' : ''} style="vertical-align:middle;width:auto;margin:0 4px 0 0"> ` : ''}<span class="mono">${esc(x.ifName)}</span> → ${esc(x.nb || '')}: <span class="muted">${esc(x.reason)}${x.now ? ` (now: ${esc(x.now)})` : ''}</span>${x.reason === 'unticked by you' ? '</label>' : ''}</div>`).join('') || '<span class="muted">–</span>'}</td>
        <td style="font-size:12px">${p.block.map(b => `<div>${pbadge('cannot push', 'warn')} ${esc(b)}</div>`).join('')}${p.warn.map(w => `<div style="color:var(--amber)">⚠ ${esc(w)}</div>`).join('')}${R ? `<div><b>${esc(stepTxt(R.state === 'running' ? R.step : R.state))}</b>${R.msg ? ' – ' + esc(R.msg) : ''}</div>` : ''}</td>
        <td style="white-space:nowrap">${can && !running ? `<button class="btn sm" data-pone="${S.id}">Push…</button> <button class="btn sm ghost" data-pdry="${S.id}">Dry run</button>` : ''} <button class="btn sm ghost" data-pcmd="${S.id}">Commands</button>${S.ip ? ` <button class="btn sm ghost" data-pssh="${S.id}" title="Open an SSH session to this switch – for troubleshooting">SSH</button>` : ''}${APP && S.ip ? ` <button class="btn sm ghost" data-pcol="${S.id}" title="Collect this switch again (read-only) without leaving this page">⟳ Collect</button>` : ''}</td></tr>
        ${st.open[S.id] ? `<tr><td></td><td colspan="7"><pre class="cli" style="max-height:none;white-space:pre-wrap">${pushScriptHtml(pushScript(p, +st.rollback, st.saveAfter))}</pre></td></tr>` : ''}`; }).join('') || '<tr><td colspan="8" class="muted">No collected switches in this site.</td></tr>'}
    </tbody></table></div>
    ${st.run ? `<h3 class="tch">Run log ${st.run.dry ? '(dry run)' : ''}</h3><pre class="cli" id="pLog" style="max-height:420px">${esc(st.run.log.join('\n'))}</pre>
      ${st.run.state !== 'running' && st.run.changed?.length ? `<button class="btn" id="pRecollect">Collect the changed switch(es) again</button>` : ''}` : ''}`;

  const re = () => keepScroll(renderMain);
  // VLAN fields: store on every keystroke, redraw after the focus has moved, then put the focus back (Tab / Shift+Tab / click)
  const reKeep = () => setTimeout(() => {
    const a = document.activeElement, inPg = a && pg.contains(a);
    const key = inPg ? ['pv', 'pn', 'pdel'].find(k => a.dataset && a.dataset[k] != null) : null;
    const sel = key ? `[data-${key}="${a.dataset[key]}"]` : inPg && a.id ? '#' + a.id : null;
    const pos = inPg && a.type === 'text' ? [a.selectionStart, a.selectionEnd] : null;
    re();
    const n = sel && $(sel, $('#main'));   // the page was rebuilt: look it up again
    if (n) { n.focus(); if (pos) try { n.setSelectionRange(pos[0], pos[1]); } catch (e) {} }
  }, 0);
  $$('[data-pv]', pg).forEach(i => { i.oninput = () => { st.vlans[+i.dataset.pv].id = i.value.trim(); }; i.onchange = reKeep; });
  $$('[data-pn]', pg).forEach(i => { i.oninput = () => { st.vlans[+i.dataset.pn].name = i.value.trim(); }; i.onchange = reKeep; });
  $$('[data-pdel]', pg).forEach(b => b.onclick = () => { st.vlans.splice(+b.dataset.pdel, 1); re(); });
  if ($('#pAdd', pg)) $('#pAdd', pg).onclick = () => { st.vlans.push({ id: '', name: '' }); re(); const f = $(`[data-pv="${st.vlans.length - 1}"]`, $('#main')); if (f) f.focus(); };
  if ($('#pAps', pg)) $('#pAps', pg).onchange = e => { st.aps = e.target.checked; re(); };
  if ($('#pRb', pg)) $('#pRb', pg).onchange = e => { st.rollback = +e.target.value; };
  if ($('#pSave', pg)) $('#pSave', pg).onchange = e => { st.saveAfter = e.target.checked; };
  if ($('#pBatch', pg)) $('#pBatch', pg).onchange = e => { st.batch = Math.max(1, Math.min(99, Math.round(+e.target.value) || 1)); e.target.value = st.batch; };
  if ($('#pCont', pg)) $('#pCont', pg).onchange = e => { st.continueOnFail = e.target.checked; };
  $$('[data-psel]', pg).forEach(c => c.onchange = () => { st.sel[c.dataset.psel] = c.checked; re(); });
  $$('[data-pport]', pg).forEach(c => c.onchange = () => { if (c.checked) delete st.excl[c.dataset.pport]; else st.excl[c.dataset.pport] = true; re(); });
  $$('[data-pcmd]', pg).forEach(b => b.onclick = () => { st.open[b.dataset.pcmd] = !st.open[b.dataset.pcmd]; re(); });
  $$('[data-pssh]', pg).forEach(b => b.onclick = () => { const sw = swById(b.dataset.pssh); if (sw) openSsh(sw); });
  $$('[data-pcol]', pg).forEach(b => b.onclick = () => { const sw = swById(b.dataset.pcol); if (!sw) return; const keep = P.activeSiteId; P.activeSiteId = sw.siteId; startCollect([sw]); P.activeSiteId = keep; });
  if ($('#pAll', pg)) $('#pAll', pg).onclick = () => { for (const p of plans) if (!p.block.length) st.sel[p.S.id] = true; re(); };
  if ($('#pNone', pg)) $('#pNone', pg).onclick = () => { st.sel = {}; re(); };
  if ($('#pLogs', pg)) $('#pLogs', pg).onclick = () => dataFilesDialog('changes');
  $$('[data-pone]', pg).forEach(b => b.onclick = () => pushReview(plans.filter(p => p.S.id === b.dataset.pone), vlans, false, pg));
  $$('[data-pdry]', pg).forEach(b => b.onclick = () => pushReview(plans.filter(p => p.S.id === b.dataset.pdry), vlans, true, pg));
  if ($('#pGo', pg)) $('#pGo', pg).onclick = () => pushReview(selPlans, vlans, false, pg);
  if ($('#pDry', pg)) $('#pDry', pg).onclick = () => pushReview(selPlans, vlans, true, pg);
  if ($('#pStop', pg)) $('#pStop', pg).onclick = () => { st.run.stop = true; pushLog('Stop requested – the run stops after the current switch.'); };
  if ($('#pRecollect', pg)) $('#pRecollect', pg).onclick = () => { const l = st.run.changed.map(swById).filter(Boolean); startCollect(l); go('collect'); };
  bindGoto(pg);
  // the table header sticks just below the sticky action bar: keep the offset in step with the bar's real height
  const setBar = () => { const bar = $('.pbar', pg), tbl = $('.pushtbl', pg); if (bar && tbl) tbl.style.setProperty('--pbar', (bar.offsetHeight || 0) + 'px'); };
  setBar(); setTimeout(setBar, 0);
  const lg = $('#pLog', pg); if (lg) lg.scrollTop = lg.scrollHeight;
}

function pushLog(m) {
  const st = pushSt(); if (!st.run) return;
  st.run.log.push(`${new Date().toLocaleTimeString()}  ${m}`);
  if (ui.tab === 'push') { const el = $('#pLog'); if (el) { el.textContent = st.run.log.join('\n'); el.scrollTop = el.scrollHeight; } }
}

/** the review: every command for every switch, plus what the program sends around them. Approval = tick + type the number of switches. */
function pushReview(plans, vlans, dry, pg) {
  const st = pushSt(); if (!plans.length) return;
  const n = plans.length, rb = +st.rollback;
  const login = { username: site().loginUser ?? (defaultCred(site())?.user || ''), password: CRED.pw, enable: CRED.enable, loginKey: siteLoginKey(site()), legacy: appSettings().legacy };
  const hasLogin = CRED.pw || defaultCred()?.hasPassword || plans.every(p => credFor(p.S.ip)?.hasPassword);
  modal({ title: dry ? `Dry run – ${n} switch${n > 1 ? 'es' : ''} (reads only, changes nothing)` : `Review the change – ${n} switch${n > 1 ? 'es' : ''}`, width: 980, body: `
    ${!hasLogin ? '<p style="color:var(--red)">Enter the username and password on the Collect page first (or save a login per switch).</p>' : ''}
    <p style="margin-top:0">VLAN${vlans.length > 1 ? 's' : ''}: <b>${vlans.map(v => v.id + (v.name ? ' ' + esc(v.name) : '')).join(', ')}</b>${dry ? '' : ` · rollback ${rb ? rb + ' min' : '<b style="color:var(--red)">off</b>'} · save after success: ${st.saveAfter ? 'yes' : 'no'} · ${+st.batch > 1 ? `<b>${Math.min(+st.batch, n)} switches at a time</b>` : 'one at a time'}`}. Order: ${plans.map(p => esc(p.S.hostname)).join(' → ')}${n > 1 ? (st.continueOnFail ? ' (started edge first; continues to the next switch if one fails)' : ' (started edge first; stops starting new switches at the first problem)') : ''}.</p>
    ${plans.map(p => `<h4 style="margin:12px 0 4px">${esc(p.S.hostname)} <span class="mono muted">${esc(p.S.ip)}</span> <span class="muted">${esc(p.os === 'nxos' ? 'NX-OS' : VENDORS[p.S.vendor])}</span></h4>
      ${p.warn.map(w => `<div style="color:var(--amber)">⚠ ${esc(w)}</div>`).join('')}
      <pre class="cli" style="max-height:none;white-space:pre-wrap">${pushScriptHtml(dry ? ['! Pre-check (read only): ' + PUSH_PRE[p.S.vendor].join(', '), '! Dry run: the commands below are only shown – nothing is saved, armed or changed', '! Per port (existing VLANs stay):', ...p.ports.flatMap(x => [`!   ${x.ifName} → ${x.nb || ''}`, `!       ADD:            ${x.vlans.join(',')}`, `!       already tagged: ${x.tagTxt}${x.tagN ? ` (${x.tagN} VLAN${x.tagN > 1 ? 's' : ''} – all stay)` : ''}`, ...(x.unt ? [`!       ${(x.untLabel + ':').padEnd(16)}${x.unt} (not changed)`] : [])]), ...p.cmds] : pushScript(p, rb, st.saveAfter))}</pre>`).join('')}
    ${dry ? '<p class="muted">A dry run logs in, reads the switches and checks the plan against what it finds. Nothing is saved or changed.</p>' : `${pingWinOfferHtml('rvPingNow')}
    <label class="chk" style="margin-top:10px"><input type="checkbox" id="rvRead"> I have read the commands for all ${n} switch${n > 1 ? 'es' : ''}</label>
    <div style="margin-top:8px">Type <b>${n}</b> (the number of switches) to approve: <input type="text" id="rvN" style="width:60px"></div>`}`,
    buttons: [{ label: 'Cancel' }, { label: dry ? 'Start dry run' : `Push to ${n} switch${n > 1 ? 'es' : ''}`, cls: dry ? 'primary' : 'danger', onClick: bg => {
      if (!hasLogin) { toast('No login.', { err: true }); return false; }
      if (!dry && (!$('#rvRead', bg).checked || $('#rvN', bg).value.trim() !== String(n))) { toast(`Tick the box and type ${n}.`, { err: true }); return false; }
      if (!dry) pingWinOfferTake('rvPingNow', bg);
      pushRun(plans, vlans, dry, login, dry ? '' : $('#rvN', bg).value.trim(), pg);
    } }] });
}

async function pushRun(plans, vlans, dry, login, confirmN, pg) {
  const st = pushSt(), rb = +st.rollback;
  st.run = { state: 'running', dry, log: [], sw: {}, stop: false, changed: [] };
  for (const p of plans) st.run.sw[p.S.id] = { state: 'queued', step: '', msg: '' };
  renderMain();
  let r;
  try {
    r = await api('/api/change/approve', { siteId: site().id, siteName: site().name, dryRun: dry, confirm: confirmN, rollbackMin: dry ? 0 : rb, saveAfter: st.saveAfter, ...login,
      summary: `VLAN ${vlans.map(v => v.id + (v.name ? ' ' + v.name : '')).join(', ')}${st.aps ? ' (uplinks + AP ports)' : ' (uplinks)'}`,
      switches: plans.map(p => ({ id: p.S.id, ip: p.S.ip, hostname: p.S.hostname, vendor: p.S.vendor, commands: p.cmds })) });
  } catch (e) { pushLog('NOT STARTED: ' + e.message); st.run.state = 'failed'; renderMain(); return; }
  pushLog(`${dry ? 'Dry run' : 'Change'} approved – audit log: ${r.dir}`);
  const opts = { aps: st.aps, excl: { ...st.excl } };
  const n = Math.max(1, Math.min(Math.round(+st.batch) || 1, plans.length));
  if (n > 1) pushLog(`Pushing up to ${n} switches at a time, started edge first.`);
  let ok = 0, failN = 0, idx = 0, stopRun = false;
  const worker = async () => {
    while (true) {
      if (st.run.stop || stopRun) return;
      const p = plans[idx++]; if (!p) return;   // grabbing the next index is atomic (no await in between)
      const res = await pushOne(r.id, p, vlans, opts, dry, rb);
      if (res === 'done' || res === 'dry') ok++;
      else { failN++; if (!dry && !st.continueOnFail) { stopRun = true; return; } }   // stop at the first failure unless "continue" is on (dry run checks them all)
    }
  };
  await Promise.all(Array.from({ length: n }, worker));
  for (const p of plans) {
    const q = st.run.sw[p.S.id];
    if (q.state === 'queued') { q.state = stopRun ? 'skipped' : 'stopped'; q.msg = stopRun ? 'not started – the run stopped after a failure' : 'not started – you stopped the run'; }
  }
  try { await api('/api/change/finish', { id: r.id }); } catch (e) { }
  st.run.state = 'finished';
  pushLog(`Finished: ${ok} of ${plans.length} switch(es) ${dry ? 'checked' : 'changed and verified'}${failN ? `, ${failN} failed` : ''}.`);
  renderMain();
}

/** one switch, all steps. Returns 'done' | 'dry' | 'failed' */
async function pushOne(id, plan, vlans, opts, dry, rb) {
  const st = pushSt(), S = plan.S, R = st.run.sw[S.id], H = S.hostname;
  const set = (step, msg = '') => { R.state = 'running'; R.step = step; R.msg = msg; if (ui.tab === 'push') renderMain(); };
  const fail = (msg) => { R.state = 'failed'; R.msg = msg; pushLog(`${H}: FAILED – ${msg}`); if (ui.tab === 'push') renderMain(); return 'failed'; };
  const step = (s, extra = {}) => api('/api/change/step', { id, sw: S.id, step: s, ...extra });
  const read = async () => { const t = (await step('show', { cmds: PUSH_PRE[S.vendor] })).text; return Parser.parse(t, H + '.txt'); };
  const close = () => step('disconnect').catch(() => { });
  let armedNote = '', checkpoint = false, armedOnly = false;
  // armed but not changed (a step before 'apply' failed): take the rollback back, or the switch would reload for nothing
  const disarm = async () => { if (!armedOnly) return; armedOnly = false; try { await step('disarm'); pushLog(`${H}: rollback cancelled again – nothing was changed`); } catch (e) { pushLog(`${H}: COULD NOT CANCEL THE ROLLBACK – ${e.message}`); } };
  try {
    // 1 · connect and read the switch as it is now
    set('connect'); pushLog(`${H}: connecting to ${S.ip}`);
    const c = await step('connect'); pushLog(`${H}: logged in (${c.os}), prompt ${c.prompt}`);
    set('pre'); const before = await read();
    // the plan from the fresh reading must be exactly the one that was approved
    const again = pushPlanFor(S, before, vlans, opts);
    if (again.block.length) { await close(); return fail('pre-check: ' + again.block.join('; ')); }
    if (again.cmds.join('\n') !== plan.cmds.join('\n')) {
      await step('note', { note: 'pre-check: the switch differs from the approved plan. Now it would be:\n' + again.cmds.join('\n') });
      await close(); return fail('the switch has changed since it was collected – the commands would now be different. Collect it again and review again. Nothing was changed.');
    }
    // unsaved changes would be saved together with ours – the user decides
    const cd = before.cfgDiff;
    if (cd?.checked && !cd.same) {
      const lines = [...(cd.onlyRun || []).map(l => '+ ' + l), ...(cd.onlyStart || []).map(l => '− ' + l)].slice(0, 60);
      const go = await pushAsk('Unsaved changes on ' + H, `<p style="margin-top:0">The running-config of <b>${esc(H)}</b> differs from its saved startup-config (${cd.nRun} new / ${cd.nStart} removed line(s)). Saving before the change would make these permanent:</p><pre class="cli">${esc(lines.join('\n'))}</pre><p>Continue and save them, or stop here? Nothing has been changed yet.</p>`, 'Save them and continue');
      if (!go) { await close(); return fail('stopped: unsaved changes on the switch'); }
      pushLog(`${H}: unsaved changes accepted by the user (${cd.nRun} new / ${cd.nStart} removed lines)`);
    }
    await step('precheck-ok', { note: `${(before.lldp || []).length} LLDP neighbours, VLANs ${Object.keys(before.vlanDefs || {}).length}` });
    pushLog(`${H}: pre-check OK – plan unchanged, ${(before.lldp || []).length} LLDP neighbour(s)`);
    if (dry) { await close(); R.state = 'dry'; R.msg = 'pre-check OK, nothing changed'; return 'dry'; }

    // 2 · save, arm rollback, apply
    set('save'); await step('save'); pushLog(`${H}: configuration saved`);
    if (rb) { set('arm'); const a = await step('arm'); armedNote = a.note; checkpoint = !a.auto; armedOnly = !!a.auto; pushLog(`${H}: ${a.note}`); }
    set('apply');
    armedOnly = false;   // from here on the rollback is wanted if anything goes wrong
    const ap = await step('apply');
    for (const l of ap.lines || []) pushLog(`${H}#  ${l.cmd}${l.out && l.out.trim() ? '  →  ' + l.out.trim().split('\n').join(' | ') : ''}`);
    st.run.changed.push(S.id);
    if (!ap.ok) {
      if (checkpoint) { try { await step('revert'); pushLog(`${H}: rolled back to the checkpoint`); } catch (e) { pushLog(`${H}: ROLLBACK FAILED – ${e.message} – fix it on the switch`); } }
      await close();
      return fail(`${/connection closed|no prompt/.test(ap.error || '') ? 'the connection was lost during the change' : 'a command was refused'}: ${ap.error}. ${rb && !checkpoint ? armedNote.replace(/ \(.*\)$/, '') + ' – the switch rolls back by itself.' : rb ? '' : 'No rollback was armed: check the switch.'}`);
    }
    await close();

    // 3 · prove it is still reachable: a new login
    set('reconnect'); pushLog(`${H}: change applied – logging in again`);
    let reached = false, lastErr = '';
    for (let i = 0; i < 6 && !reached; i++) {
      await new Promise(r => setTimeout(r, i ? 10000 : 3000));
      try { await step('connect'); reached = true; } catch (e) { lastErr = e.message; pushLog(`${H}: reconnect ${i + 1}/6 failed – ${e.message}`); }
    }
    if (!reached) return fail(`the switch cannot be reached after the change (${lastErr}). ${rb && !checkpoint ? armedNote + ' – it rolls back by itself; check it then.' : 'Check it via console / out-of-band.'}`);

    // 4 · compare before / after
    set('post');
    let after = await read(), problems = pushVerify(plan, before, after, vlans);
    if (problems.some(p => p.lldp)) { pushLog(`${H}: LLDP neighbour(s) missing – waiting 30 s for LLDP and checking again`); await new Promise(r => setTimeout(r, 30000)); after = await read(); problems = pushVerify(plan, before, after, vlans); }
    if (problems.length) {
      for (const p of problems) pushLog(`${H}: CHECK FAILED – ${p.t}`);
      await step('note', { note: 'post-check failed:\n' + problems.map(p => p.t).join('\n') });
      if (checkpoint) { try { await step('revert'); pushLog(`${H}: rolled back to the checkpoint`); } catch (e) { pushLog(`${H}: ROLLBACK FAILED – ${e.message}`); } }
      await close();
      return fail(`post-check failed (${problems.map(p => p.t).join('; ')}). ${rb && !checkpoint ? 'The rollback is NOT cancelled – ' + armedNote.replace(/ \(.*\)$/, '') + '.' : ''}`);
    }
    await step('verified', { note: `VLAN(s) present, ${plan.ports.length} port(s) carry them, ${(before.lldp || []).length} LLDP neighbour(s) unchanged, STP root unchanged` });
    pushLog(`${H}: post-check OK`);
    set('confirm'); const cf = await step('confirm'); pushLog(`${H}: ${cf.notes.join(', ') || 'confirmed'}`);
    await close();
    R.state = 'done'; R.msg = `VLAN ${vlans.map(v => v.id).join(',')} on ${plan.ports.length} port(s)` + (cf.notes.length ? ' · ' + cf.notes.join(', ') : '');
    try { pushApplyToData(S, after, plan, vlans); save(); } catch (e) { console.error(e); }   // the page now shows these ports already carry the VLANs
    pushLog(`${H}: DONE`);
    return 'done';
  } catch (e) {
    await disarm();
    await close();
    return fail(e.message + (armedNote && !checkpoint ? ` – ${armedNote.replace(/ \(.*\)$/, '')}, the switch rolls back by itself if the change was not confirmed` : ''));
  }
}

/** before / after the change. Every problem blocks the confirmation. */
/** every VLAN a port carries (tagged, allowed, untagged, access, native) – {all, set} */
function pushCarried(c) {
  const r = { all: false, set: new Set() }; if (!c) return r;
  const txt = [...(c.tagged || []), ...(c.untagged || []), c.allowed, c.access, c.native].filter(Boolean).join(',');
  for (const t of txt.split(/[,\s]+/)) {
    if (/^all$/i.test(t)) r.all = true;
    const m = t.match(/^(\d+)(?:-(\d+))?$/); if (m) for (let v = +m[1]; v <= +(m[2] || m[1]) && v <= 4094; v++) r.set.add(v);
  }
  return r;
}
const pushCompact = l => l.length > 12 ? l.slice(0, 12).join(',') + ` … (${l.length})` : l.join(',');
/** after a successful push, update the switch's stored data from the fresh post-change reading, so the Push page
    shows these ports as already carrying the new VLANs (and unticks them for a second push). */
function pushApplyToData(S, after, plan, vlans) {
  if (!S || !S.data) return;
  S.data.vlanDefs = { ...(S.data.vlanDefs || {}), ...(after.vlanDefs || {}) };
  for (const v of vlans) if (!S.data.vlanDefs[v.id]) S.data.vlanDefs[v.id] = v.name || '';
  S.data.ports ||= {};
  for (const p of plan.ports) {
    const a = after.ports && after.ports[p.key]; if (!a) continue;
    const o = S.data.ports[p.key];
    if (!o) { S.data.ports[p.key] = a; continue; }
    for (const f of ['allowed', 'tagged', 'untagged', 'native', 'mode', 'access']) if (f in a) o[f] = a[f];
  }
  S.importedAt = new Date().toISOString();
}
function pushVerify(plan, before, after, vlans) {
  const out = [];
  const defs = after.vlanDefs || {};
  for (const v of vlans) {
    if (!(v.id in defs)) out.push({ t: `VLAN ${v.id} does not exist after the change` });
    else if (v.name && defs[v.id] && String(defs[v.id]).toLowerCase() !== v.name.toLowerCase()) out.push({ t: `VLAN ${v.id} is named '${defs[v.id]}', expected '${v.name}'` });
  }
  for (const p of plan.ports) {
    const c = after.ports[p.key];
    for (const v of p.vlans) {
      const ok = c && (plan.vendor === 'aruba' ? (c.tagged || []).map(String).includes(String(v)) : (!c.allowed || vlanSpecHas(c.allowed, v)));
      if (!ok) out.push({ t: `${p.ifName} does not carry VLAN ${v}` });
    }
  }
  // no VLAN that any port carried before may be gone (the change only ever adds)
  for (const [k, b] of Object.entries(before.ports || {})) {
    const B = pushCarried(b); if (!B.all && !B.set.size) continue;
    const A = pushCarried(after.ports?.[k]);
    if (!after.ports?.[k]) { out.push({ t: `${b.name || k} is missing after the change (it carried VLAN ${B.all ? 'all' : [...B.set].join(',')})` }); continue; }
    if (A.all) continue;
    const lost = B.all ? ['all'] : [...B.set].filter(v => !A.set.has(v));
    if (lost.length) out.push({ t: `${b.name || k} no longer carries VLAN ${pushCompact(lost)} – existing VLANs must stay` });
  }
  // the same LLDP neighbours on the same ports
  const key = n => Parser.normPort(n.local) + '|' + String(n.sysName || n.chassis || '').toLowerCase();
  const now = new Set((after.lldp || []).map(key));
  const gone = (before.lldp || []).filter(n => !now.has(key(n)));
  if (gone.length) out.push({ lldp: true, t: `LLDP neighbour(s) gone: ${gone.map(n => `${n.sysName || n.chassis} on ${n.local}`).join(', ')}` });
  // the spanning-tree root of every instance that existed before
  for (const [id, I] of Object.entries(before.stp?.instances || {})) {
    const J = after.stp?.instances?.[id];
    if (I.rootMac && J && J.rootMac && J.rootMac !== I.rootMac) out.push({ t: `spanning-tree root of ${id} changed (${I.rootMac} → ${J.rootMac})` });
  }
  return out;
}

/** a yes / no question during a run: closing the window counts as "no" */
let pushAskChain = Promise.resolve();   // one prompt at a time, even when several switches run in parallel
function pushAsk(title, html, okLabel) {
  const ask = () => new Promise(res => {
    const m = modal({ title, width: 760, body: html, buttons: [{ label: 'Stop here', onClick: () => res(false) }, { label: okLabel, cls: 'danger', onClick: () => res(true) }] });
    m.el.addEventListener('mousedown', e => { if (e.target === m.el) res(false); });
  });
  const run = pushAskChain.then(ask, ask);
  pushAskChain = run.catch(() => {});
  return run;
}
