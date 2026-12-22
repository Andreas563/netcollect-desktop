// The collector against simulated switches. One at a time: the program runs one collection at once.
const { app, test, runAll, assert } = require('./lib'); const { campus, Replay } = require('./sim');
let A, net = 0;
const login = { username: 'admin', password: 'Sim-pw-1' };
const collect = async (sws, x = {}) => A.job((await A.api('/api/collect', { siteId: 's', siteName: 'E2E' + net, ...login, hosts: sws.map(s => ({ ip: s.ip, hostname: '', vendor: '' })), ...x })).id);
const READONLY = /^(show |display |get |terminal (length|width) |terminal (datadump|more disable)$|set cli screen-(length|width) 0$|no page$|screen-length disable$|enable$|exit$|quit$|logout$)/;
const one = async (k, o) => { const s = campus(`127.0.${++net}`, o)[k]; await s.listen(); return s; };
const cfgOf = (j, i = 0) => j.outputs[i].text;
for (const k of ['core', 'cx', 'cw', 'pv']) test(`${k}: collect - vendor found, complete, read-only`, async () => {
  const s = await one(k); const j = await collect([s]); assert.strictEqual(j.items[0].status, 'done', JSON.stringify(j.items)); assert.strictEqual(j.items[0].vendor, s.vendor);
  for (const l of s.text().split('\n').filter(x => x.trim())) assert(cfgOf(j).includes(l), 'missing line: ' + l); assert(!s.log.some(c => !READONLY.test(c)), 'not read-only: ' + s.log.filter(c => !READONLY.test(c))); s.close();
});
// Juniper, Extreme, Cisco Small Business and Nexus: found without being told the vendor, every section of the sample comes back complete
for (const [file, vendor] of [['juniper', 'juniper'], ['extreme', 'extreme'], ['voss', 'voss'], ['ciscosb', 'ciscosb'], ['nxos', 'cisco']]) test(`${file}: collect - vendor found, complete, read-only`, async () => {
  const s = new Replay({ vendor, file, ip: `127.0.${++net}.1` }); await s.listen(); const j = await collect([s]);
  assert.strictEqual(j.items[0].status, 'done', JSON.stringify(j.items)); assert.strictEqual(j.items[0].vendor, vendor); assert.strictEqual(j.items[0].hostname, s.hostname);
  const t = cfgOf(j).split('\n').map(l => l.trimEnd());
  for (const [c, ls] of s.cmds) if (!/interface ge-0\/0\/10$/.test(c)) for (const l of ls) assert(!l.trim() || t.includes(l.trimEnd()), `${c}: missing line: ${l}`);
  assert(!/press <space>|--more--|\(more\)/i.test(cfgOf(j)), 'pager text left in the output'); assert(!s.log.some(c => !READONLY.test(c)), 'not read-only: ' + s.log.filter(c => !READONLY.test(c)));
  if (vendor === 'extreme') assert(/^#STPCOLLECT unsaved=yes$/m.test(cfgOf(j)), 'unsaved changes from the prompt'); s.close();
});
test('collect: --More-- that cannot be switched off', async () => { const s = await one('core', { fault: { pager: true } }); s.fault.refuse = /^terminal length/; for (let i = 100; i < 160; i++) s.running.vlans.set(i, 'V' + i); const j = await collect([s]); for (let i = 100; i < 160; i++) assert(cfgOf(j).includes(`name V${i}`), `VLAN ${i} is missing`); assert(!/--More--/.test(cfgOf(j))); s.close(); });
test('collect: slow output', async () => { const s = await one('cx', { fault: { slow: 60 } }); const j = await collect([s]); assert.strictEqual(j.items[0].status, 'done'); assert(cfgOf(j).includes('vlan trunk allowed 10,20')); s.close(); });
test('collect: enable password, right and wrong', async () => {
  const s = await one('core', { enablePw: 'En-1' }); let j = await collect([s], { enable: 'En-1' }); assert.strictEqual(j.items[0].status, 'done', JSON.stringify(j.items)); assert(cfgOf(j).includes('hostname SIM-CORE')); assert(!cfgOf(j).includes('En-1'), 'the password is not in the output');
  j = await collect([s], { enable: 'wrong' }); assert.notStrictEqual(j.items[0].status, 'done', 'a wrong enable password must not look like a complete collect'); s.close();
});
test('collect: connection lost halfway is not reported as complete', async () => { const s = await one('core', { fault: { drop: /^show spanning-tree$/ } }); const j = await collect([s]); assert.notStrictEqual(j.items[0].status, 'done'); s.close(); });
test('collect: 100 switches at once', async () => {
  const l = []; for (let i = 1; i <= 100; i++) { const s = campus('127.1.1')[['core', 'cx', 'cw', 'pv'][i % 4]]; s.ip = `127.1.1.${i}`; s.running.hostname = `BULK-${i}`; await s.listen(); l.push(s); }
  const j = await collect(l, { parallel: 16 }); const bad = j.items.filter(x => x.status !== 'done'); assert.strictEqual(bad.length, 0, JSON.stringify(bad.slice(0, 3)));
  for (const x of j.items) assert.strictEqual(x.hostname, 'BULK-' + x.ip.split('.')[3], 'output belongs to the right switch'); l.forEach(s => s.close());
});
(async () => { A = await app(27911); const rc = await runAll(1); if (rc) console.log(A.log().split('\n').filter(l => /ERROR|panic/.test(l)).slice(-15).join('\n')); A.stop(); process.exit(rc); })().catch(e => { console.error(e); process.exit(2); });
