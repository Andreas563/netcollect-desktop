// NetBox export: plain-data checks (no app, no network data). Run by web/test.js.
const assert = require('assert');
const { netboxFiles, netboxReadme, nbIfType, nbZip, nbSlug } = require('./netbox.js');

assert.strictEqual(nbIfType('GigabitEthernet1/0/1', '100Mb/s'), '100base-tx');
assert.strictEqual(nbIfType('1/1/25', '10000', 'SFP+SR', true), '10gbase-x-sfpp');
assert.strictEqual(nbIfType('TenGigabitEthernet1/1/1'), '10gbase-x-sfpp');
assert.strictEqual(nbIfType('ge-0/0/1'), '1000base-t');
assert.strictEqual(nbIfType('Trk1'), 'lag');
assert.strictEqual(nbIfType('Port-channel10'), 'lag');
assert.strictEqual(nbIfType('vlan 102'), 'virtual');
assert.strictEqual(nbIfType('port7'), 'other');
assert.strictEqual(nbSlug('Head Office (HQ) – 1'), 'head-office-hq-1');

const model = { sites: [{ name: 'HQ, main', devices: [
  { name: 'core-1', vendor: 'arubacx', kind: 'switch', role: 'core', model: 'CX 6300F 48G', partNumber: 'JL667A', serial: 'SG1', ifaces: [
    { name: 'lag1', desc: 'to "acc"' }, { name: '1/1/49', speed: '10000', fiber: true, mode: 'tagged', lag: 'lag1' }, { name: '1/1/50', speed: '10000', fiber: true, lag: 'lag1' }],
    ips: [{ address: '10.0.0.1/24', iface: 'vlan1', primary: true }, { address: '10.0.0.1/24', iface: 'vlan1' }, { address: 'bad', iface: 'x' }] },
  { name: 'acc-1', vendor: 'cisco', kind: 'switch', role: 'access', model: 'C9200L-48P', ifaces: [{ name: 'GigabitEthernet1/1/1', alt: ['Gi1/1/1'], speed: '1000' }], ips: [] },
  { name: 'ap-1', vendor: 'aruba', kind: 'ap', stub: true, ifaces: [], ips: [] },
  { name: 'acc-1', vendor: 'cisco', ifaces: [], ips: [] },
], cables: [
  { a: 'core-1', aPort: '1/1/49', b: 'acc-1', bPort: 'Gi1/1/1', label: 'SM' },
  { a: 'core-1', aPort: '1/1/49', b: 'ap-1', bPort: 'eth0' },          // port already used
  { a: 'acc-1', aPort: 'Gi1/0/5', b: 'ap-1', bPort: 'eth0' },          // ports not in the interface list are added
  { a: 'acc-1', aPort: '', b: 'ap-1', bPort: 'eth1' },
  { a: 'core-1', aPort: '1/1/1', b: 'nobody', bPort: '1' },
], vlans: [{ vid: '10', name: 'DATA' }, { vid: '20', name: '' }, { vid: '5000', name: 'x' }] }] };
const { files, warnings } = netboxFiles(model);
const get = n => files.find(f => f.name.startsWith(n));
const rows = f => f.csv.trim().split('\r\n');
assert.deepStrictEqual(files.map(f => f.name.slice(0, 2)), ['01', '02', '03', '04', '05', '06', '07', '08', '09'], 'all nine files, in import order');
assert.strictEqual(rows(get('01'))[1], '"HQ, main",hq-main,active,', 'CSV quoting');
assert.strictEqual(get('02').rows, 2, 'Cisco + HPE Aruba Networking');
assert(rows(get('03')).some(r => r === 'Access point,access-point,3c82c9'), 'role colour without #');
assert(rows(get('04')).includes('HPE Aruba Networking,CX 6300F 48G,hpe-aruba-networking-cx-6300f-48g,JL667A,1'));
assert(rows(get('04')).some(r => r.startsWith('HPE Aruba Networking,Unknown model,')), 'stub gets a placeholder type');
assert.strictEqual(get('05').rows, 3, 'duplicate device left out');
assert(rows(get('05')).some(r => r.startsWith('ap-1,Access point,HPE Aruba Networking,Unknown model,"HQ, main",planned')), 'LLDP-only device is planned');
assert.deepStrictEqual(rows(get('06')).slice(1), ['"HQ, main",10,DATA,active', '"HQ, main",20,VLAN20,active']);
const ifr = rows(get('07'));
assert(ifr.indexOf('core-1,lag1,lag,true,,,false,"to ""acc"""') < ifr.findIndex(r => r.startsWith('core-1,1/1/49,')), 'LAG before its members');
assert(ifr.includes('core-1,1/1/49,10gbase-x-sfpp,true,tagged,lag1,false,'));
assert(ifr.includes('core-1,vlan1,virtual,true,,,false,'), 'IP interface created');
assert(ifr.includes('acc-1,Gi1/0/5,1000base-t,true,,,false,') && ifr.includes('ap-1,eth0,other,true,,,false,'), 'cable ports added');
assert.deepStrictEqual(rows(get('08')).slice(1), ['10.0.0.1/24,active,core-1,vlan1,true,Management'], 'duplicates and bad addresses dropped');
const cr = rows(get('09'));
assert.strictEqual(cr.length - 1, 2);
assert(cr.includes('"HQ, main",core-1,dcim.interface,1/1/49,"HQ, main",acc-1,dcim.interface,GigabitEthernet1/1/1,connected,SM'), 'loose port match to the full name');
assert(warnings.some(w => /appears twice/.test(w)) && warnings.some(w => /already has a cable/.test(w)) && warnings.some(w => /no port/.test(w)));
// same name in two sites
const two = netboxFiles({ sites: [{ name: 'A', devices: [{ name: 'sw' }], cables: [] }, { name: 'B', devices: [{ name: 'sw' }], cables: [] }] });
assert(two.warnings.some(w => /more than one site \(sw\)/.test(w)));
const same = netboxFiles({ sites: [{ name: 'X', devices: [{ name: 'a' }], cables: [] }, { name: 'X', devices: [{ name: 'b' }], cables: [] }] });
assert.deepStrictEqual(same.files[0].csv.trim().split('\r\n').slice(1), ['X,x,active,', 'X (2),x-2,active,'], 'site names made unique');
assert(/01-sites\.csv/.test(netboxReadme(files, warnings, 'HQ')));
// ZIP: valid local + central headers, correct CRC of "abc"
const z = nbZip([{ name: 'a.txt', data: 'abc' }]);
const dv = new DataView(z.buffer);
assert.strictEqual(dv.getUint32(0, true), 0x04034b50); assert.strictEqual(dv.getUint32(14, true), 0x352441c2, 'crc32("abc")');
assert.strictEqual(dv.getUint32(z.length - 22, true), 0x06054b50);
require('fs').writeFileSync(require('os').tmpdir() + '/nb-test.zip', z);
const unz = require('child_process').spawnSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.read("a.txt").decode())', require('os').tmpdir() + '/nb-test.zip'], { encoding: 'utf8' });
if (unz.status === 0) assert.strictEqual(unz.stdout.trim(), 'abc');
console.log('ok - NetBox export (CSV files, import order, interfaces, cables, zip)');
