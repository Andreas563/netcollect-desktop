// Simulated switches (Cisco IOS, AOS-CX, ArubaOS-Switch, Comware 7) that listen for SSH on port 22 of a loopback address.
// They keep a running- and a saved configuration and have a working rollback timer, so a test can check what the
// switch really looks like after a push. They know only the commands NETCOLLECT needs; the texts follow web/samples.
// They do not replace a test against real switches: a wording that differs in a real release is not found here.
const { Server, utils } = require('ssh2');
const HOSTKEY = utils.generateKeyPairSync('ecdsa', { bits: 256 }).private;
const clone = c => ({ hostname: c.hostname, vlans: new Map(c.vlans), ports: new Map([...c.ports].map(([k, p]) => [k, { ...p, vlans: new Set(p.vlans) }])), extra: [...c.extra] });
const list = s => new Set([...s].sort((a, b) => a - b));
const BAD = { cisco: "                ^\n% Invalid input detected at '^' marker.\n", arubacx: 'Invalid input: ', aruba: 'Invalid input: ', comware: "        ^\n % Unrecognized command found at '^' position.\n" };

class Sim {
  /** o: vendor, ip, hostname, vlans {id: name}, trunks [{port, vlans, nb: {name, port, ip, mac}}], mac, root, minute (ms per rollback minute), fault {} */
  constructor(o) {
    Object.assign(this, { user: 'admin', pw: 'Sim-pw-1', minute: 1000, bootMs: 1500, root: o.mac, fault: {} }, o);
    const c = { hostname: o.hostname, vlans: new Map(Object.entries(o.vlans).map(([k, v]) => [+k, v])), ports: new Map(o.trunks.map(t => [t.port, { trunk: true, vlans: new Set(t.vlans), desc: '' }])), extra: [] };
    this.running = c; this.saved = clone(c); this.log = []; this.conns = new Set(); this.boots = 0; this.rollbacks = 0; this.timer = null; this.down = false;
  }
  text(c = this.running) { return this.render(c); }
  listen() {
    this.srv = new Server({ hostKeys: [HOSTKEY] }, k => {
      if (this.down) { k.end(); return; }
      this.conns.add(k); k.on('close', () => this.conns.delete(k)); k.on('error', () => { });
      k.on('authentication', a => a.method === 'password' && a.username === this.user && a.password === this.pw ? a.accept() : a.reject(['password']));
      k.on('session', acc => { const s = acc(); for (const e of ['pty', 'window-change', 'env']) s.on(e, a => a && a()); s.on('shell', a => this.shell(a(), k)); });
    });
    return new Promise((res, rej) => this.srv.once('error', rej).listen(22, this.ip, res));
  }
  close() { clearTimeout(this.timer?.t); for (const k of this.conns) k.end(); this.srv?.close(); }
  drop() { for (const k of this.conns) k.end(); }
  arm(min) {
    clearTimeout(this.timer?.t); const snap = clone(this.running);
    this.timer = { min, t: setTimeout(() => { this.timer = null; this.rollbacks++; this.vendor === 'arubacx' ? this.running = snap : this.reboot(); }, min * this.minute) };
  }
  disarm() { clearTimeout(this.timer?.t); this.timer = null; }
  reboot() { this.boots++; this.down = true; this.drop(); this.running = clone(this.saved); setTimeout(() => { this.down = false; }, this.bootMs); }

