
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
  for (const sn of list) {
    // configured VRRP / HSRP / active-gateway, plus what "show vrrp" / "show standby" reports for this subnet
    sn.fhrp = sn.gws.flatMap(g => (g.x.fhrp || []).map(f => ({ ...f, S: g.S })));
    for (const g of sn.gws) for (const st of g.S.data.l3.fhrpState || []) if (st.vip && inNet(st.vip, sn.net) && !sn.fhrp.some(f => f.vip === st.vip)) sn.fhrp.push({ type: /Active|Standby|Listen|Speak/.test(st.state) ? 'HSRP' : 'VRRP', group: st.group, vip: st.vip, S: g.S, state: st.state });
    for (const f of sn.fhrp) if (!f.vip) f.vip = sn.fhrp.find(x => x.vip && x.group === f.group)?.vip || '';
    sn.helpers = [...new Set(sn.gws.flatMap(g => g.x.helpers || []))];
    sn.names = [...new Set(sn.gws.map(g => g.x.vname || g.x.name))];
    sn.multi = new Set(sn.gws.map(g => g.S.id)).size > 1;
    sn.noFhrp = sn.multi && !sn.fhrp.length;
  }
  // not a duplicate: a virtual IP (configured, or reported by show vrrp / show standby on any of the switches), or an
  // address on interfaces that run VRRP / HSRP / active-gateway on every switch that has it (the owner's IP is the VIP)
  const vips = new Set([...list.flatMap(sn => sn.fhrp.map(f => f.vip)), ...sws.flatMap(S => (S.data.l3.fhrpState || []).map(f => f.vip))].filter(Boolean));
  const dupIps = Object.entries(ipOwners).filter(([k, o]) => new Set(o.map(x => x.S.id)).size > 1 && !vips.has(k.split('|')[0]) && !o.every(x => (x.x.fhrp || []).length)
    && !o.every((x, i) => i === 0 || x.S.id === o[0].S.id || (typeof sameDevice === 'function' && sameDevice(x.S, o[0].S)))).map(([k, o]) => ({ ip: k.split('|')[0], vrf: k.split('|')[1], owners: o }));   // a VRRP owner's real IP = the virtual IP is fine
  const ospf = sws.filter(S => S.data.l3.ospf || (S.data.l3.ospfNbrs || []).length);
  const bgp = sws.filter(S => S.data.l3.bgp || (S.data.l3.bgpNbrs || []).length);
  const ospfBad = ospf.flatMap(S => (S.data.l3.ospfNbrs || []).filter(n => !/FULL/.test(n.state) && !(n.state === '2WAY' && /DROTHER/i.test(n.role))).map(n => ({ S, n })));
  const bgpBad = bgp.flatMap(S => (S.data.l3.bgpNbrs || []).filter(n => n.state !== 'Established').map(n => ({ S, n })));
  const vrfs = [...new Set(sws.flatMap(S => [...(S.data.l3.vrfs || []), ...(S.data.l3.ifs || []).map(x => x.vrf).filter(Boolean)]))];
  // switches that run gateway redundancy together: same subnet, VRRP / HSRP / active-gateway on both
  const partners = {};
  for (const sn of list) {
    const ids = [...new Set(sn.gws.filter(g => (g.x.fhrp || []).length || sn.fhrp.some(f => f.S === g.S)).map(g => g.S.id))];
    if (ids.length < 2) continue;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = [ids[i], ids[j]].sort().join('|'); const p = (partners[k] ||= { a: swById(ids[i]), b: swById(ids[j]), types: new Set(), subnets: [] });
      sn.fhrp.forEach(f => p.types.add(f.type)); p.subnets.push(sn.net + (sn.fhrp.find(f => f.vip)?.vip ? ' → ' + sn.fhrp.find(f => f.vip).vip : ''));
    }
  }
  // switches collected through a virtual IP: the address moves with the active router, so the next collect may reach the other switch
  const viaVip = siteSw(sid).filter(S => S.ip && vips.has(S.ip) && !(S.data?.l3?.ifs || []).some(x => cidrNet(x.ip)?.ip === S.ip && !(x.fhrp || []).some(f => f.vip === S.ip)));
  return { sws, skipped, subnets: list, dupIps, ospf, bgp, ospfBad, bgpBad, vrfs, partners: Object.values(partners), viaVip };
}

