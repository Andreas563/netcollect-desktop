/* ============================== Suggestions: best practice per switch ==============================
   The Suggestions page (formerly Insights) lists every switch of the site. Each switch opens into its
   suggestions, sorted by urgency: Urgent, Recommended and Nice to have. A suggestion has the CLI that fixes
   it; "Add to install wizard" puts that CLI on the pending-changes list of the Push changes page.
   FortiSwitches that a FortiGate manages (FortiLink) are read-only here: their config is owned by the
   FortiGate, so the fix is shown as FortiGate CLI and cannot be added to the wizard. */

const SUG_LVL = { urgent: { n: 'Urgent', o: 0, sev: 'crit' }, rec: { n: 'Recommended', o: 1, sev: 'warn' }, nice: { n: 'Nice to have', o: 2, sev: 'info' } };
const SUG_CFG = new Map();   // cfgId -> running-config text (set on import, otherwise read from the config store)

/** a FortiSwitch that a FortiGate manages over FortiLink: its config is pushed from the FortiGate */
function sugFortiManaged(sw) {
  if (!sw || sw.vendor !== 'fortinet') return false;
  if (typeof fortiManaged === 'function' && fortiManaged(sw)) return true;   // devices.js (FortiSwitch collection)
  const d = sw.data || {};
  if (typeof d.fortiManaged === 'boolean') return d.fortiManaged;
  const txt = (d.cfgId && SUG_CFG.get(d.cfgId)) || '';
  if (/set switch-mgmt-mode\s+local/i.test(txt)) return false;
  if (/set switch-mgmt-mode\s+fortilink|__FoRtI1LiNk|fortilink-mode|config switch-controller|FortiLink\s*(?:mode)?\s*:\s*(?:enable|up|yes)/i.test(txt)) return true;
  if ((d.lldp || []).some(n => /fortigate|^FGT|^FG\d/i.test(`${n.platform || ''} ${n.sysName || ''} ${n.sysDesc || ''}`) && /fortilink|__FoRtI/i.test(`${n.portId || ''} ${n.portDesc || ''}`))) return true;
  return false;
}

/** read the running-configs of the site into SUG_CFG; resolves true when something new was read */
async function sugLoadCfgs(sid = site().id) {
  let n = 0;
  for (const s of siteSw(sid)) { const id = s.data?.cfgId; if (!id || SUG_CFG.has(id)) continue; const t = await cfgStore.get(id); SUG_CFG.set(id, t || ''); n++; }
  return n > 0;
}
/** read the configs that are not read yet in the background, so the counts are right before the Suggestions page is opened */
function sugEnsureCfgs() {
  const sid = site().id;
  if (ui._sugLoading || !siteSw(sid).some(x => x.data?.cfgId && !SUG_CFG.has(x.data.cfgId))) return;
  ui._sugLoading = true;
  sugLoadCfgs(sid).then(() => { ui._sugLoading = false; if (ui.tab === 'insights') renderSuggestions($('#main .page')); if (ui.tab === 'baseline') renderBaseline($('#main .page')); renderNav(); }, e => { ui._sugLoading = false; console.error(e); });
}
/** the report needs every running-config: wait for them before writing it */
async function sugReport() {
  const s = site(); await sugLoadCfgs(s.id);
  download(`${safeName(s.name)}-suggestions.md`, suggestionsMarkdown(s), 'text/markdown');
}
const sugCfg = sw => (sw.data?.cfgId && SUG_CFG.get(sw.data.cfgId)) || '';

/* ---------- vendor CLI builders (config-mode lines, without "configure terminal" / "end") ---------- */
const sugQ = s => `"${String(s).replace(/"/g, '')}"`;
/** the same per-port settings on many ports. spec: { cisco:[], arubacx:[], fortinet:[], aruba: list => [] } */
function sugPortCfg(v, ports, spec) {
  if (!ports.length) return [];
  if (XCLI[v]) return spec.x ? XCLI[v][spec.x]?.(ports, spec.proto) || [] : [];
  if (v === 'aruba') return spec.aruba ? spec.aruba(ports.join(',')) : ports.flatMap(p => [`interface ${p}`, ...(spec.arubaIf || []).map(l => ' ' + l), 'exit']);
  if (v === 'fortinet') return ['config switch interface', ...ports.flatMap(p => [`    edit ${sugQ(p)}`, ...(spec.fortinet || []).map(l => '        ' + l), '    next']), 'end'];
  if (v === 'cisco') return ports.flatMap(p => [`interface ${p}`, ...(spec.cisco || []).map(l => ' ' + l)]);
  if (v === 'arubacx') return ports.flatMap(p => [`interface ${p}`, ...(spec.arubacx || []).map(l => '    ' + l), '    exit']);
  if (v === 'comware') return ports.flatMap(p => [`interface ${p}`, ...(spec.comware || []).map(l => ' ' + l), ' quit']);
  return [];
}
/** Comware generation of a collected switch (5 or 7): a few commands differ */
const sugCwGen = sw => /^5\./.test(String(sw?.data?.version || '').trim()) ? 5 : 7;
/** per-port different settings: rows [{port, cisco:[], arubacx:[], arubaIf:[], fortinet:[]}] */
function sugPortRows(v, rows) {
  if (XCLI[v]) return rows.flatMap(r => XCLI[v].desc(r.port, r.want));
  if (v === 'fortinet') return ['config switch interface', ...rows.flatMap(r => [`    edit ${sugQ(r.port)}`, ...(r.fortinet || []).map(l => '        ' + l), '    next']), 'end'];
  if (v === 'aruba') return rows.flatMap(r => (r.arubaG || [`interface ${r.port}`, ...(r.arubaIf || []).map(l => ' ' + l), 'exit']));
  if (v === 'cisco') return rows.flatMap(r => [`interface ${r.port}`, ...(r.cisco || []).map(l => ' ' + l)]);
  if (v === 'arubacx') return rows.flatMap(r => [`interface ${r.port}`, ...(r.arubacx || []).map(l => '    ' + l), '    exit']);
  if (v === 'comware') return rows.flatMap(r => [`interface ${r.port}`, ...(r.comware || []).map(l => ' ' + l), ' quit']);
  return [];
}
/** FortiGate CLI for a managed FortiSwitch: the per-port "set" lines go under switch-controller managed-switch */
function sugFortiGateCli(sw, rows) {
  const sn = sw.data?.serial || '<switch-serial>';
  return ['config switch-controller managed-switch', `    edit ${sugQ(sn)}`, '        config ports',
    ...rows.flatMap(r => [`            edit ${sugQ(r.port)}`, ...(r.fg || []).map(l => '                ' + l), '            next']),
    '        end', '    next', 'end'].join('\n');
}
function sugWrap(v, lines) {
  if (!lines.length) return '';
  if (XCLI[v]) return XCLI[v].wrap(lines);
  if (v === 'cisco' || v === 'arubacx') return ['configure terminal', ...lines, 'end'].join('\n');
  if (v === 'aruba') return ['configure', ...lines, 'exit'].join('\n');
  if (v === 'comware') return ['system-view', ...lines, 'return'].join('\n');
  return lines.join('\n');
}
/** current time of this PC as the one-time clock command of each vendor (exec mode) */
function sugClockSet(v, d = new Date()) {
  const p = n => String(n).padStart(2, '0'); const hms = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  const ymd = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  if (XCLI[v]) return XCLI[v].clock?.(d.getFullYear(), p(d.getMonth() + 1), p(d.getDate()), p(d.getHours()), p(d.getMinutes()), p(d.getSeconds()), mon) || [];
  return { cisco: [`clock set ${hms} ${d.getDate()} ${mon} ${d.getFullYear()}`], aruba: [`time ${hms} ${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`],
    arubacx: [`clock datetime ${ymd} ${hms}`], comware: [`clock datetime ${hms} ${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`], fortinet: [`execute date ${ymd}`, `execute time ${hms}`] }[v] || [];
}
function sugNtpLines(v, servers, gen = 7) {
  const s = servers.length ? servers : ['<ntp-server-ip>'];
  if (XCLI[v]) return XCLI[v].ntp(s);
  if (v === 'cisco') return s.map(x => `ntp server ${x}`);
  if (v === 'aruba') return ['timesync ntp', 'ntp unicast', ...s.map(x => `ntp server ${x} iburst`), 'ntp enable'];
  if (v === 'arubacx') return [...s.map(x => `ntp server ${x} iburst`), 'ntp enable'];
  if (v === 'comware') return [...(gen === 5 ? [] : ['ntp-service enable']), ...s.map(x => `ntp-service unicast-server ${x}`)];
  if (v === 'fortinet') return ['config system ntp', '    set ntpsync enable', '    set type custom', '    config ntpserver', ...s.flatMap((x, i) => [`        edit ${i + 1}`, `            set server ${sugQ(x)}`, '        next']), '    end', 'end'];
  return [];
}

