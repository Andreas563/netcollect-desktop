// Switch front panels: model lookup, numbering and the lit ports. Plain data only. Run by web/test.js and after the
// build has refreshed web/faceplates-data.js, so a changed library cannot ship a broken drawing.
const assert = require('assert');
const { fpBuild, fpFind, fpKey, fpConn, fpSvg, FP_DATA } = require('./faceplate.js');

// ---------- which model ----------
const model = (...t) => { const i = fpFind(t); return i < 0 ? null : FP_DATA.models[i][0]; };
for (const [t, want] of [
  [['JL256A', '2930F-48G-PoE+-4SFP+'], /2930F-48G-PoE\+-4SFP\+$/], [['JL557A'], /2930F-48G-PoE\+-4SFP$/], [['JL668A 6300F'], /6300F-24G/], [['JL667A'], /6300F-48G/],
  [['WS-C3750X-48P-S'], /3750X-48P/], [['C9200L-48P'], /9200L-48P/], [['Nexus9000 C93180YC-EX'], /93180YC-EX/], [['FortiSwitch-248E-POE'], /248E-POE/], [['FS-424E-Fiber'], /424E-Fiber/],
  [['EX3400-48P'], /EX3400-48P/], [['X450G2-48t-10G4'], /X450-G2-48t/], [['7400-48Y-8C-F'], /7400-48Y-8C/], [['SG350-28'], /SG350-28$/], [['A5800-24G Switch'], /5800-24G/],
]) assert(want.test(model(...t) || ''), `${t[0]} -> ${model(...t)}`);
for (const t of ['', 'switch', 'Unknown 9999-48Z', '10.0.0.1', '<script>1234</script>']) assert.strictEqual(model(t), null, 'no model: ' + t);

// ---------- port names ----------
const k = s => { const q = fpKey(s); return q && [q.m, q.mid, q.n].join('|'); };
assert.deepStrictEqual(['1/1/49', 'gi1/0/5', 'port24', 'a12', '2:7', 'ge-0/0/3', '24', 'vlan10', 'lag5', 'mgmt', 'po1', 'gi1/0/1.100', ''].map(k), ['1|1|49', '1|0|5', '1||24', '1|a|12', '2||7', '0|0|3', '1||24', null, null, null, null, null, null]);
assert.deepStrictEqual([fpConn({ type: '10GBASE-SR SFP+' }), fpConn({ type: '1000BASE-T' }), fpConn({}, 'fo'), fpConn({}, '')], ['s', 'c', 'q', '']);

// ---------- where the ports are ----------
const at = (F, n, half) => F.ports.find(p => p.n === n && (!half || p.half === half));
const one = (m, o = {}) => fpBuild({ vendor: '', model: m, name: '', keys: {}, members: null, ...o })[0];
let F = one('JL667A');   // 1 above 2, uplinks to the right
assert(at(F, 1).x === at(F, 2).x && at(F, 1).y < at(F, 2).y && at(F, 3).x > at(F, 1).x && at(F, 49).x > at(F, 47).x && at(F, 49).k === 's' && at(F, 1).k === 'c', 'Aruba CX 6300F');
F = one('JL256A'); assert(at(F, 49).x < at(F, 1).x, 'Aruba 2930F: uplinks left of the ports');
F = one('SG350-28'); assert(at(F, 1).y === at(F, 2).y && at(F, 13).x === at(F, 1).x && at(F, 13).y > at(F, 1).y, 'Cisco Small Business: numbered along the row');
F = one('EX3400-48P'); assert(at(F, 0).y < at(F, 1).y && at(F, 0).x === at(F, 1).x, 'Juniper starts at 0');
F = one('JL625A'); assert.strictEqual(new Set(F.ports.filter(p => p.n <= 48).map(p => p.y)).size, 3, 'Aruba 8325-48Y8C: three rows');

