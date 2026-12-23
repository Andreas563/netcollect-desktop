/* ===================== Switch log parser (Cisco / Aruba / AOS-CX / FortiSwitch / H3C-HPE Comware) =====================
   Juniper, Extreme and Cisco Small Business are read by vendors.js, which build.py puts in front of this file */
if (typeof module !== 'undefined') globalThis.VendorX ||= require('./vendors.js');
const Parser = (() => {
  const ROLE = { root: 'Root', desg: 'Designated', designated: 'Designated', altn: 'Alternate', alternate: 'Alternate',
    back: 'Backup', backup: 'Backup', mstr: 'Master', master: 'Master', disabled: 'Disabled', disa: 'Disabled', 'root-inc': 'Inconsistent', desi: 'Designated', alte: 'Alternate', mast: 'Master' };
  const STATE = { fwd: 'Forwarding', forwarding: 'Forwarding', blk: 'Blocking', blocking: 'Blocking', discarding: 'Blocking',
    dsc: 'Blocking', lrn: 'Learning', learning: 'Learning', lis: 'Listening', listening: 'Listening', down: 'Down',
    'bkn*': 'Broken', bkn: 'Broken', disabled: 'Disabled', 'err-disabled': 'Down' };
  // Comware writes the long form in the configuration, STP and LLDP ("Ten-GigabitEthernet1/0/49") and the short one in
  // tables ("XGE1/0/49"): both give the same key
  const IFMAP = [[/^tengigabitethernet/i, 'te'], [/^twentyfivegige?/i, 'twe'], [/^fortygigabitethernet/i, 'fo'],
    [/^hundredgige?/i, 'hu'], [/^gigabitethernet/i, 'gi'], [/^fastethernet/i, 'fa'], [/^port-channel/i, 'po'],
    [/^(?:twopoint)?fivegigabitethernet/i, 'fi'], [/^ethernet/i, 'eth'], [/^appgigabitethernet/i, 'ap'],
    [/^ten-gigabitethernet/i, 'te'], [/^xge(?=\d)/i, 'te'], [/^twenty-fivegige/i, 'twe'], [/^wge(?=\d)/i, 'twe'], [/^fortygige/i, 'fo'], [/^fge(?=\d)/i, 'fo'],
    [/^hge(?=\d)/i, 'hu'], [/^m-gigabitethernet/i, 'mge'], [/^ge(?=\d)/i, 'gi'], [/^bridge-aggregation/i, 'bagg'], [/^route-aggregation/i, 'ragg'],
    [/^vlan-interface/i, 'vlan'], [/^loopback/i, 'loopback']];

  const normPort = p => {
    let s = String(p || '').trim();
    for (const [re, r] of IFMAP) if (re.test(s)) { s = s.replace(re, r); break; }
    // Junos: "ge-0/0/1.0" is unit 0 of the port "ge-0/0/1"
    return s.toLowerCase().replace(/\s+/g, '').replace(/^((?:ge|xe|et|mge|fte)-\d+\/\d+\/\d+(?::\d+)?|ae\d+)\.\d+$/, '$1');
  };
  const normMac = m => {
    if (!m) return '';
    const h = String(m).toLowerCase().replace(/[^0-9a-f]/g, '');
    return h.length === 12 ? h.match(/../g).join(':') : '';
  };
  const shortName = n => String(n || '').trim().replace(/\.[a-z][\w-]*(\.[\w-]+)*$/i, '').toLowerCase();
  const isIp = s => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(s || '').trim());

  function parseDur(s) {
    if (s == null) return null;
    s = String(s).trim().toLowerCase();
    if (!s || /never/.test(s)) return null;
    let m;
    if ((m = s.match(/^(\d+):(\d+):(\d+)$/))) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    if ((m = s.match(/^(\d+)d(\d+):(\d+):(\d+)/))) return +m[1] * 86400 + +m[2] * 3600 + +m[3] * 60 + +m[4];
    let total = 0, found = false;
    const units = { y: 31536000, w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
    const re = /(\d+(?:\.\d+)?)\s*(years?|yrs?|y|weeks?|wks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/g;
    while ((m = re.exec(s))) {
      const u = m[2][0] === 'm' && /^mo/.test(m[2]) ? null : m[2][0];
      if (u && units[u] != null) { total += parseFloat(m[1]) * units[u]; found = true; }
    }
    if (!found && (m = s.match(/^(\d+)$/))) return +m[1];
    return found ? Math.round(total) : null;
  }

  // ---------------------------------------------------------------- sections
  // "SW1# show …", "SW1(config)# …", Comware "<SW1> display …" / "[SW1] display …"
  // Junos "user@SW1> show …", EXOS "* SW1.12 # show …" / "Slot-1 SW1.3 # show …", VOSS "SW1:1# show …"
  const CMD_RE = /^\s*(?:\* ?)?(?:Slot-\d+ )?[<\[]?(?:[\w.\-]+@(?=[\w.\-]+>))?([A-Za-z0-9_.\-\/]+(?::\d+(?=#))?(?:\s*\([^)]*\))?)\s*[#>\]]\s*((?:show|get|diagnose|display|sh)\b.*)$/i;
  function sections(text) {
    const lines = text.replace(/\r\n?/g, '\n').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n');
    const out = [];
    const meta = {};
    let cur = { cmd: '', prompt: '', lines: [] };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const mm = line.match(/^#STPCOLLECT\s+(\w+)=(.*)$/);
      if (mm) { meta[mm[1]] = mm[2].trim(); continue; }
      const m = line.match(CMD_RE);
      if (m) {
        out.push(cur);
        cur = { cmd: m[2].trim().replace(/\s+/g, ' ').toLowerCase(), prompt: m[1].replace(/\s*\(.*\)/, '').replace(/:\d+$/, '').trim(), lines: [] };
      } else cur.lines.push(line);
    }
    out.push(cur);
    return { meta, secs: out.filter(s => s.lines.some(l => l.trim())) };
  }
  const pick = (secs, re) => secs.filter(s => re.test(s.cmd));

  function detectVendor(text, meta) {
    if (meta.vendor && meta.vendor !== 'auto') return meta.vendor;
    if (/^JUNOS |^Junos: |^\s*root authentication \{|^## Last (commit|changed):/m.test(text)) return 'juniper';
    // (what the switch says about itself, not what a neighbour's LLDP description says)
    if (/^\s*SysDescr\s*:\s*VSP-|^#\s*box type\s*:|#\s*show sys-info/im.test(text)) return 'voss';
    if (/^Image\s*:.*(ExtremeXOS|Switch Engine)|#\s*show stpd|^configure snmp sysName/im.test(text)) return 'extreme';
    if (/^config-file-header$|SW version\s+\d+\.\d+.*\( date|Active-image:\s*flash:/im.test(text)) return 'ciscosb';
    if (/Comware Software|display current-configuration|display stp brief|^\s*sysname\s/im.test(text)) return 'comware';
    if (/AOS-CX|ArubaOS-CX|!Version AOS-CX|show lldp neighbor-info/i.test(text)) return 'arubacx';
    if (/Configuration Editor; Created on release|Image stamp|show lldp info remote-device|ProCurve/i.test(text)) return 'aruba';
    if (/FortiSwitch|config switch (interface|stp)|get switch lldp/i.test(text)) return 'fortinet';
    if (/Cisco IOS|Building configuration|Current configuration : \d+ bytes|Spanning tree enabled protocol|show cdp/i.test(text)) return 'cisco';
    return 'unknown';
  }

  function expandPorts(spec) {
    const out = [];
    for (const part of String(spec).split(',')) {
      const p = part.trim(); if (!p) continue;
      const m = p.match(/^([A-Za-z]*)(\d+)-\1?(\d+)$/) || p.match(/^(.*\/)(\d+)-(?:.*\/)?(\d+)$/);
      if (m && +m[3] - +m[2] < 600) for (let i = +m[2]; i <= +m[3]; i++) out.push(m[1] + i);
      else out.push(p);
    }
    return out;
  }

  // ---------------------------------------------------------------- running config
  function parseConfig(lines, vendor) {
    const r = { hostname: '', ports: {}, mgmtIps: [], stp: {}, ntp: { servers: [], mode: '', enabled: null, timezone: '', dst: '' }, model: '', version: '', location: '', l3Ifs: [], ipRouting: false, defaultGw: '', staticRoutes: [] };
    let l3Name = '';
    const maskLen = m => m.split('.').reduce((a, o) => a + ((+o).toString(2).match(/1/g) || []).length, 0);
    const port = p => (r.ports[normPort(p)] ||= { name: p, desc: '', edge: false, bpduGuard: false, bpduFilter: false, bpduTimeout: null, rootGuard: false, loopGuard: false, loopProtect: false, shutdown: false, mode: '', access: '', allowed: '', native: '', lag: '', untagged: [], tagged: [], dot1x: false, macAuth: false });
    let curVlan = '';
    let cur = null, curType = '', fortiEdit = null, fortiCtx = '', fortiIf = null; const fortiStack = [];
    let mstBlock = false, rctx = '', fblk = null;   // fblk: open HSRP / VRRP sub-block {type, group}
    r.l3 = { meta: {}, vrfs: [], ospf: null, bgp: null };
    // details of a routed interface: DHCP relay, VRF, gateway redundancy, OSPF
    const l3m = n => (r.l3.meta[String(n).toLowerCase().replace(/\s+/g, '')] ||= { helpers: [], vrf: '', fhrp: [], ospf: '', shutdown: false, pim: false });
    const IPRX = '(\\d+\\.\\d+\\.\\d+\\.\\d+)';
    const l3Line = (name, t) => {
      let m; const o = l3m(name);
      const grp = (type, g) => { let f = o.fhrp.find(x => x.type === type && x.group === g); if (!f) { f = { type, group: g, vip: '' }; o.fhrp.push(f); } return f; };
      const vipOf = (type, g, ip) => { const f = grp(type, g); if (!f.vip) f.vip = ip; else if (f.vip !== ip) (f.extra ||= []).push(ip); };
      if ((m = t.match(/^ip helper-address\s+(?:vrf\s+\S+\s+)?(\d+\.\d+\.\d+\.\d+)/i)) || (m = t.match(/^ip dhcp relay address\s+(\d+\.\d+\.\d+\.\d+)/i))) { o.helpers.push(m[1]); return true; }
      if ((m = t.match(/^(?:vrf attach|vrf forwarding|ip vrf forwarding|vrf member)\s+(\S+)/i))) { o.vrf = m[1]; return true; }
      if ((m = t.match(/^active-gateway ip\s+(?!mac)(\d+\.\d+\.\d+\.\d+)/i))) { o.fhrp.push({ type: 'VSX active-gateway', vip: m[1] }); return true; }
      // inside an HSRP / VRRP sub-block (NX-OS "hsrp 10", ProVision "vrrp vrid 1", CX / IOS-XE / NX-OS "vrrp 1 [address-family ipv4]")
      if (fblk) {
        if (fblk.type === 'HSRP' && (m = t.match(/^ip\s+(\d+\.\d+\.\d+\.\d+)(\s+secondary)?$/i))) { vipOf('HSRP', fblk.group, m[1]); return true; }
        if (fblk.type === 'VRRP' && (m = t.match(/^(?:virtual-ip-address|address|ip address|virtual-ip)\s+(\d+\.\d+\.\d+\.\d+)/i))) { vipOf('VRRP', fblk.group, m[1]); return true; }
        if ((m = t.match(/^priority\s+(\d+)/i))) { grp(fblk.type, fblk.group).prio = +m[1]; return true; }
        if (/^preempt/i.test(t)) { grp(fblk.type, fblk.group).preempt = true; return true; }
        if (/^owner$/i.test(t)) { grp(fblk.type, fblk.group).owner = true; return true; }
        if (/^(backup|enable|disable|no shutdown|shutdown|version|timers|advertisement|authentication|name|mac-address|track|description|address-family|exit-af)/i.test(t)) return true;
        fblk = null;   // any other line belongs to the interface again
      }
      // HSRP, IOS: "standby [grp] ip X", "standby grp priority N", "standby grp preempt", "standby version 2"
      if (/^standby\s+version\s+(\d)/i.test(t)) { o.hsrpVer = t.match(/(\d)\s*$/)[1]; return true; }
      if ((m = t.match(/^standby\s+(?:(\d+)\s+)?ip\s+(\d+\.\d+\.\d+\.\d+)/i))) { vipOf('HSRP', m[1] || '0', m[2]); return true; }
      if ((m = t.match(/^standby\s+(?:(\d+)\s+)?priority\s+(\d+)/i))) { grp('HSRP', m[1] || '0').prio = +m[2]; return true; }
      if ((m = t.match(/^standby\s+(?:(\d+)\s+)?preempt/i))) { grp('HSRP', m[1] || '0').preempt = true; return true; }
      if ((m = t.match(/^standby\s+(\d+)\s+/i))) { grp('HSRP', m[1]); return true; }
      // HSRP, NX-OS: "hsrp version 2", "hsrp 10 [ipv4]" + an indented block with "ip X", "priority N", "preempt"
      if ((m = t.match(/^hsrp\s+version\s+(\d)/i))) { o.hsrpVer = m[1]; return true; }
      if ((m = t.match(/^hsrp\s+(\d+)(?:\s+ipv4)?\s*$/i))) { grp('HSRP', m[1]); fblk = { type: 'HSRP', group: m[1] }; return true; }
      if (/^hsrp\s/i.test(t)) return true;
      // VRRP on one line: IOS "vrrp 1 ip X", ProVision "vrrp vrid 1 virtual-ip-address X"; IOS "vrrp 1 priority N" / "vrrp 1 preempt"
      if ((m = t.match(/^vrrp\s+(?:vrid\s+)?(\d+)\s+(?:ip|address|virtual-ip-address)\s+(\d+\.\d+\.\d+\.\d+)/i))) { vipOf('VRRP', m[1], m[2]); return true; }
      if ((m = t.match(/^vrrp\s+(?:vrid\s+)?(\d+)\s+priority\s+(\d+)/i))) { grp('VRRP', m[1]).prio = +m[2]; return true; }
      if ((m = t.match(/^vrrp\s+(?:vrid\s+)?(\d+)\s+preempt/i))) { grp('VRRP', m[1]).preempt = true; return true; }
      // VRRP sub-block: ProVision "vrrp vrid 1", CX / IOS-XE "vrrp 1 address-family ipv4", NX-OS "vrrp 1" - the address follows on its own line
      if ((m = t.match(/^vrrp\s+(?:vrid\s+)?(\d+)(?:\s+address-family\s+ipv4)?\s*$/i))) { grp('VRRP', m[1]); fblk = { type: 'VRRP', group: m[1] }; return true; }
      if ((m = t.match(/^vrrp\s+(?:vrid\s+)?(\d+)\s+/i))) { grp('VRRP', m[1]); return true; }
      if ((m = t.match(/^ip ospf\s+(?:\d+\s+)?area\s+(\S+)/i))) { o.ospf = m[1]; return true; }
      if (/^ip pim/i.test(t)) { o.pim = true; return true; }
      if (/^shutdown$/i.test(t)) { o.shutdown = true; return false; }
      return false;
    };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const t = line.trim();
      // routing protocols and VRFs (top level blocks)
      if (/^\S/.test(line)) {
        let m2;
        if ((m2 = t.match(/^router ospf(?:\s+(\d+))?(?:\s+vrf\s+(\S+))?/i))) { rctx = 'ospf'; r.l3.ospf ||= { process: m2[1] || '', routerId: '', areas: [], networks: [], redistribute: [] }; }
        else if ((m2 = t.match(/^router bgp\s+(\d+)/i))) { rctx = 'bgp'; r.l3.bgp ||= { asn: m2[1], routerId: '', neighbors: [] }; }
        else if ((m2 = t.match(/^(?:vrf definition|ip vrf|vrf)\s+(\S+)\s*$/i)) && !/^(attach|forwarding)$/i.test(m2[1])) { if (!r.l3.vrfs.includes(m2[1])) r.l3.vrfs.push(m2[1]); rctx = ''; }
        else if (!/^(interface|vlan)\b/i.test(t)) rctx = '';
      } else if (rctx === 'ospf') {
        let m2;
        if ((m2 = t.match(/^router-id\s+(\S+)/i))) r.l3.ospf.routerId = m2[1];
        if ((m2 = t.match(/^area\s+(\S+)/i)) && !r.l3.ospf.areas.includes(m2[1])) r.l3.ospf.areas.push(m2[1]);
        if ((m2 = t.match(/^network\s+(\S+)\s+(\S+)\s+area\s+(\S+)/i))) { r.l3.ospf.networks.push(m2[1] + ' ' + m2[2] + ' area ' + m2[3]); if (!r.l3.ospf.areas.includes(m2[3])) r.l3.ospf.areas.push(m2[3]); }
        if ((m2 = t.match(/^redistribute\s+(\S+)/i))) r.l3.ospf.redistribute.push(m2[1]);
      } else if (rctx === 'bgp') {
        let m2;
        if ((m2 = t.match(/^(?:bgp )?router-id\s+(\S+)/i))) r.l3.bgp.routerId = m2[1];
        if ((m2 = t.match(/^neighbor\s+(\d+\.\d+\.\d+\.\d+)\s+remote-as\s+(\d+)/i))) r.l3.bgp.neighbors.push({ ip: m2[1], as: m2[2] });
      }
      if (!t) continue;
      let m;
      if ((m = t.match(/^hostname\s+"?([^"\s]+)"?/i))) r.hostname = m[1];
      if ((m = t.match(/^set hostname\s+"?([^"]+)"?/i))) r.hostname = m[1];
      if ((m = t.match(/^!Version\s+(.+)/))) r.version = m[1];
      if ((m = t.match(/^; (\S+) Configuration Editor; Created on release #(\S+)/))) { r.model = m[1]; r.version = m[2]; }
      if ((m = t.match(/^vsf member \d+\s*$/))) {}
      if ((m = t.match(/^type\s+(j[a-z]\d{3,4}a)\b/i))) r.model ||= m[1].toUpperCase();
      if ((m = t.match(/^(?:snmp-server (?:system-)?location|snmp-server location)\s+"?([^"]+)"?/i))) r.location = m[1];
      if ((m = t.match(/^spanning-tree mode\s+(\S+)/i))) r.stp.mode = m[1];
      if ((m = t.match(/^spanning-tree force-version\s+(\S+)/i))) r.stp.forceVersion = m[1];
      if (/^no spanning-tree\s*$/i.test(t)) r.stp.disabledCfg = true;
      if (/^spanning-tree\s*$/i.test(t)) r.stp.enabledCfg = true;
      if ((m = t.match(/^spanning-tree (?:config-name|mst config-name)\s+"?([^"]+)"?/i))) r.stp.region = m[1];
      if ((m = t.match(/^spanning-tree (?:config-revision|mst config-revision)\s+(\d+)/i))) r.stp.revision = m[1];
      if ((m = t.match(/^spanning-tree priority\s+(\d+)/i))) r.stp.prioCfg = +m[1];
      if (/^spanning-tree mst configuration/i.test(t)) { mstBlock = true; continue; }
      if (mstBlock) {
        if (/^\S/.test(line) && !/^ /.test(line)) mstBlock = false;
        else { if ((m = t.match(/^name\s+(\S+)/))) r.stp.region = m[1]; if ((m = t.match(/^revision\s+(\d+)/))) r.stp.revision = m[1]; continue; }
      }
      if (/^(ip routing|ip unicast-routing|router ospf|router bgp|feature interface-vlan)\b/i.test(t) && /^\S/.test(line)) r.ipRouting = true;
      if ((m = t.match(/^ip default-gateway\s+(\d+\.\d+\.\d+\.\d+)/i))) r.defaultGw = m[1];
      if ((m = t.match(/^ip route\s+(\d+\.\d+\.\d+\.\d+)(?:\/(\d+)|\s+(\d+\.\d+\.\d+\.\d+))\s+(\d+\.\d+\.\d+\.\d+|\S+)/i))) {
        const pre = m[1] + '/' + (m[2] || maskLen(m[3]));
        if (pre === '0.0.0.0/0') r.defaultGw ||= m[4];
        r.staticRoutes.push({ prefix: pre, via: m[4], proto: 'static', iface: '' });
      }
      // BPDU guard / protection re-enable timer
      if ((m = t.match(/^spanning-tree bpdu-protection-timeout\s+(\d+)/i))) { r.stp.bpduTimeout = +m[1]; continue; }
      if (/^\S/.test(line) && (m = t.match(/^spanning-tree bpdu-guard timeout\s+(\d+)/i))) { r.stp.bpduTimeout = +m[1]; continue; }
      if (/^errdisable recovery cause (bpduguard|all)\b/i.test(t)) r.stp.errRecBpdu = true;
      if ((m = t.match(/^errdisable recovery interval\s+(\d+)/i))) r.stp.errRecInterval = +m[1];
      if (/^spanning-tree (portfast|port type)( edge)? bpdufilter default/i.test(t)) r.stp.bpduFilterDefault = true;
      // time / NTP
      if (/^\S/.test(line)) {
        if ((m = t.match(/^s?ntp server\s+(?:priority\s+\d+\s+)?(?:vrf\s+\S+\s+)?(?:ip-address\s+)?([\w.:\-]+)/i)) && !/^(enable|disable|authentication|trusted)$/i.test(m[1])) { if (!r.ntp.servers.includes(m[1])) r.ntp.servers.push(m[1]); }
        if ((m = t.match(/^timesync\s+(ntp|sntp|timep)/i))) r.ntp.mode = m[1].toUpperCase();
        if (/^(ntp enable|sntp unicast|ntp unicast|feature ntp)\b/i.test(t)) r.ntp.enabled = true;
        if (/^no ntp\b/i.test(t)) r.ntp.enabled = false;
        if ((m = t.match(/^clock timezone\s+(.+)/i))) r.ntp.timezone = m[1].trim();
        if ((m = t.match(/^time timezone\s+(-?\d+)/i))) { const mn = +m[1]; r.ntp.timezone = 'UTC' + (mn >= 0 ? '+' : '-') + String(Math.floor(Math.abs(mn) / 60)).padStart(2, '0') + ':' + String(Math.abs(mn) % 60).padStart(2, '0'); }
        if ((m = t.match(/^(?:time daylight-time-rule|clock summer-time)\s+(.+)/i))) r.ntp.dst = m[1].trim();
      }
      if (/^\S/.test(line) && (m = t.match(/^snmp-server (?:system-)?location\s+"?([^"]+?)"?\s*$/i))) r.location = m[1].trim();
      if (/^spanning-tree (portfast (edge )?|port type edge )default/i.test(t)) r.stp.portfastDefault = true;
      if (/^spanning-tree (portfast|port type)( edge)? bpduguard default/i.test(t)) r.stp.bpduGuardDefault = true;
      // ProVision global port-list stp settings
      if (vendor === 'aruba' && (m = t.match(/^spanning-tree\s+([A-Za-z]*\d[\w\-,\/]*)\s+(admin-edge-port|bpdu-protection|root-guard|loop-guard|tcn-guard|bpdu-filter)/i))) {
        for (const p of expandPorts(m[1])) {
          const o = port(p);
          if (/admin-edge/.test(m[2])) o.edge = true;
          if (/bpdu-protection/.test(m[2])) o.bpduGuard = true;
          if (/bpdu-filter/.test(m[2])) o.bpduFilter = true;
          if (/root-guard/.test(m[2])) o.rootGuard = true;
          if (/loop-guard/.test(m[2])) o.loopGuard = true;
          if (/tcn-guard/.test(m[2])) o.tcnGuard = true;
        }
        continue;
      }
      if (vendor === 'aruba' && (m = t.match(/^loop-protect\s+(\S+)/i))) { for (const p of expandPorts(m[1])) port(p).loopProtect = true; }
      if (vendor === 'aruba' && (m = t.match(/^aaa port-access authenticator\s+([A-Za-z]?\d[\w\-,\/]*)\s*$/i))) { for (const p of expandPorts(m[1])) port(p).dot1x = true; continue; }
      if (vendor === 'aruba' && (m = t.match(/^aaa port-access mac-based\s+([A-Za-z]?\d[\w\-,\/]*)\s*$/i))) { for (const p of expandPorts(m[1])) port(p).macAuth = true; continue; }
      if (vendor === 'aruba' && curType === 'l3' && curVlan && (m = t.match(/^(untagged|tagged)\s+([\w\-,\/]+)\s*$/i))) {   // ports may start with a trunk name, e.g. "tagged Trk1" or "tagged 24,Trk1"
        for (const p of expandPorts(m[2])) { const o = port(p); if (/^untagged/i.test(m[1])) o.untagged.push(curVlan); else o.tagged.push(curVlan); }
        continue;
      }
      if (vendor === 'aruba' && (m = t.match(/^trunk\s+(\S+)\s+(trk\d+)/i))) { for (const p of expandPorts(m[1])) port(p).lag = m[2]; }
      // FortiSwitch
      if (vendor === 'fortinet') {
        if ((m = t.match(/^config (.+)/))) { fortiStack.push([fortiCtx, fortiEdit]); if (fortiCtx === 'system interface' && fortiEdit) fortiIf = fortiEdit; fortiCtx = m[1]; fortiEdit = null; continue; }
        if ((m = t.match(/^edit\s+"?([^"]+)"?/))) { fortiEdit = m[1]; continue; }
        if (t === 'next') { fortiEdit = null; continue; }
        if (t === 'end') { const p = fortiStack.pop() || ['', null]; fortiCtx = p[0]; fortiEdit = p[1]; continue; }
        if (fortiCtx === 'vrrp' && fortiIf && (m = t.match(/^set (?:vrip|vip|virtual-ip)\s+(\d+\.\d+\.\d+\.\d+)/))) l3m(fortiIf).fhrp.push({ type: 'VRRP', group: fortiEdit || '', vip: m[1] });
        if (fortiCtx === 'switch interface' && fortiEdit) {
          const o = port(fortiEdit);
          if ((m = t.match(/^set description\s+"?([^"]*)"?/))) o.desc = m[1];
          if (/^set edge-port enabled/.test(t)) o.edge = true;
          if (/^set stp-bpdu-guard enabled/.test(t)) o.bpduGuard = true;
          if ((m = t.match(/^set stp-bpdu-guard-timeout\s+(\d+)/))) o.bpduTimeout = +m[1] * 60;
          if (/^set stp-root-guard enabled/.test(t)) o.rootGuard = true;
          if (/^set loop-guard enabled/.test(t)) o.loopProtect = true;
          if ((m = t.match(/^set native-vlan\s+(\d+)/))) { o.access = m[1]; o.native = m[1]; o.untagged = [m[1]]; }
          if ((m = t.match(/^set allowed-vlans\s+(.+)/))) { o.allowed = m[1].replace(/"/g, '').trim(); o.tagged = [o.allowed]; }
          if (/^set allowed-vlans-all enable/.test(t)) o.allowedAll = true;
          if (/^set port-security-mode\s+802\.1X/i.test(t)) o.dot1x = true;
          if (/802\.1X-mac-based|mac-auth/i.test(t) && /^set port-security-mode/.test(t)) o.macAuth = true;
        }
        if (fortiCtx === 'port-security' && (m = t.match(/^set port-security-mode\s+(\S+)/))) {
          const par = fortiStack[fortiStack.length - 1] || [];
          if (par[0] === 'switch interface' && par[1]) { const o = port(par[1]); o.dot1x = /^802\.1X/i.test(m[1]); o.macAuth = /mac/i.test(m[1]); }
        }
        if (fortiCtx === 'switch physical-port' && fortiEdit && /^set status down/.test(t)) port(fortiEdit).shutdown = true;
        if (fortiCtx === 'switch trunk' && fortiEdit && !/^__/.test(fortiEdit) && (m = t.match(/^set members\s+(.+)/))) { port(fortiEdit); for (const x of m[1].match(/"[^"]+"|\S+/g) || []) port(x.replace(/"/g, '')).lag = fortiEdit; }
        if (fortiCtx === 'switch stp settings') {
          if ((m = t.match(/^set name\s+"?([^"]+)"?/))) r.stp.region = m[1];
          if ((m = t.match(/^set revision\s+(\d+)/))) r.stp.revision = m[1];
        }
        if (fortiCtx === 'system ntp') { if (/^set ntpsync enable/.test(t)) r.ntp.enabled = true; if (/^set ntpsync disable/.test(t)) r.ntp.enabled = false; r.ntp.mode ||= 'NTP'; }
        if (fortiCtx === 'ntpserver' && (m = t.match(/^set server\s+"?([^"\s]+)"?/))) r.ntp.servers.push(m[1]);
        if (fortiCtx === 'system global' && (m = t.match(/^set timezone\s+"?([^"]+)"?/))) r.ntp.timezone = m[1];
        if (fortiCtx === 'system interface' && (m = t.match(/^set ip\s+(\d+\.\d+\.\d+\.\d+)(?:\s+(\d+\.\d+\.\d+\.\d+))?/))) { r.mgmtIps.push(m[1]); if (fortiEdit) r.l3Ifs.push({ name: fortiEdit, ip: m[1] + (m[2] ? '/' + maskLen(m[2]) : '') }); }
        continue;
      }
      // interface blocks (Cisco / CX / ProVision)
      if ((m = t.match(/^interface\s+(.+)$/i))) {
        const name = m[1].trim(); fblk = null;
        if (/^(vlan\s*\d+|vlan\d+|loopback|mgmt|management)/i.test(name)) { cur = null; curType = 'l3'; l3Name = name; continue; }
        cur = port(name); curType = 'port'; continue;
      }
      if ((m = t.match(/^vlan\s+(\d+)\s*$/i)) && vendor === 'aruba') { cur = null; curType = 'l3'; l3Name = 'vlan ' + m[1]; curVlan = m[1]; fblk = null; continue; }
      if (/^\S/.test(line) && !/^(description|name|no |vlan |spanning|loop|lag|ip |shutdown|switchport|channel|untagged|tagged|exit|mtu|speed)/i.test(t) && !/^interface/i.test(t)) {
        // top-level line ends the block (tolerates screen-artifact leading spaces on 'interface')
        if (!/^\s/.test(line)) { cur = null; curType = ''; }
      }
      if ((t === 'exit' || t === 'exit-vrrp') && fblk) { fblk = null; continue; }   // end of the vrrp sub-block only
      if (t === 'exit' || t === '!') { cur = null; curType = ''; fblk = null; continue; }
      if (curType === 'l3') {
        if ((m = t.match(/^ip address\s+(\d+\.\d+\.\d+\.\d+)(?:\/(\d+)|\s+(\d+\.\d+\.\d+\.\d+))?/i))) {
          r.mgmtIps.push(m[1]);
          r.l3Ifs.push({ name: l3Name, ip: m[1] + (m[2] ? '/' + m[2] : m[3] ? '/' + maskLen(m[3]) : ''), secondary: /secondary/i.test(t) });
        }
        if ((m = t.match(/^name\s+"?([^"]+)"?/i))) { const last = r.l3Ifs[r.l3Ifs.length - 1]; if (last && last.name === l3Name) last.vname = m[1]; l3m(l3Name).vname = m[1]; }
        l3Line(l3Name, t);
        continue;
      }
      if (cur && (m = t.match(/^ip address\s+(\d+\.\d+\.\d+\.\d+)(?:\/(\d+)|\s+(\d+\.\d+\.\d+\.\d+))?/i))) {
        r.l3Ifs.push({ name: cur.name, ip: m[1] + (m[2] ? '/' + m[2] : m[3] ? '/' + maskLen(m[3]) : ''), routed: true, secondary: /secondary/i.test(t) });
        continue;
      }
      if (cur && (fblk || /^ip |^vrf |^vrrp|^standby|^hsrp|^active-gateway/i.test(t)) && l3Line(cur.name, t)) continue;
      if (cur) {
        if ((m = t.match(/^(?:description|name)\s+"?(.*?)"?$/i))) cur.desc = m[1];
        else if (/^shutdown$|^disable$/i.test(t)) cur.shutdown = true;
        else if (/spanning-tree port-type admin-edge|spanning-tree port type edge\b(?! bpdu)|spanning-tree portfast(?! disable)|spanning-tree portfast edge/i.test(t)) cur.edge = true;
        else if ((m = t.match(/^spanning-tree bpdu-guard timeout\s+(\d+)/i))) cur.bpduTimeout = +m[1];
        else if (/spanning-tree bpdufilter enable|spanning-tree bpdu-filter/i.test(t)) cur.bpduFilter = true;
        else if (/spanning-tree bpdu-guard|spanning-tree bpduguard enable|bpdu-protection/i.test(t)) cur.bpduGuard = true;
        else if (/spanning-tree root-guard|spanning-tree guard root/i.test(t)) cur.rootGuard = true;
        else if (/spanning-tree tcn-guard/i.test(t)) cur.tcnGuard = true;
        else if (/spanning-tree loop-guard|spanning-tree guard loop/i.test(t)) cur.loopGuard = true;
        else if (/^loop-protect\b/i.test(t)) cur.loopProtect = true;
        else if ((m = t.match(/^(?:vlan access|switchport access vlan)\s+(\d+)/i))) { cur.access = m[1]; cur.mode ||= 'access'; }
        else if ((m = t.match(/^(?:vlan trunk allowed|switchport trunk allowed vlan)\s+(?:add\s+)?(\S+)/i))) { cur.allowed = cur.allowed && /add/.test(t) ? cur.allowed + ',' + m[1] : m[1]; cur.mode = 'trunk'; }
        else if ((m = t.match(/^(?:vlan trunk native|switchport trunk native vlan)\s+(\d+)/i))) { cur.native = m[1]; cur.mode = 'trunk'; }
        else if (/^(dot1x pae authenticator|authentication port-control auto|access-session port-control auto|aaa authentication port-access dot1x)/i.test(t)) cur.dot1x = true;
        else if (/^(mab\b|aaa authentication port-access mac-auth)/i.test(t)) cur.macAuth = true;
        else if (/^switchport mode trunk/i.test(t)) cur.mode = 'trunk';
        else if (/^switchport mode access/i.test(t)) cur.mode = 'access';
        else if ((m = t.match(/^(?:lag|channel-group)\s+(\d+)/i))) cur.lag = 'lag' + m[1];
      }
    }
    if (r.stp.bpduGuardDefault) for (const p of Object.values(r.ports)) if (p.edge) p.bpduGuard = true;
    if (r.stp.bpduFilterDefault) for (const p of Object.values(r.ports)) if (p.edge) p.bpduFilter = true;
    // effective re-enable timer for ports shut by BPDU guard
    const tm = Object.values(r.ports).filter(p => p.bpduGuard && p.bpduTimeout != null).map(p => p.bpduTimeout);
    if (vendor === 'aruba') r.stp.bpduTimer = { sec: r.stp.bpduTimeout ?? 0, set: r.stp.bpduTimeout != null };
    else if (vendor === 'arubacx') r.stp.bpduTimer = { sec: r.stp.bpduTimeout ?? (tm[0] ?? 0), set: r.stp.bpduTimeout != null || tm.length > 0 };
    else if (vendor === 'cisco') r.stp.bpduTimer = { sec: r.stp.errRecBpdu ? (r.stp.errRecInterval || 300) : 0, set: !!r.stp.errRecBpdu };
    else if (vendor === 'fortinet') r.stp.bpduTimer = { sec: tm.length ? Math.max(...tm) : 300, set: tm.length > 0, dflt: !tm.length };
    if (r.ntp.enabled == null && r.ntp.servers.length) r.ntp.enabled = true;
    // Cisco / CX: derive untagged / tagged lists from access / trunk settings
    for (const p of Object.values(r.ports)) {
      if (p.untagged.length || p.tagged.length) continue;
      if (p.mode === 'trunk' || p.allowed) { p.untagged = [p.native || '1']; p.tagged = [p.allowed || 'all']; }
      else if (p.access) p.untagged = [p.access];
    }
    return r;
  }

  // ---------------------------------------------------------------- spanning tree
  const PORT_TOKEN = /^(?:[A-Za-z]{1,14}\d[\w\/.:-]*|\d+(?:\/\d+){0,3}|[A-Z]\d{1,2}|lag\d+|trk\d+|port\d+|internal|__\S+)$/i;
  function normInst(s) {
    let m;
    s = String(s).trim();
    if ((m = s.match(/^MST\s*0*(\d+)/i))) return 'MST' + m[1];
    if ((m = s.match(/^VLAN\s*0*(\d+)/i))) return 'VLAN' + m[1];
    if ((m = s.match(/^Instance(?:\s+ID)?\s*:?\s*(\d+)/i))) return 'MST' + m[1];
    return s.toUpperCase();
  }
  function parsePortRow(t) {
    const tok = t.split(/\s+/);
    if (tok.length < 3 || !PORT_TOKEN.test(tok[0])) return null;
    let ri = -1, si = -1;
    for (let i = 1; i < tok.length; i++) {
      const k = tok[i].toLowerCase();
      if (ri < 0 && ROLE[k] !== undefined) { ri = i; continue; }
      if (si < 0 && STATE[k] !== undefined && i !== ri) si = i;
    }
    if (si < 0) return null;
    if (ri < 0 && !tok.includes('|')) return null;      // role-less rows only in ProVision tables
    const role = ri >= 0 ? ROLE[tok[ri].toLowerCase()] : null, state = STATE[tok[si].toLowerCase()];
    const nums = []; const after = []; const last = Math.max(ri, si);
    for (let i = 1; i < tok.length; i++) { if (i === ri || i === si) continue; if (/^\d+(\.\d+)?$/.test(tok[i])) nums.push({ i, v: tok[i] }); else if (i > last) after.push(tok[i]); }
    const p = { port: tok[0], role, state, cost: null, prio: null, type: after.join(' '), edge: /edge/i.test(t) && !/no edge/i.test(t), bound: /bound|pvst|stp\b/i.test(after.join(' ')),
      bpduTx: null, bpduRx: null, tcnTx: null, tcnRx: null };
    const n = nums.map(x => x.v);
    if (n.length >= 6) { p.cost = +n[0]; p.prio = n[1]; [p.bpduTx, p.bpduRx, p.tcnTx, p.tcnRx] = n.slice(-4).map(Number); }
    else if (n.length) { p.cost = +n[0]; p.prio = n[1] || null; }
    // ProVision: "... PtP Edge" yes/no at the end
    const yn = tok.slice(-2);
    if (/^(yes|no)$/i.test(yn[1]) && /^(yes|no)$/i.test(yn[0])) p.edge = /^yes$/i.test(yn[1]);
    const dm = tok.find(x => /^[0-9a-f]{6}-[0-9a-f]{6}$/i.test(x));
    if (dm) p.dsgBridge = normMac(dm);
    p.key = normPort(p.port);
    return p;
  }

  function parseStp(lines) {
    const res = { protocol: '', enabled: null, instances: {} };
    let inst = null, ctx = '', lastInstHeader = '';
    const getInst = id => (res.instances[id] ||= { id, rootPrio: null, rootMac: '', bridgePrio: null, bridgeMac: '', rootPort: '', rootCost: null,
      isRoot: false, tcCount: null, tcLast: '', tcLastSec: null, tcFrom: '', regionalRootMac: '', ports: {} });
    const cur = () => inst || (inst = getInst('MST0'));
    let dPort = null, wantCounters = false;
    const dp = name => { const I = cur(), k = normPort(name); return (I.ports[k] ||= { port: name, key: k, role: null, state: null, cost: null, edge: null, bpduTx: null, bpduRx: null, tcnTx: null, tcnRx: null }); };
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if (!t) continue;
      if ((m = t.match(/Spanning tree status\s*:\s*(\w+)(?:\s+Protocol\s*:\s*(\S+))?/i))) { res.enabled = /enabled/i.test(m[1]); if (m[2]) res.protocol = m[2]; continue; }
      if ((m = t.match(/Spanning tree enabled protocol\s+(\S+)/i))) { res.protocol ||= m[1]; res.enabled = true; continue; }
      if ((m = t.match(/^(?:Force Version|Protocol)\s*:\s*(\S+)/i))) { res.protocol ||= m[1]; continue; }
      if ((m = t.match(/^STP Enabled\s*:\s*(\w+)/i))) { res.enabled = /yes/i.test(m[1]); continue; }
      if ((m = t.match(/^(?:#+\s*)?(MST\s*\d+|VLAN\d+)\b(?!\s+is executing)(?:\s|$)/i)) && !/:/.test(t.slice(0, 12))) { inst = getInst(normInst(m[1])); ctx = ''; continue; }
      if ((m = t.match(/^Instance(?: ID)?\s*:?\s*(\d+)\s*$/i)) || (m = t.match(/^Instance Information\s*(\d+)/i))) { inst = getInst('MST' + m[1]); ctx = ''; continue; }
      if ((m = t.match(/^(VLAN\d+|MST\d+) is executing/i))) { inst = getInst(normInst(m[1])); ctx = ''; continue; }
      const I = cur();
      if (/^Root ID\b/i.test(t)) ctx = 'root';
      else if (/^Bridge ID\b/i.test(t)) ctx = 'bridge';
      if ((m = t.match(/^(?:Root ID|Bridge ID)\s+Priority\s*:?\s*(\d+)/i))) { if (ctx === 'root') I.rootPrio = +m[1]; else I.bridgePrio = +m[1]; continue; }
      if ((m = t.match(/^(?:MAC-Address|Address)\s*:?\s*([0-9a-f.:\-]{12,17})/i))) { if (ctx === 'root') I.rootMac = normMac(m[1]); else if (ctx === 'bridge') I.bridgeMac = normMac(m[1]); continue; }
      if ((m = t.match(/^Cost\s+(\d+)/)) && ctx === 'root') { I.rootCost = +m[1]; continue; }
      if ((m = t.match(/^Port\s+\d+\s+\(([^)]+)\)/)) && ctx === 'root') { I.rootPort = m[1]; continue; }
      if (/This bridge is the root/i.test(t)) { I.isRoot = true; continue; }
      // cisco 'show spanning-tree mst' style
      if ((m = t.match(/^Bridge\s+address\s+(\S+)\s+priority\s+(\d+)/i))) { I.bridgeMac = normMac(m[1]); I.bridgePrio = +m[2]; continue; }
      if ((m = t.match(/^Root\s+address\s+(\S+)\s+priority\s+(\d+)/i))) { I.rootMac = normMac(m[1]); I.rootPrio = +m[2]; continue; }
      if ((m = t.match(/^Root\s+this switch/i))) { I.isRoot = true; continue; }
      if ((m = t.match(/^port\s+(\S+)\s+path cost\s+(\d+)/i))) { I.rootPort = m[1]; I.rootCost = +m[2]; continue; }
      // key : value styles (ProVision, FortiSwitch)
      if ((m = t.match(/^(?:CST )?Root MAC Address\s*:\s*(\S+)/i))) { I.rootMac = normMac(m[1]); continue; }
      if ((m = t.match(/^(?:CST )?Root Priority\s*:\s*(\d+)/i))) { I.rootPrio = +m[1]; continue; }
      if ((m = t.match(/^(?:CST )?Root Path ?cost\s*:\s*(\d+)/i))) { I.rootCost = +m[1]; continue; }
      if ((m = t.match(/^(?:CST |Active )?Root Port\s*:\s*(\S+)/i))) { if (!/this switch|none|^0$/i.test(m[1])) I.rootPort = m[1]; continue; }
      if ((m = t.match(/^IST Regional Root MAC Address\s*:\s*(\S+)|^Regional Root MAC Address\s*:\s*(\S+)/i))) { I.regionalRootMac = normMac(m[1] || m[2]); continue; }
      if ((m = t.match(/^(?:Switch|Bridge) Priority\s*:\s*(\d+)/i))) { I.bridgePrio = +m[1]; continue; }
      if ((m = t.match(/^(?:Switch|This Bridge) MAC Address\s*:\s*(\S+)/i))) { I.bridgeMac = normMac(m[1]); continue; }
      // topology changes
      if ((m = t.match(/Number of topology changes\s*:?\s*(\d+)(?:\s+last change occurred\s+(\S+)\s+ago)?/i))) {
        I.tcCount = +m[1]; if (m[2]) { I.tcLast = m[2]; I.tcLastSec = parseDur(m[2]); } continue;
      }
      if ((m = t.match(/^Topology Change Count\s*:\s*(\d+)/i)) || (m = t.match(/^Topology changes?\s*(?:count)?\s*:\s*(\d+)/i))) { I.tcCount = +m[1]; continue; }
      if ((m = t.match(/Last topology change occurred\s*:\s*(.+?)\s*(?:ago)?$/i)) || (m = t.match(/^Time Since Last Change\s*:\s*(.+)$/i))) { I.tcLast = m[1]; I.tcLastSec = parseDur(m[1]); continue; }
      if ((m = t.match(/^from\s+(\S+)/i)) && I.tcCount != null && !I.tcFrom) { I.tcFrom = m[1]; continue; }
      // cisco detail port lines: "Port 49 (GigabitEthernet1/0/49) of VLAN0001 is root forwarding"
      if ((m = t.match(/^Port \d+ \(([^)]+)\) of (\S+) is (\w+) (\w+)/i))) {
        const ii = getInst(normInst(m[2])); const k = normPort(m[1]);
        ii.ports[k] ||= { port: m[1], key: k, role: ROLE[m[3].toLowerCase()] || m[3], state: STATE[m[4].toLowerCase()] || m[4] };
        continue;
      }
      // ProVision 'show spanning-tree detail' blocks
      if ((m = t.match(/^Port\s*:\s*(\S+)$/i))) { dPort = m[1]; wantCounters = false; continue; }
      if (dPort && (m = t.match(/^OperEdgePort\s*:\s*(Yes|No)/i))) { dp(dPort).edge = /yes/i.test(m[1]); continue; }
      if (dPort && (m = t.match(/^Status\s*:\s*(Up|Down)/i))) { const x = dp(dPort); if (!x.state && /down/i.test(m[1])) x.state = 'Down'; continue; }
      if (dPort && /TCN\s+TCN/i.test(t)) { wantCounters = true; continue; }
      if (dPort && wantCounters && (m = t.match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/))) {
        const x = dp(dPort); x.bpduTx = +m[1] + +m[3]; x.bpduRx = +m[2] + +m[4]; x.tcnTx = +m[5]; x.tcnRx = +m[6]; wantCounters = false; continue;
      }
      if (dPort && /^\S[^:]*:\s/.test(t)) continue;   // other detail key/values
      // port table rows
      const p = parsePortRow(t);
      if (p) {
        const prev = I.ports[p.key];
        I.ports[p.key] = prev ? Object.assign(prev, Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== ''))) : p;
      }
    }
    for (const I of Object.values(res.instances)) {
      if (I.rootMac && I.bridgeMac && I.rootMac === I.bridgeMac) I.isRoot = true;
      // infer roles where the table has none (old ProVision)
      for (const p of Object.values(I.ports)) {
        if (p.role || !p.state) continue;
        if (I.rootPort && normPort(I.rootPort) === p.key && !I.isRoot) p.role = 'Root';
        else if (p.state === 'Disabled' || p.state === 'Down') p.role = 'Disabled';
        else if (p.state === 'Blocking') p.role = 'Alternate';
        else p.role = 'Designated';
      }
      if (!I.rootPort) { const rp = Object.values(I.ports).find(p => p.role === 'Root'); if (rp) I.rootPort = rp.port; }
      if (I.isRoot) I.rootPort = '';
    }
    return res;
  }

  function mergeStp(a, b) {   // b fills gaps in a
    if (!a) return b; if (!b) return a;
    a.protocol ||= b.protocol; if (a.enabled == null) a.enabled = b.enabled;
    for (const [id, bi] of Object.entries(b.instances)) {
      const ai = a.instances[id];
      if (!ai) { a.instances[id] = bi; continue; }
      for (const [k, v] of Object.entries(bi)) if (k !== 'ports' && (ai[k] == null || ai[k] === '' || ai[k] === false) && v != null && v !== '') ai[k] = v;
      for (const [pk, pv] of Object.entries(bi.ports)) {
        if (!ai.ports[pk]) ai.ports[pk] = pv;
        else for (const [k, v] of Object.entries(pv)) if (ai.ports[pk][k] == null && v != null) ai.ports[pk][k] = v;
      }
    }
    return a;
  }

  function parseStpSummaryRoot(lines, stp) {   // AOS-CX "show spanning-tree summary root"
    for (const l of lines) {
      const m = l.trim().match(/^(\d+)\s+(\d+)\s+([0-9a-f:]{17})\s+(\d+)\s+\d+\s+\d+\s+\d+\s*(\S*)$/i);
      if (m) {
        const id = 'MST' + m[1]; const I = stp.instances[id] || stp.instances['VLAN' + m[1]];
        if (I) { if (I.rootCost == null) I.rootCost = +m[4]; if (!I.rootPort && m[5]) I.rootPort = m[5]; }
      }
    }
  }

  function parseMstCfg(lines) {
    const r = {};
    for (const l0 of lines) {
      let m;
      const l = l0.replace(/(\d+)\s+to\s+(\d+)/gi, '$1-$2');   // Comware: "10 to 20"
      if ((m = l.match(/(?:MST config ID|Configuration Name|config name|Region name)\s*:\s*(\S+)/i))) r.region = m[1];
      if ((m = l.match(/(?:MST config revision|Configuration Revision|revision|Revision level)\s*:\s*(\d+)/i))) r.revision = m[1];
      if ((m = l.match(/digest\s*:\s*(\S+)/i))) r.digest = m[1].toLowerCase();
      // instance → VLAN table ("1   10,20-30")
      if ((m = l.match(/^\s*(?:MST|Instance\s*)?0*(\d{1,2})\s+(\d[\d,\- ]*)\s*$/i)) && +m[1] > 0 && +m[1] <= 64) (r.instances ||= {})['MST' + (+m[1])] = m[2].replace(/\s+/g, '');
    }
    return r;
  }

  // ---------------------------------------------------------------- LLDP / CDP
  function parseColumns(lines, headerRe) {
    const out = [];
    const hi = lines.findIndex(l => headerRe.test(l));
    if (hi < 0) return out;
    const header = lines[hi].replace(/\|/g, ' ');
    const cols = []; const re = /\S+/g; let m;
    while ((m = re.exec(header))) cols.push({ name: m[0].toLowerCase(), start: m.index });
    for (let i = hi + 1; i < lines.length; i++) {
      const l = lines[i].replace(/\|/g, ' ');
      if (!l.trim() || /^[\s\-=_+]+$/.test(l)) continue;
      if (/^\s*(total|capability|device id|#)/i.test(l)) continue;
      const row = {};
      cols.forEach((c, j) => {
        const start = j === 0 ? 0 : c.start; const end = j + 1 < cols.length ? cols[j + 1].start : undefined;
        row[c.name] = l.slice(start, end).trim();
      });
      // re-align if the first column overflowed into the next one
      const first = l.trim().split(/\s+/)[0];
      if (row[cols[0].name] !== first) row[cols[0].name] = first;
      out.push(row);
    }
    return out;
  }

  function lldpFromSummary(lines, vendor) {
    const res = [];
    // AOS-CX
    let rows = parseColumns(lines, /LOCAL-PORT\s+CHASSIS-ID/i);
    if (rows.length) {
      for (const r of rows) if (PORT_TOKEN.test(r['local-port'] || '')) res.push({ local: r['local-port'], chassis: r['chassis-id'], portId: r['port-id'], portDesc: r['port-desc'], sysName: r['sys-name'], ttl: r.ttl });
      return res;
    }
    // ProVision
    rows = parseColumns(lines, /LocalPort\s*\|?\s*ChassisId/i);
    if (rows.length) {
      for (const r of rows) if (r.localport && PORT_TOKEN.test(r.localport)) res.push({ local: r.localport, chassis: r.chassisid, portId: r.portid, portDesc: r.portdescr, sysName: r.sysname });
      return res;
    }
    // FortiSwitch neighbors-summary
    for (const l of lines) {
      const m = l.trim().match(/^(\S+)\s+(Up|Down)\s+(\S+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)/i);
      if (m && /up/i.test(m[2])) res.push({ local: m[1], sysName: m[3], ttl: m[4], caps: m[5], portId: m[7] });
    }
    if (res.length) return res;
    // Cisco 'show lldp neighbors' / 'show cdp neighbors' summary (Device ID first)
    for (const l of lines) {
      const m = l.match(/^(\S+)\s+((?:Gi|Te|Fa|Twe|Fo|Hu|Eth|Po)\S+)\s+(\d+)\s+([A-Z,\s]*?)\s+(\S+)\s*$/);
      if (m) res.push({ sysName: m[1], local: m[2], ttl: m[3], caps: m[4], portId: m[5] });
    }
    return res;
  }

  const KEYMAP = [
    [/^(local intf|local port|localport|interface|port)$/, 'local'],
    [/^(system name|neighbor chassis-name|sysname|device id|neighbor system-name)$/, 'sysName'],
    [/^(chassis id|neighbor chassis-id|chassisid|chassis-id)$/, 'chassis'],
    [/^(port id|neighbor port-id|portid|port id \(outgoing port\))$/, 'portId'],
    [/^(port description|neighbor port-desc|portdescr|port-desc)$/, 'portDesc'],
    [/^(ip|ip address|ipv4 address|neighbor management-address|management address|mgmt address|address)$/, 'mgmt'],
    [/^(system capabilities enabled|chassis capabilities enabled|enabled capabilities|capabilities)$/, 'caps'],
    [/^(system capabilities|system capabilities supported|chassis capabilities available)$/, 'capsSupported'],
    [/^(platform|system description|system descr|neighbor system-description|neighbor chassis-description)$/, 'platform'],
  ];
  function lldpFromDetail(lines) {
    const res = []; let cur = null, nxl = false;
    const flush = () => { if (cur && cur.local && (cur.sysName || cur.chassis)) res.push(cur); };
    for (const raw of lines) {
      let t = raw.trim(); let m;
      if (!t) continue;
      if ((m = t.match(/^Neighbor learned on port\s+(\S+)/i))) { flush(); cur = { local: m[1] }; continue; }
      // Comware: "LLDP neighbor-information of port 49[Ten-GigabitEthernet1/0/49]:", then one block per neighbour index
      if ((m = t.match(/^LLDP neighbor-information of port\s+\S*?\[([^\]]+)\]/i))) { flush(); cur = { local: m[1].trim() }; continue; }
      if ((m = t.match(/^(?:LLDP )?neighbor index\s*:\s*(\d+)/i))) { if (cur && (cur.sysName || cur.chassis)) { const l = cur.local; flush(); cur = { local: l }; } continue; }
      if ((m = t.match(/^(ChassisID|PortID)\/subtype\s*:\s*(.+)$/i))) { cur ||= {}; const v = m[2].trim().replace(/\/(MAC address|Interface name|Interface alias|Locally assigned|Network address.*|Port component|Chassis component|Agent circuit ID)$/i, ''); if (/^chassis/i.test(m[1])) cur.chassis ||= v; else cur.portId ||= v; continue; }
      if ((m = t.match(/^Interface:\s*([^,]+),\s*Port ID \(outgoing port\):\s*(\S+)/i))) { cur ||= {}; cur.local = m[1].trim(); cur.portId = m[2]; continue; }
      if ((m = t.match(/^Platform:\s*([^,]+),\s*Capabilities:\s*(.+)$/i))) { cur ||= {}; cur.platform = m[1].trim(); cur.caps = m[2].trim(); continue; }
      if ((m = t.match(/^IP(?:v4)? address:\s*(\d+\.\d+\.\d+\.\d+)/i)) || (m = t.match(/^IP:\s*(\d+\.\d+\.\d+\.\d+)/i)) || (m = t.match(/^IPv4\s+(\d+\.\d+\.\d+\.\d+)/i))) { if (cur && !cur.mgmt) cur.mgmt = m[1]; continue; }
      m = t.match(/^([A-Za-z][\w \-()\/]*?)\s*:\s*(.*)$/);
      if (!m) continue;
      const key = m[1].toLowerCase().replace(/\s+/g, ' ').trim(); const val = m[2].trim();
      if (key === 'local port id' && cur && cur.chassis && !cur.local) { cur.local = val; nxl = true; continue; }   // NX-OS: after the chassis and port ID
      const map = KEYMAP.find(([re]) => re.test(key));
      if (!map) continue;
      const f = map[1];
      if (key === 'chassis id' && cur && cur.chassis && cur.local && nxl) { flush(); cur = { chassis: val }; continue; }
      if (f === 'local' || (f === 'sysName' && key === 'device id')) {
        if (f === 'sysName') { flush(); cur = { sysName: val }; continue; }
        if (key === 'port' && cur && cur.local && !cur.sysName) { cur.local = val; continue; }
        flush(); cur = { local: val }; continue;
      }
      if (!cur) cur = {};
      if (f === 'mgmt') { const ip = val.match(/\d+\.\d+\.\d+\.\d+/); if (ip && !cur.mgmt) cur.mgmt = ip[0]; continue; }
      if (!cur[f] && val) cur[f] = val;
    }
    flush();
    return res;
  }

  function mergeLldp(list) {
    const out = [];
    for (const n of list) {
      if (!n.local) continue;
      const key = normPort(n.local), mac = normMac(n.chassis), nm = shortName((n.sysName || '').replace(/\.\.\.$/, ''));
      // same local port + same chassis, or names where one is the truncated form of the other -> one neighbour
      const ex = out.find(o => o.key === key && ((mac && o.chassisMac === mac) || ((!mac || !o.chassisMac) && (!o._nm || !nm || o._nm.startsWith(nm) || nm.startsWith(o._nm)))));
      if (ex) {
        for (const [f, v] of Object.entries(n)) {
          if (!v) continue;
          if (f === 'sysName' || f === 'portDesc') { if (!ex[f] || /\.\.\.$/.test(ex[f]) || (String(v).length > String(ex[f]).length && !/\.\.\.$/.test(v))) ex[f] = v; }
          else if (!ex[f]) ex[f] = v;
        }
        if (mac) ex.chassisMac = mac;
        ex._nm = shortName((ex.sysName || '').replace(/\.\.\.$/, ''));
      } else out.push({ ...n, key, chassisMac: mac, _nm: nm });
    }
    return out.map(n => { const { _nm, ...r } = n; if (/^\d{3,}$/.test(r.portId || '') && /^(ge|xe|et|mge)-\d+\/\d+\/\d+/.test(r.portDesc || '')) r.portId = r.portDesc;   // Junos sends its SNMP index as the port ID
      return { ...r, isSwitch: (/\b(B|Bridge|Switch)\b/i.test(n.caps || '') || (/^[A-Z]{1,6}$/.test(n.caps || '') && n.caps.includes('B'))) && !/WLAN|Phone|Station/i.test(n.caps || '') }; });
  }

  // ---------------------------------------------------------------- version / system
  function parseSystem(lines) {
    const r = {}; const t = lines.join('\n'); let m;
    if ((m = t.match(/Product Name\s*:\s*(.+)/i))) {
      const pn = m[1].trim(), mm = pn.match(/^(J[L\d]\d{3}[A-Z]|R\d[A-Z]\d{2}[A-Z]|S\d[A-Z]\d{2}[A-Z])\s+(.+)$/);
      if (mm) { r.model = mm[1]; r.productName = mm[2].replace(/\bSwch\b/, 'Switch'); } else r.model = pn;
    }
    if ((m = t.match(/^\s*Model number\s*:\s*(\S+)/im)) || (m = t.match(/cisco\s+(\S+)\s+\([^)]*\)\s+processor/i))) r.model = m[1];
    if ((m = t.match(/Version\s*:\s*(FortiSwitch-\S+)\s+(\S+)/i))) { r.model = m[1]; r.version = m[2]; }
    if ((m = t.match(/Cisco IOS.*Version\s+([^,\s]+)/i)) || (m = t.match(/ArubaOS-CX Version\s*:\s*(\S+)/i)) || (m = t.match(/Software revision\s*:\s*(\S+)/i))) r.version = m[1];
    if ((m = t.match(/uptime is\s+(.+)/i)) || (m = t.match(/Up ?Time\s*:\s*(.+?)(?:\s{2,}|$)/im)) || (m = t.match(/^\s*Uptime\s*:\s*(.+)/im))) { r.uptime = m[1].trim(); r.uptimeSec = parseDur(m[1]); }
    if ((m = t.match(/Serial Number\s*:\s*(\S+)/i)) || (m = t.match(/System Serial Number\s*:\s*(\S+)/i)) || (m = t.match(/Serial-Number\s*:\s*(\S+)/i))) r.serial = m[1];
    if ((m = t.match(/(?:Base MAC Addr(?:ess)?|System MAC|Base Ethernet MAC Address)\s*:\s*(\S+)/i))) r.baseMac = normMac(m[1]);
    if ((m = t.match(/Hostname\s*:\s*(\S+)/i))) r.hostname = m[1];
    // Cisco NX-OS: "NXOS: version 9.3(8)" (older: "system:    version 6.0(2)"), "cisco Nexus9000 C93180YC-EX chassis"
    if (/NX-?OS|Nexus/i.test(t)) {
      if ((m = t.match(/^\s*(?:NXOS|system|kickstart):\s+version\s+(\S+)/im))) r.version = 'NX-OS ' + m[1];
      if ((m = t.match(/^\s*cisco\s+(Nexus\S*(?:\s+\S+)??)\s+(?:\([^)]*\)\s+)?chassis/im))) r.model = m[1];
      if ((m = t.match(/Processor Board ID\s+(\S+)/i))) r.serial = m[1];
      if ((m = t.match(/Device name\s*:\s*(\S+)/i))) r.hostname = m[1];
    }
    // Comware: "H3C Comware Software, Version 7.1.064, Release 3208P05" / "HPE FF 5940 48XGT 6QSFP+ Switch uptime is …";
    // "display device manuinfo": DEVICE_NAME, DEVICE_SERIAL_NUMBER, MAC_ADDRESS (first slot)
    if ((m = t.match(/Comware Software,?\s+Version\s+([\d.]+),\s*(?:Release|ESS|Feature)\s+(\S+)/i))) r.version = m[1] + ', Release ' + m[2];
    if ((m = t.match(/^\s*(?:H3C|HPE?|HP)\s+(.+?)\s+uptime is/im))) r.model ||= m[1].replace(/\s+with\s+.*$/i, '').trim();
    if ((m = t.match(/^\s*DEVICE_NAME\s*:\s*(.+?)\s*$/im))) r.model = m[1];
    if ((m = t.match(/^\s*DEVICE_SERIAL_NUMBER\s*:\s*(\S+)/im))) r.serial = m[1];
    if ((m = t.match(/^\s*MAC_ADDRESS\s*:\s*(\S+)/im))) r.baseMac ||= normMac(m[1]);
    return r;
  }


  // ---------------------------------------------------------------- interface status / counters / optics
  const num = x => { if (x == null) return null; const v = String(x).replace(/,/g, ''); return /^-?\d+(\.\d+)?$/.test(v) ? +v : null; };
  const FIBER = /SFP|SX|LX|SR\b|LR\b|ER\b|ZR|fiber|fibre|10GBASE|1000BASE-[SLZE]|BiDi|XFP|QSFP/i;
  function parseIfStatus(lines, ifs) {
    const get = p => (ifs[normPort(p)] ||= { port: p });
    for (const raw of lines) {
      const t = raw.trim(); let m;
      // ProVision 'show interfaces brief'
      if ((m = t.match(/^([A-Za-z]?\d+[\w\/]*)\s+(\S+)\s*\|\s*(Yes|No)\s+(Yes|No)\s+(Up|Down)\s+(\S+)/i))) {
        const o = get(m[1]); o.type = m[2]; o.enabled = /yes/i.test(m[4]); o.link = m[5].toLowerCase(); o.mode = m[6];
        o.duplex = /HDx/i.test(m[6]) ? 'half' : /FDx/i.test(m[6]) ? 'full' : ''; o.speed = (m[6].match(/^(\d+)/) || [])[1] || ''; continue;
      }
      // Cisco 'show interfaces status'
      if ((m = t.match(/^((?:Gi|Te|Fa|Twe|Tw|Fo|Hu|Et|Ap)\S*)\s+(.*?)\s*(connected|notconnect|notconnec|disabled|err-disabled|inactive|monitoring|sfpAbsent|xcvrAbsen|xcvrInval|noOperMem|channelDo|suspended|suspnd|linkFlapE|bpduGuard|errDisabl|down)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/))) {
        const o = get(m[1]); o.link = m[3] === 'connected' ? 'up' : 'down'; o.state = /^(errDisabl|bpduGuard|linkFlapE)$/.test(m[3]) ? 'err-disabled' : m[3]; o.duplex = /half/i.test(m[5]) ? 'half' : /full/i.test(m[5]) ? 'full' : '';
        o.speed = m[6].replace(/^a-/, ''); o.type = m[7].trim(); continue;
      }
      // FortiSwitch 'diagnose switch physical-ports summary': portname status tpid vlan duplex speed flags discard
      if ((m = t.match(/^(port\d+|\S+?)\s+(up|down)\s+[0-9a-f]{4}\s+(\d+)\s+(full|half|-+)\s+(\S+)/i)) && !/^(portname|_+)/i.test(t)) {
        const o = get(m[1]); o.link = m[2].toLowerCase(); o.duplex = /full|half/i.test(m[4]) ? m[4].toLowerCase() : ''; o.speed = m[5] === '-' ? '' : m[5]; continue;
      }
      // AOS-CX 'show interface brief'
      if ((m = t.match(/^(\d+\/\d+\/\d+|lag\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(yes|no)\s+(up|down)\s+(.*?)\s+(\d+|--|auto)\s*(.*)$/i))) {
        const o = get(m[1]); o.link = m[6].toLowerCase(); o.type = m[4]; o.speed = m[8] === '--' ? '' : m[8]; o.enabled = /yes/i.test(m[5]);
        if (m[7] && !/^--$/.test(m[7].trim())) o.reason = m[7].trim(); continue;
      }
    }
  }
  function parseIfCounters(lines, ifs) {
    let o = null, cx = false;
    const get = p => (ifs[normPort(p)] ||= { port: p });
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if (!t) continue;
      // block headers
      if ((m = raw.match(/^(\S+) is (up|down|administratively down)(?:, line protocol is (\w+))?/i)) && !/^\s/.test(raw)) { o = get(m[1]); o.link = /^up/i.test(m[2]) && (!m[3] || /up/i.test(m[3])) ? 'up' : 'down'; cx = false; continue; }
      if ((m = t.match(/^Interface (\S+) is (up|down)/i))) { o = get(m[1]); o.link = m[2].toLowerCase(); cx = true; continue; }
      if ((m = t.match(/Port Counters for port (\S+)/i))) { o = get(m[1]); cx = false; continue; }
      if (!o) continue;
      // Cisco IOS
      if ((m = t.match(/^(\d+) packets input, (\d+) bytes/))) { o.rxPkts = +m[1]; o.rxBytes = +m[2]; continue; }
      if ((m = t.match(/^(\d+) packets output, (\d+) bytes/))) { o.txPkts = +m[1]; o.txBytes = +m[2]; continue; }
      if ((m = t.match(/^(\d+) input errors, (\d+) CRC/))) { o.inErrors = +m[1]; o.crc = +m[2]; continue; }
      if ((m = t.match(/^(\d+) output errors/))) { o.outErrors = +m[1]; continue; }
      // Cisco NX-OS
      if ((m = t.match(/^(\d+) (input|output) packets\s+(\d+) bytes/))) { const d = m[2] === 'input' ? 'rx' : 'tx'; o[d + 'Pkts'] = +m[1]; o[d + 'Bytes'] = +m[3]; continue; }
      if ((m = t.match(/^\d+ runts\s+\d+ giants\s+(\d+) CRC/))) { o.crc = +m[1]; continue; }
      if ((m = t.match(/^(\d+) (input|output) errors?\s/))) { o[m[2] === 'input' ? 'inErrors' : 'outErrors'] = +m[1]; continue; }
      if ((m = t.match(/^(\d+) (input|output) discard/)) || (m = t.match(/(\d+) (output) discard/))) { o[m[2] === 'input' ? 'rxDrops' : 'txDrops'] = +m[1]; continue; }
      if ((m = t.match(/Input queue: \d+\/\d+\/(\d+)\/\d+.*?Total output drops: (\d+)/))) { o.rxDrops = +m[1]; o.txDrops = +m[2]; continue; }
      if ((m = t.match(/^(Full|Half|Auto)[- ]duplex, ([^,]+)/i))) { o.duplex = /half/i.test(m[1]) ? 'half' : 'full'; o.speed = m[2]; continue; }
      if ((m = t.match(/media type is (.+)$/i))) { o.type = m[1]; continue; }
      if ((m = t.match(/^Description:\s*(.+)$/i))) { o.desc = m[1]; continue; }
      // AOS-CX statistics table: "Bytes  <rx> <tx> <total>"
      if (cx) {
        if ((m = t.match(/^Bytes\s+([\d,]+)\s+([\d,]+)/i))) { o.rxBytes = num(m[1]); o.txBytes = num(m[2]); continue; }
        if ((m = t.match(/^Packets\s+([\d,]+)\s+([\d,]+)/i))) { o.rxPkts = num(m[1]); o.txPkts = num(m[2]); continue; }
        if ((m = t.match(/^Dropped\s+([\d,]+|n\/a)\s+([\d,]+|n\/a)/i))) { o.rxDrops = num(m[1]); o.txDrops = num(m[2]); continue; }
        if ((m = t.match(/^Errors\s+([\d,]+|n\/a)\s+([\d,]+|n\/a)/i))) { o.inErrors = num(m[1]); o.outErrors = num(m[2]); continue; }
        if ((m = t.match(/^CRC\/FCS\s+([\d,]+)/i))) { o.crc = num(m[1]); continue; }
        if ((m = t.match(/^Speed\s+(\d+)\s*Mb\/s/i))) { o.speed = m[1]; continue; }
        if ((m = t.match(/^Description\s*:?\s*(.+)$/i))) { o.desc ||= m[1]; continue; }
        if ((m = t.match(/(half|full)[- ]duplex/i))) { o.duplex = m[1].toLowerCase(); continue; }
      }
      // ProVision per-port detail (two columns per line)
      if ((m = t.match(/Bytes Rx\s*:\s*([\d,]+)\s+Bytes Tx\s*:\s*([\d,]+)/i))) { o.rxBytes = num(m[1]); o.txBytes = num(m[2]); continue; }
      if ((m = t.match(/FCS Rx\s*:\s*([\d,]+)\s+Drops Tx\s*:\s*([\d,]+)/i))) { o.crc = num(m[1]); o.txDrops = num(m[2]); continue; }
      if ((m = t.match(/Total Rx Errors\s*:\s*([\d,]+)/i))) { o.inErrors = num(m[1]); continue; }
      if ((m = t.match(/Discard Rx\s*:\s*([\d,]+)/i))) { o.rxDrops = num(m[1]); continue; }
      if ((m = t.match(/Late Colln Tx\s*:\s*([\d,]+)/i))) { o.lateColl = num(m[1]); continue; }
      if ((m = t.match(/Link Status\s*:\s*(Up|Down)/i))) { o.link = m[1].toLowerCase(); continue; }
      if ((m = t.match(/^Name\s*:\s*(.*)$/i))) { if (m[1].trim()) o.desc ||= m[1].trim(); continue; }
    }
  }
  function parseOptics(lines, ifs) {
    let o = null;
    const get = p => (ifs[normPort(p)] ||= { port: p });
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if (!t) continue;
      // Cisco table: "Gi1/0/49   32.1  3.28  6.2  -2.4  -3.1"
      if ((m = t.match(/^((?:Gi|Te|Twe|Tw|Fo|Hu|Et)\S*)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+|N\/A)\s+(-?[\d.]+|N\/A)/))) {
        const x = get(m[1]); x.fiber = true; x.txPower = num(m[5]); x.rxPower = num(m[6]); x.temp = num(m[2]); continue;
      }
      // Cisco NX-OS "show interface transceiver details": the port name alone on a line, then its values
      if ((m = t.match(/^(Ethernet\d\S*)$/))) { o = get(m[1]); continue; }
      if (o && /^transceiver is present/i.test(t)) { o.fiber = true; continue; }
      if (o && (m = t.match(/^type is (\S.*)$/i))) { o.xcvr = m[1]; if (/base-?(T|CU|CR)/i.test(m[1])) o.fiber = false; continue; }
      if (o && (m = t.match(/^(Tx|Rx) Power\s+(?:(-?\d+(?:\.\d+)?) dBm|N\/A)/))) { if (m[2]) o[m[1] === 'Tx' ? 'txPower' : 'rxPower'] = +m[2]; continue; }
      if ((m = t.match(/^(?:Transceiver in|Transceiver information for|Port)\s*:?\s*(\S+)\s*$/i)) || (m = t.match(/^Interface(?: Name)?\s*:\s*(\S+)/i))) { o = get(m[1]); o.fiber = true; continue; }
      if (!o) continue;
      if ((m = t.match(/^(?:Type|Transceiver Type|Media Type)\s*:\s*(.+)$/i))) { o.xcvr = m[1].trim(); continue; }
      if ((m = t.match(/rx[ _-]?(?:optical )?power[^:]*:?[^\n]*?(-?\d+(?:\.\d+)?)\s*dBm/i))) { o.rxPower = +m[1]; continue; }
      if ((m = t.match(/tx[ _-]?(?:optical )?power[^:]*:?[^\n]*?(-?\d+(?:\.\d+)?)\s*dBm/i))) { o.txPower = +m[1]; continue; }
      if ((m = t.match(/^(?:Rx Power|Rx power)\s*\(dBm\)\s*:?\s*(-?[\d.]+)/i))) { o.rxPower = +m[1]; continue; }
      if ((m = t.match(/^(?:Tx Power|Tx power)\s*\(dBm\)\s*:?\s*(-?[\d.]+)/i))) { o.txPower = +m[1]; continue; }
      if ((m = t.match(/^Temperature\s*:?\s*(-?[\d.]+)\s*C/i))) { o.temp = +m[1]; continue; }
    }
  }
  /** red/amber flags for one interface – what an engineer should look at */
  function flagIf(o) {
    const f = [];
    const up = o.link === 'up' || o.rxBytes > 0;
    // CRC/FCS, input and output errors: below 1 000 since boot is normal background noise - no flag
    if (o.crc >= 1000) f.push({ sev: o.crc >= 10000 ? 'crit' : 'warn', t: `${o.crc.toLocaleString('en-US')} CRC/FCS errors – check cable, patch, SFP or duplex` });
    if (o.inErrors >= 1000 && !(o.crc > 0 && o.inErrors === o.crc)) f.push({ sev: o.inErrors >= 10000 ? 'crit' : 'warn', t: `${o.inErrors.toLocaleString('en-US')} input errors` });
    if (o.outErrors >= 1000) f.push({ sev: o.outErrors >= 10000 ? 'crit' : 'warn', t: `${o.outErrors.toLocaleString('en-US')} output errors` });
    if (o.lateColl > 0) f.push({ sev: 'crit', t: `${o.lateColl} late collisions – duplex mismatch?` });
    if (o.duplex === 'half' && up) f.push({ sev: 'crit', t: 'half duplex – duplex mismatch or bad cable' });
    const drops = (o.rxDrops || 0) + (o.txDrops || 0), pk = (o.rxPkts || 0) + (o.txPkts || 0);
    if (drops > 0 && (pk ? drops / pk > 0.001 : drops > 1000)) f.push({ sev: drops / Math.max(pk, 1) > 0.01 ? 'crit' : 'warn', t: `${drops.toLocaleString('en-US')} drops${pk ? ` (${(100 * drops / pk).toFixed(2)} % of packets)` : ''} – congestion or buffer issue` });
    if (o.rxPower != null && up) {
      if (o.rxPower <= -40) f.push({ sev: 'crit', t: `no light received (Rx ${o.rxPower} dBm)` });
      else if (o.rxPower < -16) f.push({ sev: 'crit', t: `Rx power ${o.rxPower} dBm is very low – clean/replace fibre or optic` });
      else if (o.rxPower < -12) f.push({ sev: 'warn', t: `Rx power ${o.rxPower} dBm is low – margin is small` });
      else if (o.rxPower > 1) f.push({ sev: 'warn', t: `Rx power ${o.rxPower} dBm is high – attenuator needed on short single-mode links?` });
    }
    if (o.txPower != null && up && o.txPower < -9) f.push({ sev: o.txPower < -12 ? 'crit' : 'warn', t: `Tx power ${o.txPower} dBm is low – optic may be failing` });
    if (o.reason && /err|disab|block|fault/i.test(o.reason)) f.push({ sev: 'warn', t: o.reason });
    if (o.state === 'err-disabled') f.push({ sev: 'crit', t: 'err-disabled' });
    return f;
  }

  // ---------------------------------------------------------------- stacking / VSF and MC-LAG / VSX
  function cfgLines(secs) { const o = []; for (const s of secs) if (/^(show running-config|show run|show|display current-configuration)$/.test(s.cmd)) for (const l of s.lines) o.push(l); return o; }   // no push(...lines): a big config has more lines than a call may have arguments
  /** a stack is only reported when one switch has interfaces of more than one member: 1/1/1 + 2/1/1, 1/24 + 2/24, Gi1/0/1 + Gi2/0/1 */
  function stackInfo(secs, vendor, out) {
    if (vendor === 'voss' || vendor === 'juniper') return null;   // slot/port numbers; Junos: "show virtual-chassis" decides
    const names = new Set([...Object.keys(out.ports || {}), ...Object.keys(out.ifs || {})]);
    const members = new Set();
    for (const p of names) {
      const n = String(p).trim(); let m;
      if ((m = n.match(/^(\d+)\/\d+\/\d+$/))) members.add(+m[1]);                       // AOS-CX VSF: 2/1/1
      else if ((m = n.match(/^(\d+)\/[A-Z]?\d+$/i)) && vendor !== 'cisco') members.add(+m[1]);   // ProVision stacking / VSF: 2/24, 2/A1
      else if (vendor === 'extreme' && (m = n.match(/^(\d+):\d+$/))) members.add(+m[1]);   // SummitStack: 2:24
      else if ((m = n.match(/^[A-Za-z-]+(\d+)\/0\/\d+$/))) members.add(+m[1]);            // Cisco StackWise: Gi2/0/1
    }
    if (members.size < 2) return null;
    const tech = vendor === 'cisco' ? 'StackWise' : vendor === 'arubacx' ? 'VSF' : vendor === 'extreme' ? 'SummitStack' : vendor === 'ciscosb' ? 'Cisco stacking' : vendor === 'comware' ? 'IRF' : 'VSF / stacking';
    return { members: [...members].sort((a, b) => a - b), count: members.size, tech };
  }
  function mclagInfo(secs, vendor) {
    const cfg = cfgLines(secs); const r = { type: '', role: '', peerIp: '', isl: '', domain: '' };
    let inVsx = false;
    for (const l of cfg) {
      let m; const t = l.trim();
      if (/^vsx\s*$/i.test(t)) { inVsx = true; r.type = 'VSX'; continue; }
      if (inVsx && /^\S/.test(l) && !/^vsx/i.test(t)) inVsx = false;
      if (inVsx) {
        if ((m = t.match(/^inter-switch-link\s+(.+)/i))) r.isl = m[1].trim();
        if ((m = t.match(/^role\s+(primary|secondary)/i))) r.role = m[1].toLowerCase();
        if ((m = t.match(/^keepalive peer\s+(\S+)/i))) r.peerIp = m[1];
      }
      if ((m = t.match(/^switch-interconnect\s+(\S+)/i))) { r.type ||= 'Distributed trunking'; r.isl = m[1]; }
      if ((m = t.match(/^distributed-trunking peer-keepalive destination\s+(\S+)/i))) { r.type ||= 'Distributed trunking'; r.peerIp = m[1]; }
      if ((m = t.match(/^vpc domain\s+(\d+)/i))) { r.type = 'vPC'; r.domain = m[1]; }
      if ((m = t.match(/^peer-keepalive destination\s+(\S+)/i))) r.peerIp ||= m[1];
      if (/^set mclag(-icl)? enable/i.test(t)) r.type ||= 'MC-LAG';
      // Comware DRNI (distributed resilient network interconnect)
      if ((m = t.match(/^drni intra-portal-port\s+\d+/i)) && /^\S/.test(l)) { r.type ||= 'DRNI'; }
      if ((m = t.match(/^port drni intra-portal-port/i))) r.type ||= 'DRNI';
      if ((m = t.match(/^drni keepalive ip destination\s+(\S+)/i))) { r.type ||= 'DRNI'; r.peerIp = m[1]; }
    }
    // "show vsx status" only confirms VSX when it reports a role - on other switches it just says VSX is not configured
    for (const s of pick(secs, /^show vsx (status|brief)/)) {
      const txt = s.lines.join('\n'); if (/not (configured|enabled)|invalid|unknown command/i.test(txt)) continue;
      for (const l of s.lines) {
        let m;
        if ((m = l.match(/^\s*(?:ISL\s+)?(?:Device )?Role\s*:?\s+(primary|secondary)/i))) { r.role ||= m[1].toLowerCase(); r.type ||= 'VSX'; }
        if ((m = l.match(/peer\s+(?:keepalive\s+)?(?:ip|address)\s*:?\s*(\d+\.\d+\.\d+\.\d+)/i))) r.peerIp ||= m[1];
      }
    }
    return r.type ? r : null;
  }

  // ---------------------------------------------------------------- clock / NTP
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const TZOFF = { utc: 0, gmt: 0, z: 0, wet: 0, cet: 60, met: 60, mez: 60, bst: 60, west: 60, cest: 120, mest: 120, mesz: 120, eet: 120, eest: 180, msk: 180, est: -300, edt: -240, cst: -360, cdt: -300, pst: -480, pdt: -420 };
  const WD = '(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?';
  const MN = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
  function parseClock(lines) {
    const txt = lines.join('\n'); let m;
    const mk = (y, mo, d, h, mi, s, tz, raw) => ({ y: +y, mo, d: +d, h: +h, mi: +mi, s: +s, tz: tz ? String(tz).toLowerCase() : '', raw: raw.trim(), noAuth: /^\s*\*/.test(raw) });
    // Cisco: *21:40:01.123 CET Sat Dec 5 2026
    if ((m = txt.match(new RegExp('^.*?(\\d{1,2}):(\\d{2}):(\\d{2})(?:\\.\\d+)?\\s+(?:([a-z]{2,5})\\s+)?' + WD + '\\s+' + MN + '\\s+(\\d{1,2})\\s+(\\d{4}).*$', 'im'))))
      return mk(m[7], MON[m[5].toLowerCase()], m[6], m[1], m[2], m[3], m[4], m[0]);
    // ProVision / FortiSwitch / Unix: Sat Dec  5 21:40:01 [CET] 2026
    if ((m = txt.match(new RegExp('^.*?' + WD + '\\s+' + MN + '\\s+(\\d{1,2})\\s+(\\d{1,2}):(\\d{2}):(\\d{2})\\s+(?:([a-z]{2,5})\\s+)?(\\d{4}).*$', 'im'))))
      return mk(m[7], MON[m[1].toLowerCase()], m[2], m[3], m[4], m[5], m[6], m[0]);
    // Comware: 14:10:35.123 CET Fri 12/18/2026 (month/day/year)
    if ((m = txt.match(new RegExp('^.*?(\\d{1,2}):(\\d{2}):(\\d{2})(?:\\.\\d+)?\\s+(?:([a-z][\\w+-]{1,15})\\s+)?' + WD + '\\s+(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4}).*$', 'im'))))
      return mk(m[7], +m[5] - 1, m[6], m[1], m[2], m[3], m[4], m[0]);
    // Cisco Small Business: 14:10:35 CET(UTC+1)  Dec 18 2026 ("*" or "." in front: not set by a time server)
    if ((m = txt.match(new RegExp('^\\s*[*.]?(\\d{1,2}):(\\d{2}):(\\d{2})\\s+([a-z]{0,5})(?:\\([^)]*\\))?\\s+' + MN + '\\s+(\\d{1,2})\\s+(\\d{4}).*$', 'im'))))
      return mk(m[7], MON[m[5].toLowerCase()], m[6], m[1], m[2], m[3], m[4], m[0]);
    // ISO-like: 2026-12-05 21:40:01 [zone]
    if ((m = txt.match(/^.*?(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\s+([A-Za-z]{2,5})\b)?.*$/m)))
      return mk(m[1], +m[2] - 1, m[3], m[4], m[5], m[6], m[7], m[0]);
    // AOS-CX style blocks: "Date ... 2026-12-05" + "Time ... 21:40:01"
    const dm = txt.match(/(\d{4})-(\d{2})-(\d{2})/), tmm = txt.match(/\b(\d{2}):(\d{2}):(\d{2})\b/);
    if (dm && tmm) return mk(dm[1], +dm[2] - 1, dm[3], tmm[1], tmm[2], tmm[3], '', dm[0] + ' ' + tmm[0]);
    return null;
  }
  function parseNtpStatus(lines) {
    const t = lines.join('\n');
    if (/invalid input|unknown command|% ?invalid|not supported|command not found/i.test(t) && t.length < 300) return null;
    let synced = null;
    if (/clock is unsynchronized|not synchronized|unsynchroni[sz]ed|synchroni[sz]ed\s*:\s*no\b|status\s*:\s*(unsync|not sync)/i.test(t)) synced = false;
    else if (/clock is synchronized|synchroni[sz]ed to|synchroni[sz]ed\s*:\s*yes\b|synchronized with|status\s*:\s*synchroni[sz]ed/i.test(t)) synced = true;
    const ref = (t.match(/(?:reference is|synchroni[sz]ed to(?: ntp server)?|server address\s*:|reference clock id\s*:|system peer\s*:)\s*([\w.:\-]+)/i) || [])[1] || '';
    const stratum = (t.match(/stratum\s*:?\s*(\d+)/i) || [])[1] || '';
    return { synced, ref, stratum };
  }
  function clockInfo(meta, secs, vendor, cfgNtp) {
    const cs = pick(secs, /^(show (clock|time|system uptime|switch)$|get system status|display clock$)/);
    let clk = null;
    // Cisco NX-OS "show ntp peer-status": "*" marks the server in use
    const peers = pick(secs, /^show ntp peer-status$/).flatMap(s => s.lines).map(l => l.match(/^\s*([*=+\-]?)\s*(\d+\.\d+\.\d+\.\d+)\s+\S+\s+(\d+)\s/)).filter(Boolean);
    for (const s of cs) { const lines = /get system status/.test(s.cmd) ? s.lines.filter(l => /system time/i.test(l)).map(l => l.replace(/^.*system time\s*:\s*/i, '')) : /uptime|switch/.test(s.cmd) ? s.lines.filter(l => /^\s*Current time\s*:/i.test(l)).map(l => l.replace(/^[^:]*:\s*/, '')) : s.lines; clk = parseClock(lines) || clk; }
    const ntp = { servers: [], mode: '', enabled: null, timezone: '', dst: '', ...(cfgNtp || {}) };
    for (const s of pick(secs, /^(show (ntp status|sntp|ntp associations)|diagnose sys ntp status|display (ntp-service|sntp) status)/)) { const st = parseNtpStatus(s.lines); if (st) { if (st.synced != null && ntp.synced == null) ntp.synced = st.synced; ntp.ref ||= st.ref; ntp.stratum ||= st.stratum; } }
    if (peers.length && ntp.synced == null) { const a = peers.find(x => x[1] === '*'); ntp.synced = !!a; if (a) { ntp.ref = a[2]; ntp.stratum = a[3]; } }
    if (clk?.noAuth && ntp.synced == null && vendor === 'cisco') ntp.synced = false;
    // FortiSwitch "diagnose sys ntp status": the servers in use (a managed switch gets them from the FortiGate, not from its own config)
    for (const s of pick(secs, /^diagnose sys ntp status$/)) for (const l of s.lines) { const m = l.match(/server\(([^)\s]+)\)/i); if (m && !ntp.servers.includes(m[1])) { ntp.servers = [...ntp.servers, m[1]]; if (ntp.enabled == null) ntp.enabled = true; } }
    const out = { ntp };
    if (clk) {
      out.device = clk.raw;
      const pcStr = meta.pctime || '', exact = !!pcStr;
      let pcMs = NaN, pcOff = null;
      if (pcStr) { pcMs = Date.parse(pcStr); const om = pcStr.match(/([+-])(\d{2}):?(\d{2})$/); if (om) pcOff = (om[1] === '-' ? -1 : 1) * (+om[2] * 60 + +om[3]); }
      else if (meta.collected) { pcMs = Date.parse(meta.collected); pcOff = -new Date(pcMs).getTimezoneOffset(); }
      if (!isNaN(pcMs)) {
        const off = TZOFF[clk.tz] != null ? TZOFF[clk.tz] : (pcOff ?? -new Date(pcMs).getTimezoneOffset());
        const devMs = Date.UTC(clk.y, clk.mo, clk.d, clk.h, clk.mi, clk.s) - off * 60000;
        out.driftSec = Math.round((devMs - pcMs) / 1000);
        out.pcTime = new Date(pcMs).toISOString();
        out.exact = exact;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- routing table
  const PROTO = { C: 'connected', L: 'local', S: 'static', 'S*': 'static', O: 'ospf', B: 'bgp', R: 'rip', D: 'eigrp', i: 'isis', E: 'egp', K: 'kernel' };
  // "show ip ospf neighbor(s)": neighbor id, state, address, interface - tolerant of the vendors' column orders
  function parseOspfNbrs(lines) {
    const out = [];
    for (const raw of lines) {
      const t = raw.trim(); const st = t.match(/\b(FULL|2-?WAY|INIT|EXSTART|EXCHANGE|LOADING|DOWN|ATTEMPT)(\/[\w-]+)?\b/i);
      const ips = t.match(/\d+\.\d+\.\d+\.\d+/g) || [];
      if (!st || !ips.length || /^neighbor id|^router id/i.test(t)) continue;
      const toks = t.split(/\s+/), last = toks[toks.length - 1];
      out.push({ id: ips[0], addr: ips[1] || ips[0], state: st[1].toUpperCase().replace('2-WAY', '2WAY'), role: (st[2] || '').replace('/', ''), iface: /^\d+\.\d+\.\d+\.\d+$|^\d+$/.test(last) ? '' : last });
    }
    return out;
  }
  // "show ip bgp summary" / "show bgp all summary": neighbor, remote AS, state (a number = established, prefixes received)
  function parseBgpSum(lines) {
    const out = [];
    for (const raw of lines) {
      const t = raw.trim(); const m = t.match(/^(\d+\.\d+\.\d+\.\d+)\s+(?:\d\s+)?(\d{1,10})\s+(.*)$/); if (!m) continue;
      const rest = m[3]; const st = rest.match(/\b(Established|Idle|Active|Connect|OpenSent|OpenConfirm)\b/i);
      const last = rest.trim().split(/\s+/).pop();
      out.push({ ip: m[1], as: m[2], state: st ? st[1] : /^\d+$/.test(last) ? 'Established' : last, pfx: !st && /^\d+$/.test(last) ? +last : null });
    }
    return out;
  }
  // "show standby brief" / "show vrrp brief": interface, group, state, virtual IP
  function parseFhrp(lines) {
    const out = [];
    // multi-line blocks (ProVision "show vrrp", CX "show vrrp"): VLAN / VRID / State / Virtual IP on separate lines
    let blk = null; const flush = () => { if (blk && blk.vip) out.push({ iface: blk.iface || '', group: blk.group || '', state: blk.state || '', vip: blk.vip }); blk = null; };
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if ((m = t.match(/^(?:VLAN ID|Interface|VRRP .*(?:for|on)\s+(?:VLAN|interface))\s*:?\s*(\S+)/i))) { flush(); blk = { iface: m[1] }; continue; }
      if (!blk) continue;
      if ((m = t.match(/^(?:Virtual Router ID|VRID|Group)\s*:?\s*(\d+)/i))) blk.group = m[1];
      if ((m = t.match(/^(?:State|Current State|Status)\s*:?\s*(Master|Backup|Init\w*|Active|Standby)/i))) blk.state = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
      if ((m = t.match(/^(?:Virtual IP(?: Address)?(?:es)?|Primary Virtual IP|IP Address)\s*:?\s*(\d+\.\d+\.\d+\.\d+)/i))) blk.vip ||= m[1];
    }
    flush();
    if (out.length) return out;
    for (const raw of lines) {
      const t = raw.trim(); const st = t.match(/\b(Active|Standby|Master|Backup|Init|Listen|Speak)\b/i); const ips = t.match(/\d+\.\d+\.\d+\.\d+/g) || [];
      if (!st || !ips.length || /^interface\s/i.test(t)) continue;
      const toks = t.split(/\s+/);
      out.push({ iface: toks[0], group: (toks[1] || '').replace(/\D/g, ''), state: st[1][0].toUpperCase() + st[1].slice(1).toLowerCase(), vip: ips[ips.length - 1] });
    }
    return out;
  }
  function parseRoutes(lines) {
    const out = []; let last = null, subLen = null, cxPrefix = null, nx = null, nxVrf = 'default';
    const IP = '(\\d+\\.\\d+\\.\\d+\\.\\d+)';
    for (const raw of lines) {
      const t = raw.trim(); let m;
      // NX-OS: 'IP Route Table for VRF "default"', "10.10.0.0/24, ubest/mbest: 1/0, attached" + "*via 10.10.0.2, Vlan10, [0/0], 3w2d, direct"
      if ((m = t.match(/^IP Route Table for VRF "([^"]+)"/i))) { nxVrf = m[1]; nx = null; continue; }
      if ((m = t.match(new RegExp('^' + IP + '/(\\d+), ubest/mbest')))) { nx = m[1] + '/' + m[2]; continue; }
      if (nx && (m = t.match(new RegExp('^\\*+via ' + IP + '(?:%\\S+)?,(?: ([A-Za-z]\\S*),)? \\[[\\d/]+\\], [^,]+, ([\\w-]+)')))) {
        const proto = { direct: 'connected', local: 'local', static: 'static', hsrp: 'local', vrrp: 'local' }[m[3]] || m[3].replace(/-.*$/, '');
        out.push({ prefix: nx, via: /connected|local/.test(proto) ? '' : m[1], iface: m[2] || '', proto, vrf: nxVrf }); continue;
      }
      if (!t || /^(codes|gateway of last resort|destination|-{3,}|ip route entries|\*)/i.test(t) && !/^\*\s*\d/.test(t)) continue;
      if ((m = t.match(new RegExp('^' + IP + '/(\\d+) is (?:variably )?subnetted')))) { subLen = m[2]; continue; }
      // AOS-CX: "10.0.0.0/24, vrf default" + "via 10.1.1.1, [1/0], static"
      if ((m = t.match(new RegExp('^' + IP + '/(\\d+),\\s*vrf\\s+(\\S+)')))) { cxPrefix = { prefix: m[1] + '/' + m[2], vrf: m[3] }; continue; }
      if (cxPrefix && (m = t.match(/^via\s+([\w.\/-]+),\s*\[[\d\/]+\],\s*(\w+)/i))) {
        const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(m[1]);
        out.push({ prefix: cxPrefix.prefix, via: isIp ? m[1] : '', iface: isIp ? '' : m[1], proto: m[2].toLowerCase(), vrf: cxPrefix.vrf }); continue;
      }
      // Cisco / FortiSwitch: "S*    0.0.0.0/0 [1/0] via 10.0.0.1, Vlan1" / "C  10.1.1.0/24 is directly connected, Vlan10"
      if ((m = t.match(new RegExp('^([A-Za-z][A-Za-z0-9]?\\*?)(?:\\s+[A-Za-z0-9]{1,3})?\\s+' + IP + '(?:/(\\d+))?\\s+(.*)$')))) {
        const code = m[1].replace(/\s/g, ''), rest = m[4];
        const via = (rest.match(new RegExp('via ' + IP)) || [])[1] || '';
        const iface = (rest.match(/(?:directly connected|via [\d.]+(?:, [\d:dhmsw]+)?),\s*(\S+)/) || [])[1] || '';
        last = { prefix: m[2] + '/' + (m[3] || subLen || 32), via, iface: /^[\d:dhmswy]+$|^never$/i.test(iface) ? '' : iface, proto: PROTO[code] || PROTO[code[0]] || code.toLowerCase() };
        out.push(last); continue;
      }
      if (last && (m = t.match(new RegExp('^\\[[\\d/]+\\]\\s+via ' + IP + '(?:,.*?,\\s*(\\S+))?')))) { out.push({ ...last, via: m[1], iface: m[2] || last.iface }); continue; }
      // ProVision: "0.0.0.0/0   10.10.0.1   1   static   ..." / "10.10.0.0/24  MGMT  1  connected"
      if ((m = t.match(new RegExp('^' + IP + '/(\\d+)\\s+(\\S+)\\s+(\\S+)\\s+(connected|static|ospf|rip|bgp|local)\\b', 'i')))) {
        const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(m[3]);
        out.push({ prefix: m[1] + '/' + m[2], via: isIp ? m[3] : '', iface: isIp ? 'vlan ' + m[4] : m[3], proto: m[5].toLowerCase() }); continue;
      }
    }
    return out.filter(r => !/^127\./.test(r.prefix));
  }

  // ---------------------------------------------------------------- H3C / HPE Comware 5 and 7
  // "display current-configuration": blocks start unindented ("interface X", "vlan 10", "ospf 1", "stp region-configuration")
  // and end with a "#" line; global settings are indented by one space between "#" lines.
  const CW_RANGE = spec => { const out = []; const t = String(spec).trim().split(/\s+/); for (let i = 0; i < t.length; i++) { if (t[i + 1] === 'to' && /^\d+$/.test(t[i]) && /^\d+$/.test(t[i + 2] || '')) { out.push(t[i] + '-' + t[i + 2]); i += 2; } else if (/^\d+$/.test(t[i])) out.push(t[i]); else if (/^all$/i.test(t[i])) return ['all']; } return out; };
  function parseConfigComware(lines) {
    const r = { hostname: '', ports: {}, mgmtIps: [], stp: {}, ntp: { servers: [], mode: '', enabled: null, timezone: '', dst: '' }, model: '', version: '', location: '', l3Ifs: [], ipRouting: false, defaultGw: '', staticRoutes: [] };
    r.l3 = { meta: {}, vrfs: [], ospf: null, bgp: null };
    const maskLen = m => /^\d{1,2}$/.test(m) ? +m : m.split('.').reduce((a, o) => a + ((+o).toString(2).match(/1/g) || []).length, 0);
    const port = p => (r.ports[normPort(p)] ||= { name: p, desc: '', edge: false, bpduGuard: false, bpduFilter: false, bpduTimeout: null, rootGuard: false, loopGuard: false, loopProtect: false, shutdown: false, mode: '', access: '', allowed: '', native: '', lag: '', untagged: [], tagged: [], dot1x: false, macAuth: false });
    const l3m = n => (r.l3.meta[String(n).toLowerCase().replace(/\s+/g, '')] ||= { helpers: [], vrf: '', fhrp: [], ospf: '', shutdown: false, pim: false });
    let blk = '', cur = null, l3 = '', shutInt = null; const trunkUndo = new Map(), trunkPerm = new Map(), hyb = new Map();
    const vrrp = (n, g) => { const o = l3m(n); let f = o.fhrp.find(x => x.type === 'VRRP' && x.group === g); if (!f) { f = { type: 'VRRP', group: g, vip: '', preempt: true }; o.fhrp.push(f); } return f; };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, ''), t = line.trim(); let m;
      if (!t) continue;
      if (t === '#' || /^return$/i.test(t)) { blk = ''; cur = null; l3 = ''; continue; }
      if (/^\S/.test(line)) {
        blk = 'other'; cur = null; l3 = '';
        if ((m = t.match(/^interface\s+(\S+)/i))) {
          const name = m[1];
          if (/^(null|inloopback|register-tunnel)/i.test(name)) { blk = 'other'; continue; }
          if (/^(vlan-interface|loopback|m-gigabitethernet|m-ethernet|route-aggregation|tunnel)/i.test(name)) { blk = 'l3'; l3 = name; continue; }
          cur = port(name); blk = 'if'; continue;
        }
        if ((m = t.match(/^vlan\s+(\d+)$/i))) { blk = 'vlan'; continue; }
        if (/^stp region-configuration/i.test(t)) { blk = 'region'; continue; }
        if ((m = t.match(/^ospf(?:\s+(\d+))?(?:\s+router-id\s+(\S+))?/i))) { blk = 'ospf'; r.l3.ospf ||= { process: m[1] || '1', routerId: m[2] || '', areas: [], networks: [], redistribute: [] }; r.ipRouting = true; continue; }
        if ((m = t.match(/^bgp\s+(\d+)/i))) { blk = 'bgp'; r.l3.bgp ||= { asn: m[1], routerId: '', neighbors: [] }; r.ipRouting = true; continue; }
        if ((m = t.match(/^ip vpn-instance\s+(\S+)/i))) { if (!r.l3.vrfs.includes(m[1])) r.l3.vrfs.push(m[1]); continue; }
        if (/^(radius|hwtacacs) scheme/i.test(t)) { blk = 'aaa'; continue; }
        continue;
      }
      if (blk === 'if' && cur) {
        if ((m = t.match(/^description\s+(.*)$/i))) cur.desc = m[1];
        else if (/^shutdown$/i.test(t)) cur.shutdown = true;
        else if ((m = t.match(/^port link-type\s+(access|trunk|hybrid)/i))) cur.mode = m[1].toLowerCase();
        else if ((m = t.match(/^port access vlan\s+(\d+)/i))) cur.access = m[1];
        else if ((m = t.match(/^port trunk permit vlan\s+(.+)$/i))) { const k = normPort(cur.name); trunkPerm.set(k, [...(trunkPerm.get(k) || []), ...CW_RANGE(m[1])]); }
        else if ((m = t.match(/^undo port trunk permit vlan\s+(.+)$/i))) { const k = normPort(cur.name); trunkUndo.set(k, [...(trunkUndo.get(k) || []), ...CW_RANGE(m[1])]); }
        else if ((m = t.match(/^port (?:trunk|hybrid) pvid vlan\s+(\d+)/i))) cur.native = m[1];
        else if ((m = t.match(/^port hybrid vlan\s+(.+?)\s+(tagged|untagged)$/i))) { const k = normPort(cur.name), h = hyb.get(k) || { t: [], u: [] }; (/^un/i.test(m[2]) ? h.u : h.t).push(...CW_RANGE(m[1])); hyb.set(k, h); }
        else if (/^stp edged-port(\s+enable)?$/i.test(t)) cur.edge = true;
        else if (/^undo stp edged-port/i.test(t)) cur.edge = false;
        else if (/^stp root-protection/i.test(t)) cur.rootGuard = true;
        else if (/^stp loop-protection/i.test(t)) cur.loopGuard = true;
        else if (/^stp (port )?bpdu-protection( enable)?$/i.test(t)) cur.bpduGuard = true;
        else if (/^stp (port )?bpdu-filter/i.test(t)) cur.bpduFilter = true;
        else if (/^undo stp enable$/i.test(t)) cur.stpOn = false;
        else if (/^loopback-detection (enable|action)/i.test(t)) cur.loopProtect = true;
        else if ((m = t.match(/^port link-aggregation group\s+(\d+)/i))) cur.lag = 'Bridge-Aggregation' + m[1];
        else if (/^dot1x$|^dot1x port-(method|control)/i.test(t)) cur.dot1x = true;
        else if (/^mac-authentication$/i.test(t)) cur.macAuth = true;
        else if ((m = t.match(/^port-security port-mode\s+(\S+)/i))) { if (/userlogin|secure-ext|or-mac|and-mac|ext/i.test(m[1]) && !/^mac-auth/i.test(m[1])) cur.dot1x = true; if (/mac/i.test(m[1])) cur.macAuth = true; }
        else if (/^port link-mode route/i.test(t)) cur.routed = true;
        else if ((m = t.match(/^ip address\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)(\s+sub)?/i))) r.l3Ifs.push({ name: cur.name, ip: m[1] + '/' + maskLen(m[2]), routed: true, secondary: !!m[3] });
        continue;
      }
      if (blk === 'l3') {
        if ((m = t.match(/^ip address\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)(\s+sub)?/i))) { r.mgmtIps.push(m[1]); r.l3Ifs.push({ name: l3, ip: m[1] + '/' + maskLen(m[2]), secondary: !!m[3] }); }
        else if ((m = t.match(/^description\s+(.*)$/i))) l3m(l3).vname = m[1];
        else if ((m = t.match(/^vrrp vrid\s+(\d+)\s+virtual-ip\s+(\d+\.\d+\.\d+\.\d+)/i))) { const f = vrrp(l3, m[1]); if (!f.vip) f.vip = m[2]; else (f.extra ||= []).push(m[2]); }
        else if ((m = t.match(/^vrrp vrid\s+(\d+)\s+priority\s+(\d+)/i))) vrrp(l3, m[1]).prio = +m[2];
        else if ((m = t.match(/^undo vrrp vrid\s+(\d+)\s+preempt-mode/i))) vrrp(l3, m[1]).preempt = false;
        else if ((m = t.match(/^dhcp relay server-address\s+(\d+\.\d+\.\d+\.\d+)/i))) l3m(l3).helpers.push(m[1]);
        else if ((m = t.match(/^ip binding vpn-instance\s+(\S+)/i))) l3m(l3).vrf = m[1];
        else if ((m = t.match(/^ospf\s+\d+\s+area\s+(\S+)/i))) l3m(l3).ospf = m[1];
        else if (/^pim (sm|dm)/i.test(t)) l3m(l3).pim = true;
        else if (/^shutdown$/i.test(t)) l3m(l3).shutdown = true;
        continue;
      }
      if (blk === 'region') {
        if ((m = t.match(/^region-name\s+(.+)$/i))) r.stp.region = m[1].trim();
        else if ((m = t.match(/^revision-level\s+(\d+)/i))) r.stp.revision = m[1];
        else if ((m = t.match(/^instance\s+(\d{1,2})\s+vlan\s+(.+)$/i)) && +m[1] > 0) { const k = 'MST' + (+m[1]); (r.stp.instances ||= {})[k] = [r.stp.instances[k], ...CW_RANGE(m[2])].filter(Boolean).join(','); }
        continue;
      }
      if (blk === 'ospf') {
        if ((m = t.match(/^area\s+(\S+)/i))) { if (!r.l3.ospf.areas.includes(m[1])) r.l3.ospf.areas.push(m[1]); r.l3.ospf._area = m[1]; }
        else if ((m = t.match(/^network\s+(\S+)\s+(\S+)/i))) r.l3.ospf.networks.push(m[1] + ' ' + m[2] + ' area ' + (r.l3.ospf._area || ''));
        else if ((m = t.match(/^import-route\s+(\S+)/i))) r.l3.ospf.redistribute.push(m[1]);
        else if ((m = t.match(/^router-id\s+(\S+)/i))) r.l3.ospf.routerId = m[1];
        continue;
      }
      if (blk === 'bgp') {
        if ((m = t.match(/^router-id\s+(\S+)/i))) r.l3.bgp.routerId = m[1];
        else if ((m = t.match(/^peer\s+(\d+\.\d+\.\d+\.\d+)\s+as-number\s+(\d+)/i))) r.l3.bgp.neighbors.push({ ip: m[1], as: m[2] });
        continue;
      }
      if (blk !== '') continue;
      // global settings (indented, between "#" lines)
      if ((m = t.match(/^sysname\s+(.+)$/i))) r.hostname = m[1].trim();
      else if ((m = t.match(/^version\s+([\d.]+),\s*(?:Release|ESS|Feature)\s+(\S+)/i))) r.version = m[1] + ', Release ' + m[2];
      else if ((m = t.match(/^stp mode\s+(\S+)/i))) r.stp.mode = m[1].toLowerCase();
      else if (/^stp (global )?enable$/i.test(t)) r.stp.enabledCfg = true;
      else if (/^undo stp (global )?enable$/i.test(t)) r.stp.disabledCfg = true;
      else if ((m = t.match(/^stp (?:instance 0 )?priority\s+(\d+)$/i))) r.stp.prioCfg = +m[1];
      else if ((m = t.match(/^stp (?:instance 0 )?root (primary|secondary)$/i))) r.stp.prioCfg = /primary/i.test(m[1]) ? 0 : 4096;
      else if (/^stp bpdu-protection$/i.test(t)) r.stp.bpduGuardDefault = true;
      else if ((m = t.match(/^shutdown-interval\s+(\d+)/i))) shutInt = +m[1];
      else if ((m = t.match(/^(?:ntp-service unicast-server|sntp unicast-server)\s+(?:ipv6\s+)?(\S+)/i))) { if (!r.ntp.servers.includes(m[1])) r.ntp.servers.push(m[1]); r.ntp.mode ||= /^sntp/i.test(t) ? 'SNTP' : 'NTP'; }
      else if (/^(ntp-service|sntp) enable$/i.test(t)) r.ntp.enabled = true;
      else if (/^undo (ntp-service|sntp) enable$/i.test(t)) r.ntp.enabled = false;
      else if ((m = t.match(/^clock timezone\s+(.+)$/i))) r.ntp.timezone = m[1].trim();
      else if ((m = t.match(/^clock summer-time\s+(.+)$/i))) r.ntp.dst = m[1].trim();
      else if ((m = t.match(/^snmp-agent sys-info location\s+(.+)$/i))) r.location = m[1].trim();
      else if ((m = t.match(/^ip route-static\s+(?:vpn-instance\s+\S+\s+)?(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+|\d{1,2})\s+(.+)$/i))) {
        const pre = m[1] + '/' + maskLen(m[2]); const rest = m[3].split(/\s+/); const via = rest.find(x => /^\d+\.\d+\.\d+\.\d+$/.test(x)) || ''; const iface = rest[0] && !/^\d/.test(rest[0]) && !/^(preference|tag|description|permanent|track|bfd)$/i.test(rest[0]) ? rest[0] : '';
        if (pre === '0.0.0.0/0' && via) r.defaultGw ||= via;
        r.staticRoutes.push({ prefix: pre, via, proto: 'static', iface });
      }
    }
    // VLAN lists: trunk ports permit VLAN 1 unless it is removed; hybrid ports list tagged / untagged VLANs
    for (const [k, p] of Object.entries(r.ports)) {
      if (p.mode === 'trunk') {
        const undo = trunkUndo.get(k) || [];
        const perm = [...(undo.includes('1') ? [] : ['1']), ...(trunkPerm.get(k) || [])];
        p.allowed = perm.includes('all') ? 'all' : [...new Set(perm)].join(','); p.native ||= '1';
        p.untagged = [p.native]; p.tagged = [p.allowed || 'none'];
      } else if (p.mode === 'hybrid') {
        const h = hyb.get(k) || { t: [], u: [] }; p.native ||= '1';
        p.untagged = h.u.length ? [h.u.join(',')] : ['1']; p.tagged = h.t.length ? [h.t.join(',')] : []; p.allowed = h.t.join(',');
      } else if (!p.routed) {
        p.mode = 'access'; p.access ||= '1'; p.untagged = [p.access];
      }
    }
    if (r.stp.bpduGuardDefault) for (const p of Object.values(r.ports)) if (p.edge) p.bpduGuard = true;
    r.stp.bpduTimer = { sec: shutInt ?? 30, set: true, dflt: shutInt == null };
    if (r.ntp.enabled == null && r.ntp.servers.length) r.ntp.enabled = true;
    const vifs = r.l3Ifs.filter(x => /^vlan-interface/i.test(x.name) && !x.secondary).length;
    if (vifs > 1 || r.staticRoutes.some(x => x.prefix !== '0.0.0.0/0')) r.ipRouting = true;
    if (r.l3.ospf) delete r.l3.ospf._area;
    return r;
  }
  /** "display stp" (per instance and port), "display stp brief" (role / state per port), "display stp root" */
  const CW_ROLE = { root: 'Root', desi: 'Designated', designated: 'Designated', alte: 'Alternate', alternate: 'Alternate', back: 'Backup', backup: 'Backup', mast: 'Master', master: 'Master', disa: 'Disabled', disabled: 'Disabled' };
  const CW_STATE = { forwarding: 'Forwarding', discarding: 'Blocking', blocking: 'Blocking', learning: 'Learning', listening: 'Listening', down: 'Down' };
  function parseStpComware(secs) {
    const res = { protocol: '', enabled: null, instances: {} };
    const getInst = id => (res.instances[id] ||= { id, rootPrio: null, rootMac: '', bridgePrio: null, bridgeMac: '', rootPort: '', rootCost: null,
      isRoot: false, tcCount: null, tcLast: '', tcLastSec: null, tcFrom: '', regionalRootMac: '', ports: {} });
    const bid = v => { const m = String(v).match(/(\d+)\s*\.\s*([0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4})/i); return m ? { prio: +m[1], mac: normMac(m[2]) } : null; };
    const cost = v => { const m = String(v).match(/[,/]\s*(\d+)\s*$/); return m ? +m[1] : null; };
    for (const s of secs.filter(s => /^display stp$/.test(s.cmd))) {
      let I = null, P = null, pid = {}, rootPid = '', want = '';
      const done = () => { if (I && rootPid && pid[rootPid] && !I.rootPort) I.rootPort = pid[rootPid]; };
      for (const raw of s.lines) {
        const t = raw.trim(); let m;
        if (!t) continue;
        if ((m = t.match(/^-+\[(CIST|MSTI\s*(\d+)|VLAN\s*(\d+))(?:\s+Global Info)?\](?:\[Mode\s+(\w+)\])?/i))) {
          done(); P = null; pid = {}; rootPid = '';
          I = getInst(m[2] ? 'MST' + +m[2] : m[3] ? 'VLAN' + +m[3] : 'MST0');
          if (m[4]) { res.protocol ||= m[4].toLowerCase(); res.enabled = true; }
          continue;
        }
        if ((m = t.match(/^-+\[Port\d*\(([^)]+)\)\]\[(\w+)\]/i))) {
          if (!I) I = getInst('MST0');
          const k = normPort(m[1]);
          P = (I.ports[k] ||= { port: m[1], key: k, role: null, state: null, cost: null, edge: null, bpduTx: null, bpduRx: null, tcnTx: null, tcnRx: null });
          P.state = CW_STATE[m[2].toLowerCase()] || m[2]; want = ''; continue;
        }
        if ((m = t.match(/^Protocol status\s*:\s*(\w+)/i))) { res.enabled = /enable/i.test(m[1]); continue; }
        if ((m = t.match(/^TCN:\s*(\d+)/i)) && P && want) { P[want === 'tx' ? 'tcnTx' : 'tcnRx'] = +m[1]; want = ''; continue; }
        if (!(m = t.match(/^([A-Za-z][\w .()\/-]*?)\s*:\s*(.*)$/))) continue;
        const key = m[1].toLowerCase().replace(/\s+/g, ' '), val = m[2].trim();
        if (!I) I = getInst('MST0');
        if (!P) {
          if (/^(cist |msti )?bridge( id)?$/.test(key)) { const b = bid(val); if (b) { I.bridgePrio = b.prio; I.bridgeMac = b.mac; } }
          else if (/^(cist )?root( id)?\/e?rpc$/.test(key)) { const b = bid(val); if (b) { I.rootPrio = b.prio; I.rootMac = b.mac; } I.rootCost = cost(val); }
          else if (/^(cist |msti )?regroot( id)?\/irpc$/.test(key)) { const b = bid(val); if (b) { if (I.id === 'MST0') I.regionalRootMac = b.mac; else { I.rootPrio = b.prio; I.rootMac = b.mac; I.rootCost = cost(val); } } }
          else if (/^(cist |msti )?rootport ?id$/.test(key)) rootPid = val.replace(/\s+/g, '');
          else if (/^(tc or tcn received|tc received|tc or tcn count|tcn received)$/.test(key)) I.tcCount = +(val.match(/\d+/) || [0])[0];
          else if (/^time since last tc$/.test(key)) { I.tcLast = val; I.tcLastSec = parseDur(val); }
          continue;
        }
        if (/^port role$/.test(key)) { const r0 = val.split(/\s+/)[0].toLowerCase(); P.role = CW_ROLE[r0] || val; }
        else if (/^port id$/.test(key)) pid[val.replace(/\s+/g, '')] = P.port;
        else if (/^port cost/.test(key)) { const c = val.match(/Active\s*=\s*(\d+)/i); if (c) P.cost = +c[1]; }
        else if (/^port edged$/.test(key)) { const e = val.match(/Active\s*=\s*(\w+)/i); if (e) P.edge = /enable/i.test(e[1]); }
        else if (/^desg\.? ?bridge\/port$/.test(key)) { const b = bid(val); if (b) P.dsgBridge = b.mac; }
        else if (/^bpdu sent$/.test(key)) { P.bpduTx = +(val.match(/\d+/) || [0])[0]; want = 'tx'; }
        else if (/^bpdu received$/.test(key)) { P.bpduRx = +(val.match(/\d+/) || [0])[0]; want = 'rx'; }
      }
      done();
    }
    for (const s of secs.filter(s => /^display stp brief$/.test(s.cmd))) {
      const vlanIds = s.lines.some(l => /^\s*VLAN\s+ID\s+Port/i.test(l));
      for (const raw of s.lines) {
        const m = raw.trim().match(/^(\d+)\s+(\S+)\s+(ROOT|DESI|ALTE|BACK|MAST|DISA)\s+(FORWARDING|DISCARDING|LEARNING|LISTENING|BLOCKING|DOWN)\b/i);
        if (!m) continue;
        const I = getInst((vlanIds ? 'VLAN' : 'MST') + +m[1]), k = normPort(m[2]);
        const P = (I.ports[k] ||= { port: m[2], key: k, role: null, state: null, cost: null, edge: null, bpduTx: null, bpduRx: null, tcnTx: null, tcnRx: null });
        P.role = CW_ROLE[m[3].toLowerCase()]; P.state = CW_STATE[m[4].toLowerCase()];
        if (res.enabled == null) res.enabled = true;
      }
    }
    for (const s of secs.filter(s => /^display stp root$/.test(s.cmd))) {
      const vlanIds = s.lines.some(l => /^\s*VLAN\s+ID/i.test(l));
      for (const raw of s.lines) {
        const m = raw.trim().match(/^(\d+)\s+(\d+)\.([0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4})\s+(\d+)\s+(?:(\d+)\s+)?(\S*)/i);
        if (!m) continue;
        const I = getInst((vlanIds ? 'VLAN' : 'MST') + +m[1]);
        if (I.rootMac === '' && (I.id === 'MST0' || vlanIds)) { I.rootPrio = +m[2]; I.rootMac = normMac(m[3]); }
        if (I.rootCost == null) I.rootCost = I.id === 'MST0' || vlanIds || m[5] == null ? +m[4] : +m[5];
        if (!I.rootPort && m[6] && !/^-+$/.test(m[6])) I.rootPort = m[6];
      }
    }
    for (const I of Object.values(res.instances)) {
      if (I.rootMac && I.bridgeMac && I.rootMac === I.bridgeMac) I.isRoot = true;
      for (const p of Object.values(I.ports)) { if (!p.role && p.state) p.role = p.state === 'Blocking' ? 'Alternate' : p.state === 'Down' ? 'Disabled' : 'Designated'; }
      if (!I.rootPort) { const rp = Object.values(I.ports).find(p => p.role === 'Root'); if (rp) I.rootPort = rp.port; }
      if (I.isRoot) I.rootPort = '';
    }
    return res;
  }
  /** "display interface brief" (bridge mode table) */
  function parseIfStatusComware(lines, ifs) {
    const get = p => (ifs[normPort(p)] ||= { port: p });
    for (const raw of lines) {
      const m = raw.trim().match(/^([A-Za-z][\w\-]*\d[\w\/.:]*)\s+(UP|DOWN|ADM(?:\s+DOWN)?|\*DOWN|Stby)\s+(\S+)\s+(\S+)\s+(A|T|H|access|trunk|hybrid)\s+(\d+)\s*(.*)$/i);
      if (!m) continue;
      const o = get(m[1]); o.link = /^up$/i.test(m[2]) ? 'up' : 'down'; o.enabled = !/adm/i.test(m[2]);
      const sp = m[3].match(/^(\d+(?:\.\d+)?)\s*(G|M)/i); o.speed = sp ? String(Math.round(+sp[1] * (/g/i.test(sp[2]) ? 1000 : 1))) : '';
      o.duplex = /^(f|full)/i.test(m[4]) ? 'full' : /^(h|half)/i.test(m[4]) ? 'half' : '';
      o.mode = { a: 'access', t: 'trunk', h: 'hybrid' }[m[5][0].toLowerCase()];
      if (m[7].trim()) o.desc ||= m[7].trim();
    }
  }
  /** "display interface": one block per interface, Comware 7 starts it with the bare name, Comware 5 with "<name> current state : UP" */
  function parseIfCountersComware(lines, ifs) {
    let o = null; const get = p => (ifs[normPort(p)] ||= { port: p });
    const n = x => num(String(x).replace(/^-$/, ''));
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if (!t) continue;
      if (/^\S/.test(raw) && (m = t.match(/^([A-Za-z][A-Za-z\-]*\d+(?:\/\d+)*(?:[.:]\d+)?)(?:\s+current state\s*:\s*(.+))?$/i))) {
        o = /^(null|inloopback|register-tunnel)/i.test(m[1]) ? null : get(m[1]);
        if (o && m[2]) { o.link = /^up/i.test(m[2]) ? 'up' : 'down'; if (/administratively/i.test(m[2])) o.enabled = false; }
        continue;
      }
      if (!o) continue;
      if ((m = t.match(/^Current state\s*:\s*(.+)$/i))) { o.link = /^up/i.test(m[1]) ? 'up' : 'down'; if (/administratively/i.test(m[1])) o.enabled = false; continue; }
      if ((m = t.match(/^Description\s*:\s*(.*)$/i))) { if (m[1] && !/ Interface$/.test(m[1])) o.desc ||= m[1]; continue; }
      if ((m = t.match(/(\d+(?:\.\d+)?)(G|M)bps-speed mode,\s*(full|half)-duplex mode/i))) { o.speed = String(Math.round(+m[1] * (/g/i.test(m[2]) ? 1000 : 1))); o.duplex = m[3].toLowerCase(); continue; }
      if ((m = t.match(/port hardware type is\s+(\S+)/i))) { o.type = m[1]; continue; }
      if ((m = t.match(/^Input \(total\)\s*:\s*([\d,]+) packets,\s*([\d,]+|-) bytes/i))) { o.rxPkts = n(m[1]); o.rxBytes = n(m[2]); continue; }
      if ((m = t.match(/^Output \(total\)\s*:\s*([\d,]+) packets,\s*([\d,]+|-) bytes/i))) { o.txPkts = n(m[1]); o.txBytes = n(m[2]); continue; }
      if ((m = t.match(/^Input:\s*([\d,]+) input errors/i))) { o.inErrors = n(m[1]); continue; }
      if ((m = t.match(/^([\d,]+) CRC,/i))) { o.crc = n(m[1]); continue; }
      if ((m = t.match(/^Output:\s*([\d,]+) output errors/i))) { o.outErrors = n(m[1]); continue; }
      if ((m = t.match(/([\d,]+) late collisions/i))) { o.lateColl = n(m[1]); continue; }
      if ((m = t.match(/^Input:.*?([\d,]+) drops/i)) || (m = t.match(/^([\d,]+) input drops/i))) { o.rxDrops = n(m[1]); continue; }
    }
  }
  /** "display transceiver diagnosis interface" / "display transceiver interface" */
  function parseOpticsComware(lines, ifs) {
    let o = null, want = false; const get = p => (ifs[normPort(p)] ||= { port: p });
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if ((m = t.match(/^(\S+) transceiver (diagnostic )?information:?$/i))) { o = get(m[1]); o.fiber = true; want = !!m[2]; continue; }
      if (!o) continue;
      if (/does not support|absent|no transceiver/i.test(t)) { continue; }
      if ((m = t.match(/^Transceiver Type\s*:\s*(.+)$/i))) { o.xcvr = m[1].trim(); continue; }
      if (want && (m = t.match(/^(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)$/))) { o.temp = +m[1]; o.rxPower = +m[4]; o.txPower = +m[5]; want = false; continue; }
    }
  }
  /** "display routing-table": Destination/Mask Proto Pre Cost NextHop Interface (ECMP next hops on lines without a destination) */
  const CW_PROTO = p => /^direct$/i.test(p) ? 'connected' : /^static$/i.test(p) ? 'static' : /^o_|^ospf/i.test(p) ? 'ospf' : /^bgp/i.test(p) ? 'bgp' : /^rip/i.test(p) ? 'rip' : /^is/i.test(p) ? 'isis' : p.toLowerCase();
  function parseRoutesComware(lines) {
    const out = []; let last = null;
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if ((m = t.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)\s+(\S+)\s+\d+\s+\d+\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)/))) {
        const proto = /^direct$/i.test(m[3]) && /^127\./.test(m[4]) ? 'local' : CW_PROTO(m[3]);
        last = { prefix: m[1] + '/' + m[2], via: proto === 'connected' || proto === 'local' ? '' : m[4], iface: m[5], proto };
        out.push(last); continue;
      }
      if (last && (m = t.match(/^(\S+)\s+\d+\s+\d+\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)$/)) && !/^\d/.test(m[1])) out.push({ ...last, via: m[2], iface: m[3], proto: CW_PROTO(m[1]) });
    }
    return out.filter(r => !/^127\./.test(r.prefix) && !/^(224|255)\./.test(r.prefix) && r.iface !== 'InLoop0' && r.iface !== 'NULL0');
  }

  // ---------------------------------------------------------------- main
  // ---------------------------------------------------------------- VLANs defined on the switch (for the VLAN push)
  // running-config "vlan N" + "name X" (IOS in VTP server/client mode keeps VLANs out of the config - "show vlan brief" adds them)
  function vlanDefs(cfgLines, showSecs) {
    const out = {}; let cur = null;
    const ids = spec => spec.split(',').flatMap(p => { const m = p.match(/^(\d+)-(\d+)$/); if (!m) return /^\d+$/.test(p) ? [+p] : []; const a = []; for (let i = +m[1]; i <= +m[2] && a.length < 4094; i++) a.push(i); return a; });
    for (const raw of cfgLines || []) {
      const line = raw.replace(/\s+$/, ''), t = line.trim(); let m;
      if (/^\S/.test(line)) {
        cur = null;
        if ((m = t.match(/^vlan\s+([\d,\-]+)$/i))) { cur = ids(m[1]); for (const v of cur) out[v] ??= ''; }
        continue;
      }
      if (cur && cur.length === 1 && (m = t.match(/^name\s+"?(.*?)"?$/i))) out[cur[0]] = m[1];
    }
    for (const sec of showSecs || []) for (const raw of sec.lines) {
      let m;
      if ((m = raw.match(/^\s*(\d{1,4})\s+(\S+)\s+(active|act\/\S+|suspended|sus\b|up|down)\b/i)) || (m = raw.match(/^\s*(\d{1,4})\s+(\S.*?)\s+\|/))) {
        const v = +m[1]; if (v >= 1 && v <= 4094 && !(v in out && out[v])) out[v] = m[2].trim();
      }
    }
    return out;
  }
  // ---------------------------------------------------------------- FortiSwitch
  // VLANs: "config switch vlan" / edit N / set description "x" (FortiSwitch has no VLAN name - the description is used as one)
  function fortiVlanDefs(cfgLines, getSecs) {
    const out = {}; let inVlan = false, depth = 0, cur = null;
    for (const raw of cfgLines || []) {
      const t = raw.trim(); let m;
      if (/^config /.test(t)) { depth++; if (/^config switch vlan$/.test(t) && depth === 1) inVlan = true; continue; }
      if (t === 'end') { depth = Math.max(0, depth - 1); if (!depth) { inVlan = false; cur = null; } continue; }
      if (!inVlan || depth !== 1) continue;
      if ((m = t.match(/^edit\s+"?(\d{1,4})"?$/))) { cur = +m[1]; out[cur] ??= ''; continue; }
      if (t === 'next') { cur = null; continue; }
      if (cur != null && (m = t.match(/^set description\s+"?(.*?)"?$/))) out[cur] = m[1];
    }
    // "get switch vlan": == [ 10 ] blocks with "description : x"
    for (const sec of getSecs || []) { let v = null; for (const raw of sec.lines) { let m;
      if ((m = raw.match(/^\s*==\s*\[\s*(\d{1,4})\s*\]/))) { v = +m[1]; out[v] ??= ''; continue; }
      if (v != null && (m = raw.match(/^\s*description\s*:\s*(.*?)\s*$/)) && m[1] && !out[v]) out[v] = m[1].replace(/^"|"$/g, ''); } }
    return out;
  }
  // "get switch interface" lists every setting of every port, defaults included ("show" leaves defaults out, so
  // e.g. edge-port, which is on by default, is missing there): == [ port1 ] then "key : value" lines.
  function fortiPortSettings(lines, ports) {
    let o = null; let m;
    const on = v => /^(enabled?|yes|1)$/i.test(v);
    for (const raw of lines) {
      if ((m = raw.match(/^\s*==\s*\[\s*"?([^\]"]+?)"?\s*\]/))) {
        const n = m[1].trim();
        if (/^__|^internal$/i.test(n)) { o = null; continue; }   // FortiLink / internal interfaces are not front ports
        o = (ports[normPort(n)] ||= { name: n, desc: '', edge: false, bpduGuard: false, bpduFilter: false, bpduTimeout: null, rootGuard: false, loopGuard: false, loopProtect: false, shutdown: false, mode: '', access: '', allowed: '', native: '', lag: '', untagged: [], tagged: [], dot1x: false, macAuth: false });
        continue;
      }
      if (!o) continue;
      // one "key : value" per line, or several "key: value   key: value" pairs on one line (table view)
      const pairs = [], rx = /([a-z][\w\-]*)\s*:[ \t]?(.*?)(?=\s+[a-z][\w\-]*\s*:(?:\s|$)|\s*$)/gi;
      for (const x of raw.matchAll(rx)) pairs.push([x[1], x[2]]);
      for (const [k, v0] of pairs) fortiPortSetting(o, k, v0.trim().replace(/^"|"$/g, ''), on);
    }
  }
  function fortiPortSetting(o, k, v, on) {
    {
      if (k === 'description') o.desc = v || o.desc;
      else if (k === 'edge-port') o.edge = on(v);
      else if (k === 'stp-bpdu-guard') o.bpduGuard = on(v);
      else if (k === 'stp-bpdu-guard-timeout' && /^\d+$/.test(v)) o.bpduTimeout = +v * 60;
      else if (k === 'stp-root-guard') o.rootGuard = on(v);
      else if (k === 'loop-guard') o.loopProtect = on(v);
      else if (k === 'native-vlan' && /^\d+$/.test(v)) { o.access = v; o.native = v; o.untagged = [v]; }
      else if (k === 'allowed-vlans') { o.allowed = v; o.tagged = v ? [v] : []; }
      else if (k === 'allowed-vlans-all') o.allowedAll = on(v);
      else if (k === 'port-security-mode') { o.dot1x = /^802\.1X/i.test(v); o.macAuth = /mac/i.test(v); }
      else if (k === 'stp-state') o.stpOn = on(v);
    }
  }
  // "show full-configuration switch interface": every port with every setting, defaults included (allowed-vlans-all,
  // which is on by default on trunks / ISLs and therefore missing from "show")
  function fortiFullIf(lines, ports) {
    let o = null, depth = 0, m;
    for (const raw of lines) {
      const t = raw.trim();
      if (/^config /.test(t)) { depth++; continue; }
      if (t === 'end') { depth = Math.max(0, depth - 1); continue; }
      if (depth !== 1) continue;
      if ((m = t.match(/^edit\s+"?([^"]+)"?$/))) { const n = m[1].trim(); o = /^__|^internal$/i.test(n) ? null : (ports[normPort(n)] ||= { name: n, desc: '', edge: false, bpduGuard: false, shutdown: false, mode: '', access: '', allowed: '', native: '', lag: '', untagged: [], tagged: [], dot1x: false, macAuth: false }); continue; }
      if (t === 'next') { o = null; continue; }
      if (!o || !(m = t.match(/^set\s+([\w\-]+)\s*(.*)$/))) continue;
      const k = m[1], v = m[2].replace(/"/g, '').trim();
      if (k === 'allowed-vlans-all') o.allowedAll = /^enable/i.test(v);
      else if (k === 'allowed-vlans') { o.allowed = v; o.tagged = v ? [v] : []; }
      else if (k === 'native-vlan' && /^\d+$/.test(v)) { o.access = v; o.native = v; o.untagged = [v]; }
    }
  }
  /** Is this FortiSwitch managed by a FortiGate (FortiLink) or standalone? A managed switch gets its configuration
   *  from the FortiGate, which overwrites changes made on the switch: the page blocks changes to it (devLocked).
   *  Returns { managed: true | false | null, mode, fortigate, evidence[] } - null when it cannot be told. */
  function fortiMgmt(secs, cfgLines) {
    const r = { managed: null, mode: '', fortigate: '', evidence: [] };
    const txt = re => pick(secs, re).flatMap(s => s.lines).join('\n');
    const glob = txt(/^get system global$/), cfg = (cfgLines || []).join('\n');
    let m = glob.match(/^\s*switch-mgmt-mode\s*:\s*([a-z\-]+)/im) || cfg.match(/^\s*set switch-mgmt-mode\s+([a-z\-]+)/im);
    if (m) { r.mode = m[1].toLowerCase(); r.evidence.push(`switch-mgmt-mode ${r.mode}`); }
    const flan = txt(/^get system flan-cloud-mgr connection-info$/);
    const flanUp = /FLAN_MGR_STATE_READY/i.test(flan);
    if (flanUp) { r.evidence.push('FortiLink (HTTPS) connected'); const ip = flan.match(/IP\s*=\s*(\d+\.\d+\.\d+\.\d+)/i); if (ip) r.fortigate = ip[1]; }
    const ctl = txt(/^get switch-controller global$/);
    if (!r.fortigate && (m = ctl.match(/^\s*ac-(?:list|ip|addr\w*)\s*:\s*.*?(\d+\.\d+\.\d+\.\d+)/im))) r.fortigate = m[1];
    const all = [cfg, txt(/^get (system interface|switch (trunk|interface))$/)].join('\n');
    const flink = /__FoRtI\w*__|^\s*(set )?fortilink(-l3-mode)?\s*:?\s*(enable|1)\b/im.test(all);
    if (flink) r.evidence.push('FortiLink interface / trunk in the configuration');
    // the address a FortiGate hands out on the FortiLink (169.254.x.x on "internal")
    if ((m = all.match(/(?:ip\s*:?\s*|set ip\s+)(169\.254\.\d+\.\d+)/i))) r.evidence.push(`FortiLink address ${m[1]}`);
    if (r.mode === 'fortilink') r.managed = true;
    else if (r.mode === 'local') r.managed = flanUp || flink ? true : false;
    else if (flanUp || flink) r.managed = true;
    return r;
  }
  // ---------------------------------------------------------------- running vs saved configuration
  const CFG_NOISE = [/^(building configuration|current configuration|running configuration|startup configuration|using \d+ out of \d+ bytes)/i,
    /^!\s*(last configuration change|nvram config last updated|no configuration change|time:|version |export-password|command:|startup config saved at|running configuration last done at)/i, /^!\s*$/, /^;.*(configuration editor|created on release)/i,
    /^ntp clock-period/i, /^feature signature-verification$/i, /^\s*$/, /^--more--/i, /^\s*\^\s*$/, /^(end|exit)$/i,
    /^##\s*last (commit|changed):/i, /^\{(master|backup|linecard|primary|secondary)[\w:]*\}(\[.*\])?$/, /^#\s*(mon|tue|wed|thu|fri|sat|sun)\s.*\d{4}/i,
    /^ssd-control-end\s/i, /^#$/, /^return$/i, /^version \d+\.\d+.*,\s*(release|ess|feature)\s/i];
  const CFG_RULES = 4;   // raise when the ignore rules change, so stored results are compared again
  const CFG_SKIP_BLOCK = /^crypto pki certificate chain\b/i;
  // indented lines carry their block (interface / vlan …) so a difference shows where it is
  function cfgNorm(lines) {
    let parent = '', skip = false; const out = [];
    for (const raw of lines) {
      const l = raw.replace(/\s+$/, '');
      // certificate chains (hex dump) are left out of the comparison, with every indented line under them
      if (/^\S/.test(l)) skip = CFG_SKIP_BLOCK.test(l);
      if (skip) continue;
      if (l.trim() === '#') { parent = ''; continue; }   // Comware: "#" ends a block, the indented lines after it are global
      if (CFG_NOISE.some(r => r.test(l.trim()))) continue;
      if (/^\S/.test(l)) { parent = l; out.push(l); } else out.push((parent ? parent + ' › ' : '') + l.trim());
    }
    return out;
  }
  function cfgCompare(run, start) {
    const a = cfgNorm(run), b = cfgNorm(start);
    if (!b.length || /not present|no startup|does not exist|invalid input|unknown command/i.test(start.slice(0, 5).join(' '))) return { checked: false, reason: start.slice(0, 3).join(' ').trim() || 'no saved configuration in the output' };
    const cnt = new Map(); for (const l of b) cnt.set(l, (cnt.get(l) || 0) + 1);
    const onlyRun = []; for (const l of a) { const n = cnt.get(l) || 0; if (n) cnt.set(l, n - 1); else onlyRun.push(l); }
    const cnt2 = new Map(); for (const l of a) cnt2.set(l, (cnt2.get(l) || 0) + 1);
    const onlyStart = []; for (const l of b) { const n = cnt2.get(l) || 0; if (n) cnt2.set(l, n - 1); else onlyStart.push(l); }
    return { checked: true, same: !onlyRun.length && !onlyStart.length, onlyRun: onlyRun.slice(0, 300), onlyStart: onlyStart.slice(0, 300), nRun: onlyRun.length, nStart: onlyStart.length };
  }
  /** general device information from the running-config (secrets are never kept here) */
  function cfgInfo(lines, vendor) {
    const r = { contact: '', timezone: '', ntp: [], dns: [], domain: '', syslog: [], aaa: [], snmp: [], users: 0, ssh: null, telnet: null, web: null, banner: false, vlans: 0, lldp: null, mgmtVlan: '' };
    const add = (arr, v) => { if (v && !arr.includes(v)) arr.push(v); };
    let top = '';
    for (const raw of lines) {
      const t = raw.trim(); let m;
      if (/^\S/.test(raw)) top = t;
      if (vendor === 'comware') {
        if (t === '#') top = '';
        if ((m = t.match(/^snmp-agent sys-info contact\s+(.+)$/i))) r.contact = m[1];
        if ((m = t.match(/^clock timezone\s+(.+)$/i))) r.timezone = m[1];
        if ((m = t.match(/^(?:ntp-service|sntp) unicast-server\s+(\S+)/i))) add(r.ntp, m[1]);
        if ((m = t.match(/^dns server\s+(\d+\.\d+\.\d+\.\d+)/i))) add(r.dns, m[1]);
        if ((m = t.match(/^dns domain\s+(\S+)/i))) r.domain = m[1];
        if ((m = t.match(/^info-center loghost\s+(?:vpn-instance\s+\S+\s+)?(\d+\.\d+\.\d+\.\d+)/i))) add(r.syslog, m[1]);
        if (/^(radius|hwtacacs) scheme/i.test(top) && (m = t.match(/^(?:primary|secondary) authentication\s+(?:ip\s+)?(\d+\.\d+\.\d+\.\d+)/i))) add(r.aaa, (/^hwtacacs/i.test(top) ? 'HWTACACS ' : 'RADIUS ') + m[1]);
        if (/^snmp-agent community\s/i.test(t)) add(r.snmp, 'v2c');
        if (/^snmp-agent (usm-user|group) v3/i.test(t)) add(r.snmp, 'v3');
        if (/^local-user\s+\S+/i.test(t)) r.users++;
        if (/^(ssh server|stelnet server) enable/i.test(t)) r.ssh = true;
        if (/^undo (ssh server|stelnet server) enable/i.test(t)) r.ssh = false;
        if (/^telnet server enable/i.test(t)) r.telnet = true;
        if (/^undo telnet server enable/i.test(t)) r.telnet = false;
        if (/^ip https? enable/i.test(t)) r.web = true;
        if (/^undo ip http enable/i.test(t) && r.web !== true) r.web = false;
        if (/^header (motd|login|shell|incoming|legal)/i.test(t)) r.banner = true;
        if (/^undo lldp (global )?enable/i.test(t)) r.lldp = false;
        if (/^vlan \d+$/i.test(t)) r.vlans++;
        continue;
      }
      if ((m = t.match(/^snmp-server (?:system-)?contact\s+"?([^"]+?)"?\s*$/i)) || (m = t.match(/^set contact(?:-info)?\s+"?([^"]+)"?/i))) r.contact = m[1];
      if ((m = t.match(/^(?:clock timezone|time timezone|timezone|set timezone)\s+(.+)$/i))) r.timezone = m[1].replace(/"/g, '');
      if ((m = t.match(/^(?:ntp server|sntp server(?: priority \d+)?|ntp server-ip)\s+(?:vrf \S+\s+)?(\S+)/i)) || (m = t.match(/^set (?:server|ntpserver)\s+"?(\d+\.\d+\.\d+\.\d+)/i))) {
        if (/^config log syslogd/i.test(top)) add(r.syslog, m[1]); else if (/^config user radius/i.test(top)) add(r.aaa, 'RADIUS ' + m[1]); else if (!/^config /i.test(top) || /ntp/i.test(top)) add(r.ntp, m[1]);
      }
      if ((m = t.match(/^ip (?:name-server|dns server-address(?: priority \d+)?)\s+(.+)$/i))) m[1].split(/\s+/).filter(x => /^\d+\.\d+\.\d+\.\d+$/.test(x)).forEach(x => add(r.dns, x));
      if ((m = t.match(/^ip (?:domain[- ]name|dns domain-name)\s+(\S+)/i))) r.domain = m[1];
      if ((m = t.match(/^logging (?:host\s+)?(\d+\.\d+\.\d+\.\d+)/i)) || (m = t.match(/^logging (\d+\.\d+\.\d+\.\d+)/i))) add(r.syslog, m[1]);
      if ((m = t.match(/^(radius-server host|tacacs-server host|radius-server host|address ipv4)\s+(\d+\.\d+\.\d+\.\d+)/i))) add(r.aaa, (/tacacs/i.test(m[1]) ? 'TACACS+ ' : 'RADIUS ') + m[2]);
      if ((m = t.match(/^(?:radius|tacacs)(?:-server| server) host\s+(\S+)/i))) add(r.aaa, (/tacacs/i.test(t) ? 'TACACS+ ' : 'RADIUS ') + m[1]);
      if (/^snmp-server community/i.test(t)) add(r.snmp, 'v2c');
      if (/^snmpv3|^snmp-server (user|group)|^snmpv3 user/i.test(t)) add(r.snmp, 'v3');
      if (/^(username|user)\s+\S+/i.test(t) || /^password manager/i.test(t)) r.users++;
      if (/^(ip ssh|ssh server)/i.test(t)) r.ssh = true;
      if (/^no ip ssh|^no ssh server/i.test(t)) r.ssh = false;
      if (/^no telnet-server|^no telnet server/i.test(t)) r.telnet = false;
      if (/^telnet-server|^telnet server/i.test(t)) r.telnet = true;
      if (/^transport input/i.test(t)) r.telnet = /telnet|all/i.test(t) ? true : r.telnet === true ? true : false;
      if (/^no web-management|^no ip http/i.test(t)) r.web = false;
      if (/^(web-management|ip http|https-server)/i.test(t) && !/^no /.test(t)) r.web = true;
      if (/^banner\s/i.test(t)) r.banner = true;
      if (/^vlan \d+\s*$/i.test(t) || /^vlan \d+(,|-)/i.test(t)) r.vlans += (t.match(/\d+/g) || []).length > 1 && /-/.test(t) ? 0 : 1;
      if (/^no lldp|^lldp disable/i.test(t)) r.lldp = false;
      if ((m = t.match(/^management-vlan\s+(\d+)/i))) r.mgmtVlan = m[1];
    }
    return r;
  }
  const XH = { normPort, normMac, parseDur, parseConfig, vlanDefs, lldpFromDetail, cfgInfo };
  function parse(text, fileName) {
    let { meta, secs } = sections(text);
    const vendor = detectVendor(text, meta);
    const out = { vendor, hostname: '', model: '', version: '', serial: '', mgmtIp: '', uptime: '', uptimeSec: null, collected: meta.collected || '', via: meta.via || 'ssh',
      target: meta.target || '', siteHint: meta.site || '', stp: { protocol: '', enabled: null, instances: {} }, region: {}, ports: {}, lldp: [], location: '', baseMac: '' };
    const prompts = secs.map(s => s.prompt).filter(Boolean);
    const runSec = pick(secs, /^(show (run|running-config|full-configuration$)|show$|show configuration|display current-configuration$)/).pop();
    // Juniper, Extreme EXOS / Fabric Engine, Cisco Small Business: vendors.js reads the whole output, the general readers below see nothing
    const X = Object.hasOwn(VendorX, vendor) ? VendorX[vendor](secs, XH, meta) : null, all = secs;
    const cfg = X ? X.cfg : runSec ? (vendor === 'comware' ? parseConfigComware(runSec.lines) : parseConfig(runSec.lines, vendor)) : null;
    if (runSec) {
      out.cfgText = runSec.lines.join('\n');        // kept outside the project file (see cfgStore)
      out.cfgInfo = X && X.cfgInfo || cfgInfo(runSec.lines, vendor);
      const startSec = pick(secs, /^(show (startup-config|config)|display saved-configuration)$/).pop();
      if (X && X.cfgDiff) out.cfgDiff = { ...X.cfgDiff, rules: CFG_RULES };
      else if (startSec) { out.startText = startSec.lines.join('\n'); out.cfgDiff = { ...cfgCompare(runSec.lines, startSec.lines), rules: CFG_RULES }; }
      else if (vendor === 'fortinet') out.cfgDiff = { checked: false, reason: 'FortiSwitch saves every change at once' };
    }
    if (X) out.vlanDefs = X.vlanDefs;
    else if (vendor === 'fortinet') out.vlanDefs = fortiVlanDefs(runSec ? runSec.lines : [], pick(secs, /^get switch vlan$/));
    else if (vendor === 'comware') {
      // "display vlan brief": VLAN ID, Name, Port (names may contain spaces; Comware's default name is "VLAN 0010")
      out.vlanDefs = runSec ? vlanDefs(runSec.lines, []) : {};
      for (const s of pick(secs, /^display vlan brief$/)) for (const l of s.lines) { const m = l.match(/^\s*(\d{1,4})\s{2,}(\S.{0,31}?)(?:\s{2,}|\s*$)/); if (m && +m[1] >= 1 && +m[1] <= 4094) { const v = +m[1]; const nm = /^VLAN \d{4}$/i.test(m[2].trim()) ? '' : m[2].trim(); if (!(v in out.vlanDefs) || (!out.vlanDefs[v] && nm)) out.vlanDefs[v] = nm; } }
    }
    else if (runSec) out.vlanDefs = vlanDefs(runSec.lines, pick(secs, /^show (vlan brief|vlan|vlans)$/));
    if (X) secs = [];
    { const v = pick(secs, /^show vtp status$/).flatMap(s => s.lines).join('\n').match(/VTP Operating Mode\s*:\s*(\w+)/i); if (v) out.vtpMode = v[1].toLowerCase(); }
    if (cfg) { out.ports = cfg.ports; out.model = cfg.model; out.version = cfg.version; out.location = cfg.location; Object.assign(out.region, { region: cfg.stp.region, revision: cfg.stp.revision }); out.stpMode = cfg.stp.mode || ''; out.stpForce = cfg.stp.forceVersion || ''; out.stpCfgOn = cfg.stp.enabledCfg ? true : cfg.stp.disabledCfg ? false : null; out.prioCfg = cfg.stp.prioCfg; }
    for (const s of pick(secs, /^(show (version|system$)|get system (status|performance status)|display (version|device manuinfo))/)) {
      const sys = parseSystem(s.lines);
      for (const k of Object.keys(sys)) if (sys[k] != null && sys[k] !== '' && !out[k]) out[k] = sys[k];
    }
    if (X) { for (const [k, v] of Object.entries(X.sys)) if (v != null && v !== '') out[k] = v; }
    // Cisco NX-OS: the configuration only says "version 9.3(8)"; "NX-OS" and the Nexus model decide which commands the page writes
    if (vendor === 'cisco') for (const s of pick(secs, /^show version$/)) { const sys = parseSystem(s.lines); if (/^NX-OS/.test(sys.version || '')) { out.version = sys.version; if (sys.model) out.model = sys.model; } }
    // Comware: "display device manuinfo" names the product with its SKU ("HPE FF 5940 48XGT 6QSFP+ JH394A")
    if (vendor === 'comware') for (const s of pick(secs, /^display device manuinfo$/)) { const m = s.lines.join('\n').match(/^\s*DEVICE_NAME\s*:\s*(?:H3C\s+|HPE?\s+)?(.+?)\s*$/im); if (m && !/^(none|-+)$/i.test(m[1])) { out.model = m[1]; break; } }
    out.hostname = meta.hostname || (cfg && cfg.hostname) || prompts[0] || out.hostname || (fileName || '').replace(/\.(txt|log)$/i, '');
    if (vendor === 'fortinet') {
      for (const s of pick(secs, /^get switch interface$/)) fortiPortSettings(s.lines, out.ports);
      for (const s of pick(secs, /^show full-configuration switch interface$/)) fortiFullIf(s.lines, out.ports);
      const f = fortiMgmt(secs, runSec ? runSec.lines : []);
      out.forti = { mode: f.mode, fortigate: f.fortigate, evidence: f.evidence };
      out.fortiManaged = f.managed;   // true = managed by a FortiGate (read-only in this app), false = standalone, null = unknown
    }
    out.cfgHostname = (cfg && cfg.hostname) || '';   // what the configuration says (the meta header may carry the old name)
    let stp = null;
    if (vendor === 'comware') { const c = parseStpComware(secs); if (Object.keys(c.instances).length || c.enabled != null) stp = c; }
    const base = pick(secs, /^(show spanning-tree|sh spanning-tree)$/).map(s => parseStp(s.lines)).filter(s => Object.keys(s.instances).length);
    if (base.length) stp = base[base.length - 1];
    for (const s of pick(secs, /^(show spanning-tree (detail|mst\b(?!-)|vlan|instance)|diagnose stp instance|get switch stp instance)/)) stp = mergeStp(stp, parseStp(s.lines));
    if (X) { stp = X.stp; if (cfg && cfg.stp.instances) out.region.instances = cfg.stp.instances; }
    if (!stp) stp = { protocol: '', enabled: null, instances: {} };
    for (const s of pick(secs, /^show spanning-tree summary root/)) parseStpSummaryRoot(s.lines, stp);
    for (const s of pick(secs, /mst-config|mst configuration|^display stp region-configuration$/)) Object.assign(out.region, Object.fromEntries(Object.entries(parseMstCfg(s.lines)).filter(([, v]) => v)));
    if (vendor === 'comware' && cfg && cfg.stp.instances && !out.region.instances) out.region.instances = cfg.stp.instances;
    // configured MST instances from the running config, when mst-config output is missing
    if (!out.region.instances) {
      const ins = {};
      for (const s2 of pick(secs, /^(show running-config|show run|show)$/)) for (const l of s2.lines) {
        let m2;
        if ((m2 = l.match(/^\s*spanning-tree\s+(?:instance|mst)\s+(\d{1,2})\s+vlans?\s+([\d,\- ]+)/i)) || (m2 = l.match(/^\s+instance\s+(\d{1,2})\s+vlans?\s+([\d,\- ]+)/i))) if (+m2[1] > 0) ins['MST' + (+m2[1])] = (ins['MST' + (+m2[1])] ? ins['MST' + (+m2[1])] + ',' : '') + m2[2].replace(/\s+/g, '');
      }
      if (Object.keys(ins).length) out.region.instances = ins;
    }
    out.stp = stp;
    let ll = [];
    for (const s of pick(secs, /^(show lldp (neighbor-info|neighbors?|info remote-device)|get switch lldp neighbors-summary|show cdp neighbors)$/)) ll = ll.concat(lldpFromSummary(s.lines, vendor));
    for (const s of pick(secs, /^(show lldp (neighbor-info|neighbors?|info remote-device) (detail|\S+)|get switch lldp neighbors-detail|show cdp neighbors detail|display lldp neighbor-information( verbose)?$)/)) ll = ll.concat(lldpFromDetail(s.lines));
    out.lldp = mergeLldp(X ? X.lldp : ll);
    // interfaces
    const ifs = X ? X.ifs : {};
    for (const s of pick(secs, /^(show interfaces? (brief|status)|diagnose switch physical-ports summary)$/)) parseIfStatus(s.lines, ifs);
    for (const s of pick(secs, /^show interfaces?(\s+[\w\/,.-]+)?$/).filter(s => !/brief|status|transceiver/.test(s.cmd))) parseIfCounters(s.lines, ifs);
    for (const s of pick(secs, /^(show interfaces? transceivers?|get switch modules)/)) parseOptics(s.lines, ifs);
    if (vendor === 'comware') {
      for (const s of pick(secs, /^display interface brief$/)) parseIfStatusComware(s.lines, ifs);
      for (const s of pick(secs, /^display interface$/)) parseIfCountersComware(s.lines, ifs);
      for (const s of pick(secs, /^display transceiver (diagnosis )?interface$/)) parseOpticsComware(s.lines, ifs);
    }
    for (const [k, o] of Object.entries(ifs)) {
      const c = out.ports[k];
      if (c) { o.desc ||= c.desc; o.untagged = c.untagged; o.tagged = c.tagged; o.dot1x = c.dot1x; o.macAuth = c.macAuth; o.shutdown = c.shutdown; o.lag = c.lag; }
      if (o.fiber == null && FIBER.test(o.type || '')) o.fiber = true;
      o.flags = flagIf(o);
      o.sev = o.flags.some(f => f.sev === 'crit') ? 'crit' : o.flags.length ? 'warn' : '';
      o.key = k;
    }
    for (const [k, c] of Object.entries(out.ports)) if (!ifs[k] && !/^(vlan|lag|trk|po|ae\d|irb|loopback|mgmt)/i.test(k)) ifs[k] = { port: c.name, key: k, desc: c.desc, untagged: c.untagged, tagged: c.tagged, dot1x: c.dot1x, macAuth: c.macAuth, flags: [], sev: '' };
    out.ifs = ifs;
    out.stack = X && X.stack || stackInfo(secs, vendor, out);
    let routes = [];
    for (const s of pick(secs, /^(show ip route|get router info routing-table)/)) routes = routes.concat(parseRoutes(s.lines));
    for (const s of pick(secs, /^display ip routing-table/)) routes = routes.concat(parseRoutesComware(s.lines));
    if (X) routes = X.routes;
    if (!routes.length && cfg) routes = cfg.staticRoutes;
    { const seen = new Set(); routes = routes.filter(r => { const k = [r.prefix, r.via, r.iface, r.vrf || 'default', r.proto].join('|'); if (seen.has(k)) return false; seen.add(k); return true; }); }   // 'show ip route' + 'all-vrfs'
    const def = routes.find(r => r.prefix === '0.0.0.0/0' && r.via);
    const L = cfg?.l3 || { meta: {}, vrfs: [], ospf: null, bgp: null };
    const metaOf = n => L.meta[String(n).toLowerCase().replace(/\s+/g, '')] || {};
    out.l3 = {
      routing: !!(cfg && cfg.ipRouting), defaultGw: (def && def.via) || (cfg && cfg.defaultGw) || '',
      ifs: (cfg ? cfg.l3Ifs : []).map(x => { const m = metaOf(x.name); return { ...x, vname: x.vname || m.vname || '', helpers: m.helpers || [], vrf: m.vrf || '', fhrp: (m.fhrp || []).map(f => f.type === 'HSRP' && m.hsrpVer ? { ...f, ver: m.hsrpVer } : f), ospf: m.ospf || '', shutdown: !!m.shutdown, pim: !!m.pim }; }),
      routes: routes.filter(r => r.prefix !== '0.0.0.0/0'), defaults: routes.filter(r => r.prefix === '0.0.0.0/0'),
      vrfs: L.vrfs, ospf: L.ospf, bgp: L.bgp,
      ospfNbrs: X && X.ospfNbrs || pick(all, /^show (ip )?ospf neighbor|^display ospf peer$/).flatMap(s => parseOspfNbrs(s.lines)),
      bgpNbrs: X ? X.bgpNbrs || [] : (() => { const b = pick(secs, /^show (ip )?bgp (all )?summary|^show bgp all summary|^display bgp peer ipv4$/).flatMap(s => parseBgpSum(s.lines)); return b.length ? b : pick(secs, /^display bgp peer$/).flatMap(s => parseBgpSum(s.lines)); })(),
      // the command tells the protocol: show standby / show hsrp = HSRP, show vrrp = VRRP
      fhrpState: pick(secs, /^(show (standby brief|hsrp brief|vrrp brief|vrrp)|display vrrp)$/).flatMap(s => parseFhrp(s.lines).map(f => ({ ...f, type: /vrrp/i.test(s.cmd || '') ? 'VRRP' : 'HSRP' }))),
    };
    const extra = out.l3.routes.filter(r => !['connected', 'local', 'direct'].includes(r.proto));
    out.l3.isL3 = out.l3.routing || extra.length > 0 || out.l3.ifs.filter(x => !x.secondary).length > 1 || !!out.l3.ospf || !!out.l3.bgp || out.l3.ifs.some(x => x.fhrp.length || x.helpers.length);
    if (cfg && cfg.mgmtIps.length) out.mgmtIp = cfg.mgmtIps[0];
    const tip = (meta.target || '').match(/\d+\.\d+\.\d+\.\d+/);
    if (tip) out.mgmtIp = tip[0];
    if (!out.stp.protocol && out.stpMode) out.stp.protocol = out.stpMode;
    out.time = clockInfo(meta, all, vendor, cfg && cfg.ntp);
    if (X && X.ntp) Object.assign(out.time.ntp, X.ntp);
    out.location = (cfg && cfg.location) || '';
    out.mclag = X ? X.mclag : mclagInfo(secs, vendor);
    out.bpduTimer = cfg && cfg.stp.bpduTimer || null;
    // per-port derived info (shared by all instances, see linkStp)
    linkStp(out);
    return out;
  }

  // ---------------------------------------------------------------- memory: spanning-tree ports
  // A switch with 60 VLANs x 100 ports has 6000 instance-port objects. The port's configuration (description,
  // edge, guards) and empty counters used to be copied into every one of them, which made one switch ~1 MB in
  // memory and in the project file. They now live once per port in a shared prototype: reading p.desc,
  // p.bpduGuard, p.bpduTx … works as before, JSON (project file) only holds what differs per instance.
  // Run on every parse and on every project that is loaded (older files hold the copies: they are dropped).
  const STP_NULLS = ['role', 'state', 'cost', 'prio', 'type', 'edge', 'bound', 'bpduTx', 'bpduRx', 'tcnTx', 'tcnRx'];
  const STP_CFG = ['desc', 'cfgEdge', 'bpduGuard', 'bpduFilter', 'rootGuard', 'tcnGuard', 'loopGuard', 'loopProtect'];
  function linkStp(d) {
    const inst = d && d.stp && d.stp.instances; if (!inst) return d;
    const protos = {};
    const protoFor = key => {
      if (protos[key]) return protos[key];
      const o = {}; for (const k of STP_NULLS) o[k] = null;
      const c = d.ports && d.ports[key];
      if (c) { o.desc = c.desc; o.cfgEdge = c.edge; o.bpduGuard = c.bpduGuard; o.bpduFilter = c.bpduFilter; o.rootGuard = c.rootGuard; o.tcnGuard = c.tcnGuard; o.loopGuard = c.loopGuard; o.loopProtect = c.loopProtect; }
      return (protos[key] = o);
    };
    for (const I of Object.values(inst)) {
      if (!I || !I.ports) continue;
      for (const [k, p] of Object.entries(I.ports)) {
        if (!p || typeof p !== 'object') continue;
        const key = p.key || k, pr = protoFor(key);
        if (Object.getPrototypeOf(p) !== pr) Object.setPrototypeOf(p, pr);
        for (const f of STP_NULLS) if (Object.prototype.hasOwnProperty.call(p, f) && p[f] === null) delete p[f];
        for (const f of STP_CFG) if (Object.prototype.hasOwnProperty.call(p, f) && (f in pr) && p[f] === pr[f]) delete p[f];
        if (p.key === k) delete p.key;
        if (p.key === undefined) Object.defineProperty(p, 'key', { value: k, enumerable: false, writable: true, configurable: true });
      }
    }
    return d;
  }

  return { parse, linkStp, vlanDefs, cfgCompare, CFG_RULES, normPort, normMac, shortName, parseDur, isIp, sections };
})();
if (typeof module !== 'undefined') module.exports = Parser;