function sugSyslogLines(v, ips) {
  if (XCLI[v]) return XCLI[v].syslog(ips);
  return ips.flatMap(ip => ({ cisco: [`logging host ${ip}`], aruba: [`logging ${ip}`], arubacx: [`logging ${ip}`], comware: [`info-center loghost ${ip}`], fortinet: ['config log syslogd setting', '    set status enable', `    set server "${ip}"`, 'end'] }[v] || []));
}

/* ---------- site context: uplinks, VLAN names, common NTP / syslog servers ---------- */
function sugUplinks(sw) {
  const s = new Set(); const d = sw.data || {};
  for (const x of neighborsOf(sw.id, sw.siteId)) { const o = swById(x.other.sw); if (o && o.kind !== 'ap') s.add(normPort(x.me.port)); }
  for (const n of d.lldp || []) if (looksLikeSwitchNeighbor(sw, n) || /fortigate|router|firewall/i.test(`${n.platform || ''} ${n.caps || ''}`) && !/^B?$/.test(n.caps || 'x')) s.add(n.key);
  for (const I of Object.values(d.stp?.instances || {})) for (const [k, p] of Object.entries(I.ports || {})) if (['Root', 'Alternate', 'Backup'].includes(p.role) || ((p.bpduRx || 0) > 0 && !p.edge)) s.add(p.key || k);
  const ports = d.ports || {};
  const lagKey = l => normPort(l);
  for (const [k, p] of Object.entries(ports)) if (p.lag && s.has(k)) { s.add(lagKey(p.lag)); s.add(lagKey(p.lag.replace(/^lag/i, 'po'))); }
  for (const [k, p] of Object.entries(ports)) if (p.lag && (s.has(lagKey(p.lag)) || s.has(lagKey(p.lag.replace(/^lag/i, 'po'))))) s.add(k);
  return s;
}
const SUG_VIRT = /^(ae\d|irb|mlt|vlan|lag|trk|po|port-channel|loopback|lo\d|mgmt|tunnel|nve|null|internal|__)/i;
/** ports that face hosts: access ports from the running-config, not uplinks, not LAG members, not shut */
function sugAccessPorts(sw, up = sugUplinks(sw)) {
  return Object.entries(sw.data?.ports || {}).filter(([k, p]) => !SUG_VIRT.test(k) && !up.has(k) && !p.lag && !p.shutdown &&
    (p.mode === 'access' || (sw.vendor === 'fortinet' && !(p.allowed || '').trim() && !p.tagged?.length)) && !(p.tagged || []).length).map(([k, p]) => ({ key: k, ...p, port: p.name }));
}
const sugDefName = (vid, n) => !n || new RegExp(`^(vlan0*${vid}|default_vlan|default|vlan${vid})$`, 'i').test(n.trim());
function sugSiteCtx(sid = site().id) {
  const sws = siteSw(sid).filter(s => s.data);
  const vl = {};
  for (const s of sws) for (const [vid, name] of Object.entries(s.data.vlanDefs || {})) { if (+vid === 1) continue; const n = sugDefName(vid, name) ? '' : String(name).trim(); ((vl[vid] ||= {})[n] ||= []).push(s.id); }
  const vlanName = {};
  for (const [vid, names] of Object.entries(vl)) { const best = Object.entries(names).filter(([n]) => n).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0]; if (best) vlanName[vid] = best[0]; }
  const most = list => { const c = {}; for (const k of list) c[k] = (c[k] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).map(x => x[0]); };
  const ntpSets = sws.map(s => (s.data.time?.ntp?.servers?.length ? s.data.time.ntp.servers : s.data.cfgInfo?.ntp || []).filter(x => !/^</.test(x))).filter(l => l.length);
  const ntp = most(ntpSets.flat()).slice(0, 2);
  const syslog = most(sws.flatMap(s => s.data.cfgInfo?.syslog || [])).slice(0, 2);
  const radius = most(sws.flatMap(s => (s.data.cfgInfo?.aaa || []).filter(a => /^RADIUS/.test(a)).map(a => a.split(' ')[1]))).slice(0, 2);
  const { depth } = depthMap(sid);
  return { vlanName, vlans: vl, ntp, syslog, radius, depth, root: rootInfo(sid).sw };
}

