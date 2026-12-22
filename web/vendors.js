/* ===================== Readers for Juniper Junos, Extreme EXOS, Extreme Fabric Engine (VOSS) and Cisco Small Business =====================
   Parser.parse (parser.js) calls VendorX[vendor](secs, H, meta) for these. Each returns the same parts parser.js builds
   itself for the other vendors:
     { cfg, cfgInfo, vlanDefs, region, sys, stp, lldp, ifs, routes, ospfNbrs, bgpNbrs, ntp, stack, mclag, cfgDiff }
   These vendors are read-only in NETCOLLECT: nothing here plans or sends a change. */
const VendorX = (() => {
  const NOPORT = () => ({ desc: '', edge: false, bpduGuard: false, bpduFilter: false, bpduTimeout: null, rootGuard: false, loopGuard: false, loopProtect: false, shutdown: false, mode: '', access: '', allowed: '', native: '', lag: '', untagged: [], tagged: [], dot1x: false, macAuth: false });
  const newCfg = () => ({ hostname: '', ports: {}, mgmtIps: [], stp: {}, ntp: { servers: [], mode: '', enabled: null, timezone: '', dst: '' }, model: '', version: '', location: '', l3Ifs: [], ipRouting: false, defaultGw: '', staticRoutes: [], l3: { meta: {}, vrfs: [], ospf: null, bgp: null } });
  const newInfo = () => ({ contact: '', timezone: '', ntp: [], dns: [], domain: '', syslog: [], aaa: [], snmp: [], users: 0, ssh: null, telnet: null, web: null, banner: false, vlans: 0, lldp: null, mgmtVlan: '' });
  const add = (a, v) => { if (v && !a.includes(v)) a.push(v); };
  const maskLen = m => m.split('.').reduce((a, o) => a + ((+o).toString(2).match(/1/g) || []).length, 0);
  const uq = s => String(s ?? '').trim().replace(/^"(.*)"$/, '$1');
  const metaOf = (c, n) => (c.l3.meta[String(n).toLowerCase().replace(/\s+/g, '')] ||= { helpers: [], vrf: '', fhrp: [], ospf: '', shutdown: false, pim: false });
  const vrrpOf = (c, n, g) => { const o = metaOf(c, n); let f = o.fhrp.find(x => x.group === g); if (!f) { f = { type: 'VRRP', group: g, vip: '', preempt: true }; o.fhrp.push(f); } return f; };
  const addVip = (f, ip) => { if (!f.vip) f.vip = ip; else if (f.vip !== ip) (f.extra ||= []).push(ip); };
  const newInst = id => ({ id, rootPrio: null, rootMac: '', bridgePrio: null, bridgeMac: '', rootPort: '', rootCost: null, isRoot: false, tcCount: null, tcLast: '', tcLastSec: null, tcFrom: '', regionalRootMac: '', ports: {} });
  const newStp = () => ({ protocol: '', enabled: null, instances: {} });
  const inst = (stp, id) => (stp.instances[id] ||= newInst(id));
  const stpPort = (I, H, name, x) => { const key = H.normPort(name); return (I.ports[key] = Object.assign(I.ports[key] || { port: name, key, role: null, state: null, cost: null, edge: null, bpduTx: null, bpduRx: null, tcnTx: null, tcnRx: null }, x)); };
  const stpDone = stp => {
    for (const I of Object.values(stp.instances)) {
      if (I.rootMac && I.rootMac === I.bridgeMac) I.isRoot = true;
      if (!I.rootPort) I.rootPort = Object.values(I.ports).find(p => p.role === 'Root')?.port || '';
      if (I.isRoot) I.rootPort = '';
    }
    return stp;
  };
  /** 8-byte bridge ID "80:00:00:04:96:1f:a8:44" -> priority and MAC */
  const bid8 = (s, H) => { const m = String(s).match(/\b([0-9a-f]{2}):([0-9a-f]{2}):((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\b/i); return m ? { prio: parseInt(m[1] + m[2], 16), mac: H.normMac(m[3]) } : null; };
  const lines = (secs, re) => secs.filter(s => re.test(s.cmd)).flatMap(s => s.lines);
  const text = (secs, re) => lines(secs, re).join('\n');
  const n = x => x == null ? null : +String(x).replace(/,/g, '');
  /** VLAN lists of the ports are collected as sets and written once at the end */
  const vlanList = set => [...set].sort((a, b) => a - b).join(',');
  function finishPort(p, tagged, untagged) {
    if (tagged.size || p.mode === 'trunk') {
      p.mode = 'trunk'; p.allowed = p.allowed === 'all' ? 'all' : vlanList(tagged); p.tagged = p.allowed ? [p.allowed] : [];
      p.native = untagged.size ? vlanList(untagged) : p.native || ''; p.untagged = p.native ? [p.native] : [];
    } else if (untagged.size) { p.mode = 'access'; p.access = vlanList(untagged); p.untagged = [p.access]; }
  }

  // ================================================================== Juniper Junos (EX, QFX)
  /** the configuration as "set" statements without the word set: from "show configuration" { } blocks, or from "display set" lines */
  function junosStatements(ls) {
    const out = [], stack = []; let off = 0, note = false;
    for (const raw of ls) {
      let t = raw.trim();
      if (note) { if (t.includes('*/')) note = false; continue; }
      if (t.startsWith('/*')) { note = !t.includes('*/'); continue; }
      t = t.replace(/;\s*##.*$/, ';');
      if (!t || /^#/.test(t) || /^\{[\w:\- ]+\}$/.test(t)) continue;
      if (/^(set|deactivate) /.test(t) && !stack.length) { if (t.startsWith('set ')) out.push(t.slice(4)); continue; }
      const inactive = /^inactive:\s*/.test(t); t = t.replace(/^((inactive|protect|replace):\s*)+/, '');
      if (t.endsWith('{')) { stack.push(t.slice(0, -1).trim()); if (off || inactive) off++; continue; }
      if (t === '}') { stack.pop(); if (off) off--; continue; }
      if (!t.endsWith(';') || off || inactive) continue;
      t = t.slice(0, -1).trim(); const pre = stack.length ? stack.join(' ') + ' ' : '';
      const l = t.match(/^(.*?)\s*\[\s*(.*?)\s*\]$/);
      if (l) for (const v of l[2].match(/"[^"]*"|\S+/g) || []) out.push(pre + (l[1] ? l[1] + ' ' : '') + v); else out.push(pre + t);
    }
    return out;
  }
  const JIF = '((?:ge|xe|et|mge|fte|ae)-?\\d[\\d/:]*)(?:\\.\\d+)?';
  const JPHY = new RegExp('^' + JIF + '$');
  /** ge-0/0/[0-11] -> twelve names */
  const jExpand = p => { const m = p.match(/^(.*)\[([\d,\-]+)\](.*)$/); if (!m) return [p]; return m[2].split(',').flatMap(r => { const [a, b = a] = r.split('-').map(Number); return b - a > 512 ? [] : Array.from({ length: b - a + 1 }, (_, i) => m[1] + (a + i) + m[3]); }); };
  const K = v => /k$/i.test(v) ? parseInt(v, 10) * 1024 : +v;
  function juniper(secs, H) {
    const c = newCfg(), info = newInfo(), st = junosStatements(lines(secs, /^show configuration$/));
    const vid = {}, l3vlan = {}, vlanDefs = {}, ranges = {}, members = new Map(), sets = new Map();
    const each = (re, f) => { for (const s of st) { const m = s.match(re); if (m) f(m, s); } };
    const port = p => (c.ports[H.normPort(p)] ||= { name: p, ...NOPORT() });
    const v = (p) => { const k = H.normPort(p); if (!sets.has(k)) sets.set(k, { t: new Set(), u: new Set() }); return sets.get(k); };
    each(/^vlans (\S+) vlan-id (\d+)$/, m => { vid[m[1]] = +m[2]; vlanDefs[+m[2]] = m[1] === 'default' ? '' : m[1]; info.vlans++; });
    each(/^vlans (\S+) l3-interface (\S+)$/, m => { l3vlan[m[2]] = m[1]; });
    each(/^interfaces interface-range (\S+) member (\S+)$/, m => (ranges[m[1]] ||= []).push(...jExpand(uq(m[2])).filter(x => JPHY.test(x))));
    each(/^interfaces interface-range (\S+) member-range (\S+?)(\d+) to \S+?(\d+)$/, m => { for (let i = +m[3]; i <= +m[4] && i - m[3] < 512; i++) (ranges[m[1]] ||= []).push(m[2] + i); });
    each(/^interfaces (interface-range )?(\S+) (.+)$/, m => {
      const names = m[1] ? ranges[m[2]] || [] : JPHY.test(m[2]) ? [m[2]] : []; const t = m[3]; let x;
      for (const name of names) {
        const p = port(name);
        if ((x = t.match(/^(?:unit 0 )?description (.+)$/))) p.desc ||= uq(x[1]);
        else if (t === 'disable') p.shutdown = true;
        else if ((x = t.match(/802\.3ad (?:bundle )?(ae\d+)/))) p.lag = x[1];
        else if ((x = t.match(/^(?:unit 0 family ethernet-switching )?native-vlan-id (\S+)$/))) p.native = String(vid[x[1]] || x[1]);
        else if ((x = t.match(/family ethernet-switching (?:interface-mode|port-mode) (\S+)/))) p.mode = x[1].replace('tagged-access', 'trunk');
        else if ((x = t.match(/family ethernet-switching vlan members (\S+)/))) { const k = H.normPort(name); members.set(k, [...(members.get(k) || []), uq(x[1])]); }
        else if (/family ethernet-switching/.test(t)) p.mode ||= 'access';
      }
    });
    for (const [k, p] of Object.entries(c.ports)) {
      const s = v(p.name); let all = false;
      for (const m of members.get(k) || []) {
        if (m === 'all') { all = true; continue; }
        const r = m.match(/^(\d+)-(\d+)$/), to = p.mode === 'trunk' ? s.t : s.u;
        if (r) { for (let i = +r[1]; i <= +r[2] && i <= 4094; i++) to.add(i); } else if (vid[m] || /^\d+$/.test(m)) to.add(vid[m] || +m);
      }
      if (all) p.allowed = 'all';
      if (p.mode === 'trunk' && p.native) { s.t.delete(+p.native); s.u.add(+p.native); }
      if (p.mode === 'access' && !s.u.size && !p.lag) s.u.add(vid.default || 1);
      if (p.mode) finishPort(p, s.t, p.mode === 'trunk' && !p.native ? new Set() : s.u);
    }
    // routed interfaces: irb.10 / vlan.10 (older), lo0, me0 / vme / em0 / fxp0 (management), and ports with an address
    each(/^interfaces (\S+) unit (\d+) family inet (.+)$/, m => {
      const name = `${m[1]}.${m[2]}`; let x;
      if ((x = m[3].match(/^address (\d+\.\d+\.\d+\.\d+)\/(\d+)(?: (.*))?$/))) {
        if (!c.l3Ifs.some(i => i.name === name && i.ip === `${x[1]}/${x[2]}`)) {
          c.l3Ifs.push({ name, ip: `${x[1]}/${x[2]}`, vname: l3vlan[name] || '', routed: JPHY.test(m[1]), secondary: c.l3Ifs.some(i => i.name === name) });
          if (!/^lo/.test(m[1])) c.mgmtIps.push(x[1]);
        }
        const g = (x[3] || '').match(/^vrrp-group (\d+) (virtual-address|priority) (\S+)/);
        if (g) { const f = vrrpOf(c, name, g[1]); if (g[2] === 'priority') f.prio = +g[3]; else addVip(f, g[3]); }
      }
    });
    if (c.l3Ifs.filter(i => /^(irb|vlan)\./.test(i.name) && !i.secondary).length > 1) c.ipRouting = true;
    each(/^routing-options static route (\S+) (?:next-hop|qualified-next-hop) (\d+\.\d+\.\d+\.\d+)/, m => { if (/:/.test(m[1])) return; if (m[1] === '0.0.0.0/0') c.defaultGw ||= m[2]; c.staticRoutes.push({ prefix: m[1], via: m[2], proto: 'static', iface: '' }); });
    each(/^routing-instances (\S+) interface (\S+)$/, m => { add(c.l3.vrfs, m[1]); metaOf(c, m[2]).vrf = m[1]; });
    each(/^protocols ospf area (\S+)(?: interface (\S+))?/, m => { c.l3.ospf ||= { process: '', routerId: '', areas: [], networks: [], redistribute: [] }; add(c.l3.ospf.areas, m[1]); if (m[2]) metaOf(c, m[2]).ospf = m[1]; });
    let as = ''; each(/^routing-options autonomous-system (\d+)/, m => { as = m[1]; });
    each(/^protocols bgp group (\S+) (.+)$/, m => { c.l3.bgp ||= { asn: as, routerId: '', neighbors: [] }; const x = m[2].match(/^neighbor (\d+\.\d+\.\d+\.\d+)(?: peer-as (\d+))?/); if (x) { const e = c.l3.bgp.neighbors.find(b => b.ip === x[1]); if (!e) c.l3.bgp.neighbors.push({ ip: x[1], as: x[2] || '' }); else e.as ||= x[2] || ''; } });
    each(/^protocols bgp group (\S+) peer-as (\d+)$/, m => { for (const s of st) { const x = s.match(/^protocols bgp group (\S+) neighbor (\S+)/); if (x && x[1] === m[1]) for (const b of c.l3.bgp.neighbors) if (b.ip === x[2]) b.as ||= m[2]; } });
    each(/^routing-options router-id (\S+)/, m => { if (c.l3.ospf) c.l3.ospf.routerId = m[1]; if (c.l3.bgp) c.l3.bgp.routerId = m[1]; });
    // spanning tree: the protocol block tells the mode; "interface all" applies to every port
    const proto = st.map(s => s.match(/^protocols (rstp|mstp|vstp|stp)\b/)?.[1]).find(Boolean) || ''; c.stp.mode = proto;
    let onEdge = false;
    each(/^protocols (?:rstp|mstp|vstp|stp) (.+)$/, m => {
      const t = m[1]; let x;
      if (t === 'disable') c.stp.disabledCfg = true;
      else if (t === 'bpdu-block-on-edge') onEdge = true;
      else if ((x = t.match(/^bridge-priority (\S+)/))) c.stp.prioCfg = K(x[1]);
      else if ((x = t.match(/^configuration-name (.+)/))) c.stp.region = uq(x[1]);
      else if ((x = t.match(/^revision-level (\d+)/))) c.stp.revision = x[1];
      else if ((x = t.match(/^msti (\d+) vlan (\S+)/))) { const k = 'MST' + +x[1]; (c.stp.instances ||= {})[k] = [c.stp.instances[k], vid[x[2]] || x[2]].filter(Boolean).join(','); }
      else if ((x = t.match(/^(?:vlan(?:-group)? \S+ )?interface (\S+) (edge|no-root-port|bpdu-timeout-action block)$/))) {
        const ps = x[1] === 'all' ? Object.values(c.ports) : ranges[x[1]] ? ranges[x[1]].map(port) : JPHY.test(x[1]) ? [port(x[1].replace(/\.\d+$/, ''))] : [];
        for (const p of ps) { if (x[2] === 'edge') p.edge = true; else if (x[2] === 'no-root-port') p.rootGuard = true; else p.loopGuard = true; }
      }
    });
    if (proto && !c.stp.disabledCfg) c.stp.enabledCfg = true;
    each(/^(?:protocols layer2-control|ethernet-switching-options) (?:bpdu-block) (.+)$/, m => { let x; if ((x = m[1].match(/^interface (\S+)/))) { for (const p of x[1] === 'all' ? Object.values(c.ports) : JPHY.test(x[1]) ? [port(x[1].replace(/\.\d+$/, ''))] : []) p.bpduGuard = true; } else if ((x = m[1].match(/^disable-timeout (\d+)/))) c.stp.bpduTimeout = +x[1]; });
    if (onEdge) for (const p of Object.values(c.ports)) if (p.edge) p.bpduGuard = true;
    c.stp.bpduTimer = { sec: c.stp.bpduTimeout ?? 0, set: c.stp.bpduTimeout != null };
    each(/^protocols dot1x authenticator interface (\S+)(.*)$/, m => { if (!JPHY.test(m[1])) return; const p = port(m[1].replace(/\.\d+$/, '')); p.dot1x = true; if (/mac-radius/.test(m[2])) p.macAuth = true; });
    // system
    info.telnet = false; info.web = false;
    each(/^(?:groups \S+ )?system host-name (\S+)/, m => { c.hostname ||= uq(m[1]); });
    each(/^system (.+)$/, m => {
      const t = m[1]; let x;
      if ((x = t.match(/^time-zone (\S+)/))) info.timezone = c.ntp.timezone = uq(x[1]);
      else if ((x = t.match(/^ntp server (\S+)/))) { add(c.ntp.servers, x[1]); add(info.ntp, x[1]); c.ntp.enabled = true; c.ntp.mode = 'NTP'; }
      else if ((x = t.match(/^name-server (\S+)/))) add(info.dns, x[1]);
      else if ((x = t.match(/^domain-name (\S+)/))) info.domain = uq(x[1]);
      else if ((x = t.match(/^syslog host (\S+)/))) add(info.syslog, uq(x[1]));
      else if ((x = t.match(/^(radius|tacplus)-server (\S+)/))) add(info.aaa, (x[1] === 'radius' ? 'RADIUS ' : 'TACACS+ ') + x[2]);
      else if (/^services ssh/.test(t)) info.ssh = true;
      else if (/^services telnet/.test(t)) info.telnet = true;
      else if (/^services web-management http\b/.test(t)) info.web = true;
      else if (/^login (message|announcement)/.test(t)) info.banner = true;
    });
    info.users = new Set(st.map(s => s.match(/^system login user (\S+)/)?.[1]).filter(Boolean)).size;
    each(/^snmp (location|contact) (.+)$/, m => { if (m[1] === 'location') c.location = uq(m[2]); else info.contact = uq(m[2]); });
    if (st.some(s => /^snmp community/.test(s))) add(info.snmp, 'v2c'); if (st.some(s => /^snmp v3/.test(s))) add(info.snmp, 'v3');
    if (st.length && !st.some(s => /^protocols lldp/.test(s))) info.lldp = false;

    // ---- operational output
    const sys = {}; const ver = text(secs, /^show version$/), hw = text(secs, /^show chassis hardware$/), up = text(secs, /^show system uptime$/); let m;
    if ((m = ver.match(/^Hostname:\s*(\S+)/m))) sys.hostname = m[1];
    if ((m = ver.match(/^Model:\s*(\S+)/m))) sys.model = m[1].toUpperCase();
    if ((m = ver.match(/^Junos:\s*(\S+)/m)) || (m = ver.match(/^JUNOS .*?\[([^\]]+)\]/m))) sys.version = 'Junos ' + m[1];
    if ((m = hw.match(/^(?:Chassis|Virtual Chassis)\s+([A-Z]{2}\w+)\s+\S/m)) || (m = hw.match(/^FPC 0\s+REV \S+\s+\S+\s+(\S+)/m))) sys.serial = m[1];
    if ((m = up.match(/^System booted:.*\((.+?) ago\)/m))) { sys.uptime = m[1]; const h = m[1].match(/^(.*?)(\d+):(\d+)(?::(\d+))?$/); sys.uptimeSec = h ? (H.parseDur(h[1].trim()) || 0) + h[2] * 3600 + h[3] * 60 : H.parseDur(m[1]); }
    const vc = lines(secs, /^show virtual-chassis$/).map(l => l.match(/^\s*(\d+)\s+(?:\(FPC \d+\)\s+)?Prsnt\b/)).filter(Boolean).map(x => +x[1]);
    const stack = vc.length > 1 ? { members: vc, count: vc.length, tech: 'Virtual Chassis' } : null;

    const stp = newStp(); let I = null, local = false;
    const heading = t => { const h = t.match(/parameters for (?:(CIST)|MSTI (\d+)|VLAN (\d+)|instance (\d+))/i); return h ? inst(stp, h[1] ? 'MST0' : h[2] ? 'MST' + +h[2] : h[3] ? 'VLAN' + +h[3] : 'MST' + +h[4]) : null; };
    const jb = s => { const b = s.match(/(\d+)\.((?:[0-9a-f]{2}:){5}[0-9a-f]{2}|[0-9a-f]{12})/i); return b ? { prio: +b[1], mac: H.normMac(b[2]) } : null; };
    for (const raw of lines(secs, /^show spanning-tree bridge/)) {
      const t = raw.trim(), h = heading(t); if (h) { I = h; local = false; continue; }
      if (/^Local parameters/i.test(t)) { local = true; continue; }
      const x = t.match(/^([A-Za-z][\w .]*?)\s*:\s*(.*)$/); if (!x) continue; const k = x[1].toLowerCase(), val = x[2];
      if (k === 'enabled protocol') { stp.protocol = val.toLowerCase(); stp.enabled = !/none|disabled/i.test(val); continue; }
      I ||= inst(stp, 'MST0'); let b;
      if ((k === 'root id' || k === 'msti regional root') && (b = jb(val))) { I.rootPrio = b.prio; I.rootMac = b.mac; }
      else if (k === 'cist regional root' && (b = jb(val))) I.regionalRootMac = b.mac;
      else if (k === 'root cost') I.rootCost = +val;
      else if (k === 'root port') I.rootPort = val.replace(/\.\d+$/, '');
      else if (k === 'bridge id' && local && (b = jb(val))) { I.bridgePrio = b.prio; I.bridgeMac = b.mac; }
      else if (k === 'number of topology changes') I.tcCount = +val;
      else if (k === 'time since last topology change') { I.tcLast = val; I.tcLastSec = H.parseDur(val); }
      else if (k === 'topology change initiator') I.tcFrom = val.replace(/\.\d+$/, '');
    }
    const JR = { root: 'Root', desg: 'Designated', alt: 'Alternate', bkup: 'Backup', mstr: 'Master', dis: 'Disabled' }, JS = { fwd: 'Forwarding', blk: 'Blocking', lrn: 'Learning', lis: 'Listening', dis: 'Disabled' };
    I = null;
    for (const raw of lines(secs, /^show spanning-tree interface/)) {
      const t = raw.trim(), h = heading(t); if (h) { I = h; continue; }
      const x = t.match(/^(\S+)\s+\d+:\d+\s+\d+:\d+\s+(\d+\.\S+)\s+(\d+)\s+(\w+)\s+(\w+)/); if (!x) continue;
      const name = x[1].replace(/\.\d+$/, ''), role = JR[x[5].toLowerCase()] || x[5];
      stpPort(I || inst(stp, 'MST0'), H, name, { role, state: JS[x[4].toLowerCase()] || x[4], cost: +x[3], dsgBridge: jb(x[2])?.mac || '' });
    }
    stpDone(stp);

    const lldp = [];
    for (const raw of lines(secs, /^show lldp neighbors$/)) {
      const x = raw.trim().match(new RegExp('^' + JIF + '\\s+(?:(?:-|\\S+)\\s+)?((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\\s*(.*)$', 'i')); if (!x) continue;
      const r = x[3].trim().split(/\s{2,}/), one = r.length === 1 ? r[0].split(/\s+/) : r;
      lldp.push({ local: x[1], chassis: x[2], portId: one[0] || '', sysName: one.length > 1 ? one[one.length - 1] : '' });
    }
    for (const s of secs.filter(s => /^show lldp neighbors interface /.test(s.cmd))) {
      let cur = null, remote = false;
      const flush = () => { if (cur && (cur.chassis || cur.sysName)) lldp.push(cur); };
      const here = s.cmd.split(' ').pop();
      for (const raw of s.lines) {
        const t = raw.trim();
        if (/^LLDP Neighbor Information/i.test(t)) { flush(); cur = { local: here }; remote = false; continue; }
        if (/^Neighbou?r Information/i.test(t)) { cur ||= { local: here }; remote = true; continue; }
        const x = t.match(/^([A-Za-z][\w ]*?)\s*:\s*(.*)$/); if (!x || !remote || !cur) continue; const k = x[1].toLowerCase(), val = x[2].trim();
        if (k === 'chassis id') cur.chassis = val; else if (k === 'port id') cur.portId = val; else if (k === 'port description') cur.portDesc = val;
        else if (k === 'system name') cur.sysName = val; else if (k === 'enabled') cur.caps = val.replace(/\bWLAN Access Point\b/i, 'WLAN');
        else if (k === 'system description') cur.platform = val; else if (k === 'address' && /^\d+\.\d+\.\d+\.\d+$/.test(val)) cur.mgmt ||= val;
      }
      flush();
    }

    const ifs = {}; const get = p => (ifs[H.normPort(p)] ||= { port: p }); let o = null, dir = '';
    for (const raw of lines(secs, /^show interfaces (extensive|detail|media)$|^show interfaces$/)) {
      const t = raw.trim(); let x;
      if ((x = t.match(/^Physical interface:\s*([^\s,]+),\s*(.*?),?\s*Physical link is (\w+)/i))) { o = JPHY.test(x[1]) ? get(x[1]) : null; dir = ''; if (o) { o.link = /up/i.test(x[3]) ? 'up' : 'down'; o.enabled = !/administratively down|disabled/i.test(x[2]); } continue; }
      if (/^Logical interface/i.test(t)) o = null;
      if (!o) continue;
      if ((x = t.match(/^Description:\s*(.+)$/))) o.desc = x[1];
      if ((x = t.match(/\bSpeed:\s*(\d+)\s*(m|g)bps/i))) o.speed = String(+x[1] * (/g/i.test(x[2]) ? 1000 : 1));
      if ((x = t.match(/(?:Duplex|Link mode|Link-mode):\s*(full|half)-duplex/i))) o.duplex = x[1].toLowerCase();
      if ((x = t.match(/Media type:\s*(\w+)/i)) && /fib/i.test(x[1])) o.fiber = true;
      if ((x = t.match(/^(Input|Output)\s+(bytes|packets)\s*:\s*(\d+)/i))) { const f = (/^i/i.test(x[1]) ? 'rx' : 'tx') + (/^b/i.test(x[2]) ? 'Bytes' : 'Pkts'); if (o[f] == null) o[f] = +x[3]; }
      if ((x = t.match(/^(Input|Output) errors:/i))) dir = x[1].toLowerCase();
      if (dir && (x = t.match(/\bErrors: (\d+), Drops: (\d+)/))) { if (dir === 'input') { o.inErrors = +x[1]; o.rxDrops = +x[2]; } else { o.outErrors = +x[1]; o.txDrops = +x[2]; } dir = ''; }
      if ((x = t.match(/^CRC\/Align errors\s+(\d+)/i))) o.crc = +x[1];
    }
    o = null;
    for (const raw of lines(secs, /^show interfaces diagnostics optics$/)) {
      const t = raw.trim(); let x;
      if ((x = t.match(/^Physical interface:\s*(\S+)/i))) { o = JPHY.test(x[1]) ? get(x[1]) : null; if (o) o.fiber = true; continue; }
      if (!o) continue;
      if ((x = t.match(/^Laser output power\s*:.*?(-?\d+\.\d+|- ?Inf)\s*dBm/i)) && o.txPower == null) o.txPower = /inf/i.test(x[1]) ? -40 : +x[1];
      if ((x = t.match(/^(?:Receiver signal average optical power|Laser rx power|Laser receiver power)\s*:.*?(-?\d+\.\d+|- ?Inf)\s*dBm/i)) && o.rxPower == null) o.rxPower = /inf/i.test(x[1]) ? -40 : +x[1];
      if ((x = t.match(/^Module temperature\s*:\s*(-?\d+)/i))) o.temp = +x[1];
    }

    const routes = []; let vrf = 'default', pre = null;
    const JPROTO = { direct: 'connected', local: 'local', static: 'static', ospf: 'ospf', bgp: 'bgp', rip: 'rip', 'is-is': 'isis', 'access-internal': 'static' };
    for (const raw of lines(secs, /^show route$/)) {
      let t = raw.trim(), x;
      if ((x = t.match(/^(\S+): \d+ destinations/))) { vrf = x[1] === 'inet.0' ? 'default' : /\.inet\.0$/.test(x[1]) ? x[1].replace(/\.inet\.0$/, '') : null; pre = null; continue; }
      if (!vrf) continue;
      if ((x = t.match(/^(\d+\.\d+\.\d+\.\d+\/\d+)\s*(.*)$/))) { pre = { prefix: x[1], proto: '' }; t = x[2]; }
      if (!pre) continue;
      if ((x = t.match(/^([*+\-]*)\[([A-Za-z\-]+)\/\d+/))) { pre.proto = JPROTO[x[2].toLowerCase()] || x[2].toLowerCase(); pre.skip = !x[1].includes('*'); }
      if (pre.skip) continue;
      if ((x = t.match(/(?:^|\s)to (\d+\.\d+\.\d+\.\d+) via (\S+)/))) routes.push({ prefix: pre.prefix, via: x[1], iface: x[2].replace(/,$/, ''), proto: pre.proto, vrf });
      else if ((x = t.match(/(?:^|\s)via (\S+)/)) && /connected|local/.test(pre.proto)) routes.push({ prefix: pre.prefix, via: '', iface: x[1], proto: pre.proto, vrf });
    }
    const ospfNbrs = lines(secs, /^show ospf neighbor$/).map(l => l.trim().match(/^(\d+\.\d+\.\d+\.\d+)\s+(\S+)\s+(\S+)\s+(\d+\.\d+\.\d+\.\d+)\s+\d+\s+\d+/)).filter(Boolean).map(x => ({ id: x[4], addr: x[1], state: x[3].toUpperCase(), role: '', iface: x[2] }));
    const bgpNbrs = lines(secs, /^show bgp summary$/).map(l => l.trim().match(/^(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s+\d+\s+\d+\s+\d+\s+\d+\s+(.*)$/)).filter(Boolean).map(x => { const s = x[3].match(/\b(Establ|Idle|Active|Connect|OpenSent|OpenConfirm)\b/), a = x[3].match(/(\d+)\/\d+\/\d+/); return { ip: x[1], as: x[2], state: !s || s[1] === 'Establ' ? 'Established' : s[1], pfx: a ? +a[1] : null }; });
    const as2 = lines(secs, /^show ntp associations$/), sel = as2.map(l => l.match(/^\s*\*\s*(\S+)\s+\S+\s+(\d+)/)).find(Boolean);
    const ntp = as2.some(l => /^[ *+\-#x]?\S+\s+\S+\s+\d+\s/.test(l)) ? { synced: !!sel, ref: sel ? sel[1] : '', stratum: sel ? sel[2] : '' } : null;
    return { cfg: st.length ? c : null, cfgInfo: info, vlanDefs, sys, stp, lldp, ifs, routes, ospfNbrs, bgpNbrs, ntp, stack,
      mclag: st.some(s => /^protocols iccp|^interfaces ae\d+ .*mc-ae /.test(s)) ? { type: 'MC-LAG', role: '', peerIp: (st.map(s => s.match(/^protocols iccp peer (\S+)/)).find(Boolean) || [])[1] || '', isl: '', domain: '' } : null,
      cfgDiff: { checked: false, reason: 'Junos saves every change when it is committed' } };
  }

  // ================================================================== Extreme EXOS / Switch Engine
  const XP = '(\\d+(?::\\d+)?)';
  /** "1-10,12", "1:1-1:24", "1:1-24", "2:*" is left out */
  function exosPorts(spec) {
    const out = [];
    for (const part of String(spec).split(',')) {
      const m = part.trim().match(/^(?:(\d+):)?(\d+)(?:-(?:(\d+):)?(\d+))?$/); if (!m || (m[3] && m[3] !== m[1])) continue;
      for (let i = +m[2], e = +(m[4] || m[2]); i <= e && i - m[2] < 600; i++) out.push(m[1] ? `${m[1]}:${i}` : String(i));
    }
    return out;
  }
  function extreme(secs, H, meta) {
    const c = newCfg(), info = newInfo(), L = lines(secs, /^show configuration$/), vlanDefs = {}, tag = { default: 1 }, sets = new Map(), noDef = new Set(), ip = {};
    const port = p => (c.ports[H.normPort(p)] ||= { name: p, ...NOPORT() });
    const v = p => { const k = H.normPort(p); if (!sets.has(k)) sets.set(k, { t: new Set(), u: new Set() }); return sets.get(k); };
    const late = []; const T = '(?:vlan )?"?([\\w.\\-]+)"?', mst = { s0: 0 };
    for (const raw of L) {   // names -> VLAN IDs first: ports refer to VLANs by name
      const t = raw.trim(); let m;
      if ((m = t.match(new RegExp(`^create vlan "?([\\w.\\-]+)"?(?:.*\\btag (\\d+))?`)))) { if (m[2]) tag[m[1].toLowerCase()] = +m[2]; info.vlans++; if (m[2]) vlanDefs[+m[2]] = m[1]; }
      if ((m = t.match(new RegExp(`^configure ${T} tag (\\d+)`)))) { tag[m[1].toLowerCase()] = +m[2]; vlanDefs[+m[2]] = m[1]; }
      if ((m = t.match(/^configure stpd (\S+) mode mstp (?:msti (\d+)|(cist))/))) mst[m[1]] = m[3] ? 0 : +m[2];
    }
    const idOf = name => tag[name.toLowerCase()] || (/^\d+$/.test(name) ? +name : null);
    for (const raw of L) {
      const t = raw.trim(); let m;
      if ((m = t.match(/^configure snmp sysName "?([^"]+?)"?$/i))) c.hostname = m[1];
      else if ((m = t.match(/^configure snmp sysLocation "?([^"]+?)"?$/i))) c.location = m[1];
      else if ((m = t.match(/^configure snmp sysContact "?([^"]+?)"?$/i))) info.contact = m[1];
      else if ((m = t.match(/^configure ports (\S+) (?:display-string|description-string) "?([^"]*)"?$/))) { for (const p of exosPorts(m[1])) { const o = port(p); if (/description-string/.test(t) || !o.desc) o.desc = m[2]; } }
      else if ((m = t.match(/^disable ports? (\S+)$/))) { for (const p of exosPorts(m[1])) port(p).shutdown = true; }
      else if ((m = t.match(/^enable sharing (\S+) grouping (\S+)/))) { for (const p of exosPorts(m[2])) port(p).lag = m[1]; }
      else if ((m = t.match(new RegExp(`^configure ${T} (add|delete) ports (\\S+)(?: (tagged|untagged))?`)))) {
        const id = idOf(m[1]); if (!id) continue;
        if (m[2] === 'delete') { if (id === 1) { if (m[3] === 'all') noDef.add('*'); for (const p of exosPorts(m[3])) { noDef.add(p); v(p).u.delete(1); } } }
        else for (const p of exosPorts(m[3])) { port(p); (m[4] === 'tagged' ? v(p).t : v(p).u).add(id); }
      } else if ((m = t.match(new RegExp(`^configure ${T} ipaddress (\\d+\\.\\d+\\.\\d+\\.\\d+)(?:[ /](\\S+))?`)))) {
        const id = idOf(m[1]), name = m[1], len = m[3] ? (/\./.test(m[3]) ? maskLen(m[3]) : m[3]) : '';
        c.l3Ifs.push({ name, ip: m[2] + (len ? '/' + len : ''), vname: id ? 'VLAN ' + id : '', secondary: !!ip[name] }); ip[name] = m[2]; c.mgmtIps.push(m[2]);
      } else if ((m = t.match(/^configure iproute add (default|\d+\.\d+\.\d+\.\d+(?:\/\d+| \d+\.\d+\.\d+\.\d+)) (\d+\.\d+\.\d+\.\d+)/))) {
        const pre = m[1] === 'default' ? '0.0.0.0/0' : m[1].includes('/') ? m[1] : m[1].split(' ')[0] + '/' + maskLen(m[1].split(' ')[1]);
        if (pre === '0.0.0.0/0') c.defaultGw ||= m[2]; c.staticRoutes.push({ prefix: pre, via: m[2], proto: 'static', iface: '' });
      } else if (/^enable ipforwarding\b/.test(t)) c.ipRouting = true;
      else if ((m = t.match(/^configure stpd (\S+) mode (dot1d|dot1w|mstp)/))) { if (m[1] === 's0') c.stp.mode = { dot1d: 'stp', dot1w: 'rstp', mstp: 'mstp' }[m[2]]; }
      else if ((m = t.match(/^configure stpd (\S+) priority (\d+)/))) { if (m[1] === 's0') c.stp.prioCfg = +m[2]; }
      else if ((m = t.match(/^configure mstp region "?([^"]+?)"?$/))) c.stp.region = m[1];
      else if ((m = t.match(/^configure mstp revision (\d+)/))) c.stp.revision = m[1];
      else if (/^(enable|disable) stpd( s0)?( rapid-root-failover)?$/.test(t) && !/rapid/.test(t)) { if (/^enable/.test(t)) c.stp.enabledCfg = true; else c.stp.disabledCfg = true; }
      else if ((m = t.match(new RegExp(`^(?:configure stpd (\\S+) add|enable stpd (\\S+) auto-bind) vlan "?([\\w.\\-]+)"?`)))) { const i = mst[m[1] || m[2]], id = idOf(m[3]); if (i && id) { const k = 'MST' + i; const l = ((c.stp.instances ||= {})[k] || '').split(',').filter(Boolean); add(l, String(id)); c.stp.instances[k] = l.join(','); } }
      else if ((m = t.match(/^configure stpd \S+ ports (?:link-type )?(edge|edge-safeguard enable|bpdu-restrict enable|restricted-role enable) (\S+)(.*)$/))) late.push(m);
      else if ((m = t.match(/^enable netlogin ports (\S+) (.+)$/))) { for (const p of exosPorts(m[1])) { if (/dot1x/.test(m[2])) port(p).dot1x = true; if (/\bmac\b/.test(m[2])) port(p).macAuth = true; } }
      else if ((m = t.match(/^enable elrp-client/))) c.loopProt = true;
      else if ((m = t.match(/^configure vrrp vlan "?([\w.\-]+)"? vrid (\d+) (?:priority (\d+)|add (?:virtual-ip )?(\d+\.\d+\.\d+\.\d+))/))) { const f = vrrpOf(c, m[1], m[2]); if (m[3]) f.prio = +m[3]; else addVip(f, m[4]); }
      else if ((m = t.match(/^configure ospf (?:add vlan "?([\w.\-]+)"? area (\S+)|routerid (\S+))/))) { c.l3.ospf ||= { process: '', routerId: '', areas: [], networks: [], redistribute: [] }; if (m[3]) c.l3.ospf.routerId = m[3]; else { add(c.l3.ospf.areas, m[2]); metaOf(c, m[1]).ospf = m[2]; } }
      else if ((m = t.match(/^configure bgp AS-number (\d+)/i))) c.l3.bgp ||= { asn: m[1], routerId: '', neighbors: [] };
      else if ((m = t.match(/^create bgp neighbor (\d+\.\d+\.\d+\.\d+) remote-AS-number (\d+)/i))) (c.l3.bgp ||= { asn: '', routerId: '', neighbors: [] }).neighbors.push({ ip: m[1], as: m[2] });
      else if ((m = t.match(/^create (?:vr|virtual-router) "?([\w.\-]+)"?/))) add(c.l3.vrfs, m[1]);
      else if ((m = t.match(/^configure timezone (.+)$/))) info.timezone = c.ntp.timezone = m[1].split(/ (?:auto|no)dst/)[0];
      else if ((m = t.match(/^configure (?:sntp-client (?:primary|secondary)|ntp (?:server|peer) add) (\S+)/))) { add(c.ntp.servers, m[1]); add(info.ntp, m[1]); c.ntp.mode = /sntp/.test(t) ? 'SNTP' : 'NTP'; }
      else if (/^enable (sntp-client|ntp)$/.test(t)) c.ntp.enabled = true;
      else if ((m = t.match(/^configure syslog add (?:vlan \S+ )?(\d+\.\d+\.\d+\.\d+)/))) add(info.syslog, m[1]);
      else if ((m = t.match(/^configure (radius|tacacs)\b.*\bserver (\d+\.\d+\.\d+\.\d+)/))) add(info.aaa, (m[1] === 'radius' ? 'RADIUS ' : 'TACACS+ ') + m[2]);
      else if ((m = t.match(/^configure dns-client add (name-server|domain-suffix) (\S+)/))) { if (m[1] === 'name-server') add(info.dns, m[2]); else info.domain = m[2]; }
      else if (/^create account /.test(t)) info.users++;
      else if (/^(configure snmpv3 add community|configure snmp add community|enable snmp access snmp-v1v2c)/.test(t)) add(info.snmp, 'v2c');
      else if (/^configure snmpv3 add user/.test(t)) add(info.snmp, 'v3');
      else if ((m = t.match(/^(enable|disable) (telnet|ssh2|web http)$/))) info[{ telnet: 'telnet', ssh2: 'ssh', 'web http': 'web' }[m[2]]] = m[1] === 'enable';
      else if ((m = t.match(/^disable lldp ports all/))) info.lldp = false;
      else if (/^configure banner/.test(t)) info.banner = true;
      else if ((m = t.match(/^configure mlag peer "?\S+?"? ipaddress (\d+\.\d+\.\d+\.\d+)/))) c.mlag = m[1];
    }

    // ---- operational output
    const sw = text(secs, /^show switch$/), ver = text(secs, /^show version$/), sys = {}; let m;
    const val = k => (sw.match(new RegExp(`^\\s*${k}\\s*:[ \\t]*(\\S.*?)\\s*$`, 'im')) || [])[1] || '';
    sys.hostname = val('SysName'); c.location ||= val('SysLocation'); sys.model = val('System Type'); sys.baseMac = H.normMac(val('System MAC')); sys.uptime = val('System UpTime'); sys.uptimeSec = H.parseDur(sys.uptime);
    if ((m = ver.match(/^Image\s*:\s*(?:Extreme Networks )?(ExtremeXOS|Switch Engine)(?: \([^)]*\))? version (\S+)/im))) sys.version = (/switch/i.test(m[1]) ? 'Switch Engine ' : 'EXOS ') + m[2];
    else { const b = val('Image Booted').toLowerCase(), x = val((/second/.test(b) ? 'Secondary' : 'Primary') + ' ver'); if (x) sys.version = 'EXOS ' + x; }
    if ((m = ver.match(/^(?:Switch|Slot-1|Chassis)\s*:\s*\S+\s+(\S+)/im))) sys.serial = m[1];

    const ifs = {}; const get = p => (ifs[H.normPort(p)] ||= { port: p });
    const LINK = { A: 'up', R: 'down', NP: 'down', L: 'down', D: 'down', d: 'down', B: 'down', V: 'down' };
    const speed = s => /g$/i.test(s) ? String(parseFloat(s) * 1000) : s;
    for (const raw of lines(secs, /^show ports no-refresh$/)) {
      const x = raw.match(new RegExp(`^\\s*${XP}\\s+(?:.*?\\s)?([ED])\\s+(A|R|NP|L|D|d|B|V)(?:\\s+(\\d[\\d.]*G?)\\s+(FULL|HALF))?\\s*$`)); if (!x) continue;
      const o = get(x[1]); o.enabled = x[2] === 'E'; o.link = LINK[x[3]]; o.speed = x[4] ? speed(x[4]) : ''; o.duplex = (x[5] || '').toLowerCase();
    }
    for (const raw of lines(secs, /^show ports statistics no-refresh$/)) { const x = raw.match(new RegExp(`^\\s*${XP}\\s+[A-Z]{1,2}\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\b`)); if (x) Object.assign(get(x[1]), { txPkts: +x[2], txBytes: +x[3], rxPkts: +x[4], rxBytes: +x[5] }); }
    for (const [re, f] of [[/^show ports rxerrors no-refresh$/, a => ({ crc: a[0], inErrors: a.slice(0, 6).reduce((x, y) => x + y, 0), rxDrops: a[6] ?? null })], [/^show ports txerrors no-refresh$/, a => ({ lateColl: a[1], outErrors: a[3] })]])
      for (const raw of lines(secs, re)) { const x = raw.match(new RegExp(`^\\s*${XP}\\s+[A-Z]{1,2}((?:\\s+\\d+){5,8})\\s*$`)); if (x) Object.assign(get(x[1]), f(x[2].trim().split(/\s+/).map(Number))); }
    for (const raw of lines(secs, /^show ports transceiver information$/)) { const x = raw.match(new RegExp(`^\\s*${XP}\\s+(-?[\\d.]+)\\s+(-?[\\d.]+|-?Inf)\\s+(-?[\\d.]+|-?Inf)\\s`, 'i')); if (x) { const d = s => /inf/i.test(s) ? -40 : +s; Object.assign(get(x[1]), { fiber: true, temp: +x[2], txPower: d(x[3]), rxPower: d(x[4]) }); } }
    // every port is untagged in VLAN "Default" until the configuration removes it (that only shows for ports the switch lists)
    if (L.length) for (const o of Object.values(ifs)) { const s = v(o.port); if (!noDef.has('*') && !noDef.has(o.port) && !s.u.size) s.u.add(1); port(o.port); }
    for (const [k, p] of Object.entries(c.ports)) { const s = sets.get(k); if (s) finishPort(p, s.t, s.u); }
    for (const x of late) for (const p of x[2] === 'all' ? Object.values(c.ports) : exosPorts(x[2]).map(port)) { if (/^edge$/.test(x[1])) { p.edge = true; if (/edge-safeguard enable/.test(x[3])) p.bpduGuard = true; } else if (/safeguard|bpdu-restrict/.test(x[1])) p.bpduGuard = true; else p.rootGuard = true; }
    c.stp.bpduTimer = { sec: 300, set: false, dflt: true };

    const stp = newStp(), ST = { FORWARDING: 'Forwarding', BLOCKING: 'Blocking', LISTENING: 'Listening', LEARNING: 'Learning', DISABLED: 'Disabled' }, RL = { R: 'Root', D: 'Designated', A: 'Alternate', B: 'Backup', M: 'Master' }, dom = {};
    for (const s of secs.filter(s => /^show stpd \S+$/.test(s.cmd) && s.cmd !== 'show stpd ports')) {
      const t = s.lines.join('\n'), name = s.cmd.split(' ')[2], g = re => (t.match(re) || [])[1] || ''; if (!/^\s*Stpd\s*:/im.test(t)) continue;
      const mode = g(/Operational Mode\s*:\s*(\S+)/i).toUpperCase(), mi = g(/MSTI Instance\s*:\s*(\S+)/i), tagNo = g(/802\.1Q Tag\s*:\s*(\d+)/i), on = /ENABLED/i.test(g(/\bStp\s*:\s*(\w+)/i));
      const id = /^\d+$/.test(mi) ? 'MST' + +mi : /cist/i.test(mi) || name === 's0' || !tagNo ? 'MST0' : 'VLAN' + +tagNo;
      if (name === 's0' || stp.enabled == null) stp.enabled = on || stp.enabled === true; if (on) stp.enabled = true;
      stp.protocol ||= { MSTP: 'mstp', '802.1W': 'rstp', '802.1D': 'stp' }[mode] || '';
      if (!on || (id === 'MST0' && stp.instances.MST0 && name !== 's0')) continue;
      const I = inst(stp, id), b = bid8(g(/BridgeID\s*:\s*(\S+)/i), H), r = bid8((id === 'MST0' && g(/CIST Root\s*:?\s+(\S+)/i)) || g(/Designated root\s*:\s*(\S+)/i), H); dom[name] = I;
      if (b) { I.bridgePrio = b.prio; I.bridgeMac = b.mac; } if (r) { I.rootPrio = r.prio; I.rootMac = r.mac; }
      const rp = g(/Root Port\s*:\s*(\S+)/i), rc = g(/(?:^|\s)RootPathCost\s*:\s*(\d+)/i), tc = g(/Number of Topology Changes\s*:\s*(\d+)/i), tl = g(/Time Since Last Topology Change\s*:\s*(\S+)/i);
      if (/^\d/.test(rp)) I.rootPort = rp; if (rc) I.rootCost = +rc; if (tc) I.tcCount = +tc; if (tl) { I.tcLast = tl; I.tcLastSec = H.parseDur(tl); }
      const vl = g(/Participating Vlans\s*:\s*(.*)$/im); if (id !== 'MST0' && /^MST/.test(id) && vl) { const ids = vl.split(/[,\s]+/).map(idOf0 => idOf0 && idOf(idOf0)).filter(Boolean); if (ids.length) (c.stp.instances ||= {})[id] ||= ids.join(','); }
    }
    for (const s of secs.filter(s => /^show stpd \S+ ports$/.test(s.cmd))) {
      const I = dom[s.cmd.split(' ')[2]]; if (!I) continue;
      for (const raw of s.lines) {
        const x = raw.match(new RegExp(`^\\s*${XP}\\s+\\S+\\s+(FORWARDING|BLOCKING|LISTENING|LEARNING|DISABLED)\\s+(\\d+)\\s+([A-Za-z\\-]{4,12})\\s+(\\d+)\\s+\\S+\\s*(\\S*)`, 'i')); if (!x) continue;
        const f = x[4], state = ST[x[2].toUpperCase()]; stpPort(I, H, x[1], { state, role: RL[f[1]] || (state === 'Disabled' ? 'Disabled' : state === 'Blocking' ? 'Alternate' : 'Designated'), cost: +x[3], prio: x[5], edge: f[3] === 'e', dsgBridge: bid8(x[6], H)?.mac || '' });
      }
    }
    stpDone(stp);

    const lldp = []; let cur = null, loc = '';
    const flush = () => { if (cur && (cur.chassis || cur.sysName)) lldp.push(cur); cur = null; };
    for (const raw of lines(secs, /^show lldp neighbors detailed$/)) {
      const t = raw.trim().replace(/^-\s+/, ''); let x;
      if ((x = t.match(/^LLDP Port (\S+) detected/i))) { flush(); loc = x[1]; continue; }
      if (/^Neighbor\s*:/i.test(t)) { flush(); cur = { local: loc }; continue; }
      if (!cur || !(x = t.match(/^([A-Za-z][\w ]*?)\s*:\s*(.*)$/))) continue; const k = x[1].toLowerCase(), z = uq(x[2]);
      if (k === 'chassis id') cur.chassis = z; else if (k === 'port id') cur.portId = z; else if (k === 'port description') cur.portDesc = z; else if (k === 'system name') cur.sysName = z;
      else if (k === 'system description') cur.platform = z.replace(/\\$/, '').replace(/^"/, ''); else if (k === 'enabled capabilities') cur.caps = z; else if (k === 'management address' && /^\d+\.\d+\.\d+\.\d+$/.test(z)) cur.mgmt ||= z;
    }
    flush();
    for (const raw of lines(secs, /^show edp ports all$/)) { const x = raw.match(new RegExp(`^\\s*${XP}\\s+(\\S+)\\s+((?:[0-9a-f]{2}:){7}[0-9a-f]{2})\\s+(\\S+)\\s+\\d+`, 'i')); if (x) lldp.push({ local: x[1], sysName: x[2], chassis: x[3].slice(6), portId: x[4], caps: 'Bridge' }); }

    const routes = [], OR = { d: 'connected', s: 'static', o: 'ospf', b: 'bgp', r: 'rip', i: 'isis' };
    for (const raw of lines(secs, /^show iproute$/)) {
      const x = raw.match(/^\s*#\s*([a-z][a-z0-9]{0,2})\s+(Default Route|\d+\.\d+\.\d+\.\d+\/\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+\d+\s+\S+\s+(\S+)/); if (!x) continue;
      const proto = OR[x[1][0]] || x[1]; routes.push({ prefix: /^Def/.test(x[2]) ? '0.0.0.0/0' : x[2], via: proto === 'connected' ? '' : x[3], iface: x[4], proto });
    }
    const members = [...new Set(lines(secs, /^show stacking$/).map(l => l.match(/^\s*\*?(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\s+(\d+)\s+Active/i)).filter(Boolean).map(x => +x[1]))].sort((a, b) => a - b);
    const sn = text(secs, /^show sntp-client$/), ntp = /SNTP time is/i.test(sn) ? { synced: /SNTP time is valid/i.test(sn), ref: '', stratum: '' } : null;
    const unsaved = meta.unsaved === 'yes' ? true : meta.unsaved === 'no' ? false : null;
    return { cfg: L.length ? c : null, cfgInfo: info, vlanDefs, sys, stp, lldp, ifs, routes, ntp,
      ospfNbrs: null, bgpNbrs: null, stack: members.length > 1 ? { members, count: members.length, tech: 'SummitStack' } : null, mclag: c.mlag ? { type: 'MLAG', role: '', peerIp: c.mlag, isl: '', domain: '' } : null,
      cfgDiff: unsaved == null ? { checked: false, reason: 'the "*" in the prompt that marks unsaved changes is not in this file' } : { checked: true, same: !unsaved, onlyRun: [], onlyStart: [], nRun: 0, nStart: 0, flag: true } };
  }

  // ================================================================== Extreme Fabric Engine / VOSS (VSP)
  const VP = '(\\d+\\/\\d+(?:\\/\\d+)?)';
  /** "1/1-1/4,1/6,2/1-2/3" */
  function vossPorts(spec) {
    const out = [];
    for (const part of String(spec).split(',')) {
      const m = part.trim().match(/^(\d+)\/(\d+)(?:\/(\d+))?(?:-(\d+)\/(\d+)(?:\/(\d+))?)?$/); if (!m) continue;
      if (m[3] || m[6] || (m[4] && m[4] !== m[1])) { out.push(part.split('-')[0].trim()); if (m[4]) out.push(part.split('-')[1].trim()); continue; }
      for (let i = +m[2], e = +(m[5] || m[2]); i <= e && i - m[2] < 200; i++) out.push(`${m[1]}/${i}`);
    }
    return out;
  }
  function voss(secs, H) {
    const c = newCfg(), info = newInfo(), L = lines(secs, /^show running-config$/), vlanDefs = {}, vm = [], sets = new Map(), tagged = new Set(), mltPorts = {}, mltTag = new Set(), defv = {};
    const port = p => (c.ports[H.normPort(p)] ||= { name: p, ...NOPORT() });
    let cur = [], l3 = ''; info.telnet = null;
    for (const raw of L) {
      const t = raw.trim(); let m;
      if (!t) continue;
      if ((m = t.match(/^interface gigabitethernet\s*(\S+)$/i))) { cur = vossPorts(m[1]).map(port); l3 = ''; continue; }
      if ((m = t.match(/^interface (vlan|loopback|mlt)\s*(\d+)$/i))) { cur = []; l3 = /mlt/i.test(m[1]) ? '' : (/^v/i.test(m[1]) ? 'Vlan' : 'Loopback') + m[2]; continue; }
      if (/^(mgmt|interface) mgmt|^mgmt (\d+|oob|vlan|clip)/i.test(t)) { cur = []; l3 = 'mgmt'; }
      if (t === 'exit') { cur = []; l3 = ''; continue; }
      if (cur.length) {
        for (const p of cur) {
          if ((m = t.match(/^name\s+"?(.*?)"?$/i))) p.desc = m[1];
          else if (/^shutdown$/i.test(t)) p.shutdown = true; else if (/^no shutdown$/i.test(t)) p.shutdown = false;
          else if (/^encapsulation dot1q/i.test(t)) tagged.add(H.normPort(p.name));
          else if ((m = t.match(/^default-vlan-id (\d+)/i))) defv[H.normPort(p.name)] = +m[1];
          else if (/^spanning-tree (mstp|rstp) edge-port true/i.test(t)) p.edge = true;
          else if (/^spanning-tree bpduguard enable/i.test(t)) p.bpduGuard = true;
          else if ((m = t.match(/^spanning-tree bpduguard timeout (\d+)/i))) p.bpduTimeout = +m[1];
          else if (/^eapol status auto/i.test(t)) p.dot1x = true; else if (/^eapol multihost .*radius-non-eap-enable/i.test(t)) p.macAuth = true;
        }
        continue;
      }
      if (l3) {
        if ((m = t.match(/^ip address (?:\d+ )?(\d+\.\d+\.\d+\.\d+)(?:\/(\d+)|\s+(\d+\.\d+\.\d+\.\d+))/i))) { c.l3Ifs.push({ name: l3, ip: `${m[1]}/${m[2] || maskLen(m[3])}` }); if (!/^Loop/.test(l3)) c.mgmtIps.push(m[1]); }
        else if ((m = t.match(/^ip vrrp address (\d+) (\d+\.\d+\.\d+\.\d+)/i))) addVip(vrrpOf(c, l3, m[1]), m[2]);
        else if ((m = t.match(/^ip vrrp (\d+) priority (\d+)/i))) vrrpOf(c, l3, m[1]).prio = +m[2];
        else if ((m = t.match(/^vrf (\S+)/i))) { metaOf(c, l3).vrf = m[1]; add(c.l3.vrfs, m[1]); }
        continue;
      }
      if ((m = t.match(/^(?:sys name|snmp-server name|prompt)\s+"?([^"]+?)"?$/i))) c.hostname ||= m[1];
      else if ((m = t.match(/^snmp-server (location|contact)\s+"?([^"]+?)"?$/i))) { if (/loc/i.test(m[1])) c.location = m[2]; else info.contact = m[2]; }
      else if ((m = t.match(/^vlan create (\d+)(?: name "?([^"]+?)"?)? type/i))) { vlanDefs[+m[1]] = m[2] || ''; info.vlans++; }
      else if ((m = t.match(/^vlan members (add |remove )?(\d+) (\S+)/i))) vm.push([/remove/i.test(m[1] || ''), +m[2], m[3]]);
      else if ((m = t.match(/^mlt (\d+) (member|encapsulation dot1q)\s*(\S*)/i))) { if (/^m/i.test(m[2])) mltPorts[m[1]] = vossPorts(m[3]); else mltTag.add(m[1]); }
      else if ((m = t.match(/^boot config flags spanning-tree-mode (\S+)/i))) c.stp.mode = m[1].toLowerCase();
      else if ((m = t.match(/^spanning-tree (?:mstp|rstp) priority (\d+)/i))) c.stp.prioCfg = +m[1];
      else if ((m = t.match(/^spanning-tree mstp region.*?name "?([^" ]+)"?/i))) { c.stp.region = m[1]; if ((m = t.match(/revision (\d+)/i))) c.stp.revision = m[1]; }
      else if ((m = t.match(/^ip route (\d+\.\d+\.\d+\.\d+) (\d+\.\d+\.\d+\.\d+) (\d+\.\d+\.\d+\.\d+)/i))) { const pre = `${m[1]}/${maskLen(m[2])}`; if (pre === '0.0.0.0/0') c.defaultGw ||= m[3]; c.staticRoutes.push({ prefix: pre, via: m[3], proto: 'static', iface: '' }); }
      else if ((m = t.match(/^ntp server (\S+)/i))) { add(c.ntp.servers, m[1]); add(info.ntp, m[1]); c.ntp.mode = 'NTP'; }
      else if (/^ntp$/i.test(t)) c.ntp.enabled = true;
      else if ((m = t.match(/^clock time-zone (.+)$/i))) info.timezone = c.ntp.timezone = m[1];
      else if ((m = t.match(/^syslog host \d+ address (\S+)/i))) add(info.syslog, uq(m[1]));
      else if ((m = t.match(/^(radius|tacacs) server host (\S+)/i))) add(info.aaa, (/^r/i.test(m[1]) ? 'RADIUS ' : 'TACACS+ ') + uq(m[2]));
      else if ((m = t.match(/^ip name-server \S+ (\d+\.\d+\.\d+\.\d+)/i))) add(info.dns, m[1]);
      else if (/^snmp-server community/i.test(t)) add(info.snmp, 'v2c');
      else if (/^snmp-server user/i.test(t)) add(info.snmp, 'v3');
      else if (/^(no )?boot config flags telnetd/i.test(t)) info.telnet = !/^no /i.test(t);
      else if (/^(no )?boot config flags sshd/i.test(t)) info.ssh = !/^no /i.test(t);
      else if ((m = t.match(/^virtual-ist peer-ip (\d+\.\d+\.\d+\.\d+) vlan (\d+)/i))) c.vist = { type: 'vIST', role: '', peerIp: m[1], isl: 'VLAN ' + m[2], domain: '' };
      else if (/^router (isis|ospf)/i.test(t) || /^ip routing/i.test(t)) c.ipRouting = true;
    }
    for (const [id, ps] of Object.entries(mltPorts)) for (const p of ps) { port(p).lag = 'mlt' + id; if (mltTag.has(id)) tagged.add(H.normPort(p)); }
    const v = k => { if (!sets.has(k)) sets.set(k, new Set()); return sets.get(k); };
    const ifs = {}; const get = p => (ifs[H.normPort(p)] ||= { port: p });
    for (const raw of lines(secs, /^show interfaces gigabitethernet name$/)) {
      const x = raw.match(new RegExp(`^\\s*${VP}\\s+(.*?)\\s+(up|down)\\s+(full|half)\\s+(\\d+)\\b`, 'i')); if (!x) continue; const o = get(x[1]), nm = x[2].trim().split(/\s{2,}/); port(x[1]);
      o.link = x[3].toLowerCase(); o.duplex = o.link === 'up' ? x[4].toLowerCase() : ''; o.speed = +x[5] ? x[5] : ''; o.type = nm[nm.length - 1] || ''; if (nm.length > 1) o.desc = nm[0];
    }
    if (L.length) for (const k of Object.keys(c.ports)) v(k).add(1);
    for (const [rm, id, spec] of vm) for (const p of vossPorts(spec)) { port(p); const s = v(H.normPort(p)); if (rm) s.delete(id); else s.add(id); }
    for (const [k, p] of Object.entries(c.ports)) { const s = v(k); if (tagged.has(k)) { p.mode = 'trunk'; finishPort(p, s, new Set()); } else { if (s.size > 1) s.delete(1); finishPort(p, new Set(), s); } }
    const tm = Object.values(c.ports).filter(p => p.bpduGuard).map(p => p.bpduTimeout ?? 120); c.stp.bpduTimer = { sec: tm.length ? Math.max(...tm) : 120, set: tm.length > 0, dflt: !tm.length };
    let hd = '';
    for (const raw of lines(secs, /^show interfaces gigabitethernet statistics$/)) { if (/OCTETS|PACKETS/i.test(raw)) hd = raw; const x = raw.match(new RegExp(`^\\s*${VP}\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s*$`)); if (x && /OCTET/i.test(hd)) Object.assign(get(x[1]), { rxBytes: +x[2], txBytes: +x[3], rxPkts: +x[4], txPkts: +x[5] }); }
    let fcs = false;
    for (const raw of lines(secs, /^show interfaces gigabitethernet error$/)) { if (/ALIGN\w*\s+FCS\b/i.test(raw)) fcs = true; const x = raw.match(new RegExp(`^\\s*${VP}\\s+(\\d+)\\s+(\\d+)\\b`)); if (x && fcs) get(x[1]).crc = +x[3]; }

    const si = text(secs, /^show sys-info$/), sf = text(secs, /^show software$/), sys = {}; let m;
    const val = k => (si.match(new RegExp(`^\\s*${k}\\s*:[ \\t]*(\\S.*?)\\s*$`, 'im')) || [])[1] || '';
    sys.hostname = val('SysName'); c.location ||= val('SysLocation'); info.contact ||= val('SysContact'); sys.model = val('ModelName') || (val('SysDescr').match(/^(\S+)/) || [])[1] || ''; sys.serial = val('Serial(?:Number|#)?'); sys.baseMac = H.normMac(val('BaseMacAddr')); sys.uptime = val('SysUpTime');
    if ((m = sys.uptime.match(/^(\d+) day\(s\), (\d+):(\d+):(\d+)/))) sys.uptimeSec = m[1] * 86400 + m[2] * 3600 + m[3] * 60 + +m[4];
    if ((m = val('SysDescr').match(/\(v?([\d.]+)\w*\)/)) || (m = sf.match(/^\s*(?:VOSS|FabricEngine|VSP)?\S*?(\d+\.\d+\.\d+\.\d+)\S*\s+\((?:Primary|Active)/im))) sys.version = (/fabric ?engine/i.test(si + sf) ? 'Fabric Engine ' : 'VOSS ') + m[1];
    for (const raw of lines(secs, /^show vlan basic$/)) { const x = raw.match(/^\s*(\d{1,4})\s+(\S.*?)\s{2,}by\w+/i) || raw.match(/^\s*(\d{1,4})\s+(\S+)\s+by\w+/i); if (x && !vlanDefs[+x[1]]) vlanDefs[+x[1]] = /^(default|vlan-?\d+)$/i.test(x[2]) ? '' : x[2]; }

    const stp = newStp();
    for (const p of ['mstp', 'rstp']) {
      const t = text(secs, new RegExp(`^show spanning-tree ${p} status$`)), g = re => (t.match(re) || [])[1] || ''; const br = H.normMac(g(/Bridge Address\s*:\s*(\S+)/i)); if (!br) continue;
      const I = inst(stp, 'MST0'), r = bid8(g(/(?:Cist Root|Designated Root)\s*:\s*(\S+)/i), H); stp.protocol = p; stp.enabled = true; I.bridgeMac = br; I.bridgePrio = c.stp.prioCfg ?? 32768;
      if (r) { I.rootPrio = r.prio; I.rootMac = r.mac; if (r.mac === br) I.bridgePrio = r.prio; }
      const rp = g(/Root Port\s*:\s*(\S+)/i), rc = g(/Root Cost\s*:\s*(\d+)/i), tc = g(/(?:Topology Changes?|Top(?:ology)? Changes? Count)\s*:\s*(\d+)/i); if (/^\d+\//.test(rp)) I.rootPort = rp; if (rc) I.rootCost = +rc; if (tc) I.tcCount = +tc;
    }
    let I = null; const VS = { forwarding: 'Forwarding', discarding: 'Blocking', blocking: 'Blocking', learning: 'Learning' };
    for (const raw of lines(secs, /^show spanning-tree (mstp|rstp) port role$/)) {
      const h = raw.match(/MSTI\D*(\d+)/i); if (h) { I = inst(stp, 'MST' + +h[1]); continue; } if (/CIST|RSTP Port Roles/i.test(raw)) { I = null; continue; }
      const x = raw.match(new RegExp(`^\\s*${VP}\\s+(Root|Designated|Alternate|Backup|Master|Disabled)\\s+(\\w+)`, 'i')); if (!x) continue;
      const role = x[2][0].toUpperCase() + x[2].slice(1).toLowerCase(); stpPort(I || inst(stp, 'MST0'), H, x[1], { role, state: role === 'Disabled' ? 'Disabled' : VS[x[3].toLowerCase()] || x[3] });
    }
    stpDone(stp);

    const lldp = []; let nb = null, loc = ''; const flush = () => { if (nb && (nb.chassis || nb.sysName)) lldp.push(nb); nb = null; };
    for (const raw of lines(secs, /^show lldp neighbor$/)) {
      let t = raw.trim(), x;
      if ((x = t.match(/^Port:\s*(\S+)\s*(.*)$/i))) { flush(); loc = x[1]; t = x[2]; }
      if (/^Index\s*:/i.test(t)) { flush(); nb = { local: loc }; continue; }
      if (!nb || !(x = t.match(/^(\w+)\s*:\s*(.*)$/))) continue; const k = x[1].toLowerCase(), z = x[2].trim(), id = z.replace(/^(MAC Address|Interface Name|Interface Alias|Network Address|Local|ifName|ifAlias|Locally assigned|IpV?4?)\s+/i, '').trim();
      if (k === 'chassisid') nb.chassis = id; else if (k === 'portid') nb.portId = id; else if (k === 'sysname') nb.sysName = z; else if (k === 'portdescr') nb.portDesc = z; else if (k === 'sysdescr') nb.platform = z;
      else if (k === 'syscap') { const e = z.split('/').pop().trim(); nb.caps = [['B', 'Bridge'], ['r', 'Router'], ['W', 'WLAN'], ['T', 'Phone'], ['S', 'Station']].filter(([a]) => e.includes(a)).map(a => a[1]).join(', '); } else if (k === 'address' && /^\d+\.\d+\.\d+\.\d+$/.test(z)) nb.mgmt ||= z;
    }
    flush();
    const VR = { stat: 'static', loc: 'connected', ospf: 'ospf', bgp: 'bgp', rip: 'rip', isis: 'isis' };
    const routes = lines(secs, /^show ip route$/).map(l => l.trim().match(/^(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)\s+(\S+)\s+\d+\s+(\S+)\s+(STAT|LOC|OSPF|BGP|RIP|ISIS)\b/i)).filter(Boolean).map(x => { const proto = VR[x[6].toLowerCase()]; return { prefix: `${x[1]}/${maskLen(x[2])}`, via: proto === 'connected' || !/^\d+\./.test(x[3]) ? '' : x[3], iface: /^\d+$/.test(x[5]) ? 'Vlan' + x[5] : x[5], proto, vrf: /^(GlobalRouter|GRT|-)$/i.test(x[4]) ? 'default' : x[4] }; });
    return { cfg: L.length ? c : null, cfgInfo: info, vlanDefs, sys, stp, lldp, ifs, routes, ospfNbrs: null, bgpNbrs: null, ntp: null, stack: null, mclag: c.vist || null, cfgDiff: { checked: false, reason: 'Fabric Engine / VOSS does not show whether the configuration is saved' } };
  }

  // ================================================================== Cisco Small Business (SG / SF / SX / CBS, Catalyst 1200 / 1300)
  function ciscosb(secs, H) {
    const L = lines(secs, /^show running-config$/), c = L.length ? H.parseConfig(L, 'ciscosb') : null, vlanDefs = L.length ? H.vlanDefs(L, []) : {}; let m, iv = 0;
    for (const raw of L) { const t = raw.trim(); if ((m = t.match(/^interface vlan\s*(\d+)$/i))) { iv = +m[1]; vlanDefs[iv] ??= ''; } else if (/^(interface|exit|!)/i.test(t)) iv = 0; else if (iv && (m = t.match(/^name\s+"?(.*?)"?$/i))) vlanDefs[iv] = m[1]; }
    delete vlanDefs[1]; if (c) vlanDefs[1] = '';
    // general mode ports list their VLANs with "switchport general allowed vlan add 10,20 tagged"
    let cur = null;
    for (const raw of L) { const t = raw.trim(); if ((m = t.match(/^interface\s+(\S+)$/i))) cur = c.ports[H.normPort(m[1])] || null; else if (cur && (m = t.match(/^switchport general allowed vlan add (\S+)\s+(tagged|untagged)/i))) { cur.mode = 'trunk'; if (/^t/i.test(m[2])) { cur.allowed = [cur.allowed, m[1]].filter(Boolean).join(','); cur.tagged = [cur.allowed]; } else { cur.native = m[1]; cur.untagged = [m[1]]; } } }
    if (c) for (const raw of L) if ((m = raw.trim().match(/^sntp server (\S+)/i)) && !/^(poll|unicast|anycast|broadcast)$/i.test(m[1])) { add(c.ntp.servers, m[1]); c.ntp.mode = 'SNTP'; c.ntp.enabled = true; }
    const sy = text(secs, /^show system$/), ver = text(secs, /^show version$/), sys = {}, val = k => (sy.match(new RegExp(`^\\s*${k}\\s*:[ \\t]*(\\S.*?)\\s*$`, 'im')) || [])[1] || '';
    sys.hostname = val('System Name'); sys.model = (val('System Description').match(/^(?:Cisco )?(\S+)/) || [])[1] || ''; sys.baseMac = H.normMac(val('System MAC Address')); if (c) c.location ||= val('System Location');
    if ((m = val('System Up Time \\(days,hour:min:sec\\)').match(/^(\d+),(\d+):(\d+):(\d+)/))) { sys.uptime = `${+m[1]} days ${m[2]}:${m[3]}`; sys.uptimeSec = m[1] * 86400 + m[2] * 3600 + m[3] * 60 + +m[4]; }
    if ((m = ver.match(/Active-image[\s\S]*?Version:\s*(\S+)/i)) || (m = ver.match(/^\s*SW version\s+(\S+)/im))) sys.version = m[1];

    const stp = newStp(), ROLE = { root: 'Root', desg: 'Designated', altn: 'Alternate', bkup: 'Backup', mstr: 'Master', dsbl: 'Disabled', boun: 'Boundary' }, STS = { frw: 'Forwarding', blk: 'Blocking', lrn: 'Learning', lsn: 'Listening', dsbl: 'Disabled', dscr: 'Blocking' }; let I = null, blk = '';
    for (const raw of lines(secs, /^show spanning-tree$/)) {
      let t = raw.trim();
      if ((m = t.match(/^Spanning tree (enabled|disabled)(?: \([^)]*\))?(?: mode (\S+))?/i))) { stp.enabled = /en/i.test(m[1]); stp.protocol = (m[2] || '').toLowerCase().replace(/^rapid-?pvst$/, 'rapid-pvst'); continue; }
      if ((m = t.match(/^#+\s*MST\s+(\d+)/i))) { I = inst(stp, 'MST' + +m[1]); blk = ''; continue; }
      if ((m = t.match(/^(?:#+\s*)?VLAN\s*(\d+)\s*$/i))) { I = inst(stp, 'VLAN' + +m[1]); blk = ''; continue; }
      I ||= inst(stp, 'MST0');
      if ((m = t.match(/^(?:CST )?Root ID\s*(.*)$/i))) { blk = 'root'; t = m[1]; } else if ((m = t.match(/^(?:Bridge ID|IST Master ID)\s*(.*)$/i))) { blk = /^IST/i.test(t) ? 'ist' : 'bridge'; t = m[1]; }
      if (/^This switch is the (CST )?root|^This switch is root/i.test(t)) I.isRoot = true;
      if ((m = t.match(/\bPriority\s+(\d+)/i))) { if (blk === 'root') I.rootPrio = +m[1]; else I.bridgePrio = +m[1]; }
      if ((m = t.match(/\bAddress\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})/i))) { if (blk === 'root') I.rootMac = H.normMac(m[1]); else if (blk === 'bridge' || !I.bridgeMac) I.bridgeMac = H.normMac(m[1]); }
      if (blk === 'root' && (m = t.match(/^(?:Path )?Cost\s+(\d+)/i))) I.rootCost = +m[1];
      if (blk === 'root' && (m = t.match(/^(?:Root )?Port\s+([a-z]+\S+)/i))) I.rootPort = m[1];
      if ((m = t.match(/^Number of topology changes\s+(\d+)(?:\s+last change occurred\s+(\S+))?/i))) { I.tcCount = +m[1]; if (m[2]) { I.tcLast = m[2]; I.tcLastSec = H.parseDur(m[2].replace(/([dhm])(?=\d)/g, '$1 ')); } }
      if ((m = t.match(/^([a-z]+\d[\d/]*)\s+(enabled|disabled)\s+(\d+)\.\d+\s+(\d+)\s+(\w+)\s+(\S+)\s+(\S+)/i))) stpPort(I, H, m[1], { cost: +m[4], prio: m[3], state: /^dis/i.test(m[2]) ? 'Disabled' : STS[m[5].toLowerCase()] || m[5], role: ROLE[m[6].toLowerCase()] || (/^dsbl/i.test(m[5]) ? 'Disabled' : 'Designated'), edge: /^yes/i.test(m[7]) });
    }
    for (const x of Object.values(stp.instances)) if (x.isRoot && !x.bridgeMac) { x.bridgeMac = x.rootMac; x.bridgePrio = x.rootPrio; }
    if (stp.instances.MST0) { const z = stp.instances.MST0; for (const x of Object.values(stp.instances)) x.bridgeMac ||= z.bridgeMac; }
    stpDone(stp);

    const lldp = [];
    for (const raw of lines(secs, /^show lldp neighbors$/)) { const x = raw.trim().match(/^([a-z]+\d[\d/]*)\s+((?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\s+(\S+)\s+(?:(\S+)\s+)??((?:[A-Z][a-z]?(?:,\s*|\s+))*[A-Z][a-z]?|)\s*(\d+)$/i); if (x) lldp.push({ local: x[1], chassis: x[2], portId: x[3], sysName: x[4] || '', caps: x[5].split(/[,\s]+/).map(q => ({ B: 'Bridge', R: 'Router', W: 'WLAN', T: 'Phone', H: 'Station' })[q] || '').filter(Boolean).join(', ') }); }
    lldp.push(...H.lldpFromDetail(lines(secs, /^show cdp neighbors detail$/).map(l => l.replace(/^(\s*)Device-ID:/i, '$1Device ID:').replace(/^\s*IP\s+(\d+\.\d+\.\d+\.\d+)\s*$/i, 'IP address: $1'))));
    const ifs = {}; const get = p => (ifs[H.normPort(p)] ||= { port: p });
    for (const raw of lines(secs, /^show interfaces status$/)) { const x = raw.trim().match(/^([a-z]+\d[\d/]*)\s+(\S+)\s+(Full|Half|--)\s+(\d+|--)\s+.*?\b(Up|Down)\b/i); if (x && !/^po/i.test(x[1])) Object.assign(get(x[1]), { type: x[2], duplex: x[3] === '--' ? '' : x[3].toLowerCase(), speed: x[4] === '--' ? '' : x[4], link: x[5].toLowerCase(), fiber: /fiber|sfp/i.test(x[2]) || /-F$/.test(x[2]) }); }
    const routes = [];
    for (const raw of lines(secs, /^show ip route$/)) { const x = raw.trim().match(/^([CSRO])\*?\s+(\d+\.\d+\.\d+\.\d+\/\d+)\s+(.*)$/); if (x) routes.push({ prefix: x[2], proto: { C: 'connected', S: 'static', R: 'rip', O: 'ospf' }[x[1]], via: (x[3].match(/via (\d+\.\d+\.\d+\.\d+)/) || [])[1] || '', iface: (x[3].match(/,?\s*(vlan ?\d+|[a-z]+\d[\d/]*)\s*$/i) || [])[1] || '' }); }
    const sn = text(secs, /^show sntp status$/), ntp = /synchroni[sz]ed/i.test(sn) ? { synced: !/unsynchroni[sz]ed|not synchroni[sz]ed/i.test(sn), ref: (sn.match(/reference is (\d+\.\d+\.\d+\.\d+)/i) || [])[1] || '', stratum: (sn.match(/stratum (\d+)/i) || [])[1] || '' } : null;
    let info = null;
    if (c) { info = H.cfgInfo(L, 'ciscosb'); info.vlans = Object.keys(vlanDefs).length - 1; const tn = L.map(l => l.trim().match(/^(no )?ip telnet server/i)).find(Boolean); if (tn) info.telnet = !tn[1]; info.contact ||= val('System Contact'); }
    return { cfg: c, cfgInfo: info, vlanDefs, sys, stp, lldp, ifs, routes, ospfNbrs: null, bgpNbrs: null, ntp, stack: null, mclag: null, cfgDiff: null };
  }
  return { juniper, extreme, voss, ciscosb, junosStatements, exosPorts, vossPorts };
})();
if (typeof module !== 'undefined') module.exports = VendorX;
