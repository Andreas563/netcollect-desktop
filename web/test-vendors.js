// Juniper Junos, Extreme EXOS / Fabric Engine, Cisco Small Business and Cisco NX-OS: the synthetic samples through the parser.
const fs = require('fs'), path = require('path'), assert = require('assert'), vm = require('vm');
const P = require('./parser.js'), X = require('./vendors.js');
const rd = f => fs.readFileSync(path.join(__dirname, 'samples', f + '.txt'), 'utf8'), get = f => P.parse(rd(f), f);
const ports = (d, i = 'MST0') => Object.fromEntries(Object.values(d.stp.instances[i].ports).map(p => [p.port, `${p.role} ${p.state}`]));
const pick = (o, ...k) => k.map(x => o[x]);
const j = get('juniper'), e = get('extreme'), v = get('voss'), s = get('ciscosb'), n = get('nxos');

assert.deepStrictEqual([j, e, v, s, n].map(d => [d.vendor, d.hostname, d.model, d.version]), [['juniper', 'SW-JUN-01', 'EX3400-48P', 'Junos 21.4R3-S4.9'], ['extreme', 'SW-EXT-01', 'X450G2-48t-10G4', 'EXOS 31.7.2.28'],
  ['voss', 'SW-VSP-01', '7400-48Y-8C-F', 'VOSS 8.10.2.0'], ['ciscosb', 'SW-SMB-01', 'SG350-28', '2.5.9.16'], ['cisco', 'SW-NX-01', 'Nexus9000 C93180YC-EX', 'NX-OS 9.3(8)']]);