/* ---------- best-practice checks for one switch ---------- */
function sugBestPractice(sw, ctx) {
  const out = []; const d = sw.data; if (!d) return out;
  const v = sw.vendor; const txt = sugCfg(sw); const X = XCLI[v], nxos = typeof pushOs === 'function' && pushOs(sw) === 'nxos';
  const proto = /^(rstp|mstp|vstp)$/.test(d.stpMode || '') ? d.stpMode : 'rstp';   // Junos: the settings sit under the protocol that runs
  const hasCfg = !!txt; const ci = d.cfgInfo || {};
  const has = re => re.test(txt);
  const add = (lvl, cat, key, title, why, o = {}) => out.push({ id: `${sw.id}:${key}`, lvl, cat, title, why, ...o });
  const up = sugUplinks(sw); const acc = sugAccessPorts(sw, up);
  const pname = k => d.ports?.[k]?.name || k;
  const fortiRows = (ports, set, fg) => ports.map(p => ({ port: p, fortinet: set, fg }));

  // ---- spanning tree: edge ports + BPDU guard on host ports
  const ciscoEdgeDef = v === 'cisco' && has(/^spanning-tree (portfast (edge )?|port type edge )default/m), ciscoGuardDef = v === 'cisco' && has(/^spanning-tree (portfast|port type)( edge)? bpduguard default/m);
  const stpHost = hostPortsNotEdge(sw).map(p => p.key);
  const notEdge = [...new Set([...acc.filter(p => !p.edge && !ciscoEdgeDef).map(p => p.key), ...stpHost])].filter(k => !up.has(k));
  if (notEdge.length) {
    const ps = notEdge.map(pname);
    add('rec', 'Spanning tree', 'edge', `${ps.length} host port(s) are not edge ports`, 'Every link up/down on a host port without edge / portfast causes a topology change and a MAC flush on the whole network. Edge ports with BPDU guard go straight to forwarding and shut down if a switch is plugged in.',
      { ports: ps, lines: sugPortCfg(v, ps, { x: 'edge', proto, cisco: [nxos ? 'spanning-tree port type edge' : 'spanning-tree portfast', 'spanning-tree bpduguard enable'], arubacx: ['spanning-tree port-type admin-edge', 'spanning-tree bpdu-guard'], comware: ['stp edged-port', 'stp port bpdu-protection enable'], aruba: l => [`spanning-tree ${l} admin-edge-port`, `spanning-tree ${l} bpdu-protection`], fortinet: ['set edge-port enabled', 'set stp-bpdu-guard enabled'] }),
        fg: fortiRows(ps, [], ['set edge-port enable', 'set stp-bpdu-guard enabled']) });
  }
  const edgeNoGuard = ciscoGuardDef ? [] : acc.filter(p => (p.edge || ciscoEdgeDef) && !p.bpduGuard && !notEdge.includes(p.key)).map(p => p.port);
  if (edgeNoGuard.length) add('rec', 'Spanning tree', 'bpduguard', `${edgeNoGuard.length} edge port(s) without BPDU guard`, 'An edge port that receives a BPDU silently turns into a normal STP port. BPDU guard shuts the port instead, so a switch plugged in by mistake cannot start a loop.',
    { ports: edgeNoGuard, lines: v === 'cisco' ? [nxos ? 'spanning-tree port type edge bpduguard default' : 'spanning-tree portfast edge bpduguard default'] : sugPortCfg(v, edgeNoGuard, { x: 'guard', proto, arubacx: ['spanning-tree bpdu-guard'], comware: ['stp port bpdu-protection enable'], aruba: l => [`spanning-tree ${l} bpdu-protection`], fortinet: ['set stp-bpdu-guard enabled'] }),
      fg: fortiRows(edgeNoGuard, [], ['set stp-bpdu-guard enabled']) });
  // BPDU guard recovery: an err-disabled port comes back by itself after 5 minutes
  if (hasCfg && (acc.length || edgeNoGuard.length)) {
    if (v === 'cisco' && !has(/^errdisable recovery cause bpduguard/m)) add('nice', 'Spanning tree', 'errdis', 'Let BPDU-guarded ports recover by themselves', 'Without err-disable recovery a port shut by BPDU guard stays down until someone types shut / no shut.', { lines: ['errdisable recovery cause bpduguard', 'errdisable recovery interval 300'] });
    if (v === 'aruba' && d.bpduTimer && !d.bpduTimer.set) add('nice', 'Spanning tree', 'errdis', 'Let BPDU-protected ports recover by themselves', 'ProVision keeps a port disabled by BPDU protection until it is re-enabled by hand. A timeout re-enables it after 5 minutes.', { lines: ['spanning-tree bpdu-protection-timeout 300'] });
    if (v === 'arubacx' && !has(/spanning-tree bpdu-guard timeout/)) add('nice', 'Spanning tree', 'errdis', 'Let BPDU-guarded ports recover by themselves', 'AOS-CX keeps a port blocked by BPDU guard until it is re-enabled by hand. A timeout re-enables it after 5 minutes.', { lines: ['spanning-tree bpdu-guard timeout 300'] });
  }
  // root guard on the downlinks of the root / backup root
  const dep = ctx.depth[sw.id];
  if (dep != null && dep <= 1 && d.stp?.instances) {
    const down = [];
    for (const x of neighborsOf(sw.id, sw.siteId)) {
      const o = swById(x.other.sw); if (!o || (o.kind && o.kind !== 'switch')) continue;
      if ((ctx.depth[o.id] ?? 99) <= dep) continue;   // a link to the other core or upward
      const k = normPort(x.me.port); const p = d.ports?.[k];
      if (p && !p.rootGuard) down.push(pname(k));
    }
    if (down.length) add('rec', 'Spanning tree', 'rootguard', `Root guard on ${down.length} downlink(s) to access switches`, `${sw.hostname} is ${dep === 0 ? 'the root bridge' : 'next to the root'}. Root guard on its downlinks stops a switch further out from taking over the root role (wrong priority, a lab switch, a misconfigured new switch).`,
      { ports: down, lines: sugPortCfg(v, down, { x: 'root', proto, cisco: ['spanning-tree guard root'], arubacx: ['spanning-tree root-guard'], comware: ['stp root-protection'], aruba: l => [`spanning-tree ${l} root-guard`], fortinet: ['set stp-root-guard enabled'] }), fg: fortiRows(down, [], ['set stp-root-guard enabled']) });
  }

  // ---- DHCP snooping with the uplinks trusted
  if (hasCfg && acc.length) {
    const on = { cisco: /^ip dhcp snooping\s*$/m, aruba: /^dhcp-snooping\s*$/m, arubacx: /^dhcpv4-snooping\s*$/m, comware: /^\s*dhcp snooping enable/m, fortinet: /set dhcp-snooping enable/ }[v];
    const upPorts = [...up].map(pname).filter(p => d.ports?.[normPort(p)] && !(d.ports[normPort(p)].lag));
    const vlans = [...new Set(acc.map(p => p.access || p.untagged?.[0]).filter(x => x && /^\d+$/.test(x)))].sort((a, b) => a - b);
    if (on && !has(on) && vlans.length) {
      const L = { cisco: ['ip dhcp snooping', `ip dhcp snooping vlan ${vlans.join(',')}`, 'no ip dhcp snooping information option', ...sugPortCfg('cisco', upPorts, { cisco: ['ip dhcp snooping trust'] })],
        aruba: ['dhcp-snooping', `dhcp-snooping vlan ${vlans.join(' ')}`, ...(upPorts.length ? [`dhcp-snooping trust ${upPorts.join(',')}`] : [])],
        arubacx: ['dhcpv4-snooping', ...vlans.flatMap(x => [`vlan ${x}`, '    dhcpv4-snooping', '    exit']), ...sugPortCfg('arubacx', upPorts, { arubacx: ['dhcpv4-snooping trust'] })],
        fortinet: ['config switch vlan', ...vlans.flatMap(x => [`    edit ${x}`, '        set dhcp-snooping enable', '    next']), 'end', ...sugPortCfg('fortinet', upPorts, { fortinet: ['set dhcp-snooping trusted'] })],
        comware: ['dhcp snooping enable', ...sugPortCfg('comware', upPorts, { comware: ['dhcp snooping trust'] })] }[v];
      add('rec', 'DHCP snooping', 'dhcpsnoop', `Enable DHCP snooping on VLAN ${vlans.join(', ')}, uplinks trusted`, `Stops rogue DHCP servers on access ports (a home router plugged in hands out wrong addresses). Only the uplinks${upPorts.length ? ` (${upPorts.join(', ')})` : ''} are trusted. Check that no DHCP server sits on an access port of this switch before you apply it.`,
        { lines: L, ports: upPorts, warn: upPorts.length ? '' : 'No uplink was found from LLDP / spanning tree - add the uplink ports as trusted before applying, or DHCP stops working on this switch.',
          fg: fortiRows(upPorts, [], ['set dhcp-snooping trusted']), fgNote: 'On the FortiGate: enable "switch-controller-dhcp-snooping" on the VLAN interfaces and trust the FortiLink / uplink ports.' });
    } else if (on && has(on) && upPorts.length && v !== 'aruba') {
      const trust = { cisco: /ip dhcp snooping trust/, arubacx: /dhcpv4-snooping trust/, comware: /dhcp snooping trust/, fortinet: /set dhcp-snooping trusted/ }[v];
      const blocks = sugIfBlocks(txt, v);
      const untrusted = upPorts.filter(p => !trust.test((blocks[normPort(p)] || []).join('\n')));
      if (untrusted.length) add('urgent', 'DHCP snooping', 'dhcptrust', `${untrusted.length} uplink(s) not trusted for DHCP snooping`, 'DHCP snooping is on, but these uplinks are untrusted: DHCP offers from the real server are dropped on them, so clients behind this switch may not get an address.',
        { ports: untrusted, lines: sugPortCfg(v, untrusted, { cisco: ['ip dhcp snooping trust'], arubacx: ['dhcpv4-snooping trust'], comware: ['dhcp snooping trust'], fortinet: ['set dhcp-snooping trusted'] }), fg: fortiRows(untrusted, [], ['set dhcp-snooping trusted']) });
    }
  }

  // ---- NTP and the clock
  const ntp = (d.time?.ntp?.servers?.length ? d.time.ntp.servers : ci.ntp || []);
  const dr = typeof driftInfo === 'function' ? driftInfo(sw) : null;
  const isSw = !sw.kind || sw.kind === 'switch';
  if (isSw && (d.time || hasCfg) && !ntp.length) add('urgent', 'Time / NTP', 'ntp', 'No NTP server configured', `Without NTP the clock drifts: logs cannot be lined up between devices, and certificates and 802.1X / RADIUS can fail.${ctx.ntp.length ? ` The other switches use ${ctx.ntp.join(' and ')}.` : ''}`,
    { lines: sugNtpLines(v, ctx.ntp, sugCwGen(sw)), fgNote: 'On a managed FortiSwitch the FortiGate is the NTP source (system ntp on the FortiGate).' });
  else if (ntp.length === 1 && ctx.ntp.filter(x => x !== ntp[0]).length) add('nice', 'Time / NTP', 'ntp2', 'Add a second NTP server', `Only ${ntp[0]} is configured. A second server keeps time when the first is down.`, { lines: sugNtpLines(v, ctx.ntp.filter(x => x !== ntp[0]).slice(0, 1), sugCwGen(sw)) });
  if (dr?.bad && !dr.hours) add('urgent', 'Time / NTP', 'clock', `Clock is ${fmtSec(dr.sec).trim()} ${dr.sec > 0 ? 'ahead' : 'behind'} - set it once`, 'NTP slews a large offset very slowly (or refuses it). Setting the clock once by hand to the current time makes NTP take over right away. Push changes sets it to the time of this PC when it runs (Cisco IOS / AOS-CX / Comware); on ProVision the time is taken when you add it, so add it just before you push.',
    { exec: () => sugClockSet(v), clock: true });
  else if (dr?.warn) add('nice', 'Time / NTP', 'clock', `Clock is ${fmtSec(dr.sec).trim()} off`, 'Small drift. With NTP working it corrects itself; without NTP, set the clock once.', { exec: () => sugClockSet(v), clock: true });
  if (dr?.bad && dr.hours) add('urgent', 'Time / NTP', 'tz', 'Clock is whole hours off - time zone missing', 'The difference is whole hours, so the time zone or summer-time rule is probably missing or wrong.',
    { lines: { cisco: ['clock timezone CET 1 0', 'clock summer-time CEST recurring last Sun Mar 2:00 last Sun Oct 3:00'], aruba: ['time timezone 60', 'time daylight-time-rule western-europe'], arubacx: ['clock timezone europe/copenhagen'], comware: sugCwGen(sw) === 5 ? ['clock timezone CET add 01:00:00'] : ['clock timezone CET add 01:00:00', 'clock summer-time CEST 02:00:00 March last Sunday 03:00:00 October last Sunday 01:00:00'], fortinet: ['config system global', '    set timezone <timezone-id>', 'end'] }[v] || X?.tz || [] });
  else if (hasCfg && v === 'cisco' && !ci.timezone && !has(/^clock timezone/m)) add('nice', 'Time / NTP', 'tz', 'Set the time zone', 'Logs are in UTC without a time zone, which makes them harder to compare with other systems.', { lines: ['clock timezone CET 1 0', 'clock summer-time CEST recurring last Sun Mar 2:00 last Sun Oct 3:00'] });

  // ---- RADIUS / 802.1X
  if (hasCfg) {
    const radius = (ci.aaa || []).filter(a => /^RADIUS/.test(a));
    const dot1x = Object.values(d.ports || {}).filter(p => p.dot1x || p.macAuth);
    const rIp = ctx.radius.filter(x => !radius.some(r => r.endsWith(' ' + x)));
    const rLines = ips => v === 'comware' ? ['radius scheme NAC', ...(ips.length ? ips : ['<radius-ip>']).slice(0, 2).flatMap((ip, i) => [` ${i ? 'secondary' : 'primary'} authentication ${ip} 1812`, ` ${i ? 'secondary' : 'primary'} accounting ${ip} 1813`]), ' key authentication simple <radius-secret>', ' key accounting simple <radius-secret>', ' quit'] : (ips.length ? ips : ['<radius-ip>']).flatMap((ip, i) => ({ cisco: [`radius server NAC${i + 1}`, ` address ipv4 ${ip} auth-port 1812 acct-port 1813`, ' key <radius-secret>', 'exit'], aruba: [`radius-server host ${ip} key "<radius-secret>"`], arubacx: [`radius-server host ${ip} key plaintext <radius-secret>`], fortinet: ['config user radius', `    edit "NAC${i + 1}"`, `        set server "${ip}"`, '        set secret <radius-secret>', '    next', 'end'] }[v] || []));
    if (dot1x.length && !radius.length) add('urgent', '802.1X / RADIUS', 'radius', `${dot1x.length} port(s) use 802.1X / MAC auth, but no RADIUS server is configured`, 'Clients on these ports cannot be authenticated, so they get no access (or fall back to a guest / critical VLAN).', { lines: rLines(rIp) });
    else if (radius.length === 1 && (dot1x.length || /aaa authentication (login|enable)/.test(txt))) add('rec', '802.1X / RADIUS', 'radius2', 'Only one RADIUS server', `If ${radius[0].split(' ')[1]} is down, 802.1X and RADIUS logins fail. Add a second server.`, { lines: rLines(rIp.slice(0, 1)) });
    if (v === 'cisco' && dot1x.length && !has(/^dot1x system-auth-control/m)) add('urgent', '802.1X / RADIUS', 'authctl', '802.1X is configured on ports but switched off globally', '"dot1x system-auth-control" is missing, so the port settings have no effect.', { lines: ['dot1x system-auth-control'] });
    if (v === 'cisco' && radius.length && !has(/^aaa new-model/m)) add('urgent', '802.1X / RADIUS', 'aaanew', 'AAA is not enabled', 'RADIUS servers are configured, but "aaa new-model" is missing, so they are not used.', { lines: ['aaa new-model'] });
    if (!dot1x.length && acc.length >= 4) {
      const ps = acc.map(p => p.port);
      const L = { cisco: ['aaa new-model', ...rLines(ctx.radius), 'aaa authentication dot1x default group radius', 'aaa authorization network default group radius', 'aaa accounting dot1x default start-stop group radius', 'dot1x system-auth-control', ...sugPortCfg('cisco', ps, { cisco: ['authentication port-control auto', 'authentication order dot1x mab', 'mab', 'dot1x pae authenticator'] })],
        aruba: [...rLines(ctx.radius), 'aaa authentication port-access eap-radius', `aaa port-access authenticator ${ps.join(',')}`, 'aaa port-access authenticator active', `aaa port-access mac-based ${ps.join(',')}`],
        arubacx: [...rLines(ctx.radius), 'aaa authentication port-access dot1x authenticator', '    enable', '    exit', 'aaa authentication port-access mac-auth', '    enable', '    exit', ...sugPortCfg('arubacx', ps, { arubacx: ['aaa authentication port-access dot1x authenticator', '    enable', '    exit', 'aaa authentication port-access mac-auth', '    enable', '    exit'] })],
        fortinet: [...rLines(ctx.radius), 'config switch interface', ...ps.flatMap(p => [`    edit ${sugQ(p)}`, '        config port-security', '            set port-security-mode 802.1X-mac-based', '            set mac-auth-bypass enable', '        end', '    next']), 'end'],
        comware: [...rLines(ctx.radius), 'domain NAC', ' authentication lan-access radius-scheme NAC', ' authorization lan-access radius-scheme NAC', ' accounting lan-access radius-scheme NAC', ' quit', 'dot1x', 'mac-authentication', 'mac-authentication domain NAC', ...sugPortCfg('comware', ps, { comware: ['dot1x', 'dot1x mandatory-domain NAC', 'mac-authentication'] })] }[v] || [];
      add('nice', '802.1X / RADIUS', 'dot1x', `Port access control (802.1X + MAB) on ${ps.length} access port(s)`, 'Today anyone who plugs into an access port is on the network. 802.1X (with MAC authentication for printers, cameras and phones) checks the device against RADIUS first. Roll it out on a few ports first, with the RADIUS policies ready - a mistake locks users out.', { lines: L, ports: ps, heavy: true });
    }
  }

  // ---- VLAN names that differ between switches
  { const rows = [];
    for (const [vid, name] of Object.entries(d.vlanDefs || {})) {
      if (+vid === 1) continue; const want = ctx.vlanName[vid]; if (!want) continue;
      const mine = sugDefName(vid, name) ? '' : String(name).trim();
      if (mine !== want) rows.push({ vid, mine, want });
    }
    if (rows.length) {
      const differ = rows.filter(r => r.mine);
      const L = rows.flatMap(r => ({ cisco: [`vlan ${r.vid}`, ` name ${r.want.replace(/\s+/g, '_')}`], aruba: [`vlan ${r.vid} name ${sugQ(r.want)}`], arubacx: [`vlan ${r.vid}`, `    name ${r.want.replace(/\s+/g, '_')}`, '    exit'], comware: [`vlan ${r.vid}`, ` name ${r.want}`, ' quit'], fortinet: ['config switch vlan', `    edit ${r.vid}`, `        set description ${sugQ(r.want)}`, '    next', 'end'] }[v] || X?.vlan(r.vid, r.want, d.vlanDefs[r.vid]) || []));
      add(differ.length ? 'rec' : 'nice', 'VLANs', 'vlannames', `${rows.length} VLAN name(s) differ from the other switches`, 'The same VLAN should have the same name on every switch, so documentation, monitoring and troubleshooting match. The name used by most switches is suggested.' + (v === 'cisco' && d.vtpMode === 'client' ? ' This switch is a VTP client: rename the VLANs on the VTP server instead.' : ''),
        { list: rows.map(r => `VLAN ${String(r.vid).padEnd(5)} ${r.mine ? `"${r.mine}"` : '(no name)'}  →  "${r.want}"`).join('\n'), lines: v === 'cisco' && d.vtpMode === 'client' ? [] : L });
    }
  }

  // ---- interface descriptions from LLDP (short: neighbour name + its port)
  { const rows = [];
    for (const n of d.lldp || []) {
      if (!n.sysName || !n.local || SUG_VIRT.test(n.key)) continue;
      const short = n.sysName.split('.')[0].trim(); if (!short || /^([0-9a-f]{2}[:\-. ]?){6}$/i.test(short)) continue;
      const cur = (d.ports?.[n.key]?.desc || d.ifs?.[n.key]?.desc || '').trim();
      if (cur.toLowerCase().includes(short.toLowerCase())) continue;
      const rp = (n.portId || '').trim(); const portOk = rp && rp.length <= 14 && !/^([0-9a-f]{2}[:\-. ]?){6}$/i.test(rp) && !/\s/.test(rp);
      const want = (looksLikeSwitchNeighbor(sw, n) && portOk ? `${short} ${rp}` : short).slice(0, 40);
      rows.push({ port: pname(n.key), cur, want, cisco: [`description ${want}`], arubacx: [`description ${want}`], comware: [`description ${want}`], arubaG: [`interface ${pname(n.key)} name ${sugQ(want)}`], fortinet: [`set description ${sugQ(want)}`], fg: [`set description ${sugQ(want)}`] });
    }
    if (rows.length) add('nice', 'Descriptions', 'desc', `${rows.length} port description(s) to match the LLDP neighbours`, 'Short descriptions with the neighbour name and its port make the config and the topology self-explaining, and show when a cable has moved.',
      { list: rows.map(r => `${String(r.port).padEnd(12)} ${r.cur ? `"${r.cur}"` : '(empty)'}  →  "${r.want}"`).join('\n'), lines: sugPortRows(v, rows), fg: rows });
  }

  // ---- management and hardening
  if (hasCfg) {
    const comm = txt.match(/^\s*snmp-server community\s+"?(public|private)"?/mi) || (v === 'comware' && txt.match(/^\s*snmp-agent community\s+(?:read|write)\s+(?:simple\s+)?(public|private)\b/mi));
    if (comm) add('urgent', 'Security', 'snmp', `SNMP community "${comm[1]}" is configured`, 'The default communities are the first thing a scanner tries; with "private" anyone on the network can change the switch. Use SNMPv3, or at least a long, unique community with an ACL.',
      { lines: { cisco: [`no snmp-server community ${comm[1]}`], aruba: [`no snmp-server community "${comm[1]}"`], arubacx: [`no snmp-server community ${comm[1]}`], comware: [`undo snmp-agent community ${comm[1]}`] }[v] || [], warn: 'Add the new SNMP credentials in your monitoring system first, or monitoring stops.' });
    if (ci.telnet === true) add('rec', 'Security', 'telnet', 'Telnet is enabled', 'Telnet sends usernames and passwords unencrypted. Use SSH only.', { lines: { cisco: ['line vty 0 15', ' transport input ssh'], aruba: ['no telnet-server'], arubacx: ['no telnet server'], comware: ['undo telnet server enable'] }[v] || X?.telnet || [], warn: 'Check that SSH works to this switch before you remove telnet.' });
    if (v === 'cisco' && has(/^ip http server/m)) add('rec', 'Security', 'http', 'Unencrypted web management (ip http server) is on', 'The HTTP server sends logins in clear text. Turn it off (HTTPS can stay).', { lines: ['no ip http server'] });
    if (v === 'aruba' && !has(/^no web-management/m) && !has(/web-management ssl/m)) add('nice', 'Security', 'http', 'Web management over plain HTTP', 'Use HTTPS only, or switch web management off if nobody uses it.', { lines: ['no web-management plaintext'], warn: 'Needs a certificate for HTTPS first (crypto pki enroll-self-signed …), or the web UI is gone.' });
    if (v === 'cisco' && !has(/^ip ssh version 2/m)) add('nice', 'Security', 'sshv2', 'SSH version 1 may still be allowed', 'Older IOS allows SSHv1, which has known weaknesses. Allow version 2 only (newer IOS-XE does this by default).', { lines: ['ip ssh version 2'] });
    if (v === 'cisco' && !has(/^service password-encryption/m)) add('rec', 'Security', 'pwenc', 'Passwords are stored in clear text in the config', '"service password-encryption" hides type 7 passwords in the configuration (shown in backups and on screen).', { lines: ['service password-encryption'] });
    if (!(ci.syslog || []).length) add('rec', 'Management', 'syslog', 'No syslog server', `Logs stay on the switch and are lost at a reboot.${ctx.syslog.length ? ` Other switches log to ${ctx.syslog.join(', ')}.` : ''}`,
      { lines: sugSyslogLines(v, ctx.syslog.length ? ctx.syslog : ['<syslog-ip>']) });
    if (!ci.banner && ['cisco', 'aruba', 'comware'].includes(v)) add('nice', 'Management', 'banner', 'No login banner', 'A short "authorised access only" banner is a legal requirement in many places before you can act on unauthorised access.',
      { lines: { cisco: ['banner login #Authorised access only. Activity is logged.#'], aruba: ['banner motd "Authorised access only. Activity is logged."'], comware: ['header motd %Authorised access only. Activity is logged.%'], arubacx: [] }[v] || [] });
    if (!d.location && !sw.location) add('nice', 'Management', 'location', 'No location set', 'A location (building / room / rack) helps when the switch is found in monitoring or LLDP of a neighbour.',
      { lines: { cisco: ['snmp-server location <building / room / rack>'], aruba: ['snmp-server location "<building / room / rack>"'], arubacx: ['snmp-server system-location <building / room / rack>'], comware: ['snmp-agent sys-info location <building / room / rack>'], fortinet: ['config system snmp sysinfo', '    set location "<building / room / rack>"', 'end'] }[v] || X?.location || [] });
    if (v === 'cisco' && ['server', 'client'].includes(d.vtpMode)) add('rec', 'VLANs', 'vtp', `VTP ${d.vtpMode} mode`, 'A switch with a higher VTP revision can wipe the VLANs of the whole domain. Transparent mode keeps the VLANs local to each switch (NETCOLLECT pushes VLANs per switch).',
      { lines: ['vtp mode transparent'], warn: d.vtpMode === 'server' ? 'Change the clients first, or they lose the VLANs this server sends them.' : '' });
    if (ci.lldp === false) add('rec', 'Management', 'lldp', 'LLDP is disabled', 'Without LLDP neighbours cannot be seen - NETCOLLECT cannot draw the cables and descriptions cannot be checked.', { lines: { cisco: ['lldp run'], aruba: ['lldp run'], arubacx: ['lldp'], comware: [sugCwGen(sw) === 5 ? 'lldp enable' : 'lldp global enable'] }[v] || X?.lldp || [] });
  }
  if (typeof cfgState === 'function' && cfgState(sw) === 'diff') add('urgent', 'Management', 'unsaved', 'Running-config is not saved', 'The running-config differs from the startup-config. A reboot or power cut loses those changes. Review the difference on the device panel, then save (Push changes also saves after every push).', { exec: () => [saveCmd(sw)], save: true });
  // NX-OS: these checks look for, and answer with, IOS commands that Nexus switches do not have
  if (nxos) return out.filter(x => !/:(dhcpsnoop|dhcptrust|radius2?|authctl|aaanew|dot1x|http|sshv2|pwenc|errdis|telnet|banner|lldp)$/.test(x.id));
  return out;
}

