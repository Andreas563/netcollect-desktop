/* ============================== line diff for configuration history ==============================
   Myers' O(ND) diff on lines, after the common start and end are cut off (two collects of a switch are mostly the
   same, so the part that is really compared is small). Lines that change by themselves on every collect
   ("! Last configuration change at …", "ntp clock-period …", empty lines) compare as equal, so they never show as a
   change. The result is grouped into hunks with context, and each hunk and change is labelled with the block it is in
   (interface …, vlan …, router …), which is what a network engineer reads first. */
const CfgDiff = (() => {
  const NOISE = [/^(building configuration|current configuration|running configuration|startup configuration|using \d+ out of \d+ bytes)/i,
    /^!\s*(last configuration change|nvram config last updated|no configuration change|time:|version |export-password|command:|startup config saved at|running configuration last done at)/i, /^!\s*$/, /^;.*(configuration editor|created on release)/i,
    /^ntp clock-period/i, /^\s*$/, /^--more--/i, /^\s*\^\s*$/,
    /^ssd-control-end\s/i, /^#\s*$/, /^return$/i,
    /^##\s*last (commit|changed):/i, /^\{(master|backup|linecard|primary|secondary)[\w:]*\}(\[.*\])?$/, /^#\s*(mon|tue|wed|thu|fri|sat|sun)\s.*\d{4}/i];   // Junos, Extreme VOSS   // Comware: "#" separates the blocks, "return" ends the configuration
  const isNoise = l => NOISE.some(r => r.test(l.trim()));
  const key = l => isNoise(l) ? '\u0000' : l.replace(/\s+$/, '');
  const MAX_D = 6000;

  /** ops: [{ t: ' ' | '+' | '-', a: old line no (0-based) or -1, b: new line no or -1, l: text }] */
  function diff(oldText, newText) {
    const A = String(oldText ?? '').replace(/\r/g, '').split('\n'), B = String(newText ?? '').replace(/\r/g, '').split('\n');
    if (A.length && A[A.length - 1] === '') A.pop();
    if (B.length && B[B.length - 1] === '') B.pop();
    const ka = A.map(key), kb = B.map(key);
    let s = 0; while (s < A.length && s < B.length && ka[s] === kb[s]) s++;
    let ea = A.length, eb = B.length; while (ea > s && eb > s && ka[ea - 1] === kb[eb - 1]) { ea--; eb--; }
    const ops = [];
    for (let i = 0; i < s; i++) ops.push({ t: ' ', a: i, b: i, l: B[i] });
    for (const o of middle(ka, kb, s, ea, s, eb)) ops.push(o.t === '-' ? { t: '-', a: o.i, b: -1, l: A[o.i] } : o.t === '+' ? { t: '+', a: -1, b: o.j, l: B[o.j] } : { t: ' ', a: o.i, b: o.j, l: B[o.j] });
    for (let i = ea, j = eb; i < A.length; i++, j++) ops.push({ t: ' ', a: i, b: j, l: B[j] });
    return ops;
  }
  // Myers on ka[a0..a1) / kb[b0..b1), keeping one V row per step to walk the path back
  function middle(ka, kb, a0, a1, b0, b1) {
    const N = a1 - a0, M = b1 - b0;
    if (!N) return Array.from({ length: M }, (_, j) => ({ t: '+', j: b0 + j }));
    if (!M) return Array.from({ length: N }, (_, i) => ({ t: '-', i: a0 + i }));
    const max = Math.min(N + M, MAX_D), off = max + 1, trace = [];
    let v = new Int32Array(2 * max + 3), found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && ka[a0 + x] === kb[b0 + y]) { x++; y++; }
        v[off + k] = x;
        if (x >= N && y >= M) { found = d; break; }
      }
    }
    if (found < 0) {   // too different to be worth aligning: everything old out, everything new in
      return [...Array.from({ length: N }, (_, i) => ({ t: '-', i: a0 + i })), ...Array.from({ length: M }, (_, j) => ({ t: '+', j: b0 + j }))];
    }
    const out = []; let x = N, y = M;
    for (let d = found; d > 0; d--) {
      const V = trace[d], o = d + 1, k = x - y;   // trace[d] holds v[-d-1 .. d+1] before step d
      const down = k === -d || (k !== d && V[o + k - 1] < V[o + k + 1]);
      const pk = down ? k + 1 : k - 1, px = V[o + pk];
      const mx = down ? px : px + 1, my = mx - k;      // where the step of this d ended, before its snake
      while (x > mx && y > my) { x--; y--; out.push({ t: ' ', i: a0 + x, j: b0 + y }); }
      if (down) { y--; out.push({ t: '+', j: b0 + y }); } else { x--; out.push({ t: '-', i: a0 + x }); }
    }
    while (x > 0 && y > 0) { x--; y--; out.push({ t: ' ', i: a0 + x, j: b0 + y }); }
    return out.reverse();
  }

  /** the block a line belongs to: the closest line above it that is not indented */
  function sections(ops) {
    let cur = '';
    for (const o of ops) { if (/^#\s*$/.test(o.l)) cur = ''; else if (/^\S/.test(o.l) && !isNoise(o.l)) cur = o.l.trim(); o.sec = /^\S/.test(o.l) ? o.l.trim() : cur; }
    return ops;
  }
  /** hunks of changed lines with `ctx` lines of context around them */
  function hunks(ops, ctx = 3) {
    sections(ops);
    const out = []; let h = null, lastChange = -1e9;
    ops.forEach((o, i) => {
      if (o.t === ' ' || isNoise(o.l)) return;   // a separator line alone is no change
      if (h && i - lastChange <= ctx * 2 + 1) { for (let j = lastChange + 1; j < i; j++) h.ops.push(ops[j]); }
      else {
        if (h) { for (let j = lastChange + 1; j <= Math.min(ops.length - 1, lastChange + ctx); j++) h.ops.push(ops[j]); out.push(h); }
        h = { ops: [] };
        for (let j = Math.max(0, i - ctx); j < i; j++) h.ops.push(ops[j]);
      }
      h.ops.push(o); lastChange = i;
    });
    if (h) { for (let j = lastChange + 1; j <= Math.min(ops.length - 1, lastChange + ctx); j++) h.ops.push(ops[j]); out.push(h); }
    for (const x of out) {
      // the blocks the hunk changes, e.g. "interface Gi1/0/5 · vlan 20"
      const secs = [...new Set(x.ops.filter(o => o.t !== ' ' && !isNoise(o.l)).map(o => o.sec || '(top)'))];
      x.secs = secs; x.sec = secs.slice(0, 3).join(' · ') + (secs.length > 3 ? ` · +${secs.length - 3} more` : ''); x.add = x.ops.filter(o => o.t === '+' && !isNoise(o.l)).length; x.del = x.ops.filter(o => o.t === '-' && !isNoise(o.l)).length;
      x.a = (x.ops.find(o => o.a >= 0)?.a ?? 0) + 1; x.b = (x.ops.find(o => o.b >= 0)?.b ?? 0) + 1;
    }
    return out;
  }
  /** changed blocks with their counts: [{ sec, add, del }] in config order */
  function summary(ops) {
    sections(ops);
    const m = new Map();
    for (const o of ops) { if (o.t === ' ' || isNoise(o.l)) continue; const s = o.sec || '(top)'; const e = m.get(s) || { sec: s, add: 0, del: 0 }; if (o.t === '+') e.add++; else e.del++; m.set(s, e); }
    return [...m.values()];
  }
  const counts = ops => ({ add: ops.filter(o => o.t === '+' && !isNoise(o.l)).length, del: ops.filter(o => o.t === '-' && !isNoise(o.l)).length });
  /** classic unified diff text (for Download) */
  function unified(ops, nameA, nameB, ctx = 3) {
    const L = [`--- ${nameA}`, `+++ ${nameB}`];
    for (const h of hunks(ops, ctx)) {
      const na = h.ops.filter(o => o.t !== '+').length, nb = h.ops.filter(o => o.t !== '-').length;
      L.push(`@@ -${h.a},${na} +${h.b},${nb} @@ ${h.sec || ''}`.trimEnd());
      for (const o of h.ops) L.push(o.t + o.l);
    }
    return L.join('\n') + '\n';
  }
  return { diff, hunks, summary, counts, unified, isNoise };
})();
if (typeof module !== 'undefined') module.exports = CfgDiff;
