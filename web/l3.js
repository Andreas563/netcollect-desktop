
/* ---------- Layer 3 page: routing, routed interfaces, subnets, gateways, OSPF / BGP ----------
   Built from the collected running-config ("interface vlan / ip address / ip helper-address / vrrp / standby /
   active-gateway / vrf / router ospf / router bgp") and "show ip route", "show ip ospf neighbor",
   "show ip bgp summary", "show standby|vrrp brief". A switch that only has a management IP and a default route
   is left out. */
const ipInt = ip => { const p = String(ip).split('.').map(Number); return p.length === 4 && p.every(x => x >= 0 && x <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null; };
const intIp = n => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
function cidrNet(cidr) {
  const [ip, len] = String(cidr).split('/'); const v = ipInt(ip), l = len == null ? 32 : +len; if (v == null) return null;
  const mask = l === 0 ? 0 : (0xffffffff << (32 - l)) >>> 0; return { net: intIp((v & mask) >>> 0) + '/' + l, ip, len: l };
}
/** true when the switch does more than management: routing, several IP interfaces, routing protocols, gateways, relays */
function l3Relevant(S) {
  const L = S.data?.l3; if (!L) return false;
  const ifs = (L.ifs || []).filter(x => !x.secondary);
  const nonDefault = (L.routes || []).filter(r => !['connected', 'local', 'direct'].includes(r.proto));
  return !!(L.routing || L.ospf || L.bgp || (L.vrfs || []).length || ifs.length > 1 || nonDefault.length || ifs.some(x => (x.fhrp || []).length || (x.helpers || []).length || x.routed));
}
/** the protocol of a state row: tagged by the command since 4.0.3; older data – take it from the switch's own config */
function fhrpStateType(S, st) {
  if (st.type) return st.type;
  const cfg = (S.data.l3.ifs || []).flatMap(x => x.fhrp || []);
  const hit = cfg.find(f => f.vip && f.vip === st.vip) || cfg.find(f => f.group && f.group === st.group);
  if (hit) return hit.type;
  return /Active|Standby|Listen|Speak/i.test(st.state) ? 'HSRP' : /Master|Backup/i.test(st.state) ? 'VRRP' : '';
}
const FHRP_ACTIVE = /^(Active|Master)$/i, FHRP_STANDBY = /^(Standby|Backup)$/i;
const fhrpShort = t => /active-gateway/i.test(t) ? 'VSX active-gateway' : t;

function l3Model(sid = site().id) {
  const all = siteSw(sid).filter(s => s.data?.l3 && (!s.kind || s.kind === 'switch'));
  const sws = all.filter(l3Relevant), skipped = all.length - sws.length;
  const subnets = {}, ipOwners = {};
  for (const S of sws) for (const x of S.data.l3.ifs || []) {
    const c = cidrNet(x.ip); if (!c) continue;
    const key = (x.vrf || 'default') + '|' + c.net;
    const sn = (subnets[key] ||= { net: c.net, vrf: x.vrf || '', gws: [] });
    sn.gws.push({ S, x, ip: c.ip });
    (ipOwners[c.ip + '|' + (x.vrf || '')] ||= []).push({ S, x });
  }
  const list = Object.values(subnets).sort((a, b) => (a.vrf || '').localeCompare(b.vrf || '') || ipInt(a.net.split('/')[0]) - ipInt(b.net.split('/')[0]));
  const inNet = (ip, net) => { const [n, l] = net.split('/'); const a = ipInt(ip), b = ipInt(n); if (a == null || b == null) return false; const m = +l === 0 ? 0 : (0xffffffff << (32 - +l)) >>> 0; return ((a & m) >>> 0) === ((b & m) >>> 0); };
  const issues = [];
  for (const sn of list) {
    // one entry per switch and redundancy group: protocol, group, virtual IP, priority (config) + state (show standby / hsrp / vrrp)
    const members = [];
    for (const g of sn.gws) {
      const states = (g.S.data.l3.fhrpState || []).filter(st => st.vip && inNet(st.vip, sn.net));
      const mine = (g.x.fhrp || []).map(f => ({ S: g.S, ip: g.ip, type: f.type, group: f.group || '', vip: f.vip || '', prio: f.prio, preempt: f.preempt, ver: f.ver || '', state: '' }));
      for (const st of states) {
        const type = fhrpStateType(g.S, st);
        const m = mine.find(f => f.type === type && (f.vip === st.vip || (f.group && f.group === st.group))) || mine.find(f => !f.state && f.type === type);
        if (m) { m.state = st.state; m.vip ||= st.vip; }
        else if (!members.some(x => x.S === g.S && x.vip === st.vip)) mine.push({ S: g.S, ip: g.ip, type, group: st.group || '', vip: st.vip, state: st.state });
      }
      members.push(...mine);
    }
    // a group without a VIP in this switch's config: take it from a partner in the same group
    for (const f of members) if (!f.vip) f.vip = members.find(x => x.vip && x.type === f.type && x.group === f.group)?.vip || '';
    const groups = {};
    for (const f of members) (groups[f.type + '|' + (/active-gateway/i.test(f.type) ? f.vip : f.group || f.vip)] ||= { type: f.type, group: /active-gateway/i.test(f.type) ? '' : f.group, vips: new Set(), members: [] }).members.push(f);
    sn.groups = Object.values(groups).map(G => {
      for (const f of G.members) if (f.vip) G.vips.add(f.vip);
      G.vip = [...G.vips][0] || '';
      // who forwards: the reported state, otherwise the highest priority (default 100) – shown as "by priority"
      G.known = G.members.some(f => f.state);
      G.members.sort((a, b) => (FHRP_ACTIVE.test(b.state) - FHRP_ACTIVE.test(a.state)) || (FHRP_STANDBY.test(b.state) - FHRP_STANDBY.test(a.state)) || ((b.prio ?? 100) - (a.prio ?? 100)) || ipInt(b.ip) - ipInt(a.ip));
      G.active = G.known ? G.members.filter(f => FHRP_ACTIVE.test(f.state)) : /active-gateway/i.test(G.type) ? G.members : G.members.slice(0, 1);
      G.standby = G.members.filter(f => !G.active.includes(f));
      return G;
    });
    sn.fhrp = members;   // kept for the drawing / insights
    sn.helpers = [...new Set(sn.gws.flatMap(g => g.x.helpers || []))];
    sn.names = [...new Set(sn.gws.map(g => g.x.vname || g.x.name))];
    sn.ifNames = [...new Set(sn.gws.map(g => g.x.name))];
    sn.vlan = (sn.ifNames.join(' ').match(/vlan\s*(\d+)/i) || [])[1] || '';
    sn.desc = [...new Set(sn.gws.map(g => g.x.vname).filter(Boolean))].join(', ');
    const swIds = new Set(sn.gws.map(g => g.S.id));
    sn.multi = swIds.size > 1;
    // out-of-band management ports (mgmt0, VRF management) are not gateways for anyone
    sn.mgmt = sn.gws.every(g => /^(mgmt|management|oobm)/i.test(g.x.name) || /^(management|mgmt)$/i.test(g.x.vrf || ''));
    sn.noFhrp = sn.multi && !members.length && !sn.mgmt;
    sn.gateway = sn.groups[0]?.vip || (!sn.multi ? sn.gws[0].ip : '');
    // problems with the gateway redundancy of this subnet
    sn.issues = [];
    const prot = [...new Set(members.map(f => f.type))];
    if (prot.length > 1) sn.issues.push({ sev: 'crit', t: `Mixed protocols: ${prot.map(p => p + ' on ' + [...new Set(members.filter(f => f.type === p).map(f => f.S.hostname))].join(', ')).join(' · ')}`, d: 'HSRP and VRRP do not talk to each other – each switch thinks it is alone and both answer for the gateway.' });
    for (const G of sn.groups) {
      const tag = `${G.type}${G.group ? ' group ' + G.group : ''}`;
      if (G.vips.size > 1) sn.issues.push({ sev: 'crit', t: `${tag}: different virtual IPs (${[...G.vips].join(', ')})`, d: 'All switches in one group must use the same virtual IP.' });
      if (G.active.length > 1 && !/active-gateway/i.test(G.type)) sn.issues.push({ sev: 'crit', t: `${tag}: ${G.active.length} switches are ${G.type === 'VRRP' ? 'Master' : 'Active'} at the same time (${G.active.map(f => f.S.hostname).join(', ')})`, d: 'The switches cannot hear each other (link / VLAN missing between them, ACL, or authentication mismatch), so both forward for the gateway.' });
      if (G.known && !G.active.length && G.members.length) sn.issues.push({ sev: 'warn', t: `${tag}: no switch is ${G.type === 'VRRP' ? 'Master' : 'Active'} (${G.members.map(f => f.S.hostname + ' ' + (f.state || '?')).join(', ')})`, d: 'Nobody forwards for the virtual IP – check that the interface is up and the group is not shut down.' });
      const vers = [...new Set(G.members.filter(f => f.type === 'HSRP').map(f => f.ver || '1'))];
      if (vers.length > 1) sn.issues.push({ sev: 'crit', t: `${tag}: HSRP version differs (${G.members.map(f => f.S.hostname + ' v' + (f.ver || '1')).join(', ')})`, d: 'HSRP version 1 and 2 do not interoperate.' });
      if (sn.multi && G.members.length === 1 && !/active-gateway/i.test(G.type)) sn.issues.push({ sev: 'warn', t: `${tag} only on ${G.members[0].S.hostname}`, d: `The subnet is also on ${sn.gws.filter(g => g.S !== G.members[0].S).map(g => g.S.hostname).join(', ')} but without this group – it gives no redundancy.` });
    }
    if (sn.noFhrp) sn.issues.push({ sev: 'warn', t: `Gateway on ${swIds.size} switches without VRRP / HSRP`, d: 'Hosts can only use one of the addresses as their gateway, so that switch is a single point of failure.' });
    for (const i of sn.issues) issues.push({ ...i, sn });
  }
  // not a duplicate: a virtual IP (configured, or reported by show vrrp / show standby on any of the switches), or an
  // address on interfaces that run VRRP / HSRP / active-gateway on every switch that has it (the owner's IP is the VIP)
  const vips = new Set([...list.flatMap(sn => sn.fhrp.map(f => f.vip)), ...sws.flatMap(S => (S.data.l3.fhrpState || []).map(f => f.vip))].filter(Boolean));
  const dupIps = Object.entries(ipOwners).filter(([k, o]) => new Set(o.map(x => x.S.id)).size > 1 && !vips.has(k.split('|')[0]) && !o.every(x => (x.x.fhrp || []).length)
    && !o.every((x, i) => i === 0 || x.S.id === o[0].S.id || (typeof sameDevice === 'function' && sameDevice(x.S, o[0].S)))).map(([k, o]) => ({ ip: k.split('|')[0], vrf: k.split('|')[1], owners: o }));   // a VRRP owner's real IP = the virtual IP is fine
  for (const d of dupIps) for (const sn of list) if (sn.gws.some(g => g.ip === d.ip && (g.x.vrf || '') === d.vrf)) sn.issues.push({ sev: 'crit', t: `Duplicate IP ${d.ip} on ${d.owners.map(o => o.S.hostname).join(', ')}`, d: '' });
  const ospf = sws.filter(S => S.data.l3.ospf || (S.data.l3.ospfNbrs || []).length);
  const bgp = sws.filter(S => S.data.l3.bgp || (S.data.l3.bgpNbrs || []).length);
  const ospfBad = ospf.flatMap(S => (S.data.l3.ospfNbrs || []).filter(n => !/FULL/.test(n.state) && !(n.state === '2WAY' && /DROTHER/i.test(n.role))).map(n => ({ S, n })));
  const bgpBad = bgp.flatMap(S => (S.data.l3.bgpNbrs || []).filter(n => n.state !== 'Established').map(n => ({ S, n })));
  const vrfs = [...new Set(sws.flatMap(S => [...(S.data.l3.vrfs || []), ...(S.data.l3.ifs || []).map(x => x.vrf).filter(Boolean)]))];
  // switches that run gateway redundancy together: same group on the same subnet
  const partners = {};
  for (const sn of list) for (const G of sn.groups) {
    const ids = [...new Set(G.members.map(f => f.S.id))];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = [ids[i], ids[j]].sort().join('|'); const p = (partners[k] ||= { a: swById(ids[i]), b: swById(ids[j]), types: new Set(), subnets: [] });
      p.types.add(G.type); if (!p.subnets.includes(sn.net + (G.vip ? ' → ' + G.vip : ''))) p.subnets.push(sn.net + (G.vip ? ' → ' + G.vip : ''));
    }
  }
  // per switch: how many groups it is active / standby for
  const roles = {};
  for (const sn of list) for (const G of sn.groups) {
    for (const f of G.active) { const r = (roles[f.S.id] ||= { active: 0, standby: 0, types: new Set() }); r.active++; r.types.add(G.type); }
    for (const f of G.standby) { const r = (roles[f.S.id] ||= { active: 0, standby: 0, types: new Set() }); r.standby++; r.types.add(G.type); }
  }
  // switches collected through a virtual IP: the address moves with the active router, so the next collect may reach the other switch
  const viaVip = siteSw(sid).filter(S => S.ip && vips.has(S.ip) && !(S.data?.l3?.ifs || []).some(x => cidrNet(x.ip)?.ip === S.ip && !(x.fhrp || []).some(f => f.vip === S.ip)));
  return { sws, skipped, subnets: list, dupIps, ospf, bgp, ospfBad, bgpBad, vrfs, partners: Object.values(partners), viaVip, issues, roles };
}

