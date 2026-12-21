// The change engine (change.rs) against simulated switches: what does the switch look like afterwards?
const { app, sleep, test, runAll, assert } = require('./lib'); const { campus } = require('./sim');
const LINES = {
  core: ['vlan 77', 'name TEST77', 'exit', 'interface GigabitEthernet1/0/1', 'switchport trunk allowed vlan add 77', 'exit'],
  cx: ['vlan 77', 'name TEST77', 'exit', 'interface 1/1/25', 'vlan trunk allowed 77', 'exit'],
  cw: ['vlan 77', 'name TEST77', 'quit', 'interface Ten-GigabitEthernet1/0/47', 'port trunk permit vlan 77', 'quit'],
  pv: ['vlan 77', 'name TEST77', 'tagged 25', 'exit'],
};
const PORTLINE = /trunk allowed|trunk permit|^tagged/, CONFIG = /^(configure|system-view|vlan |interface |name |write|save|reload|scheduler|checkpoint)/;
let A, net = 0;
const login = { username: 'admin', password: 'Sim-pw-1' };
/** one fresh switch on its own address, with an approved plan */
async function plan(kind, opt = {}, more = {}) {
  const n = ++net, s = campus(`127.0.${n}`, { minute: 1000, ...opt })[kind]; await s.listen();
  const before = s.text();
  const r = await A.api('/api/change/approve', { kind: 'config', siteId: 's', siteName: 'E2E' + n, confirm: '1', rollbackMin: 5, saveAfter: true, ...login, switches: [{ id: 'x', ip: s.ip, hostname: s.hostname, vendor: s.vendor, commands: LINES[kind] }], ...more });
  const step = (n, x = {}) => A.api('/api/change/step', { id: r.id, sw: 'x', step: n, ...x });
  const until = async n => { for (const x of ['connect', 'precheck-ok', 'save', 'arm', 'apply']) { const o = await step(x); if (x === n) return o; } };
  return { s, before, step, until };
}
const has77 = c => c.vlans.has(77) && [...c.ports.values()][0].vlans.has(77);
const rolledBack = async (s, before) => {
  for (let i = 0; i < 60 && (s.timer || s.down || !s.rollbacks); i++) await sleep(200);
  assert.strictEqual(s.rollbacks, 1, 'the switch rolled back once'); assert.strictEqual(s.text(), before, 'the running-config is the one from before the change'); assert.strictEqual(s.text(s.saved), before, 'the saved config is the one from before the change');
};
for (const k of ['core', 'cx', 'cw', 'pv']) {
  test(`${k}: change, verify, confirm - stays and is saved`, async () => {
    const { s, step, until } = await plan(k);
    await assert.rejects(step('apply'), /after saving/); await assert.rejects(step('confirm'), /post-check/);
    const a = await until('apply'); assert(a.ok, a.error); assert(s.timer, 'the rollback runs during the change');
    await assert.rejects(step('verified'), /new connection/);
    await step('disconnect'); await step('connect'); await step('verified'); await step('confirm');
    assert(!s.timer, 'the rollback is cancelled'); await sleep(5500);
    assert.strictEqual(s.rollbacks, 0); assert(has77(s.running) && has77(s.saved), 'VLAN 77 is running and saved'); s.close();
  });
  test(`${k}: not confirmed - rolls back by itself`, async () => { const { s, before, step, until } = await plan(k); assert((await until('apply')).ok); assert(has77(s.running)); await step('disconnect'); await rolledBack(s, before); s.close(); });
  test(`${k}: a line is refused - stops and rolls back`, async () => {
    const { s, before, until } = await plan(k, { fault: { refuse: PORTLINE } }); const a = await until('apply');
    assert.strictEqual(a.ok, false); assert(s.timer, 'the rollback still runs'); await rolledBack(s, before); s.close();
  });
  test(`${k}: connection lost during the change - rolls back`, async () => { const { s, before, until } = await plan(k, { fault: { drop: PORTLINE } }); const a = await until('apply'); assert.strictEqual(a.ok, false); await rolledBack(s, before); s.close(); });
  test(`${k}: saving is refused - nothing is changed`, async () => {
    const { s, before, step, until } = await plan(k, { fault: { refuse: /^(write memory|save force)$/ } });
    await assert.rejects(until('save'), /saving/); await assert.rejects(step('arm')); await assert.rejects(step('apply')); assert.strictEqual(s.text(), before); assert(!s.timer); s.close();
  });
  test(`${k}: another switch answers on the address - refused`, async () => {
    const { s, step } = await plan(k); s.running.hostname = 'OTHER-SW'; await assert.rejects(step('connect'), /wrong device/); assert(!s.log.some(c => CONFIG.test(c)), 'no configuration command was sent: ' + s.log); s.close();
  });
}
for (const k of ['core', 'cw']) {
  test(`${k}: the rollback is accepted but not scheduled - nothing is changed`, async () => { const { s, before, step, until } = await plan(k, { fault: { armLies: true } }); await assert.rejects(until('arm'), /not scheduled/); await assert.rejects(step('apply'), /not armed/); assert.strictEqual(s.text(), before); s.close(); });
  test(`${k}: the rollback cannot be cancelled - says so`, async () => { const { s, step, until } = await plan(k, { minute: 20000, fault: { cancelLies: true } }); await until('apply'); await step('disconnect'); await step('connect'); await step('verified'); await assert.rejects(step('confirm'), /NOW/); s.close(); });
}
test('core: no confirmation from "write memory" - nothing is changed', async () => { const { s, before, until } = await plan('core', { fault: { saveSilent: true } }); await assert.rejects(until('save'), /not confirmed/); assert.strictEqual(s.text(), before); s.close(); });
for (const [k, re, cancel] of [['core', /^reload in/, 'reload cancel'], ['cx', /^checkpoint auto \d/, 'checkpoint auto confirm'], ['cw', /^scheduler reboot delay/, 'undo scheduler reboot'], ['pv', /^reload after/, 'no reload']]) {
  test(`${k}: no prompt after the rollback was scheduled - it is cancelled`, async () => { const { s, before, step, until } = await plan(k, { minute: 60000, fault: { hang: re } }); await assert.rejects(until('arm'), new RegExp(cancel)); assert(!s.timer, 'no rollback is left running'); await assert.rejects(step('apply')); assert.strictEqual(s.text(), before); s.close(); });
  test(`${k}: connection lost while the rollback is scheduled - the message says it may still run`, async () => { const { s, before, until } = await plan(k, { minute: 60000, fault: { hang: re, dropAfter: re } }); await assert.rejects(until('arm'), /NOW/); assert(s.timer); assert.strictEqual(s.text(), before); s.close(); });
}
test('lines that must never be sent are refused when the plan is approved', async () => {
  const bad = { core: ['reload', 'write erase', 'do reload', 'end', 'erase startup-config', 'username x password y', 'delete flash:x', 'boot system x'], cw: ['reboot', 'reset saved-configuration', 'return', 'delete /unreserved x'], cx: ['erase all', 'checkpoint rollback x', 'boot system'], pv: ['erase startup-config', 'boot system flash primary', 'reload'] };
  for (const [k, l] of Object.entries(bad)) for (const c of l) { const s = campus('127.0.250')[k]; await assert.rejects(A.api('/api/change/approve', { kind: 'config', confirm: '1', rollbackMin: 5, ...login, switches: [{ id: 'x', ip: s.ip, hostname: s.hostname, vendor: s.vendor, commands: [c] }] }), undefined, `${s.vendor}: "${c}" was accepted`); }
  const s = campus('127.0.250').core; await assert.rejects(A.api('/api/change/approve', { kind: 'config', confirm: '2', rollbackMin: 5, ...login, switches: [{ id: 'x', ip: s.ip, hostname: s.hostname, vendor: 'cisco', commands: LINES.core }] }), /type 1/);
});

(async () => { A = await app(47910); const rc = await runAll(12); if (rc) console.log(A.log().split('\n').filter(l => /ERROR|panic/.test(l)).slice(-15).join('\n')); A.stop(); process.exit(rc); })().catch(e => { console.error(e); process.exit(2); });