  shell(ch, k) {
    const v = this.vendor, st = { view: null, en: !(this.enablePw && v === 'cisco'), paged: true }; let buf = '', ask = null, more = null, busy = Promise.resolve();
    const prompt = () => {
      const h = this.running.hostname, w = st.view;
      if (v === 'comware') return !w ? `<${h}>` : w === 'cfg' ? `[${h}]` : `[${h}-${w.vlan ? 'vlan' + w.vlan : w.port}]`;
      return h + (!w ? (st.en ? '#' : '>') : w === 'cfg' ? '(config)#' : w.vlan ? (v === 'cisco' ? '(config-vlan)#' : v === 'aruba' ? `(vlan-${w.vlan})#` : `(config-vlan-${w.vlan})#`) : v === 'aruba' ? `(eth-${w.port})#` : '(config-if)#') + (v === 'cisco' ? '' : ' ');
    };
    const raw = t => { try { ch.write(t.replace(/\n/g, '\r\n')); } catch { } };
    const emit = async t => {
      if (this.fault.slow && t.length > 100) for (let i = 0; i < t.length; i += 60) { raw(t.slice(i, i + 60)); await new Promise(r => setTimeout(r, this.fault.slow)); }
      else raw(t);
    };
    const show = async t => {
      const l = t.split('\n');
      if (st.paged && this.fault.pager && l.length > 20) { await emit(l.slice(0, 20).join('\n') + '\n'); more = l.slice(20).join('\n'); raw(v === 'comware' ? '---- More ----' : ' --More-- '); return false; }
      await emit(t); return true;
    };
    // the command worked, but the connection ends (dropAfter) or no prompt comes back (hang)
    // a hung switch also gives no prompt for a stray Enter (e.g. the one after a single-key answer); the next real command wakes it
    const quiet = cmd => { if (this.fault.dropAfter?.test(cmd)) { k.end(); return true; } return (st.mute = !!this.fault.hang?.test(cmd)); };
    const run = async line => {
      const cmd = line.trim(); if (!cmd) { if (!st.mute) raw(prompt()); return; }
      st.mute = false;
      this.log.push(cmd);
      const f = this.fault;
      if (f.drop?.test(cmd)) { k.end(); return; }
      if (f.refuse?.test(cmd)) { raw((BAD[v].endsWith('\n') ? BAD[v] : BAD[v] + cmd + '\n') + prompt()); return; }
      const r = this.exec(cmd, st);
      if (r.ask) { ask = r.ask; raw(r.ask.q); return; }
      if (quiet(cmd)) return;
      if (r.end) { ch.exit(0); ch.end(); return; }
      if (await show(r.out || '')) raw(prompt());
    };
    raw('\n' + prompt());
    ch.on('data', d => {
      for (const c of d.toString()) busy = busy.then(async () => {
        if (more != null) { const t = more; more = null; raw('\r          \r'); if (c !== 'q' && await show(t)) raw(prompt()); return; }
        if (ask && ask.key) { const a = ask; ask = null; raw(c === '\r' ? '\n' : c + '\n'); a.done(c); if (quiet(a.cmd)) return; raw(prompt()); return; }
        if (c === '\r' || c === '\n') {
          const l = buf; buf = ''; raw('\n');
          if (ask) { const a = ask; ask = null; const next = a.done(l.trim()); if (next?.ask) { ask = next.ask; raw(ask.q); return; } raw((next?.out || '') + prompt()); return; }
          await run(l);
        } else { buf += c; if (!ask?.secret) raw(c); }
      });
    });
  }