for (const f of ['juniper', 'extreme', 'voss', 'ciscosb', 'nxos']) {   // recognised without the collector's header, and without a file name
  const d = P.parse(rd(f).replace(/^#STPCOLLECT.*\n/gm, '')); assert.strictEqual(d.vendor, get(f).vendor, f + ': vendor from the text'); assert.strictEqual(d.hostname, get(f).hostname);
}
// spanning tree: root, own bridge, roles
for (const [d, prio, mac, rp, i] of [[j, 16384, '31', 'ae0'], [e, 12288, '33', '49'], [v, 8192, '34', '1/48'], [s, 32768, '35', 'gi28'], [n, 32778, '36', 'port-channel101', 'VLAN10']]) {
  const I = d.stp.instances[i || 'MST0']; assert.deepStrictEqual(pick(I, 'rootMac', 'bridgePrio', 'bridgeMac', 'rootPort', 'isRoot'), ['02:00:00:00:00:01', prio, '02:00:00:00:00:' + mac, rp, false], d.hostname); assert.strictEqual(d.stp.enabled, true);
}
assert.deepStrictEqual(ports(j)['xe-0/2/1'], 'Alternate Blocking'); assert.deepStrictEqual(ports(e), { 1: 'Designated Forwarding', 2: 'Disabled Disabled', 49: 'Root Forwarding', 50: 'Designated Forwarding', 51: 'Alternate Blocking' });
assert.deepStrictEqual(ports(v)['1/47'], 'Alternate Blocking'); assert.deepStrictEqual(ports(s).gi27, 'Alternate Blocking'); assert(e.stp.instances.MST1.isRoot); assert.deepStrictEqual(e.region.instances, { MST1: '10' });
assert.deepStrictEqual([j, e, s].map(d => d.stp.instances.MST0.tcCount), [7, 12, 5]);
// port settings: VLANs, edge, guards, descriptions, LAG
const cfg = (d, p) => pick(d.ports[P.normPort(p)], 'mode', 'access', 'native', 'allowed', 'edge', 'bpduGuard', 'rootGuard', 'lag', 'desc');
assert.deepStrictEqual(cfg(j, 'ge-0/0/0.0'), ['access', '10', '', '', true, true, false, '', 'Desk 12; window']);
assert.deepStrictEqual(cfg(j, 'ge-0/0/10'), ['trunk', '', '1', '10,20,40,41,42', false, false, false, '', 'AP-HALL']);
assert.deepStrictEqual(cfg(j, 'xe-0/2/1').slice(3, 7), ['all', false, false, true]); assert.strictEqual(j.ports['xe-0/2/0'].lag, 'ae0'); assert(j.ports['ge-0/0/20'].shutdown); assert(!j.ports['ge-0/0/21'], 'inactive: is not configured');
assert.deepStrictEqual(cfg(e, '1'), ['trunk', '', '10', '30', true, true, false, '', 'Desk-1']); assert.deepStrictEqual(pick(e.ports['5'], 'edge', 'bpduGuard'), [true, false]); assert(e.ports['50'].rootGuard && e.ports['48'].shutdown && e.ports['52'].lag === '51');
assert.deepStrictEqual(cfg(v, '1/1'), ['access', '10', '', '', true, true, false, '', 'Desk 1']); assert.strictEqual(v.ports['1/47'].allowed, '1,10,99'); assert.strictEqual(v.stack, null, 'slot/port is not a stack');
assert.deepStrictEqual(cfg(s, 'gi1'), ['access', '10', '', '', true, true, false, '', 'Desk 1']); assert.deepStrictEqual(cfg(s, 'gi28').slice(0, 4), ['trunk', '', '99', '10,20']);
assert.deepStrictEqual(pick(n.ports['eth1/1'], 'edge', 'bpduGuard', 'access'), [true, true, '10']);
assert.deepStrictEqual([j, e, v, s].map(d => d.vlanDefs[10]), ['USERS', 'USERS', 'USERS', 'USERS']); assert.deepStrictEqual(j.stack.members, [0, 1]);
// neighbours with their cable ends
const nb = d => d.lldp.map(x => [x.key, x.sysName, x.portId, x.isSwitch]);
assert.deepStrictEqual(nb(e), [['49', 'SW-JUN-01', 'xe-0/2/1', true], ['1', 'PHONE-1', undefined, false], ['50', 'SW-EXT-02', '1:24', true]]);
assert.deepStrictEqual(nb(v), [['1/47', 'SW-EXT-01', '50', true], ['1/48', 'SW-CORE-01', '1/1/8', true]]); assert.deepStrictEqual(nb(s).map(x => x[3]), [false, true, true]);
assert.deepStrictEqual(nb(n), [['eth1/49', 'SW-CORE-01', '1/1/10', true], ['eth1/50', 'SW-NX-02', 'Ethernet1/50', true]]); assert.deepStrictEqual(nb(j)[0], ['xe-0/2/0', 'SW-CORE-01', '1/1/7', true]); assert.strictEqual(j.lldp[0].mgmt, '10.10.0.1');
// interfaces, routes, time
assert.deepStrictEqual(pick(j.ifs['ge-0/0/0'], 'link', 'speed', 'crc', 'inErrors', 'rxBytes'), ['up', '1000', 12500, 12500, 1000200300]); assert.deepStrictEqual(pick(j.ifs['xe-0/2/0'], 'txPower', 'rxPower'), [-2.36, -15.38]);
assert.deepStrictEqual(pick(e.ifs['1'], 'link', 'crc', 'txPkts', 'rxBytes'), ['up', 1500, 1000, 1280000]); assert.strictEqual(e.ifs['50'].rxPower, -40); assert.strictEqual(v.ifs['1/1'].crc, 2200); assert.strictEqual(s.ifs.gi28.duplex, 'half'); assert(!s.ifs.gi1.fiber);
assert.deepStrictEqual(pick(n.ifs['eth1/1'], 'link', 'crc', 'rxPkts', 'txBytes', 'txPower', 'rxPower', 'txDrops'), ['up', 1200, 1000, 1280000, -2.31, -12.6, 50]); assert.strictEqual(n.ifs['eth1/2'].link, 'down');
for (const d of [j, e, v, s, n]) { assert(d.l3.defaultGw, d.hostname + ': default gateway'); assert.strictEqual(d.time.driftSec, -1, d.hostname + ': clock'); assert.deepStrictEqual(d.time.ntp.servers, ['10.10.0.5']); }
assert.deepStrictEqual(j.l3.routes.map(r => r.proto), ['connected', 'local', 'connected', 'static', 'ospf']); assert.deepStrictEqual(n.l3.routes.map(r => [r.prefix, r.proto]), [['10.20.10.0/24', 'connected'], ['10.60.0.0/16', 'ospf']]);
assert.deepStrictEqual([j, v].map(d => d.l3.ifs[0].fhrp.map(f => [f.type, f.group, f.vip, f.prio])), [[['VRRP', '10', '10.20.10.254', 120]], [['VRRP', '10', '10.20.10.254', 90]]]);
// saved configuration
assert.deepStrictEqual([j, e, v, s].map(d => [d.cfgDiff.checked, d.cfgDiff.same]), [[false, undefined], [true, false], [false, undefined], [true, false]]); assert(P.parse(rd('extreme').replace('unsaved=yes', 'unsaved=no')).cfgDiff.same);
// "display set" form, port lists
assert.deepStrictEqual(X.junosStatements(['set system host-name A', 'deactivate system x', 'set vlans B vlan-id 5']), ['system host-name A', 'vlans B vlan-id 5']);
assert.deepStrictEqual(X.exosPorts('1:1-1:3,2:4-5,7'), ['1:1', '1:2', '1:3', '2:4', '2:5', '7']); assert.deepStrictEqual(X.vossPorts('1/1-1/3,2/7'), ['1/1', '1/2', '1/3', '2/7']);
// a switch that answers nothing useful must not stop the import
for (const vendor of ['juniper', 'extreme', 'voss', 'ciscosb']) { const d = P.parse(`#STPCOLLECT vendor=${vendor}\nA1> show version\nerror\nA1> show configuration\nsyntax error\n`); assert.strictEqual(d.vendor, vendor); assert.strictEqual(d.stp.enabled, null); }

// passwords, hashes and communities of these vendors are hidden on screen (maskLine in app2.js)
const src = fs.readFileSync(path.join(__dirname, 'app2.js'), 'utf8'), ctx = {}; vm.createContext(ctx); vm.runInContext(src.slice(src.indexOf('const SEC_KW'), src.indexOf('async function showConfig')), ctx);
for (const l of ['encrypted-password "$6$SECRETVAL"; ## SECRET-DATA', 'secret "$9$SECRETVAL"; ## SECRET-DATA', 'community SECRETVAL {', 'authentication-key "$9$SECRETVAL"; ## SECRET-DATA', 'pre-shared-key ascii-text "$9$SECRETVAL"; ## SECRET-DATA',
  'set system login user a authentication encrypted-password "$6$SECRETVAL"', 'create account admin "a" encrypted "SECRETVAL"', 'configure account admin encrypted "SECRETVAL"', 'configure radius mgmt-access primary shared-secret encrypted "SECRETVAL"',
  'configure snmpv3 add community "SECRETVAL" name "SECRETVAL" user "v1v2c_ro"', 'configure snmpv3 add user "a" engine-id 80 authentication md5 localized-key SECRETVAL privacy localized-key SECRETVAL', 'configure tacacs primary shared-secret "SECRETVAL"',
  'configure ospf vlan A authentication encrypted md5 1 "SECRETVAL"', 'username a password encrypted SECRETVAL privilege 15', 'encrypted radius-server key SECRETVAL', 'encrypted snmp-server community SECRETVAL ro', 'snmp-server community "SECRETVAL" group "readview"', 'radius server host 10.0.0.1 key SECRETVAL used-by cli'])
  assert(!vm.runInContext(`maskLine(${JSON.stringify(l)})`, ctx).includes('SECRETVAL'), 'shown on screen: ' + l);

// the commands shown for these vendors: no placeholder from a missing entry
vm.runInContext(fs.readFileSync(path.join(__dirname, 'xcli.js'), 'utf8') + '\nglobalThis.C = XCLI; globalThis.R = RO_VENDORS;', ctx);
for (const w of ctx.R) { const c = ctx.C[w], t = [c.edge(['1', '2']), c.guard(['1']), c.root?.(['1']), c.prio(4096, '0'), c.prio(4096, '1'), c.desc('1', 'a'), c.vlan(5, 'A', 'B'), c.ntp(['10.0.0.1']), c.syslog(['10.0.0.1']), c.look('1'), c.clear?.('1'), c.clock?.(2026, '12', '18', '14', '10', '35', 'Dec'), c.tc, c.save, c.wrap(['x'])].flat().filter(x => x !== undefined).join('\n'); assert(!/undefined|NaN|\[object/.test(t), w + ': ' + t); }
console.log('ok - Juniper, Extreme EXOS / Fabric Engine, Cisco Small Business and NX-OS');