function renderL3(pg) {
  const M = l3Model(); ui.l3Open ||= {};
  const f = (ui.l3filter || '').toLowerCase();
  const routedIfs = M.sws.reduce((n, S) => n + (S.data.l3.ifs || []).length, 0);
  const fhrpN = M.subnets.filter(s => s.fhrp.length).length, relayN = M.subnets.filter(s => s.helpers.length).length;
  const ospfN = M.ospf.flatMap(S => S.data.l3.ospfNbrs || []), bgpN = M.bgp.flatMap(S => S.data.l3.bgpNbrs || []);
  const badge = (t, c = '') => `<span class="badge ${c}">${esc(t)}</span>`;
  const stBadge = st => /FULL/.test(st) || st === 'Established' ? badge(st, 'ok') : /2WAY/.test(st) ? badge(st, 'info') : badge(st, 'warn');
  const subHit = sn => !f || [sn.net, sn.vrf, ...sn.names, ...sn.gws.map(g => g.S.hostname + ' ' + g.ip), ...sn.helpers].join(' ').toLowerCase().includes(f);
  const subs = M.subnets.filter(subHit);
  pg.innerHTML = `<h2>Layer 3 · ${esc(site().name)}</h2>
    <p class="lead">Routing switches, their IP interfaces, the subnets they are gateway for, gateway redundancy (VRRP / HSRP / VSX active-gateway), DHCP relay, VRFs and OSPF / BGP neighbours – from the running-config and the routing tables. ${M.skipped ? `${M.skipped} switch${M.skipped > 1 ? 'es that only have' : ' that only has'} a management IP and a default route ${M.skipped > 1 ? 'are' : 'is'} left out.` : ''}</p>
    ${!M.sws.length ? '<p class="muted">No switch in this site does any routing – they only have a management IP and a default route.</p>' : `
    <div class="kpis">
      <div class="kpi"><div class="l">Layer 3 switches</div><div class="v">${M.sws.length}</div><div class="s">${M.sws.filter(S => S.data.l3.routing).length} with IP routing on</div></div>
      <div class="kpi"><div class="l">IP interfaces</div><div class="v">${routedIfs}</div><div class="s">${M.subnets.length} subnet(s)${M.vrfs.length ? ` · ${M.vrfs.length} VRF(s)` : ''}</div></div>
      <div class="kpi"><div class="l">Gateway redundancy</div><div class="v">${fhrpN}</div><div class="s">of ${M.subnets.length} subnet(s)${M.subnets.some(s => s.noFhrp) ? ` · <span style="color:var(--amber)">${M.subnets.filter(s => s.noFhrp).length} on 2+ switches without it</span>` : ''}</div></div>
      <div class="kpi"><div class="l">DHCP relay</div><div class="v">${relayN}</div><div class="s">subnet(s) with ip helper</div></div>
      <div class="kpi"><div class="l">OSPF</div><div class="v">${M.ospf.length}</div><div class="s">${ospfN.length ? `${ospfN.filter(n => /FULL/.test(n.state)).length}/${ospfN.length} neighbours full` : 'router(s)'}</div></div>
      <div class="kpi"><div class="l">BGP</div><div class="v">${M.bgp.length}</div><div class="s">${bgpN.length ? `${bgpN.filter(n => n.state === 'Established').length}/${bgpN.length} peers up` : 'router(s)'}</div></div>
      ${M.dupIps.length ? `<div class="kpi" style="border-top-color:var(--red)"><div class="l">Duplicate IPs</div><div class="v" style="color:var(--red)">${M.dupIps.length}</div><div class="s">same IP on 2+ switches</div></div>` : ''}
    </div>
    <div class="row" style="margin:10px 0"><input type="search" id="l3Filter" placeholder="Filter subnet, IP, VLAN, switch, VRF…" value="${esc(ui.l3filter || '')}" style="width:320px"><span class="muted">${subs.length} of ${M.subnets.length} subnets</span></div>
    ${M.partners.length ? `<h3 class="tch">Gateway redundancy partners <span class="muted" style="font-weight:400">(dashed purple line on the drawing)</span></h3>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>Switch</th><th>Switch</th><th>Protocol</th><th>Subnets → virtual IP</th></tr></thead><tbody>
    ${M.partners.map(p => `<tr><td>${swLink(p.a)}</td><td>${swLink(p.b)}</td><td>${[...p.types].map(t => badge(t, 'info')).join(' ')}</td><td class="mono">${p.subnets.map(esc).join('<br>')}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    ${M.viaVip.length ? `<div style="margin:10px 0;padding:8px 12px;border:1px solid var(--amber);border-radius:8px;color:var(--amber)">${M.viaVip.map(S => swLink(S)).join(', ')} ${M.viaVip.length > 1 ? 'were' : 'was'} collected through a virtual (VRRP/HSRP) IP. That address moves to the other switch on fail-over – set the switch's own IP (Collect page).</div>` : ''}
    <h3 class="tch">Subnets and their gateways</h3>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>Subnet</th>${M.vrfs.length ? '<th>VRF</th>' : ''}<th>VLAN / interface</th><th>Gateway(s)</th><th>Redundancy</th><th>DHCP relay</th><th>Notes</th></tr></thead><tbody>
    ${subs.map(sn => `<tr><td class="mono">${esc(sn.net)}</td>${M.vrfs.length ? `<td>${esc(sn.vrf || 'default')}</td>` : ''}<td>${sn.names.map(esc).join(', ')}</td>
      <td>${sn.gws.map(g => `${swLink(g.S)} <span class="mono">${esc(g.ip)}</span>${g.x.shutdown ? ' <span class="badge">shut</span>' : ''}`).join('<br>')}</td>
      <td>${sn.fhrp.length ? sn.fhrp.map(x => `${badge(x.type, 'info')} <span class="mono">${esc(x.vip || 'virtual IP not in config')}</span>${x.group ? ` <span class="muted">grp ${esc(x.group)}</span>` : ''}${x.state ? ' ' + badge(x.state, /Master|Active/.test(x.state) ? 'ok' : '') : ''}`).filter((v, i, a) => a.indexOf(v) === i).join('<br>') : '<span class="muted">–</span>'}</td>
      <td class="mono">${sn.helpers.map(esc).join('<br>') || '<span class="muted">–</span>'}</td>
      <td>${sn.noFhrp ? badge('gateway on ' + new Set(sn.gws.map(g => g.S.id)).size + ' switches, no VRRP/HSRP', 'warn') : ''}${M.dupIps.some(d => sn.gws.some(g => g.ip === d.ip && (g.x.vrf || '') === d.vrf)) ? ' ' + badge('duplicate IP', 'crit') : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No subnet matches.</td></tr>'}</tbody></table></div>
    ${M.ospf.length || M.bgp.length ? `<h3 class="tch">Routing protocols</h3><div class="grid2">
      ${M.ospf.length ? `<div class="card"><h3 style="margin-top:0">OSPF</h3>${M.ospf.map(S => { const o = S.data.l3.ospf || {}, nb = S.data.l3.ospfNbrs || [];
        return `<div style="margin-bottom:10px"><b>${swLink(S)}</b> <span class="muted">${o.process ? 'process ' + esc(o.process) : ''}${o.routerId ? ' · router-id ' + esc(o.routerId) : ''}${(o.areas || []).length ? ' · area ' + o.areas.map(esc).join(', ') : ''}${(o.redistribute || []).length ? ' · redistributes ' + o.redistribute.map(esc).join(', ') : ''}</span>
          ${nb.length ? `<div class="tbl-wrap" style="margin-top:4px"><table class="t"><thead><tr><th>Neighbour ID</th><th>Address</th><th>State</th><th>Interface</th></tr></thead><tbody>${nb.map(n => `<tr><td class="mono">${esc(n.id)}</td><td class="mono">${esc(n.addr)}</td><td>${stBadge(n.state)}${n.role ? ' <span class="muted">' + esc(n.role) + '</span>' : ''}</td><td class="mono">${esc(n.iface)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted" style="font-size:12px">no neighbour output collected</div>'}</div>`; }).join('')}</div>` : ''}
      ${M.bgp.length ? `<div class="card"><h3 style="margin-top:0">BGP</h3>${M.bgp.map(S => { const o = S.data.l3.bgp || {}, nb = S.data.l3.bgpNbrs || [], cfgN = o.neighbors || [];
        const rows = nb.length ? nb : cfgN.map(n => ({ ...n, state: 'configured' }));
        return `<div style="margin-bottom:10px"><b>${swLink(S)}</b> <span class="muted">${o.asn ? 'AS ' + esc(o.asn) : ''}${o.routerId ? ' · router-id ' + esc(o.routerId) : ''}</span>
          ${rows.length ? `<div class="tbl-wrap" style="margin-top:4px"><table class="t"><thead><tr><th>Peer</th><th>Remote AS</th><th>State</th><th>Prefixes</th></tr></thead><tbody>${rows.map(n => `<tr><td class="mono">${esc(n.ip)}</td><td class="mono">${esc(n.as)}</td><td>${n.state === 'configured' ? '<span class="muted">configured</span>' : stBadge(n.state)}</td><td class="mono">${n.pfx ?? ''}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`; }).join('')}</div>` : ''}
    </div>` : ''}
    <h3 class="tch">Per switch</h3>
    <div class="row" style="margin-bottom:8px"><button class="btn sm" id="l3OpenAll">Open all</button><button class="btn sm" id="l3CloseAll">Close all</button></div>
    <div id="l3Groups">${M.sws.filter(S => !f || JSON.stringify(S.data.l3).toLowerCase().includes(f) || S.hostname.toLowerCase().includes(f)).map(S => {
      const L = S.data.l3, rts = L.routes || [], byP = {}; for (const r of rts) byP[r.proto] = (byP[r.proto] || 0) + 1;
      const tags = [L.routing ? badge('IP routing', 'ok') : badge('routing off'), L.ospf ? badge('OSPF', 'info') : '', L.bgp ? badge('BGP ' + (L.bgp.asn || ''), 'info') : '',
        (L.ifs || []).some(x => (x.fhrp || []).length) ? badge([...new Set(L.ifs.flatMap(x => (x.fhrp || []).map(f => f.type)))].join(' / '), 'info') : '', (L.vrfs || []).length ? badge((L.vrfs || []).length + ' VRF') : ''].filter(Boolean).join(' ');
      return `<details class="igrp" data-l3g="${S.id}" ${ui.l3Open[S.id] ? 'open' : ''}><summary>
        <svg width="22" height="18" viewBox="0 0 28 28">${nodeIcon('switch', VCOLOR[S.vendor || ''])}</svg>
        <a href="#" data-goto="${S.id}">${esc(S.hostname)}</a><span class="muted" style="font-weight:400;font-size:12px">${esc(S.ip || '')} · ${(L.ifs || []).length} IP interface(s) · ${rts.length} route(s)${L.defaultGw ? ' · default via ' + esc(L.defaultGw) : ''}</span>
        <span class="cnt">${tags}</span></summary><div class="ibody" data-l3body="${S.id}"></div></details>`; }).join('')}</div>`}`;
  const fill = (S, body) => {
    const L = S.data.l3, rts = (L.routes || []).concat(L.defaults || []);
    const byP = {}; for (const r of rts) byP[r.proto] = (byP[r.proto] || 0) + 1;
    body.innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>Interface</th><th>Name</th><th>IP address</th>${(L.vrfs || []).length || L.ifs.some(x => x.vrf) ? '<th>VRF</th>' : ''}<th>Gateway redundancy</th><th>DHCP relay</th><th>OSPF</th><th></th></tr></thead><tbody>
      ${(L.ifs || []).map(x => `<tr><td class="mono">${esc(x.name)}${x.routed ? ' <span class="badge">routed port</span>' : ''}</td><td>${esc(x.vname || '')}</td><td class="mono">${esc(x.ip)}${x.secondary ? ' <span class="muted">secondary</span>' : ''}</td>${(L.vrfs || []).length || L.ifs.some(y => y.vrf) ? `<td>${esc(x.vrf || 'default')}</td>` : ''}
        <td>${(x.fhrp || []).map(f => `${esc(f.type)} <span class="mono">${esc(f.vip)}</span>${f.group ? ' grp ' + esc(f.group) : ''}${(() => { const st = (L.fhrpState || []).find(s => s.vip === f.vip); return st ? ' ' + badge(st.state, /Active|Master/.test(st.state) ? 'ok' : 'info') : ''; })()}`).join('<br>') || '<span class="muted">–</span>'}</td>
        <td class="mono">${(x.helpers || []).map(esc).join(', ') || '<span class="muted">–</span>'}</td><td>${x.ospf ? 'area ' + esc(x.ospf) : ''}</td><td>${x.shutdown ? badge('shutdown') : ''}${x.pim ? ' ' + badge('PIM') : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No IP interfaces in the configuration.</td></tr>'}</tbody></table></div>
      <div class="row" style="margin:10px 0 4px;gap:6px"><b>Routes</b>${Object.entries(byP).map(([p, n]) => `<button class="btn sm ${ui.l3proto === p ? 'on' : ''}" data-l3p="${esc(p)}">${esc(p)} ${n}</button>`).join('')}${ui.l3proto ? '<button class="btn sm ghost" data-l3p="">all</button>' : ''}</div>
      <div class="tbl-wrap" style="max-height:420px"><table class="t"><thead><tr><th>Prefix</th><th>Protocol</th><th>Next hop</th><th>Interface</th>${rts.some(r => r.vrf && r.vrf !== 'default') ? '<th>VRF</th>' : ''}</tr></thead><tbody>
      ${rts.filter(r => !ui.l3proto || r.proto === ui.l3proto).slice(0, 2000).map(r => `<tr><td class="mono">${esc(r.prefix)}</td><td>${esc(r.proto)}</td><td class="mono">${esc(r.via || '')}</td><td class="mono">${esc(r.iface || '')}</td>${rts.some(q => q.vrf && q.vrf !== 'default') ? `<td>${esc(r.vrf || 'default')}</td>` : ''}</tr>`).join('') || '<tr><td colspan="5" class="muted">No routing table collected.</td></tr>'}</tbody></table></div>`;
    $$('[data-l3p]', body).forEach(b => b.onclick = () => { ui.l3proto = b.dataset.l3p || null; fill(S, body); });
    bindGoto(body);
  };
  for (const S of M.sws) {
    const d = $(`details[data-l3g="${S.id}"]`, pg); if (!d) continue; const body = $('.ibody', d);
    if (d.open) fill(S, body);
    d.ontoggle = () => { ui.l3Open[S.id] = d.open; if (d.open && !body.innerHTML) fill(S, body); else if (!d.open) body.innerHTML = ''; };
  }
  bindGoto(pg);
  if ($('#l3Filter')) $('#l3Filter').oninput = e => { ui.l3filter = e.target.value; renderL3(pg); const el = $('#l3Filter'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); };
  if ($('#l3OpenAll')) $('#l3OpenAll').onclick = () => { for (const S of M.sws) ui.l3Open[S.id] = true; renderL3(pg); };
  if ($('#l3CloseAll')) $('#l3CloseAll').onclick = () => { ui.l3Open = {}; renderL3(pg); };
}
