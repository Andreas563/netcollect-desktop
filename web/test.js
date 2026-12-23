// Parser smoke tests on the synthetic samples in web/samples (no real network data in this repository).
const fs = require('fs'), path = require('path'), assert = require('assert');
const P = require('./parser.js');
const dir = path.join(__dirname, 'samples');
let n = 0;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.txt') && !/routes|^l3-/.test(f))) {
  const d = P.parse(fs.readFileSync(path.join(dir, f), 'utf8'), f);
  assert(d.vendor && d.vendor !== 'unknown', f + ': vendor not detected');
  assert(d.hostname, f + ': no hostname');
  n++;
}
// clock / NTP / BPDU timer
const t = P.parse('#STPCOLLECT vendor=aruba\n#STPCOLLECT pctime=2026-12-05T21:40:00+01:00\nsw1# show running-config\nhostname sw1\nntp server 10.0.0.5 iburst\nspanning-tree bpdu-protection-timeout 120\nspanning-tree 1-4 bpdu-protection\nsw1# show time\nSat Dec  5 21:43:30 2026\n');
assert.strictEqual(t.time.driftSec, 210);
assert.deepStrictEqual(t.time.ntp.servers, ['10.0.0.5']);
assert.strictEqual(t.bpduTimer.sec, 120);
assert(t.ports['1'].bpduGuard);
console.log(`ok - ${n} sample files + clock/NTP/BPDU checks`);
// HSRP / VRRP: NX-OS "hsrp N" blocks, IOS one-liners, and the state tagged by the command that reported it
{ const rd = f => P.parse(fs.readFileSync(path.join(dir, f), 'utf8'), f).l3;
  const nx = rd('l3-nxos.txt'), v10 = nx.ifs.find(x => x.name === 'Vlan10');
  assert.deepStrictEqual(v10.fhrp.map(f => [f.type, f.group, f.vip, f.prio, f.ver]), [['HSRP', '10', '10.10.0.1', 110, '2']]);
  assert.deepStrictEqual(v10.helpers, ['10.99.0.10']);
  assert(nx.routing, 'NX-OS routes with feature interface-vlan');
  assert.deepStrictEqual(nx.fhrpState.map(s => [s.type, s.group, s.state, s.vip]), [['HSRP', '10', 'Active', '10.10.0.1'], ['HSRP', '20', 'Standby', '10.20.0.1']]);
  const ios = rd('l3-ios.txt');
  assert.deepStrictEqual(ios.ifs.map(x => x.fhrp.map(f => f.type + f.group + ' ' + f.vip + ' ' + f.prio)), [['VRRP4 10.40.0.1 120'], ['HSRP50 10.50.0.1 90']]);
  assert.deepStrictEqual(ios.fhrpState.map(s => s.type + ' ' + s.state), ['HSRP Init', 'VRRP Master']);
  console.log('ok - HSRP / VRRP detection (NX-OS, IOS)'); }
// identity rules (devices.js) are exercised in the browser tests; here only the MAC vendor generator format
const gen = require('child_process').spawnSync('python3', [require('path').join(__dirname, '..', 'tools', 'gen_oui.py'), require('os').tmpdir() + '/oui-test.js', require('path').join(__dirname, 'samples', 'oui-sample.csv')], { env: { ...process.env, OUI_MIN: '1' }, encoding: 'utf8' });
if (gen.status === 0) { const t = fs.readFileSync(require('os').tmpdir() + '/oui-test.js', 'utf8'); assert(/HPE Aruba\tnetwork\t/.test(t) && !/Canonical/.test(t), 'OUI generator'); console.log('ok - MAC vendor generator'); }
// FortiSwitch: managed by a FortiGate (FortiLink) vs standalone, plus the extra collect commands
{ const m = P.parse(fs.readFileSync(path.join(dir, 'forti-managed.txt'), 'utf8'), 'forti-managed.txt');
  assert.strictEqual(m.vendor, 'fortinet');
  assert.strictEqual(m.fortiManaged, true, 'switch-mgmt-mode fortilink = managed');
  assert.strictEqual(m.forti.mode, 'fortilink');
  assert.strictEqual(m.forti.fortigate, '10.255.1.1');
  assert.deepStrictEqual(m.vlanDefs, { 10: 'USERS', 20: 'VOICE' });
  assert(m.ports.port1.edge && m.ports.port1.bpduGuard && m.ports.port1.desc === 'PC-desk-1', 'get switch interface settings');
  assert(m.ports.port2.edge && !m.ports.port2.bpduGuard, 'defaults from get switch interface');
  assert(!m.ports['__forti1link0__'], 'FortiLink trunk is not a front port');
  assert.strictEqual(m.ifs.port1.link, 'up'); assert.strictEqual(m.ifs.port2.link, 'down');
  assert.strictEqual(m.time.ntp.synced, true); assert.deepStrictEqual(m.time.ntp.servers, ['10.255.1.1']);
  assert.strictEqual(m.uptimeSec, 12 * 86400 + 3 * 3600 + 5 * 60);
  const sa = P.parse('#STPCOLLECT vendor=fortinet\nFS1 # get system global\nswitch-mgmt-mode    : local\nFS1 # show\nconfig system global\n    set hostname "FS1"\nend\n', 'fs1.txt');
  assert.strictEqual(sa.fortiManaged, false, 'switch-mgmt-mode local = standalone');
  const old = P.parse(fs.readFileSync(path.join(dir, 'forti.txt'), 'utf8'), 'forti.txt');
  assert.strictEqual(old.fortiManaged, null, 'older collection without the mode: unknown');
  console.log('ok - FortiSwitch managed / standalone detection'); }
