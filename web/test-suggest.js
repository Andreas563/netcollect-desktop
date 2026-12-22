// Suggestions (suggest.js): the vendor CLI helpers, without a browser.
const fs = require('fs'), path = require('path'), assert = require('assert'), vm = require('vm');
const ctx = { normPort: p => String(p).toLowerCase(), console };
vm.createContext(ctx);
for (const f of ['xcli.js', 'suggest.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx);
const r = s => JSON.parse(JSON.stringify(vm.runInContext(s, ctx)) ?? 'null');
const d = new Date(2026, 11, 15, 17, 5, 9);
ctx.d = d;
assert.deepStrictEqual(r('sugClockSet("cisco", d)'), ['clock set 17:05:09 15 Dec 2026']);
assert.deepStrictEqual(r('sugClockSet("arubacx", d)'), ['clock datetime 2026-12-15 17:05:09']);
assert.deepStrictEqual(r('sugClockSet("aruba", d)'), ['time 17:05:09 12/15/2026']);
assert.deepStrictEqual(r('sugClockSet("fortinet", d)'), ['execute date 2026-12-15', 'execute time 17:05:09']);
assert.deepStrictEqual(r('sugPortCfg("aruba", ["1","2"], { aruba: l => [`spanning-tree ${l} admin-edge-port`] })'), ['spanning-tree 1,2 admin-edge-port']);
assert.deepStrictEqual(r('sugPortCfg("arubacx", ["1/1/1"], { arubacx: ["spanning-tree bpdu-guard"] })'), ['interface 1/1/1', '    spanning-tree bpdu-guard', '    exit']);
assert.deepStrictEqual(r('sugPortCfg("fortinet", ["port1"], { fortinet: ["set edge-port enabled"] })'), ['config switch interface', '    edit "port1"', '        set edge-port enabled', '    next', 'end']);
// Insights fixes: wrappers and comments go, show commands make it not pushable
assert.deepStrictEqual(r('sugCleanCli("configure terminal\\nspanning-tree priority 0   ! value x 4096\\n! backup\\nend")'), ['spanning-tree priority 0']);
assert.strictEqual(r('sugCleanCli("show spanning-tree detail")'), null);
assert.deepStrictEqual(r('sugNtpLines("cisco", ["10.0.0.5"])'), ['ntp server 10.0.0.5']);
// FortiGate CLI for a managed FortiSwitch
assert(/config switch-controller managed-switch\n    edit "S248"\n        config ports\n            edit "port1"\n                set stp-bpdu-guard enabled/.test(r('sugFortiGateCli({ data: { serial: "S248" } }, [{ port: "port1", fg: ["set stp-bpdu-guard enabled"] }])')));
// Comware: system-view / return, interface blocks closed with quit, clock datetime HH:MM:SS MM/DD/YYYY
assert.deepStrictEqual(r('sugClockSet("comware", d)'), ['clock datetime 17:05:09 12/15/2026']);
assert.deepStrictEqual(r('sugPortCfg("comware", ["GE1/0/1"], { comware: ["stp edged-port"] })'), ['interface GE1/0/1', ' stp edged-port', ' quit']);
assert.strictEqual(r('sugWrap("comware", ["lldp global enable"])'), 'system-view\nlldp global enable\nreturn');
assert.deepStrictEqual(r('sugCleanCli("system-view\\nstp mode mstp\\nreturn")'), ['stp mode mstp']);
assert.strictEqual(r('sugCleanCli("display stp brief")'), null);
assert.deepStrictEqual(r('sugNtpLines("comware", ["10.0.0.5"])'), ['ntp-service enable', 'ntp-service unicast-server 10.0.0.5']);
assert.deepStrictEqual(r('sugNtpLines("comware", ["10.0.0.5"], 5)'), ['ntp-service unicast-server 10.0.0.5']);
console.log('ok - suggestions CLI helpers');
// the report from the Export page waits for the running-configs, also when the Suggestions page was never opened
(async () => {
  const st = { id: 's1', name: 'HQ' }, out = [];
  const sws = [{ id: 'a', siteId: 's1', hostname: 'SW1', vendor: 'cisco', data: { cfgId: 'cfg-a' } }, { id: 'b', siteId: 's1', hostname: 'SW2', vendor: 'cisco', data: { cfgId: 'cfg-b' } }];
  Object.assign(ctx, { P: { name: 'P' }, site: () => st, siteSw: () => sws, safeName: x => x, download: (n, t) => out.push([n, t]),
    cfgStore: { get: async id => { await new Promise(res => setTimeout(res, 5)); return id === 'cfg-a' ? 'hostname SW1' : null; } } });
  // only the config decides here: one suggestion per switch whose running-config is known
  vm.runInContext('sugAll = () => ({ siteWide: [], per: new Map(siteSw().map(s => [s.id, sugCfg(s) ? [{ id: s.id, lvl: "rec", cat: "x", title: "from config of " + s.hostname, lines: [] }] : []])) })', ctx);
  await vm.runInContext('sugReport()', ctx);
  assert.strictEqual(out.length, 1); assert.strictEqual(out[0][0], 'HQ-suggestions.md');
  assert(out[0][1].includes('from config of SW1'), 'the report has the suggestions that need the running-config');
  assert(/running-config of SW2 could not be read/.test(out[0][1]), 'the report says when a running-config is missing');
  console.log('ok - suggestions report reads the running-configs first');
})().catch(e => { console.error(e); process.exit(1); });
