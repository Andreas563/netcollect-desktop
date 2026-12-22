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

function pushVlans(list = pushSt().vlans) {
  const errs = [], out = [];
  for (const v of list) {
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
/** one port in the switch list: the VLANs added (green), then what the port already has (kept). A long list breaks after a comma, never inside a number */
function pushPortHtml(x) {
  const long = x.tagTxt.length > 70, short = long ? x.tagTxt.slice(0, x.tagTxt.lastIndexOf(',', 70)) + ' …' : x.tagTxt;
  const row = (lab, val, st) => `<div style="display:flex;gap:8px;align-items:baseline"><span style="width:118px;flex:none;white-space:nowrap;font-size:11px;text-transform:uppercase;letter-spacing:.04em;${st || 'color:var(--muted)'}">${lab}</span>${val}</div>`;
  return `<div style="font-size:12px;margin:2px 0 8px 22px;padding:4px 8px;border-left:3px solid var(--green);background:color-mix(in srgb,var(--green) 6%,transparent);border-radius:0 6px 6px 0;white-space:normal">
    ${row('+ adds', `<b class="mono" style="color:var(--green);font-size:13px">${esc(x.vlans.join(', '))}</b>`, 'color:var(--green);font-weight:700')}
    ${row('already tagged', `<span class="mono" title="${esc(x.tagTxt)}">${esc(short).replace(/,/g, ',<wbr>')}</span>${x.tagN ? ` <span class="muted">(${x.tagN} VLAN${x.tagN > 1 ? 's' : ''}, all stay)</span>` : ''}`)}
    ${x.unt ? row(x.untLabel, `<span class="mono">${esc(x.unt)}</span> <span class="muted">(not changed)</span>`) : ''}</div>`;
}
/** redraw without jumping to the top of the page (the page is rebuilt, so the scroll position is put back) */
function keepScroll(draw) {
  const v = $('#main .view'), top = v ? v.scrollTop : 0, left = v ? v.scrollLeft : 0;
  draw();
  const w = $('#main .view'); if (w) { w.scrollTop = top; w.scrollLeft = left; }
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