// H3C / HPE Comware 7 (5940) and Comware 5 (5800, IRF): display output, "#" config blocks, <host> prompts
{ const rd = f => P.parse(fs.readFileSync(path.join(dir, f), 'utf8'), f);
  const c7 = rd('comware.txt');
  assert.strictEqual(c7.vendor, 'comware'); assert.strictEqual(c7.hostname, 'CORE-5940-1');
  assert(/^7\.1\./.test(c7.version), 'Comware 7 version');
  assert.deepStrictEqual(Object.keys(c7.stp.instances), ['MST0', 'MST1']);
  assert(c7.stp.instances.MST0.isRoot, 'MST0 root bridge');
  assert.strictEqual(c7.ports['bagg1'].allowed, '1,10,20,99', 'trunk permits VLAN 1 plus the listed VLANs');
  assert.strictEqual(c7.ports['te1/0/47'].lag, 'Bridge-Aggregation1');
  assert(c7.ports['te1/0/1'].edge && c7.ports['te1/0/1'].bpduGuard && c7.ports['te1/0/1'].access === '10');
  assert.strictEqual(c7.ports['te1/0/3'].mode, 'hybrid');
  assert.deepStrictEqual(c7.vlanDefs, { 1: '', 10: 'USERS', 20: 'VOICE', 99: 'MGMT' });
  assert(c7.lldp.some(n => n.sysName === 'CORE-5940-2' && n.key === 'fo1/0/49'), 'LLDP neighbour on FortyGigE1/0/49');
  assert.deepStrictEqual(c7.time.ntp.servers, ['10.0.0.5']); assert.strictEqual(c7.time.ntp.synced, true);
  const c5 = rd('comware5.txt');
  assert.strictEqual(c5.vendor, 'comware'); assert.strictEqual(c5.hostname, 'DIST-5800-1');
  assert(/^5\.20/.test(c5.version), 'Comware 5 version');
  assert.strictEqual(c5.stp.instances.MST0.isRoot, false);
  assert.deepStrictEqual(c5.stack.members, [1, 2]); assert.strictEqual(c5.stack.tech, 'IRF');
  assert.strictEqual(P.normPort('Ten-GigabitEthernet1/0/49'), P.normPort('XGE1/0/49'), 'long and short Comware names are the same port');
  console.log('ok - H3C / HPE Comware 5 and 7'); }
require('./test-drawio.js');
require('./test-faceplate.js');
require('./test-suggest.js');
require('./test-wizard.js');
require('./test-vendors.js');
// FortiSwitch: "get switch interface" table view (several pairs per line) and allowed-vlans-all from the full configuration
{ const t = ['FS1 # get system status', 'Version: FortiSwitch-248D v7.2.5,build0469', 'Hostname: FS1', 'FS1 # get system global', 'hostname            : FS1', 'switch-mgmt-mode    : local',
    'FS1 # show', 'config system global', '    set hostname "FS1"', 'end', 'config switch interface', '    edit "port1"', '        set allowed-vlans 10,20', '    next', 'end',
    'FS1 # get switch interface', '== [ port1 ]', 'name: port1   description: up link   native-vlan: 1   allowed-vlans: 10,20   allowed-vlans-all: disable   edge-port: disabled   stp-bpdu-guard: enabled',
    '== [ port2 ]', 'name: port2   description:    native-vlan: 30   allowed-vlans:    edge-port: enabled',
    'FS1 # show full-configuration switch interface', 'config switch interface', '    edit "port3"', '        set allowed-vlans ', '        set allowed-vlans-all enable', '        set native-vlan 1', '    next', 'end', 'FS1 # '].join('\n');
  const f = P.parse(t, 'fs1.txt');
  assert.strictEqual(f.vendor, 'fortinet');
  assert.strictEqual(f.fortiManaged, false);
  assert.strictEqual(f.ports.port1.allowed, '10,20'); assert(!f.ports.port1.edge && f.ports.port1.bpduGuard, 'table view settings');
  assert.strictEqual(f.ports.port2.native, '30'); assert(f.ports.port2.edge);
  assert.strictEqual(f.ports.port3.allowedAll, true, 'allowed-vlans-all from show full-configuration');
  assert(f.cfgText && f.cfgText.includes('set hostname'), 'running config is "show", not the full-configuration table');
  console.log('ok - FortiSwitch interface table view + allowed-vlans-all'); }
require('./test-netbox.js');
require('./test-ai.js');