  exec(cmd, st) {
    const v = this.vendor, R = this.running, bad = { out: BAD[v].endsWith('\n') ? BAD[v] : `${BAD[v]}${cmd}\n` }, ok = { out: '' }; let m;
    if (!st.en) {
      if (cmd === 'enable') return { ask: { q: 'Password: ', secret: true, done: p => { if (p === this.enablePw) st.en = true; else return { out: '% Access denied\n\n' }; } } };
      if (!/^(show version|terminal |exit)/.test(cmd)) return bad;
    }
    // paging, leaving
    if (/^(terminal (length|width) |no page$|screen-length disable$)/.test(cmd)) { if (this.fault.pager === 'always') return bad; st.paged = false; return ok; }
    if (st.view) {
      const w = st.view;
      if (cmd === (v === 'comware' ? 'return' : 'end')) { st.view = null; return ok; }
      if (cmd === (v === 'comware' ? 'quit' : 'exit')) { st.view = w === 'cfg' ? null : 'cfg'; return ok; }
      if ((m = cmd.match(/^vlan (\d+)$/))) { const id = +m[1]; if (!R.vlans.has(id)) R.vlans.set(id, v === 'cisco' || v === 'comware' ? `VLAN${String(id).padStart(4, '0')}` : `VLAN${id}`); st.view = { vlan: id }; return ok; }
      if ((m = cmd.match(/^interface (\S+)$/))) { if (!R.ports.has(m[1])) return bad; st.view = { port: m[1] }; return ok; }
      if ((m = cmd.match(/^(?:hostname|sysname) "?([\w.-]+)"?$/))) { R.hostname = m[1]; return ok; }
      if (w.vlan && (m = cmd.match(/^name "?([\w.-]+)"?$/))) { R.vlans.set(w.vlan, m[1]); return ok; }
      if (w.vlan && v === 'aruba' && (m = cmd.match(/^tagged (\S+)$/))) { for (const p of m[1].split(',')) { if (!R.ports.has(p)) return bad; R.ports.get(p).vlans.add(w.vlan); } return ok; }
      if (w.port && (m = cmd.match({ cisco: /^switchport trunk allowed vlan add ([\d,]+)$/, arubacx: /^vlan trunk allowed ([\d,]+)$/, comware: /^port trunk permit vlan ([\d ]+)$/ }[v] || /^$a/))) { const p = R.ports.get(w.port); for (const x of m[1].split(/[, ]/)) p.vlans.add(+x); p.vlans = list(p.vlans); return ok; }
      if ((m = cmd.match(/^(ntp server|snmp-server location) (\S+)$/)) && v !== 'comware') { if (!R.extra.includes(cmd)) R.extra.push(cmd); st.view = 'cfg'; return ok; }
      return bad;
    }
    if (cmd === { cisco: 'configure terminal', arubacx: 'configure terminal', aruba: 'configure', comware: 'system-view' }[v]) { st.view = 'cfg'; return ok; }
    if (cmd === 'exit' || cmd === 'logout' || cmd === 'quit') return { end: true };
    if (cmd === (v === 'comware' ? 'save force' : 'write memory')) {
      if (this.fault.saveSilent) return ok;
      this.saved = clone(R);
      return { out: { cisco: 'Building configuration...\n[OK]\n', arubacx: 'Copying configuration: [Success]\n', aruba: '', comware: 'Validating file. Please wait...\nSaved the current configuration to mainboard device successfully.\n' }[v] };
    }
    // rollback timer
    const lies = this.fault.armLies;   // accepts the command but schedules nothing
    if (v === 'cisco') {
      if ((m = cmd.match(/^reload in (\d+)$/))) { const go = () => ({ ask: { q: `Reload scheduled in ${m[1]} minutes by admin on vty0\nProceed with reload? [confirm]`, key: true, cmd, done: () => { if (!lies) this.arm(+m[1]); } } }); return this.text() !== this.text(this.saved) ? { ask: { q: '\nSystem configuration has been modified. Save? [yes/no]: ', done: go } } : go(); }
      if (cmd === 'reload cancel') { if (!this.fault.cancelLies) this.disarm(); return { out: '\n\n***\n*** --- SHUTDOWN ABORTED ---\n***\n\n' }; }
      if (cmd === 'show reload') return { out: this.timer ? `Reload scheduled in ${this.timer.min} minutes by admin on vty0\n` : 'No reload is scheduled.\n' };
    }
    if (v === 'aruba') {
      if ((m = cmd.match(/^reload after (\d+)$/))) return { ask: { q: `Reload scheduled in ${m[1]} minutes\nThis will cause a reload at the scheduled time. Continue [y/n]? `, key: true, cmd, done: a => { if (a === 'y' && !lies) this.arm(+m[1]); } } };
      if (cmd === 'no reload') { this.disarm(); return ok; }
    }
    if (v === 'arubacx') {
      if ((m = cmd.match(/^checkpoint auto (\d+)$/))) { this.arm(+m[1]); return ok; }
      if (cmd === 'checkpoint auto confirm') { if (!this.timer) return { out: 'Error: no auto checkpoint is active\n' }; this.disarm(); return ok; }
    }
    if (v === 'comware') {
      if ((m = cmd.match(/^scheduler reboot delay (\d+)$/))) return { ask: { q: `Reboot system in ${m[1]} minutes. Continue? [Y/N]:`, key: true, cmd, done: a => { if (/y/i.test(a) && !lies) this.arm(+m[1]); } } };
      if (cmd === 'undo scheduler reboot') { if (!this.fault.cancelLies) this.disarm(); return ok; }
      if (cmd === 'display scheduler reboot') return { out: this.timer ? `System will reboot at 14:30:00 12/18/2026 (in 0 hours and ${this.timer.min} minutes).\n` : '' };
    }
    const o = this.showCmd(cmd); return o == null ? bad : { out: o };
  }