/** "interface X" blocks of a running-config: normPort(name) -> lines */
function sugIfBlocks(txt, v) {
  const out = {}; let cur = null;
  if (v === 'fortinet') { let ctx = '', depth = 0;
    for (const raw of txt.split('\n')) { const t = raw.trim(); let m;
      if (/^config switch interface/.test(t)) { ctx = 'if'; depth = 0; continue; }
      if (ctx === 'if' && /^config /.test(t)) depth++;
      if (ctx === 'if' && t === 'end') { if (depth) depth--; else ctx = ''; continue; }
      if (ctx === 'if' && (m = t.match(/^edit\s+"?([^"]+)"?/))) { cur = (out[normPort(m[1])] = []); continue; }
      if (ctx === 'if' && cur) cur.push(t); }
    return out; }
  for (const raw of txt.split('\n')) { let m;
    if ((m = raw.match(/^interface\s+(\S+)/i))) { cur = (out[normPort(m[1])] = []); continue; }
    if (/^\S/.test(raw)) { cur = null; continue; }
    if (cur) cur.push(raw.trim()); }
  return out;
}

/* ---------- everything for the page: best practice + the existing analysis ---------- */
const SUG_SKIP_INS = /host-facing port\(s\) not configured as edge|edge port\(s\) without BPDU guard|no NTP server configured|clock is .* (ahead|behind)|unsaved configuration|port descriptions that do not match LLDP|collected with telnet/i;
/** CLI of an Insights finding as config-mode lines, or null when it only has show / diagnostic commands */
function sugCleanCli(text) {
  let L = String(text || '').split('\n').map(l => l.replace(/\s+!\s.*$/, '').replace(/\s+$/, ''));
  if (L.some(l => /^\s*(show|display|diagnose|get|ping|tracert|clear|reset)\b/i.test(l))) return null;
  L = L.filter(l => l.trim() && !/^\s*!/.test(l));
  if (/^(configure terminal|configure|conf t|system-view)$/i.test(L[0]?.trim())) { L.shift(); if (/^(end|exit|return)$/i.test(L[L.length - 1]?.trim())) L.pop(); }
  return L.length ? L : null;
}
function sugInsight(x, i) {
  const lvl = { crit: 'urgent', warn: 'rec', info: 'nice' }[x.sev]; if (!lvl) return null;
  const cat = /spanning|root|topology|blocking|MST|edge|BPDU|STP/i.test(x.title) ? 'Spanning tree' : /HSRP|VRRP|OSPF|BGP|gateway|Layer 3|IP /i.test(x.title) ? 'Layer 3' : /interface/i.test(x.title) ? 'Interfaces' : /NTP|clock/i.test(x.title) ? 'Time / NTP' : 'General';
  const sw = x.who?.length === 1 ? swById(x.who[0]) : null;
  return { id: `${sw ? sw.id : 'site'}:ins:${x.title.replace(/\d+/g, 'n')}`, lvl, cat, title: sw ? insTitle(x, sw) : x.title, why: x.detail, list: x.list, ins: x, insIdx: i, lines: x.fix ? sugCleanCli(x.fix) : null };
}
function sugAll(sid = site().id) {
  const ctx = sugSiteCtx(sid); const ins = analyze(sid); ALL_INS = ins;
  const per = new Map(); const siteWide = [];
  for (const s of siteSw(sid)) if (!s.kind || s.kind === 'switch') per.set(s.id, sugBestPractice(s, ctx));
  ins.forEach((x, i) => {
    if (SUG_SKIP_INS.test(x.title)) return;
    const it = sugInsight(x, i); if (!it) return;
    const sw = x.who?.length === 1 ? swById(x.who[0]) : null;
    if (sw && per.has(sw.id)) per.get(sw.id).push(it); else siteWide.push(it);
  });
  for (const l of per.values()) l.sort((a, b) => SUG_LVL[a.lvl].o - SUG_LVL[b.lvl].o);
  siteWide.sort((a, b) => SUG_LVL[a.lvl].o - SUG_LVL[b.lvl].o);
  return { per, siteWide, ctx };
}

/* ---------- install wizard hand-off ---------- */
/** why the switch's config may not be changed from NETCOLLECT ('' = it may) */
function sugLocked(sw) {
  if (!sw) return 'Site-wide suggestion';
  if (typeof devLocked === 'function') { const r = devLocked(sw); if (r) return r; }
  if (sugFortiManaged(sw)) return 'Managed by a FortiGate - make the change on the FortiGate';
  if (!sw.data) return 'Not collected yet';
  if (typeof APP !== 'undefined' && !APP) return 'The install wizard needs the NETCOLLECT Desktop app - copy the commands';
  if (typeof chgOk === 'function' && !chgOk(sw)) return sw.vendor === 'fortinet' ? (sw.data?.fortiManaged ? 'This FortiSwitch is managed by a FortiGate - make the change on the FortiGate' : 'Collect this FortiSwitch first') : XCLI[sw.vendor] ? `NETCOLLECT only reads ${VENDORS[sw.vendor]} switches - copy the commands and run them on the switch yourself` : 'The install wizard is not available for this device';
  return '';
}
/** the commands of a suggestion: lines (config mode, go to the wizard) and exec (run by hand, once) */
function sugCommands(sw, it) {
  // saving the running-config: the install wizard does it with its own save step, so no exec line is left to run by hand
  if (it.save && sw && sw.vendor !== 'fortinet') return { lines: it.lines || [], exec: [], save: true };
  const ex = it.exec ? it.exec() : [];
  // ProVision sets the clock from config mode, so it can go with the rest
  if (sw?.vendor === 'aruba' && ex.length && ex.every(l => /^time \d/.test(l))) return { lines: [...(it.lines || []), ...ex], exec: [] };
  // Cisco IOS / IOS-XE and AOS-CX: Push changes sets the clock itself, from this PC's time when it runs
  if (it.clock && (sw?.vendor === 'arubacx' || sw?.vendor === 'comware' || (sw?.vendor === 'cisco' && !(typeof pushOs === 'function' && pushOs(sw) === 'nxos')))) return { lines: it.lines || [], exec: [], setClock: true };
  return { lines: it.lines || [], exec: ex };
}
function sugCanQueue(sw, it) { if (sugLocked(sw)) return false; const c = sugCommands(sw, it); return c.lines.length > 0 || !!c.setClock || !!c.save; }
const sugKey = it => 'sug:' + it.id.replace(/^[^:]*:/, '');
const sugQueued = (sw, it) => typeof pendAll === 'function' && pendAll().some(x => x.swId === sw.id && (it.clock ? (x.type === 'clock' || x.key === sugKey(it)) : it.save ? x.type === 'save' : x.key === sugKey(it)));
const SUG_SEV = { urgent: 'crit', rec: 'warn', nice: 'info' };
/** put suggestions on the Push changes (install wizard) list; the same suggestion replaces its earlier entry */
function sugQueue(sw, it, lines, setClock, saveIt) {
  if (typeof addPendingChange !== 'function') { toast('The install wizard is not available in this version.', { kind: 'err' }); return null; }
  if (saveIt && !lines.length) return addPendingChange({ sw: sw.id, title: 'Save the running-config', source: 'Suggestions', saveCfg: true });
  return addPendingChange({ sw: sw.id, title: setClock && !lines.length ? 'Set the clock' : it.title, lines, source: 'Suggestions', sev: SUG_SEV[it.lvl] || 'warn', key: sugKey(it), setClock: !!setClock });
}
function sugAddDialog(sw, items, title) {
  const why = sugLocked(sw); if (why) { toast(`${esc(sw.hostname)}: ${esc(why)}.`, { kind: 'err' }); return; }
  const parts = items.map(it => ({ it, ...sugCommands(sw, it) })).filter(p => p.lines.length || p.setClock || p.save);
  if (!parts.length) return;
  const warns = parts.flatMap(p => [p.it.warn, p.it.heavy ? `${p.it.title}: changes how clients get access - try it on a few ports first.` : ''].filter(Boolean));
  const ex = parts.flatMap(p => p.exec);
  modal({ title: 'Add to install wizard', width: 800, body: `<div class="muted" style="font-size:12.5px;margin-bottom:8px"><b>${esc(sw.hostname)}</b> · ${esc(sw.ip || '')} · ${esc(VNAME[sw.vendor] || sw.vendor || '')} – ${esc(title)}</div>
    ${warns.length ? `<div class="ins warn" style="margin:0 0 10px">${warns.map(w => `<div class="dd" style="margin:0">⚠ ${esc(w)}</div>`).join('')}</div>` : ''}
    <p class="muted" style="font-size:12px;margin:0 0 6px">Configuration-mode commands. The install wizard enters config mode, saves, arms the rollback and checks the switch afterwards. Edit them here if you like; replace every &lt;placeholder&gt; first. Nothing is sent to the switch now.</p>
    ${parts.map((p, i) => `<div style="margin-top:8px"><b style="font-size:12.5px">${esc(p.it.title)}</b>${p.setClock ? `<div class="muted" style="font-size:12px">🕒 The clock is set once to this PC's time when the push runs (now ${new Date().toTimeString().slice(0, 8)}), in exec mode after the configuration.</div>` : ''}${p.save ? `<div class="muted" style="font-size:12px">💾 The install wizard saves the running-config (${esc(saveCmd(sw))}). Before it saves, it shows the lines that are not saved yet, and you can still stop there.</div>` : ''}${!p.lines.length ? '' : `<textarea data-sgl="${i}" rows="${Math.min(14, Math.max(3, p.lines.length + 1))}" spellcheck="false" style="width:100%;font-family:var(--mono,monospace);font-size:12px;white-space:pre">${esc(p.lines.join('\n'))}</textarea>`}</div>`).join('')}
    ${ex.length ? `<p class="muted" style="font-size:12px;margin:10px 0 4px">Run these once by hand in exec mode (they cannot be pushed from config mode):</p><pre class="cli">${esc(ex.join('\n'))}</pre>` : ''}`,
    buttons: [{ label: 'Cancel' }, { label: parts.length > 1 ? `Add ${parts.length} to install wizard` : 'Add to install wizard', cls: 'primary', onClick: bg => {
      const got = parts.map((p, i) => ({ p, lines: ($(`[data-sgl="${i}"]`, bg)?.value || '').split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim() && !/^\s*!/.test(l)) }));
      const ph = got.flatMap(g => g.lines).find(l => /<[^<>]+>/.test(l));
      if (ph) { toast(`Fill in the placeholder first: ${esc(ph.trim())}`, { kind: 'err' }); return false; }
      let n = 0;
      for (const g of got) if ((g.lines.length || g.p.setClock || g.p.save) && sugQueue(sw, g.p.it, g.lines, g.p.setClock, g.p.save)) { n++; (ui.sugAdded ||= {})[g.p.it.id] = true; }
      if (!n) return false;
      toast(`${n} change(s) for ${esc(sw.hostname)} added to the install wizard.`);
      if (ui.tab === 'insights' || ui.tab === 'switches') renderMain();
    } }] });
}