// every model of the library: all ports inside the panel, none on top of another
for (const [name, part] of FP_DATA.models) {
  assert(!/[<>"&]/.test(name + part), 'text of ' + name);
  const P = fpBuild({ vendor: '', model: part || name, name: name.replace(/^\w+ /, ''), keys: {}, members: null })[0]; assert(P && P.ports.length >= 5, name);
  const s = [...P.ports].sort((a, b) => a.x - b.x);
  s.forEach((p, i) => {
    assert(p.x >= 0 && p.y >= 0 && p.x + p.w <= P.w && p.y + p.h <= P.h, `${name}: port ${p.n} outside`);
    for (let j = i + 1; j < s.length && s[j].x < p.x + p.w - .01; j++) assert(s[j].y >= p.y + p.h - .01 || s[j].y + s[j].h <= p.y + .01, `${name}: ports ${p.n} and ${s[j].n} overlap`);
  });
}

// ---------- what the switch reports ends up on the right socket ----------
const ifs = (f, n, from = 1, o = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => [f(i + from), { ...o }]));
F = one('JL667A', { keys: ifs(i => '1/1/' + i, 52) }); assert(F.source === 'model' && F.ports.length === 52 && F.ports.every(p => p.key === '1/1/' + p.n), 'every port has its interface');
let L = fpBuild({ vendor: 'arubacx', model: 'JL667A', name: '', keys: { ...ifs(i => '1/1/' + i, 52), ...ifs(i => '2/1/' + i, 52) }, members: ['1', '2', '3'] });
assert.deepStrictEqual(L.map(x => [x.member, x.ports.filter(p => p.key).length]), [['1', 52], ['2', 52], ['3', 0]], 'one panel per stack member');
// the model text says 24 ports and the switch has 48: believe the switch
F = one('JL668A', { keys: ifs(i => '1/1/' + i, 52) }); assert(F.source === 'generic' && F.ports.length === 52, 'wrong model');

// ---------- unknown models: generic panel with the reported port count and socket type ----------
F = one('Unknown 9999', { keys: { ...ifs(i => 'gi1/0/' + i, 24, 1, { type: '1000BASE-T' }), ...ifs(i => 'te1/0/' + i, 4, 25, { type: 'SFP+' }) } });
assert(F.source === 'generic' && F.ports.filter(p => p.k === 'c').length === 24 && F.ports.filter(p => p.k === 's').length === 4 && F.ports.length === 28, 'generic 24 + 4 SFP');
assert.strictEqual(one('FortiSwitch-248D', { keys: { port1: {}, port49: {} } }).ports.length, 49, 'port count from the model name');
L = fpBuild({ vendor: 'aruba', model: 'J9850A', name: '5406R', keys: { ...ifs(i => 'a' + i, 24), ...ifs(i => 'b' + i, 8) }, members: null });
assert.deepStrictEqual(L.map(x => [x.member, x.ports.filter(p => p.key).length]), [['A', 24], ['B', 8]], 'chassis: one panel per line card');
// hardly anything known: still a panel, filled up to a common size, and the known port is on it
for (const [o, n] of [[{ keys: {} }, 24], [{ keys: { vlan1: {}, mgmt: {} } }, 24], [{ keys: { 'gi1/0/3': {} } }, 24], [{ keys: { 'gi1/0/47': {} } }, 48], [{ kind: 'firewall', keys: {} }, 8], [{ kind: 'router', keys: { 'gi0/1': {} } }, 8]]) {
  F = one('', o); assert(F.source === 'generic' && F.ports.length === n, JSON.stringify(o) + ' ' + F.ports.length);
}
assert(at(one('', { keys: { 'gi1/0/3': {} } }), 3).key === 'gi1/0/3');
F = one('FortiGate-60F', { kind: 'firewall', keys: { wan1: {}, port1: {} } }); assert.deepStrictEqual(F.ports.filter(p => p.key).map(p => p.key).sort(), ['port1', 'wan1'], 'WAN and LAN port 1 are two sockets');

// ---------- drawing ----------
F = one('JL667A', { keys: ifs(i => '1/1/' + i, 52) });
const svg = fpSvg(F, p => p.n === 1 ? 'up' : p.n === 49 ? 'link' : p.n === 2 ? 'off' : 'down', { detail: true, tip: () => '<b>&"' });
assert(svg.includes('#3dfb86') && svg.includes('#0a8f45') && !svg.includes('<b>') && !/NaN|undefined/.test(svg), 'lit ports, escaped text');
assert(!fpSvg(F, () => 'down').includes('#3dfb86'), 'nothing lit when nothing is up');
const evil = fpSvg(one('<img src=x onerror=1>', { keys: ifs(i => String(i), 8) }), () => 'up', { detail: true }); assert(!evil.includes('<img'), 'model text is escaped');
console.log(`Front panel tests passed (${FP_DATA.models.length} models, ${FP_DATA.date})`);
