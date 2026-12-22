/* ===================== Commands shown for the read-only vendors ===================== */
/* Read-only vendors: Juniper, Extreme (EXOS and Fabric Engine), Cisco Small Business. NETCOLLECT collects and draws them; the
   commands here are only shown as text to run by hand. Ports are given as a list, rstp = protocol block on Junos. */
const RO_VENDORS = ['ciscosb', 'juniper', 'extreme', 'voss'];
const XCLI = {
  juniper: {
    edge: (ps, pr = 'rstp') => [...ps.map(p => `set protocols ${pr} interface ${p} edge`), `set protocols ${pr} bpdu-block-on-edge`],
    guard: (ps, pr = 'rstp') => [`set protocols ${pr} bpdu-block-on-edge`],
    root: (ps, pr = 'rstp') => ps.map(p => `set protocols ${pr} interface ${p} no-root-port`),
    prio: (v, n, vlan) => [vlan ? `set protocols vstp vlan ${n} bridge-priority ${v / 1024}k` : n === '0' ? `set protocols rstp bridge-priority ${v / 1024}k   # MSTP: set protocols mstp bridge-priority` : `set protocols mstp msti ${n} bridge-priority ${v / 1024}k`],
    desc: (p, t) => [`set interfaces ${p} description "${t}"`], vlan: (id, t, old) => old ? [`rename vlans ${old} to ${t.replace(/\s+/g, '_')}`] : [],
    ntp: l => l.map(x => `set system ntp server ${x}`), syslog: l => l.map(x => `set system syslog host ${x} any notice`),
    tz: ['set system time-zone Europe/Copenhagen'], telnet: ['delete system services telnet'], lldp: ['set protocols lldp interface all'], location: ['set snmp location "<building / room / rack>"'],
    clock: (y, mo, d, h, mi, s) => [`set date ${y}${mo}${d}${h}${mi}.${s}`], stpOn: ['set protocols rstp interface all'],
    wrap: l => ['configure', ...l, 'commit confirmed 5   # goes back by itself after 5 minutes', 'commit   # keep the change', 'exit'].join('\n'),
    look: p => [`show interfaces ${p} extensive`, `show interfaces diagnostics optics ${p}`], clear: p => `clear interfaces statistics ${p}`, tc: 'show spanning-tree bridge\nshow spanning-tree interface', save: '(Junos saves at commit)',
  },
  extreme: {
    edge: ps => [`configure stpd s0 ports link-type edge ${ps.join(',')} edge-safeguard enable`], guard: ps => [`configure stpd s0 ports edge-safeguard enable ${ps.join(',')}`],
    root: ps => [`configure stpd s0 ports restricted-role enable ${ps.join(',')}`], prio: (v, n) => [`configure stpd ${n === '0' ? 's0' : '<stpd of instance ' + n + '>'} priority ${v}`],
    desc: (p, t) => [`configure ports ${p} description-string "${t}"`], vlan: (id, t, old) => old ? [`configure vlan "${old}" name "${t.replace(/\s+/g, '_')}"`] : [],
    ntp: l => [...l.slice(0, 2).map((x, i) => `configure sntp-client ${i ? 'secondary' : 'primary'} ${x} vr VR-Mgmt`), 'enable sntp-client'], syslog: l => l.map(x => `configure syslog add ${x}:514 vr VR-Mgmt local0`),
    tz: ['configure timezone name CET 60 autodst name CEST 60 begins every last sunday march at 2 0 ends every last sunday october at 3 0'], telnet: ['disable telnet'], lldp: ['enable lldp ports all'], location: ['configure snmp sysLocation "<building / room / rack>"'],
    clock: (y, mo, d, h, mi, s) => [`configure time ${+mo} ${+d} ${y} ${+h} ${+mi} ${+s}`], stpOn: ['enable stpd s0'], wrap: l => l.join('\n'),
    look: p => [`show ports ${p} rxerrors no-refresh`, `show ports ${p} transceiver information`], clear: () => 'clear counters ports', tc: 'show stpd s0\nshow stpd s0 ports', save: 'save configuration',
  },
  voss: {
    port: (p, l) => [`interface gigabitEthernet ${p}`, ...l.map(x => ' ' + x), 'exit'],
    edge: ps => ps.flatMap(p => XCLI.voss.port(p, ['spanning-tree mstp edge-port true', 'spanning-tree bpduguard enable'])), guard: ps => ps.flatMap(p => XCLI.voss.port(p, ['spanning-tree bpduguard enable'])),
    prio: (v, n) => [n === '0' ? `spanning-tree mstp priority ${v}` : `spanning-tree mstp msti ${n} priority ${v}`], desc: (p, t) => XCLI.voss.port(p, [`name "${t}"`]), vlan: (id, t) => [`vlan name ${id} "${t}"`],
    ntp: l => [...l.map(x => `ntp server ${x}`), 'ntp'], syslog: l => l.flatMap((x, i) => [`syslog host ${i + 1} address "${x}"`, `syslog host ${i + 1} enable`]), telnet: ['no boot config flags telnetd'], location: ['snmp-server location "<building / room / rack>"'],
    tz: ['clock time-zone Europe Copenhagen'], wrap: l => ['configure terminal', ...l, 'end'].join('\n'),
    look: p => [`show interfaces gigabitEthernet error ${p}`, `show pluggable-optical-modules detail ${p}`], tc: 'show spanning-tree mstp status\nshow spanning-tree mstp port role', save: 'save config',
  },
  ciscosb: {
    port: (p, l) => [`interface ${p}`, ...l.map(x => ' ' + x), 'exit'],
    edge: ps => ps.flatMap(p => XCLI.ciscosb.port(p, ['spanning-tree portfast', 'spanning-tree bpduguard enable'])), guard: ps => ps.flatMap(p => XCLI.ciscosb.port(p, ['spanning-tree bpduguard enable'])), root: ps => ps.flatMap(p => XCLI.ciscosb.port(p, ['spanning-tree guard root'])),
    prio: (v, n, vlan) => [vlan ? `spanning-tree vlan ${n} priority ${v}` : n === '0' ? `spanning-tree priority ${v}` : `spanning-tree mst ${n} priority ${v}`], desc: (p, t) => XCLI.ciscosb.port(p, [`description "${t}"`]), vlan: (id, t) => [`interface vlan ${id}`, ` name "${t}"`, 'exit'],
    ntp: l => ['clock source sntp', 'sntp unicast client enable', ...l.map(x => `sntp server ${x} poll`)], syslog: l => l.map(x => `logging host ${x}`), tz: ['clock timezone CET +1', 'clock summer-time CEST recurring eu'], telnet: ['no ip telnet server'], lldp: ['lldp run'], location: ['snmp-server location "<building / room / rack>"'],
    clock: (y, mo, d, h, mi, s, mon) => [`clock set ${h}:${mi}:${s} ${+d} ${mon} ${y}`], stpOn: ['spanning-tree'], wrap: l => ['configure terminal', ...l, 'end'].join('\n'),
    look: p => [`show interfaces counters ${p}`, `show fiber-ports optical-transceiver interface ${p}`], clear: p => `clear counters ${p}`, tc: 'show spanning-tree detail', save: 'copy running-config startup-config',
  },
};
/** text of one XCLI entry, wrapped in the vendor's configuration mode; '' when the vendor has no such command here */
const xcli = (v, what, ...a) => { const x = XCLI[v], f = x?.[what], l = typeof f === 'function' ? f(...a) : f; return l?.length ? x.wrap(l) : ''; };