function renderL3(pg) {
  const M = l3Model(); ui.l3Open ||= {}; ui.l3view ||= 'gw';
  const f = (ui.l3filter || '').toLowerCase();
  const badge = (t, c = '') => `<span class="badge ${c}">${esc(t)}</span>`;
  const stBadge = st => /FULL/.test(st) || st === 'Established' ? badge(st, 'ok') : /2WAY/.test(st) ? badge(st, 'info') : badge(st, 'warn');
  const PCOL = { HSRP: '#4c9be8', VRRP: '#a07be0', 'VSX active-gateway': '#3fb6a8' };
  const pBadge = (t, extra = '') => `<span class="badge" style="background:color-mix(in srgb,${PCOL[t] || '#8fa4bd'} 22%,transparent);color:${PCOL[t] || '#8fa4bd'}">${esc(fhrpShort(t))}${extra ? ' ' + esc(extra) : ''}</span>`;
  const who = (m, showState) => `${swLink(m.S)} <span class="mono muted">${esc(m.ip)}</span>${m.prio != null ? ` <span class="muted" title="priority">prio ${m.prio}</span>` : ''}${m.preempt ? ' <span class="muted" title="preempt: takes the role back when it returns">P</span>' : ''}${showState && m.state ? ' ' + badge(m.state, FHRP_ACTIVE.test(m.state) ? 'ok' : FHRP_STANDBY.test(m.state) ? 'info' : 'warn') : ''}`;
  const subHit = sn => !f || [sn.net, sn.vrf, sn.vlan && 'vlan ' + sn.vlan, ...sn.names, sn.gateway, ...sn.gws.map(g => g.S.hostname + ' ' + g.ip), ...sn.helpers, ...sn.groups.map(G => G.type + ' ' + G.group)].join(' ').toLowerCase().includes(f);
  const subs = M.subnets.filter(sn => subHit(sn) && (!ui.l3bad || sn.issues.length));
  const nType = t => M.subnets.filter(sn => sn.groups.some(G => G.type === t)).length;
  const crit = M.issues.filter(i => i.sev === 'crit').length;
  const ospfN = M.ospf.flatMap(S => S.data.l3.ospfNbrs || []), bgpN = M.bgp.flatMap(S => S.data.l3.bgpNbrs || []);
  const tab = (k, t) => `<button class="btn sm ${ui.l3view === k ? 'on' : ''}" data-l3v="${k}">${t}</button>`;

  const gwTable = () => `<div class="tbl-wrap"><table class="t"><thead><tr><th>VLAN</th><th>Subnet</th>${M.vrfs.length ? '<th>VRF</th>' : ''}<th>Default gateway for hosts</th><th>Redundancy</th><th>Forwarding now</th><th>Standby</th><th>DHCP relay</th><th>Status</th></tr></thead><tbody>
    ${subs.map(sn => {
      const G0 = sn.groups;
      const rows = G0.length ? G0 : [null];
      return rows.map((G, i) => `<tr${sn.issues.some(x => x.sev === 'crit') ? ' style="background:color-mix(in srgb,var(--red) 7%,transparent)"' : ''}>
        ${i === 0 ? `<td rowspan="${rows.length}"><b>${esc(sn.vlan || '')}</b>${sn.desc ? `<div class="muted" style="font-size:11.5px">${esc(sn.desc)}</div>` : ''}${!sn.vlan ? `<span class="mono">${esc(sn.ifNames.join(', '))}</span>` : ''}</td>
          <td rowspan="${rows.length}" class="mono">${esc(sn.net)}</td>${M.vrfs.length ? `<td rowspan="${rows.length}">${esc(sn.vrf || 'default')}</td>` : ''}` : ''}
        <td class="mono"><b>${esc(G ? G.vip || '?' : sn.multi ? '–' : sn.gws[0].ip)}</b>${G && G.vips.size > 1 ? ` <span style="color:var(--red)">+ ${esc([...G.vips].slice(1).join(', '))}</span>` : ''}</td>
        <td>${G ? pBadge(G.type, G.group ? 'group ' + G.group : '') + (G.members.some(m => m.ver === '2') ? ' <span class="muted">v2</span>' : '') : sn.multi ? badge('none', 'warn') : '<span class="muted">single switch</span>'}</td>
        <td>${G ? (G.active.map(m => who(m, G.known)).join('<br>') || '<span style="color:var(--amber)">nobody</span>') + (!G.known && !/active-gateway/i.test(G.type) && G.active.length ? ' <span class="muted" title="No show standby / show vrrp output: the switch with the highest priority is expected to be active">(by priority)</span>' : '') : sn.gws.map(g => `${swLink(g.S)} <span class="mono muted">${esc(g.ip)}</span>${g.x.shutdown ? ' ' + badge('shut') : ''}`).join('<br>')}</td>
        <td>${G ? G.standby.map(m => who(m, G.known)).join('<br>') || '<span class="muted">–</span>' : '<span class="muted">–</span>'}</td>
        ${i === 0 ? `<td rowspan="${rows.length}" class="mono">${sn.helpers.map(esc).join('<br>') || '<span class="muted">–</span>'}</td>
          <td rowspan="${rows.length}">${sn.issues.length ? sn.issues.map(x => `<div title="${esc(x.d)}">${badge(x.sev === 'crit' ? 'problem' : 'check', x.sev)} ${esc(x.t)}</div>`).join('') : badge('OK', 'ok')}</td>` : ''}</tr>`).join('');
    }).join('') || `<tr><td colspan="9" class="muted">No subnet matches.</td></tr>`}</tbody></table></div>`;

  const swTable = () => `<div class="tbl-wrap"><table class="t"><thead><tr><th>Switch</th><th>Routing</th><th>IP interfaces</th><th>Gateway role</th><th>Routes</th><th>Default route</th><th>Protocols</th></tr></thead><tbody>
    ${M.sws.filter(S => !f || JSON.stringify(S.data.l3).toLowerCase().includes(f) || S.hostname.toLowerCase().includes(f)).map(S => {
      const L = S.data.l3, r = M.roles[S.id], byP = {}; for (const x of L.routes || []) byP[x.proto] = (byP[x.proto] || 0) + 1;
      return `<tr><td>${swLink(S)} <span class="mono muted">${esc(S.ip || '')}</span></td><td>${L.routing ? badge('IP routing', 'ok') : badge('off')}</td><td>${(L.ifs || []).length}</td>
        <td>${r ? [...r.types].map(t => pBadge(t)).join(' ') + ` <span>${r.active ? `active for <b>${r.active}</b>` : ''}${r.active && r.standby ? ' · ' : ''}${r.standby ? `standby for <b>${r.standby}</b>` : ''}</span>` : '<span class="muted">–</span>'}</td>
        <td>${Object.entries(byP).map(([p, n]) => `${esc(p)} ${n}`).join(' · ') || '<span class="muted">–</span>'}</td><td class="mono">${esc(L.defaultGw || '–')}</td>
        <td>${[L.ospf ? badge('OSPF', 'info') : '', L.bgp ? badge('BGP ' + (L.bgp.asn || ''), 'info') : '', (L.vrfs || []).length ? badge(L.vrfs.length + ' VRF') : ''].filter(Boolean).join(' ') || '<span class="muted">–</span>'}</td></tr>`; }).join('')}</tbody></table></div>
    <h3 class="tch">Interfaces and routes</h3>
    <div class="row" style="margin-bottom:8px"><button class="btn sm" id="l3OpenAll">Open all</button><button class="btn sm" id="l3CloseAll">Close all</button></div>
    <div id="l3Groups">${M.sws.filter(S => !f || JSON.stringify(S.data.l3).toLowerCase().includes(f) || S.hostname.toLowerCase().includes(f)).map(S => {
      const L = S.data.l3;
      return `<details class="igrp" data-l3g="${S.id}" ${ui.l3Open[S.id] ? 'open' : ''}><summary>
        <svg width="22" height="18" viewBox="0 0 28 28">${nodeIcon('switch', VCOLOR[S.vendor || ''])}</svg>
        <a href="#" data-goto="${S.id}">${esc(S.hostname)}</a><span class="muted" style="font-weight:400;font-size:12px">${esc(S.ip || '')} · ${(L.ifs || []).length} IP interface(s) · ${(L.routes || []).length + (L.defaults || []).length} route(s)</span></summary><div class="ibody" data-l3body="${S.id}"></div></details>`; }).join('')}</div>`;

  const protoView = () => !M.ospf.length && !M.bgp.length ? '<p class="muted">No OSPF or BGP on these switches.</p>' : `<div class="grid2">
      ${M.ospf.length ? `<div class="card"><h3 style="margin-top:0">OSPF</h3>${M.ospf.map(S => { const o = S.data.l3.ospf || {}, nb = S.data.l3.ospfNbrs || [];
        return `<div style="margin-bottom:10px"><b>${swLink(S)}</b> <span class="muted">${o.process ? 'process ' + esc(o.process) : ''}${o.routerId ? ' · router-id ' + esc(o.routerId) : ''}${(o.areas || []).length ? ' · area ' + o.areas.map(esc).join(', ') : ''}${(o.redistribute || []).length ? ' · redistributes ' + o.redistribute.map(esc).join(', ') : ''}</span>
          ${nb.length ? `<div class="tbl-wrap" style="margin-top:4px"><table class="t"><thead><tr><th>Neighbour ID</th><th>Address</th><th>State</th><th>Interface</th></tr></thead><tbody>${nb.map(n => `<tr><td class="mono">${esc(n.id)}</td><td class="mono">${esc(n.addr)}</td><td>${stBadge(n.state)}${n.role ? ' <span class="muted">' + esc(n.role) + '</span>' : ''}</td><td class="mono">${esc(n.iface || '')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">no neighbours seen</div>'}</div>`; }).join('')}</div>` : ''}
      ${M.bgp.length ? `<div class="card"><h3 style="margin-top:0">BGP</h3>${M.bgp.map(S => { const o = S.data.l3.bgp || {}, nb = S.data.l3.bgpNbrs || [], cfgN = o.neighbors || [];
        const rows = nb.length ? nb : cfgN.map(n => ({ ...n, state: 'configured' }));
        return `<div style="margin-bottom:10px"><b>${swLink(S)}</b> <span class="muted">${o.asn ? 'AS ' + esc(o.asn) : ''}${o.routerId ? ' · router-id ' + esc(o.routerId) : ''}</span>
          ${rows.length ? `<div class="tbl-wrap" style="margin-top:4px"><table class="t"><thead><tr><th>Peer</th><th>Remote AS</th><th>State</th><th>Prefixes</th></tr></thead><tbody>${rows.map(n => `<tr><td class="mono">${esc(n.ip)}</td><td class="mono">${esc(n.as)}</td><td>${n.state === 'configured' ? '<span class="muted">configured</span>' : stBadge(n.state)}</td><td class="mono">${n.pfx ?? ''}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`; }).join('')}</div>` : ''}
    </div>`;

  pg.innerHTML = `<h2>Layer 3 · ${esc(site().name)}</h2>
    <p class="lead">Which switch is the default gateway for each subnet, how the gateway is made redundant (HSRP, VRRP or VSX active-gateway) and which switch forwards right now. The protocol is read from each switch's configuration, the active / standby state from <span class="mono">show standby</span>, <span class="mono">show hsrp</span> or <span class="mono">show vrrp</span>.${M.skipped ? ` ${M.skipped} switch${M.skipped > 1 ? 'es' : ''} with only a management IP ${M.skipped > 1 ? 'are' : 'is'} left out.` : ''}</p>
    ${!M.sws.length ? '<p class="muted">No switch in this site does any routing – they only have a management IP and a default route.</p>' : `
    <div class="kpis">
      <div class="kpi"><div class="l">Layer 3 switches</div><div class="v">${M.sws.length}</div><div class="s">${M.sws.filter(S => S.data.l3.routing).length} with IP routing on</div></div>
      <div class="kpi"><div class="l">Subnets</div><div class="v">${M.subnets.length}</div><div class="s">${M.subnets.filter(s => s.groups.length).length} with a redundant gateway${M.vrfs.length ? ` · ${M.vrfs.length} VRF(s)` : ''}</div></div>
      <div class="kpi"><div class="l">Redundancy protocol</div><div class="v" style="font-size:16px;margin-top:5px">${['HSRP', 'VRRP', 'VSX active-gateway'].filter(nType).map(t => pBadge(t, String(nType(t)))).join(' ') || '<span class="muted">none</span>'}</div><div class="s">subnets per protocol</div></div>
      <div class="kpi" style="${M.issues.length ? `border-top:3px solid var(--${crit ? 'red' : 'amber'})` : ''}"><div class="l">Gateway problems</div><div class="v" style="color:${crit ? 'var(--red)' : M.issues.length ? 'var(--amber)' : 'inherit'}">${M.issues.length}</div><div class="s">${M.issues.length ? `${crit} critical` : 'all gateways look fine'}</div></div>
      <div class="kpi"><div class="l">OSPF / BGP</div><div class="v">${M.ospf.length} / ${M.bgp.length}</div><div class="s">${ospfN.length ? `${ospfN.filter(n => /FULL/.test(n.state)).length}/${ospfN.length} OSPF full` : ''}${ospfN.length && bgpN.length ? ' · ' : ''}${bgpN.length ? `${bgpN.filter(n => n.state === 'Established').length}/${bgpN.length} BGP up` : ''}${!ospfN.length && !bgpN.length ? 'routers' : ''}</div></div>
    </div>
    ${M.viaVip.length ? `<div style="margin:10px 0;padding:8px 12px;border:1px solid var(--amber);border-radius:8px;color:var(--amber)">${M.viaVip.map(S => swLink(S)).join(', ')} ${M.viaVip.length > 1 ? 'were' : 'was'} collected through a virtual (HSRP/VRRP) IP. That address moves to the other switch on fail-over – set the switch's own IP (Collect page).</div>` : ''}
    <div class="row" style="margin:10px 0;gap:6px">${tab('gw', 'Gateways per subnet')}${tab('sw', 'Per switch')}${tab('proto', `OSPF / BGP${M.ospfBad.length + M.bgpBad.length ? ' ⚠' : ''}`)}
      <input type="search" id="l3Filter" placeholder="Filter VLAN, subnet, IP, switch, VRF, HSRP / VRRP…" value="${esc(ui.l3filter || '')}" style="width:340px;margin-left:12px">${ui.l3view === 'gw' ? `<span class="muted">${subs.length} of ${M.subnets.length} subnets</span><label class="chk" style="margin-left:8px"><input type="checkbox" id="l3Bad" ${ui.l3bad ? 'checked' : ''}>only problems</label>` : ''}</div>
    ${ui.l3view === 'gw' ? gwTable() : ui.l3view === 'sw' ? swTable() : protoView()}`}`;
  const fill = (S, body) => {
    const L = S.data.l3, rts = (L.routes || []).concat(L.defaults || []);
    const byP = {}; for (const r of rts) byP[r.proto] = (byP[r.proto] || 0) + 1;
    const states = L.fhrpState || [];
    body.innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>Interface</th><th>Name</th><th>IP address</th>${(L.vrfs || []).length || L.ifs.some(x => x.vrf) ? '<th>VRF</th>' : ''}<th>Gateway redundancy</th><th>DHCP relay</th><th>OSPF</th><th></th></tr></thead><tbody>
      ${(L.ifs || []).map(x => `<tr><td class="mono">${esc(x.name)}${x.routed ? ' <span class="badge">routed port</span>' : ''}</td><td>${esc(x.vname || '')}</td><td class="mono">${esc(x.ip)}${x.secondary ? ' <span class="muted">secondary</span>' : ''}</td>${(L.vrfs || []).length || L.ifs.some(y => y.vrf) ? `<td>${esc(x.vrf || 'default')}</td>` : ''}
        <td>${(x.fhrp || []).map(g => { const st = states.find(s => s.vip && s.vip === g.vip && fhrpStateType(S, s) === g.type); return `${pBadge(g.type, g.group ? 'group ' + g.group : '')} <span class="mono">${esc(g.vip || '?')}</span>${g.prio != null ? ` <span class="muted">prio ${g.prio}</span>` : ''}${st ? ' ' + badge(st.state, FHRP_ACTIVE.test(st.state) ? 'ok' : 'info') : ''}`; }).join('<br>') || '<span class="muted">–</span>'}</td>
        <td class="mono">${(x.helpers || []).map(esc).join(', ') || '<span class="muted">–</span>'}</td><td>${x.ospf ? 'area ' + esc(x.ospf) : ''}</td><td>${x.shutdown ? badge('shutdown') : ''}${x.pim ? ' ' + badge('PIM') : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No IP interfaces in the configuration.</td></tr>'}</tbody></table></div>
      <div class="row" style="margin:10px 0 4px;gap:6px"><b>Routes</b>${Object.entries(byP).map(([p, n]) => `<button class="btn sm ${ui.l3proto === p ? 'on' : ''}" data-l3p="${esc(p)}">${esc(p)} ${n}</button>`).join('')}${ui.l3proto ? '<button class="btn sm ghost" data-l3p="">all</button>' : ''}</div>
      <div class="tbl-wrap" style="max-height:420px"><table class="t"><thead><tr><th>Prefix</th><th>Protocol</th><th>Next hop</th><th>Interface</th>${rts.some(r => r.vrf && r.vrf !== 'default') ? '<th>VRF</th>' : ''}</tr></thead><tbody>
      ${rts.filter(r => !ui.l3proto || r.proto === ui.l3proto).slice(0, 2000).map(r => `<tr><td class="mono">${esc(r.prefix)}</td><td>${esc(r.proto)}</td><td class="mono">${esc(r.via || '')}</td><td class="mono">${esc(r.iface || '')}</td>${rts.some(q => q.vrf && q.vrf !== 'default') ? `<td>${esc(r.vrf || 'default')}</td>` : ''}</tr>`).join('') || '<tr><td colspan="5" class="muted">No routing table collected (show ip route).</td></tr>'}</tbody></table></div>`;
    $$('[data-l3p]', body).forEach(b => b.onclick = () => { ui.l3proto = b.dataset.l3p || null; fill(S, body); });
    bindGoto(body);
  };
  for (const S of M.sws) {
    const d = $(`details[data-l3g="${S.id}"]`, pg); if (!d) continue; const body = $('.ibody', d);
    if (d.open) fill(S, body);
    d.ontoggle = () => { ui.l3Open[S.id] = d.open; if (d.open && !body.innerHTML) fill(S, body); else if (!d.open) body.innerHTML = ''; };
  }
  bindGoto(pg);
  $$('[data-l3v]', pg).forEach(b => b.onclick = () => { ui.l3view = b.dataset.l3v; renderL3(pg); });
  if ($('#l3Bad')) $('#l3Bad').onchange = e => { ui.l3bad = e.target.checked; renderL3(pg); };
  if ($('#l3Filter')) $('#l3Filter').oninput = e => { ui.l3filter = e.target.value; renderL3(pg); const el = $('#l3Filter'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); };
  if ($('#l3OpenAll')) $('#l3OpenAll').onclick = () => { for (const S of M.sws) ui.l3Open[S.id] = true; renderL3(pg); };
  if ($('#l3CloseAll')) $('#l3CloseAll').onclick = () => { ui.l3Open = {}; renderL3(pg); };
}