  render(c) {
    const v = this.vendor, V = [...c.vlans].sort((a, b) => a[0] - b[0]), P = [...c.ports], csv = s => [...list(s)].join(',');
    if (v === 'cisco') return ['version 17.9', `hostname ${c.hostname}`, 'spanning-tree mode rapid-pvst', ...V.filter(([i]) => i > 1).flatMap(([i, n]) => [`vlan ${i}`, ` name ${n}`, '!']), ...P.flatMap(([n, p]) => [`interface ${n}`, ` switchport trunk allowed vlan ${csv(p.vlans)}`, ' switchport mode trunk', '!']), ...c.extra, 'end', ''].join('\n');
    if (v === 'arubacx') return ['!Version ArubaOS-CX FL.10.13.1000', `hostname ${c.hostname}`, ...c.extra, `vlan ${V.map(x => x[0]).join(',')}`.replace(/^vlan .*/, 'vlan 1'), ...V.filter(([i]) => i > 1).flatMap(([i, n]) => [`vlan ${i}`, `    name ${n}`]), 'spanning-tree', ...P.flatMap(([n, p]) => [`interface ${n}`, '    no shutdown', '    no routing', '    vlan trunk native 1', `    vlan trunk allowed ${csv(p.vlans)}`]), ''].join('\n');
    if (v === 'aruba') return ['', '; JL256A Configuration Editor; Created on release #WC.16.10.0012', `hostname "${c.hostname}"`, ...c.extra, ...V.flatMap(([i, n]) => { const t = P.filter(([, p]) => p.vlans.has(i)).map(x => x[0]); return [`vlan ${i}`, `   name "${n}"`, ...(t.length ? [`   tagged ${t.join(',')}`] : []), '   exit']; }), 'spanning-tree', ''].join('\n');
    return ['#', ' version 7.1.070, Release 2612P05', '#', ` sysname ${c.hostname}`, '#', ' lldp global enable', '#', ...V.flatMap(([i, n]) => [`vlan ${i}`, ` name ${n}`, '#']), ' stp mode mstp', ' stp global enable', '#', ...P.flatMap(([n, p]) => [`interface ${n}`, ' port link-mode bridge', ' port link-type trunk', ` port trunk permit vlan ${[...list(p.vlans)].join(' ')}`, '#']), 'return', ''].join('\n');
  }
  showCmd(cmd) {
    const v = this.vendor, R = this.running, T = this.trunks.filter(t => t.nb), V = [...R.vlans].sort((a, b) => a[0] - b[0]), S = this.fault.lldpGone && this.timer ? [] : T;
    const dash = m => m.replace(/[:.]/g, '').replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3'), dot = m => dash(m).replace(/-/g, '.'), isRoot = this.root === this.mac;
    if (v === 'cisco') switch (cmd) {
      case 'show version': return `Cisco IOS XE Software, Version 17.09.04a\nCisco IOS Software [Cupertino], Catalyst L3 Switch Software\n${R.hostname} uptime is 5 weeks\ncisco C9300-48P (X86) processor\n`;
      case 'show running-config': return 'Building configuration...\n\nCurrent configuration : 2000 bytes\n!\n' + this.text();
      case 'show startup-config': return 'Using 2000 out of 2097152 bytes\n!\n' + this.text(this.saved);
      case 'show vlan brief': return '\nVLAN Name                             Status    Ports\n---- -------------------------------- --------- -------------------------------\n' + V.map(([i, n]) => `${String(i).padEnd(4)} ${n.padEnd(32)} active\n`).join('');
      case 'show lldp neighbors detail': return S.map(t => `------------------------------------------------\nLocal Intf: ${t.port}\nChassis id: ${dot(t.nb.mac)}\nPort id: ${t.nb.port}\nPort Description: uplink\nSystem Name: ${t.nb.name}\n\nSystem Capabilities: B,R\nEnabled Capabilities: B\n\nManagement Addresses:\n    IP: ${t.nb.ip}\n`).join('') + `\nTotal entries displayed: ${S.length}\n`;
      case 'show spanning-tree': return `\nVLAN0001\n  Spanning tree enabled protocol rstp\n  Root ID    Priority    4097\n             Address     ${dot(this.root)}\n${isRoot ? '             This bridge is the root\n' : ''}\n  Bridge ID  Priority    4097  (priority 4096 sys-id-ext 1)\n             Address     ${dot(this.mac)}\n\nInterface           Role Sts Cost      Prio.Nbr Type\n------------------- ---- --- --------- -------- --------------------------------\n${this.trunks.map(t => `${t.port.replace('GigabitEthernet', 'Gi').padEnd(19)} Desg FWD 4         128.1    P2p\n`).join('')}`;
      default: return /^show /.test(cmd) ? '' : null;
    }
    if (v === 'arubacx') switch (cmd) {
      case 'show version': return '-----------------------------------------------------------------------------\nArubaOS-CX\n-----------------------------------------------------------------------------\nVersion      : FL.10.13.1000\n';
      case 'show running-config': return 'Current configuration:\n!\n' + this.text();
      case 'show startup-config': return 'Startup configuration:\n!\n' + this.text(this.saved);
      case 'show vlan': return '\n----------------------------------------------------------------------\nVLAN  Name                              Status  Reason   Type      Interfaces\n----------------------------------------------------------------------\n' + V.map(([i, n]) => `${String(i).padEnd(5)} ${n.padEnd(33)} up      ok       static    ${this.trunks[0].port}\n`).join('');
      case 'show lldp neighbor-info': case 'show lldp neighbor-info detail': return `\nLLDP Neighbor Information\n=========================\n\nTotal Neighbor Entries          : ${S.length}\n\nLOCAL-PORT  CHASSIS-ID         PORT-ID                      PORT-DESC                    TTL      SYS-NAME\n---------------------------------------------------------------------------------------------------------\n` + (cmd.endsWith('detail') ? '' : S.map(t => `${t.port.padEnd(11)} ${t.nb.mac}  ${t.nb.port.padEnd(28)} ${t.nb.port.padEnd(28)} 120      ${t.nb.name}\n`).join(''));
      default: return /^show /.test(cmd) ? '' : null;
    }
    if (v === 'aruba') switch (cmd) {
      case 'show system': return `\n Status and Counters - General System Information\n\n  System Name        : ${R.hostname}\n  Software revision  : WC.16.10.0012\n`;
      case 'show version': return 'Image stamp:    /ws/swbuildm/rel_ajanta_qaoff/code/build/bom\n                WC.16.10.0012\n';
      case 'show running-config': return '\nRunning configuration:\n' + this.text();
      case 'show config': return '\nStartup configuration: 5\n' + this.text(this.saved);
      case 'show vlans': return '\n Status and Counters - VLAN Information\n\n  VLAN ID Name                             | Status     Voice Jumbo\n  ------- -------------------------------- + ---------- ----- -----\n' + V.map(([i, n]) => `  ${String(i).padEnd(7)} ${n.padEnd(32)} | Port-based No    No\n`).join('');
      case 'show lldp info remote-device': return '\n LLDP Remote Devices Information\n\n  LocalPort | ChassisId                 PortId PortDescr SysName\n  --------- + ------------------------- ------ --------- ----------------------\n' + S.map(t => `  ${t.port.padEnd(9)} | ${t.nb.mac.replace(/:/g, ' ').padEnd(25)} ${t.nb.port.padEnd(6)} ${t.nb.port.padEnd(9)} ${t.nb.name}\n`).join('');
      default: return /^show /.test(cmd) ? '' : null;
    }
    switch (cmd) {
      case 'display version': return 'HPE Comware Software, Version 7.1.070, Release 2612P05\nHPE FF 5940 48XGT 6QSFP+ Switch uptime is 1 week\n';
      case 'display current-configuration': return this.text();
      case 'display saved-configuration': return this.text(this.saved);
      case 'display vlan brief': return 'Brief information about all VLANs:\nSupported Minimum VLAN ID: 1\nSupported Maximum VLAN ID: 4094\nDefault VLAN ID: 1\nVLAN ID   Name                             Port\n' + V.map(([i, n]) => `${String(i).padEnd(9)} ${n.padEnd(32)} XGE1/0/47\n`).join('');
      case 'display lldp neighbor-information verbose': return S.map(t => `LLDP neighbor-information of port 47[${t.port}]:\nLLDP agent nearest-bridge:\n LLDP neighbor index : 1\n Chassis type        : MAC address\n Chassis ID          : ${dash(t.nb.mac)}\n Port ID type        : Interface name\n Port ID             : ${t.nb.port}\n System name         : ${t.nb.name}\n System capabilities supported : Bridge,Router\n System capabilities enabled   : Bridge\n Management address                : ${t.nb.ip}\n\n`).join('');
      default: return /^display /.test(cmd) ? '' : /^show /.test(cmd) ? null : null;
    }
  }
}
/** a small site: a Cisco core with one AOS-CX, one Comware and one ArubaOS-Switch behind it */
function campus(net, extra = {}) {
  const N = { core: ['SIM-CORE', 11, '00:11:22:33:44:01'], cx: ['SIM-CX', 12, '00:11:22:33:44:02'], cw: ['SIM-CW', 13, '00:11:22:33:44:03'], pv: ['SIM-PV', 14, '00:11:22:33:44:04'] };
  const nb = (k, port) => ({ name: N[k][0], ip: `${net}.${N[k][1]}`, mac: N[k][2], port }), base = k => ({ hostname: N[k][0], ip: `${net}.${N[k][1]}`, mac: N[k][2], root: N.core[2], ...extra });
  const vl = { 1: 'default', 10: 'USERS', 20: 'VOICE' };
  return {
    core: new Sim({ vendor: 'cisco', ...base('core'), vlans: vl, trunks: [{ port: 'GigabitEthernet1/0/1', vlans: [10, 20], nb: nb('cx', '1/1/25') }, { port: 'GigabitEthernet1/0/2', vlans: [10, 20], nb: nb('cw', 'Ten-GigabitEthernet1/0/47') }, { port: 'GigabitEthernet1/0/3', vlans: [10, 20], nb: nb('pv', '25') }] }),
    cx: new Sim({ vendor: 'arubacx', ...base('cx'), vlans: vl, trunks: [{ port: '1/1/25', vlans: [10, 20], nb: nb('core', 'Gi1/0/1') }] }),
    cw: new Sim({ vendor: 'comware', ...base('cw'), vlans: vl, trunks: [{ port: 'Ten-GigabitEthernet1/0/47', vlans: [10, 20], nb: nb('core', 'Gi1/0/2') }] }),
    pv: new Sim({ vendor: 'aruba', ...base('pv'), vlans: vl, trunks: [{ port: '25', vlans: [10, 20], nb: nb('core', 'Gi1/0/3') }] }),
  };
}
/** A read-only switch that answers with the output in web/samples/<file>.txt, for the vendors NETCOLLECT never changes. It keeps
    each system's habits: prompt, paging command, and Extreme EXOS' pager and command counter. Everything else is an error. */