/* ---------- the page ---------- */
function renderSuggestions(pg) {
  const s = site(); ui.sugOpen ||= {}; ui.sugAdded ||= {}; ui.sugFix ||= {}; ui.sugFilter ||= 'all';
  const missing = siteSw(s.id).some(x => x.data?.cfgId && !SUG_CFG.has(x.data.cfgId));
  sugEnsureCfgs();   // draws again when running-configs were read
  const { per, siteWide } = sugAll(s.id);
  const f = ui.sugFilter; const keep = it => f === 'all' || it.lvl === f;
  const sws = siteSw(s.id).filter(x => !x.kind || x.kind === 'switch');
  const cnt = l => ({ urgent: l.filter(x => x.lvl === 'urgent').length, rec: l.filter(x => x.lvl === 'rec').length, nice: l.filter(x => x.lvl === 'nice').length });
  const tot = cnt([...[...per.values()].flat(), ...siteWide]);
  const badges = l => { const c = cnt(l); return ['urgent', 'rec', 'nice'].map(k => c[k] ? `<span class="badge ${SUG_LVL[k].sev}">${c[k]} ${SUG_LVL[k].n.toLowerCase()}</span>` : '').join('') || '<span class="badge ok">all good</span>'; };
  const cliView = (sw, it) => {
    const managed = sw && sugFortiManaged(sw);
    const c = sw ? sugCommands(sw, it) : { lines: it.lines || [], exec: [] };
    let txt = sw ? sugWrap(sw.vendor, c.lines) : (it.lines || []).join('\n');
    if (c.exec.length) txt += (txt ? '\n\n' : '') + '! exec mode, once:\n' + c.exec.join('\n');
    if (c.setClock) txt += (txt ? '\n\n' : '') + '! exec mode, once - the install wizard uses this PC\'s time when it runs:\n' + sugClockSet(sw.vendor).join('\n');
    if (c.save) txt += (txt ? '\n\n' : '') + '! the install wizard saves the running-config:\n' + saveCmd(sw);
    if (managed) {
      const rows = Array.isArray(it.fg) ? it.fg.filter(r => r.fg?.length) : [];
      txt = rows.length ? sugFortiGateCli(sw, rows) : '';
    }
    if (!txt && it.ins) txt = suggestedFix(it.ins).map(x => x.txt).join('\n\n');
    const note = managed ? `Managed by a FortiGate: make this change on the FortiGate${it.fgNote ? ' – ' + it.fgNote : ' (switch-controller managed-switch)'}. Changes made on the switch itself are overwritten.` : '';
    return `${note ? `<div class="muted" style="font-size:12px;margin-top:6px">🔒 ${esc(note)}</div>` : ''}${it.warn ? `<div class="dd" style="color:var(--amber)">⚠ ${esc(it.warn)}</div>` : ''}${txt ? `<pre class="cli">${esc(txt)}</pre>` : '<div class="muted" style="font-size:12px;margin-top:6px">No commands for this one – see the description.</div>'}`;
  };
  const item = (sw, it) => {
    const open = !!ui.sugFix[it.id]; const managed = sw && sugFortiManaged(sw); const can = sw && sugCanQueue(sw, it); const added = sw && (ui.sugAdded[it.id] || sugQueued(sw, it));
    const hasFix = (it.lines && it.lines.length) || it.exec || (it.ins && suggestedFix(it.ins).length) || (managed && it.fg);
    return `<div class="ins sug ${SUG_LVL[it.lvl].sev}"><div class="tt"><span class="badge ${SUG_LVL[it.lvl].sev}">${SUG_LVL[it.lvl].n.toUpperCase()}</span><span class="chip sgcat">${esc(it.cat)}</span>${esc(it.title)}</div>
      <div class="dd">${esc(it.why || '')}</div>
      ${it.list ? `<pre>${esc(it.list)}</pre>` : ''}
      <div class="row" style="gap:6px;margin-top:6px">${hasFix ? `<button class="btn sm" data-sgfix="${esc(it.id)}">${open ? '▾ Hide fix' : '🛠 Suggested fix'}</button>` : ''}
      ${open && sw ? `<button class="btn sm primary" data-sgadd="${esc(it.id)}" data-sw="${sw.id}" ${can ? '' : 'disabled'} title="${esc(sugLocked(sw) || (can ? 'Put these commands on the Push changes list' : 'Nothing here that can be pushed - run the commands by hand'))}">${added ? '✓ Added – add again' : '＋ Add to install wizard'}</button>` : ''}</div>
      ${open ? cliView(sw, it) : ''}</div>`;
  };
  const section = (sw, list) => ['urgent', 'rec', 'nice'].map(k => { const l = list.filter(x => x.lvl === k && keep(x)); return l.length ? `<div class="sglvl"><div class="sgh ${SUG_LVL[k].sev}">${SUG_LVL[k].n} <span class="muted">(${l.length})</span></div>${l.map(it => item(sw, it)).join('')}</div>` : ''; }).join('');
  const rank = l => l.some(x => x.lvl === 'urgent') ? 0 : l.some(x => x.lvl === 'rec') ? 1 : l.length ? 2 : 3;
  const nOf = (l, k) => l.filter(x => x.lvl === k).length;
  const rows = sws.map(sw => ({ sw, l: per.get(sw.id) || [] })).sort((a, b) => (a.sw.data ? 0 : 1) - (b.sw.data ? 0 : 1) || rank(a.l) - rank(b.l) || nOf(b.l, 'urgent') - nOf(a.l, 'urgent') || nOf(b.l, 'rec') - nOf(a.l, 'rec') || a.sw.hostname.localeCompare(b.sw.hostname));
  const swGroup = ({ sw, l }) => {
    const open = ui.sugOpen[sw.id] ?? false; const managed = sugFortiManaged(sw);
    const queueable = l.filter(it => it.lvl !== 'nice' && sugCanQueue(sw, it));
    const head = `<svg width="22" height="18" viewBox="0 0 28 28">${nodeIcon(sw.kind || 'switch', VCOLOR[sw.vendor || ''])}</svg><a href="#" data-goto="${sw.id}" title="Show in the drawing">${esc(sw.hostname)}</a><span class="muted" style="font-weight:400;font-size:12px">${esc(sw.ip || '')}${modelName(sw) ? ' · ' + esc(modelName(sw)) : ''} · ${esc(VENDORS[sw.vendor] || sw.vendor || '')}</span>${managed ? '<span class="badge" title="Configuration is owned by the FortiGate (FortiLink). Suggestions are shown, but cannot be pushed from NETCOLLECT.">🔒 managed by FortiGate</span>' : ''}`;
    const body = !sw.data ? '<p class="muted" style="margin:4px 0">Not collected yet – collect this switch to get suggestions.</p>'
      : `${managed ? '<p class="muted" style="font-size:12.5px;margin:2px 0 8px">🔒 This FortiSwitch is managed by a FortiGate. Its configuration is pushed from the FortiGate and anything changed on the switch is overwritten, so the fixes are shown as FortiGate CLI and cannot be added to the install wizard.</p>' : ''}
        ${section(sw, l) || '<p class="muted" style="margin:4px 0">Nothing in this category.</p>'}
        ${!sugLocked(sw) && queueable.length ? `<div class="row" style="margin-top:8px"><button class="btn sm" data-sgall="${sw.id}">＋ Add all urgent + recommended fixes to install wizard (${queueable.length})</button></div>` : ''}`;
    return `<details class="igrp" data-sg="${sw.id}" ${open ? 'open' : ''}><summary>${head}<span class="cnt">${sw.data ? badges(l) : '<span class="badge">not collected</span>'}</span></summary><div class="ibody">${body}</div></details>`;
  };
  pg.innerHTML = `<h2>Suggestions · ${esc(s.name)}</h2>
    <p class="lead">Best practice for every switch: spanning tree, BPDU / root guard, DHCP snooping, 802.1X / RADIUS, NTP, VLAN names, port descriptions and hardening – sorted from urgent to nice to have. Open a switch, click <b>Suggested fix</b> and <b>Add to install wizard</b> to put the commands on the Push changes list.${missing ? ' <span class="muted">Reading the running-configs…</span>' : ''}</p>
    <div class="row" style="margin-bottom:12px">${[['all', 'All', tot.urgent + tot.rec + tot.nice, ''], ['urgent', 'Urgent', tot.urgent, 'crit'], ['rec', 'Recommended', tot.rec, 'warn'], ['nice', 'Nice to have', tot.nice, 'info']].map(([k, l, n, c]) => `<button class="btn sm ${f === k ? 'on' : ''}" data-sgf="${k}">${l} <span class="badge ${c}">${n}</span></button>`).join('')}
    <button class="btn sm" style="margin-left:auto" id="sgExpand">Expand all</button><button class="btn sm" id="sgCollapse">Collapse all</button>
    <button class="btn sm" id="sgMd">Export report (.md)</button></div>
    ${siteWide.filter(keep).length ? `<details class="igrp" data-sg="_site" ${ui.sugOpen._site ? 'open' : ''}><summary><span>🌐</span> Site-wide<span class="cnt">${badges(siteWide)}</span></summary><div class="ibody">${section(null, siteWide)}</div></details>` : ''}
    ${rows.map(swGroup).join('')}
    ${!sws.length ? '<p class="muted">No switches in this site yet.</p>' : ''}`;
  const find = id => { for (const [sid, l] of per) { const it = l.find(x => x.id === id); if (it) return { sw: swById(sid), it }; } const it = siteWide.find(x => x.id === id); return it ? { sw: null, it } : null; };
  $$('[data-sgf]', pg).forEach(b => b.onclick = () => { ui.sugFilter = b.dataset.sgf; renderSuggestions(pg); });
  $$('details.igrp', pg).forEach(d => d.ontoggle = () => { ui.sugOpen[d.dataset.sg] = d.open; });
  $$('[data-sgfix]', pg).forEach(b => b.onclick = e => { e.preventDefault(); ui.sugFix[b.dataset.sgfix] = !ui.sugFix[b.dataset.sgfix]; renderSuggestions(pg); });
  $$('[data-sgadd]', pg).forEach(b => b.onclick = e => { e.preventDefault(); const r = find(b.dataset.sgadd); if (r?.sw) sugAddDialog(r.sw, [r.it], r.it.title); });
  $$('[data-sgall]', pg).forEach(b => b.onclick = e => { e.preventDefault(); const sw = swById(b.dataset.sgall); const l = (per.get(sw.id) || []).filter(it => it.lvl !== 'nice' && sugCanQueue(sw, it)); sugAddDialog(sw, l, `${l.length} best-practice fixes`); });
  $('#sgExpand').onclick = () => $$('details.igrp', pg).forEach(d => { d.open = true; ui.sugOpen[d.dataset.sg] = true; });
  $('#sgCollapse').onclick = () => $$('details.igrp', pg).forEach(d => { d.open = false; ui.sugOpen[d.dataset.sg] = false; });
  $('#sgMd').onclick = sugReport;
  bindGoto(pg);
}
/** counts for the tab badge */
function sugCounts(sid = site().id) {
  const { per, siteWide } = sugAll(sid); const l = [...[...per.values()].flat(), ...siteWide];
  return { urgent: l.filter(x => x.lvl === 'urgent').length, rec: l.filter(x => x.lvl === 'rec').length };
}
function suggestionsMarkdown(s = site()) {
  const { per, siteWide } = sugAll(s.id);
  let md = `# Suggestions – ${s.name}\n\nProject: ${P.name}  \nGenerated: ${new Date().toLocaleString()} by NETCOLLECT  \nDevices: ${siteSw(s.id).length} (${siteSw(s.id).filter(x => x.data).length} collected)\n\n`;
  const noCfg = siteSw(s.id).filter(x => x.data?.cfgId && !sugCfg(x)).map(x => x.hostname);
  if (noCfg.length) md += `> The running-config of ${noCfg.join(', ')} could not be read on this PC, so suggestions may be missing for ${noCfg.length === 1 ? 'it' : 'them'}. Collect again for a complete report.\n\n`;
  const one = (sw, it) => { const c = sw ? sugCommands(sw, it) : { lines: it.lines || [], exec: [] };
    let o = `### ${SUG_LVL[it.lvl].n} – ${it.title}\n\n_${it.cat}_ – ${it.why || ''}\n\n`; if (it.list) o += '```\n' + it.list + '\n```\n\n';
    const t = sw && sugFortiManaged(sw) ? (Array.isArray(it.fg) && it.fg.some(r => r.fg?.length) ? sugFortiGateCli(sw, it.fg.filter(r => r.fg?.length)) : '') : [sw ? sugWrap(sw.vendor, c.lines) : c.lines.join('\n'), c.exec.join('\n')].filter(Boolean).join('\n\n');
    if (t) o += 'Suggested configuration:\n\n```\n' + t + '\n```\n\n'; return o; };
  if (siteWide.length) { md += '## Site-wide\n\n'; for (const it of siteWide) md += one(null, it); }
  for (const sw of siteSw(s.id).filter(x => x.data && per.get(x.id)?.length).sort((a, b) => a.hostname.localeCompare(b.hostname))) {
    md += `## ${sw.hostname}${sw.ip ? ' (' + sw.ip + ')' : ''}${sugFortiManaged(sw) ? ' – managed by FortiGate' : ''}\n\n`; for (const it of per.get(sw.id)) md += one(sw, it);
  }
  return md;
}
