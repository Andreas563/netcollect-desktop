// node web/test-cfgdiff.js - the configuration history diff
const D = require('./cfgdiff.js');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error('FAIL', m); } else console.log('ok  ', m); };
// apply the ops to old: must give new, and keep old lines in order
function check(a, b, m) {
  const ops = D.diff(a, b);
  const A = a.split('\n').filter((x, i, l) => !(i === l.length - 1 && x === '')), B = b.split('\n').filter((x, i, l) => !(i === l.length - 1 && x === ''));
  const gotB = ops.filter(o => o.t !== '-').map(o => o.l), gotA = ops.filter(o => o.t !== '+').map(o => o.t === '-' ? o.l : A[o.a]);
  ok(JSON.stringify(gotB) === JSON.stringify(B) && JSON.stringify(gotA) === JSON.stringify(A), m);
  return ops;
}
check('a\nb\nc', 'a\nb\nc', 'same text');
let o = check('a\nb\nc\nd', 'a\nc\nd\ne', 'delete + add');
ok(D.counts(o).add === 1 && D.counts(o).del === 1, 'minimal: 1 added, 1 removed');
check('', 'x\ny', 'from empty');
check('x\ny', '', 'to empty');
// random edits against a brute-force LCS length
function lcs(A, B) { const t = Array.from({ length: A.length + 1 }, () => new Int32Array(B.length + 1)); for (let i = 1; i <= A.length; i++) for (let j = 1; j <= B.length; j++) t[i][j] = A[i - 1] === B[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]); return t[A.length][B.length]; }
let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
let allMin = true, allOk = true;
for (let r = 0; r < 300; r++) {
  const A = Array.from({ length: rnd(40) }, () => 'l' + rnd(8)), B = A.slice();
  for (let e = rnd(10); e > 0; e--) { const p = rnd(B.length + 1); if (rnd(2)) B.splice(p, 1); else B.splice(p, 0, 'l' + rnd(8)); }
  const ops = D.diff(A.join('\n'), B.join('\n'));
  if (JSON.stringify(ops.filter(x => x.t !== '-').map(x => x.l)) !== JSON.stringify(B)) allOk = false;
  if (ops.filter(x => x.t === ' ').length !== lcs(A, B)) allMin = false;
}
ok(allOk, 'random edits rebuild the new text');
ok(allMin, 'random edits: diff is minimal (= LCS)');
// noise lines never count as a change; hunks carry their block
const c1 = 'Building configuration...\n! Last configuration change at 10:00\nhostname SW1\n!\ninterface Gi1/0/1\n description uplink\n switchport access vlan 10\n!\ninterface Gi1/0/2\n shutdown\n!\nend';
const c2 = 'Building configuration...\n! Last configuration change at 12:00\nhostname SW1\n!\ninterface Gi1/0/1\n description uplink\n switchport access vlan 20\n!\ninterface Gi1/0/2\n shutdown\n!\nvlan 20\n name USERS\n!\nend';
o = D.diff(c1, c2);
ok(D.counts(o).add === 3 && D.counts(o).del === 1, 'timestamp comment is not a change');
const s = D.summary(o);
ok(s.length === 2 && s[0].sec === 'interface Gi1/0/1' && s[1].sec === 'vlan 20', 'changes grouped by block: ' + s.map(x => x.sec).join(' | '));
const h = D.hunks(o, 1);
ok(h.length === 2 && h[0].sec === 'interface Gi1/0/1' && h[1].sec === 'vlan 20', 'hunks with their block');
const u = D.unified(o, 'a', 'b');
ok(/^@@ -\d+,\d+ \+\d+,\d+ @@ interface Gi1\/0\/1/m.test(u) && u.includes('+ switchport access vlan 20') && u.includes('- switchport access vlan 10'), 'unified diff text');
// a big config with one change is fast
const big = Array.from({ length: 30000 }, (_, i) => `interface Gi1/0/${i}\n description port ${i}`).join('\n');
const t0 = Date.now(); o = D.diff(big, big.replace('description port 15000', 'description changed'));
ok(D.counts(o).add === 1 && Date.now() - t0 < 2000, `60 000-line config diffed in ${Date.now() - t0} ms`);
// totally different texts stay bounded
const t1 = Date.now(); o = D.diff(Array.from({ length: 8000 }, (_, i) => 'a' + i).join('\n'), Array.from({ length: 8000 }, (_, i) => 'b' + i).join('\n'));
ok(D.counts(o).add === 8000 && Date.now() - t1 < 5000, `completely different texts handled in ${Date.now() - t1} ms`);
// Comware: "#" separators are not changes, and a global line after "#" is not part of the interface above it
{ const A = '#\n sysname SW1\n#\ninterface GigabitEthernet1/0/1\n port access vlan 10\n#\n ntp-service unicast-server 10.0.0.5\n#\nreturn';
  const B = '#\n sysname SW1\n#\ninterface GigabitEthernet1/0/1\n port access vlan 10\n#\n ntp-service unicast-server 10.0.0.6\n#\n#\nreturn';
  const cs = D.summary(D.diff(A, B));
  ok(cs.length === 1 && !/interface/.test(cs[0].sec), 'Comware global change not filed under the interface: ' + JSON.stringify(cs.map(x => x.sec))); }
if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('all cfgdiff tests passed');