class Replay extends Sim {
  constructor(o) {
    super({ vlans: {}, trunks: [], mac: '', ...o }); this.cmds = new Map(); let cur = null;
    for (const l of require('fs').readFileSync(require('path').join(process.env.NC_SAMPLES || __dirname + '/../../web/samples', o.file + '.txt'), 'utf8').split('\n')) {
      const m = l.match(/^(?:\* )?(?:\w+@)?([\w-]+)(?:[.:]\d+)?\s?[#>]\s*(show .+)$/);
      if (m) { this.hostname = m[1]; this.cmds.set(m[2], cur = []); } else if (!/^\{master:\d\}$/.test(l)) cur?.push(l);
    }
  }
  shell(ch) {
    const v = this.vendor, h = this.hostname, page = { juniper: 'set cli screen-length 0', ciscosb: 'terminal datadump', voss: 'terminal more disable', cisco: 'terminal length 0' }[v];
    let n = 1, buf = '', more = null, paged = true;
    const raw = t => ch.write(t.replace(/\n/g, '\r\n'));
    const prompt = () => raw({ juniper: `\n{master:0}\nadmin@${h}> `, extreme: `* ${h}.${n++} # `, voss: `${h}:1#`, ciscosb: `${h}#`, cisco: `${h}# ` }[v]);
    const show = l => { if (paged && l.length > 20) { more = l.slice(20); raw(l.slice(0, 20).join('\n') + '\n' + (v === 'extreme' ? 'Press <SPACE> to continue or <Q> to quit:' : v === 'juniper' ? '---(more)---' : '--More--')); } else { raw(l.join('\n') + '\n'); prompt(); } };
    if (v === 'extreme') raw('\nExtremeXOS\nCopyright (C) Extreme Networks. All rights reserved.\n\n'); prompt();
    ch.on('data', d => { for (const c of d.toString()) {
      if (more) { const l = more; more = null; raw('\r\x1b[K'); if (c === ' ') show(l); else prompt(); continue; }
      if (c !== '\r') { buf += c; raw(c); continue; }
      const cmd = buf.trim(); buf = ''; raw('\n'); if (!cmd) { prompt(); continue; }
      this.log.push(cmd);
      if (/^(exit|quit|logout)$/.test(cmd)) { ch.exit(0); ch.end(); return; }
      if (cmd === page) { paged = false; if (v === 'juniper') raw('Screen length set to 0\n'); prompt(); continue; }
      if (cmd === 'set cli screen-width 0' && v === 'juniper') { raw('Screen width set to 0\n'); prompt(); continue; }
      const out = this.cmds.get(cmd); if (out) { show(out); continue; }
      raw({ juniper: '        ^\nsyntax error, expecting <command>.\n', extreme: '%% Invalid input detected at \'^\' marker.\n', ciscosb: '% Unrecognized command\n' }[v] || "                 ^\n% Invalid input detected at '^' marker.\n"); prompt();
    } });
  }
}
module.exports = { Sim, Replay, campus, clone };
