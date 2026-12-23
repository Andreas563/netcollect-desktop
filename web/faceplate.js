/* ============================== switch front panels ==============================
   The front of every switch in the topology and in the device panel: real port placement per model, active ports
   lit green and ports to other switches / routers / firewalls in a darker green.
     which ports a model has   web/faceplates-data.js (generated from the CC0 device type library on every build)
     where they sit            FP_RULES below: blocks, one or two rows, numbering, uplinks left or right, combo ports. Checked
                               against the vendors' front pictures; models without a rule get the most common arrangement
     unknown models            a generic panel from the ports the switch itself reports (count, RJ45 or SFP)
   The panels are drawn here - no vendor artwork is included. Units are millimetres: a 19" switch is 440 x 44.
   fpBuild() and fpSvg() only need plain data, so node can test them: web/test-faceplate.js */
const FP_DATA = typeof FACEPLATE_DATA !== 'undefined' ? FACEPLATE_DATA : require('./faceplates-data.js');
const FP_NORMPORT = typeof Parser !== 'undefined' ? Parser.normPort : require('./parser.js').normPort;
const FP_ESC = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Later rules win. block = columns per block · order: col (1 above 2), row (1-12 above 13-24), low (2 above 1)
   up L = uplinks left of the ports · four / two = rows for 4 / 2 uplinks · align = where a half-empty panel has its ports
   bay = room for a network module at the right end · rear = module whose sockets are on the back
   combo n = the last n ports have an RJ45 and an SFP socket each (comboIn: these are numbers 21-24 / 45-48) */
const FP_RULES = [
  [/^HPE /, { body: '#dde3e6' }],
  [/^HPE (Aruba|\S*2[59][34]0|CX)/, { body: '#45474a' }],
  [/^HPE Aruba 1[489]/, { body: '#e9ebec' }],
  [/Aruba (2540|2930F|6000|6100)/, { up: 'L' }],
  [/Aruba (2920|2930M)|2520G-24|2810-|2910al/, { combo: 4, comboIn: true }],
  [/2810-24/, { align: 'left', near: true }],
  [/25[23]0G?-8/, { combo: 2 }],
  [/Aruba 2530-(24|48)(?!G)/, { over: true }],
  [/Aruba 6300M-24SFP/, { block: 4 }],
  [/Aruba 8(32\d|325)-32/, { block: 4 }],
  [/Aruba 8325-48Y8C|FortiSwitch 2048F/, { rows: 3, block: 2 }],
  [/Aruba 8360-/, { block: 8 }],
  [/Aruba 8360-12C/, { rows: 1, block: 4 }],
  [/OfficeConnect 1920-/, { block: 4, four: 1, align: 'left', near: true }],
  [/OfficeConnect 1820-24/, { two: 2 }],
  [/^HPE (HP |HPE |A)?(A?5120|A?55\d0|A?58\d0|A?51[34]0|Flex)/, { body: '#5a5d61', block: 8 }],
  [/^HPE (HP |A)5120-/, { order: 'low', four: 1, body: '#4a5a8c' }],
  [/5900AF.48XG/, { upOrder: 'row' }],
  [/5940.32Q/, { block: 2 }],
  [/5710/, { block: 4 }],
  [/^Cisco /, { body: '#b4b8ba' }],
  [/C(9200L|9300L|9300LM)-|C9200-/, { four: 1 }],
  [/C9300X-(12|24)Y|C3850-(12|24)XS|C3750X-(12|24)S/, { rows: 1, rack: true }],
  [/C(9200|9300X?|3850|3560X|3750X)-(12|24|48)/, { bay: 60 }],
  [/C9500-/, { block: 12 }],
  [/C9500-16X/, { block: 4 }],
  [/C9500-24Y/, { align: 'left' }],
  [/C(9500-32C|9364C|9336|9332)/, { block: 1, gap: 2.5 }],
  [/C(1000|BS\d+)(FE)?-8|SG[23]50-(08|10)|SG[23]00-(08|10)/, { rows: 1 }],
  [/C(1000|BS\d+)-(8\w+-(E-)?2G)/, { combo: 2, block: 4 }],
  [/CBS|S[GF]\d/, { body: '#dcdee6' }],
  [/CBS\d+-(16|24)/, { four: 1 }],
  [/C1000-16/, { block: 4 }],
  [/CBS250-16/, { block: 4 }],
  [/S[GF](2[05]0|3[05]0|355|500|550)/, { body: '#26282b', order: 'row', two: 2 }],
  [/S[GF][23][05]0-(10|18|20|26|28|50|52)(?!SFP)/, { combo: 2 }],
  [/S[GF]550X-/, { combo2: true }],
  [/C2960|C3560|C3750/, { body: '#3f5f69' }],
  [/C(2960|3560)C[XG]-/, { body: '#c9cccd', block: 2 }],
  [/C2960S-\d+[TFL]?P?S-|C2960S-(24|48)(T|P|FP|LP)S/, { four: 1 }],
  [/C2960L-8/, { two: 2 }],
  [/C2960[-+](24|48)(TC|PC|LC)|2960-Plus-(24|48)(TC|PC|LC)/i, { combo: 2, over: true }],
  [/C2960[-+]48PST/, { sOver: true }],
  [/^Cisco (Nexus|N\dK)/, { body: '#ccd1cd', block: 8 }],
  [/(Nexus |C)(9372|9348)/, { block: 12 }],
  [/(Nexus |C)9348GC/, { block: 6, two: 2 }],
  [/(Nexus |C)9364C/, { two: 2 }],
  [/(Nexus |C)(93360|93216)/, { half: true }],
  [/(Nexus |C)5548/, { align: 'left', near: true }],
  [/IE-9\d\d0/, { block: 4, four: 1, align: 'left', near: true, body: '#2c2e30' }],
  [/^Juniper /, { body: '#5b626b' }],
  [/EX(2200|2300|3300|3400|4200|4300)-/, { four: 1 }],
  [/EX4100-(48|24)/, { block: 8 }],
  [/EX(3400|4300)-(24|48)[PT]/, { rear: '1' }],
  [/EX4300-24/, { align: 'left' }],
  [/EX4000-12/, { four: 1 }],
  [/EX4650|QFX5120-48|QFX5110-48/, { block: 8 }],
  [/QFX5100-96S/, { half: true }],
  [/QFX\d+-(32|64|36)/, { block: 4 }],
  [/^Extreme /, { body: '#5f5488' }],
  [/X440-G2-(12|24)/, { block: 4 }],
  [/X440-G2-12/, { block: 6 }],
  [/X440-G2-48|(5320|X690|X695|5420\w|5520|5720|7520|VSP-7400)-48/, { block: 8 }],
  [/X440-G2-(24|48)[tp]/, { combo: 4, comboIn: true }],
  [/X620-16/, { block: 4, align: 'left' }],
  [/X590-24x|(4220|5120)-24/, { align: 'left' }],
  [/4220-(12|24)/, { four: 1 }],
  [/^Fortinet /, { body: '#e8eaea' }],
  [/FortiSwitch \d08/, { rows: 1, block: 4 }],
  [/FortiSwitch [24]24E/, { four: 1 }],
  [/FortiSwitch 424E-Fiber/, { block: 4 }],
  [/FortiSwitch 3032/, { block: 4 }],
  [/FortiSwitch (T?1024|548D)/, { two: 2 }],
];
const FP_BODY = { aruba: '#45474a', arubacx: '#45474a', cisco: '#b4b8ba', ciscosb: '#26282b', comware: '#5a5d61', juniper: '#5b626b', extreme: '#5f5488', voss: '#5f5488', fortinet: '#e8eaea' };
const fpRule = name => Object.assign({}, ...FP_RULES.filter(([rx]) => rx.test(name)).map(r => r[1]));

/* ---------- which model is it ---------- */
const fpNorm = s => String(s || '').toUpperCase().replace(/2960\+/, '2960PLUS').replace(/SFP\+/g, 'SFPP').replace(/[^A-Z0-9]/g, '');
const fpPlain = s => String(s || '').replace(/^(HPE|Cisco|Juniper|Extreme|Fortinet) /, '').replace(/^(Aruba CX|Aruba|ProCurve|OfficeConnect|HPE?|Catalyst|FlexFabric|FlexNetwork|Comware|FabricEngine|CX|FF)[ -]/i, '');
const FP_ISFW = /^Fortinet (FortiGate|FortiWiFi|FG-)/;
let FP_IDX = null;
function fpIndex() {
  if (FP_IDX) return FP_IDX;
  const map = new Map(), put = (k, i) => { if (k.length >= 4 && !map.has(k)) map.set(k, i); };
  FP_DATA.models.forEach(([name], i) => { if (!FP_ISFW.test(name)) { put(fpNorm(name.replace(/^\w+ /, '')), i); put(fpNorm(fpPlain(name)), i); } });
  FP_DATA.models.forEach(([name, part], i) => { if (FP_ISFW.test(name)) return; put(fpNorm(part), i); const x = part.match(/^[JRSQ]\w{4}[A-Z]/); if (x) put(x[0], i); });   // also "JL256ACM" as JL256A
  return (FP_IDX = { map, keys: [...map.keys()].sort() });
}
/** library entry for the model texts of a switch (part number, model name) or -1 */
function fpFind(texts) {
  const { map, keys } = fpIndex(), cand = [];
  for (const t of texts.filter(Boolean).map(x => String(x).slice(0, 120))) {
    const words = [t, fpPlain(t), ...t.split(/[\s(),]+/)].filter(w => /\d/.test(w));
    for (const w of words) {
      const v = [w, w.replace(/^FortiSwitch-?/i, 'FS-'), w.replace(/^(WS-|A)(?=\w*\d)/, ''), w.replace(/^C(?=9\d{2,4}[A-Z])/i, 'N9K-C'), 'VSP-' + w.replace(/-F$/, ''), w.replace(/-(A|E|L|S|K9|F|M|V\d+)$/i, ''), w.replace(/10G(\d)$/i, '10GE$1')];
      for (const x of v) { const k = fpNorm(x); if (k.length >= 5 && !cand.includes(k)) cand.push(k); }
    }
  }
  for (const k of cand) if (map.has(k)) return map.get(k);
  // "C9200L-48P" -> C9200L-48P-4G: the shortest model that continues the text (never in the middle of a number)
  for (const k of cand) {
    if (k.length < 6) continue;
    const hit = keys.filter(x => x.startsWith(k) && !(/\d$/.test(k) && /\d/.test(x[k.length] || ''))).sort((a, b) => a.length - b.length)[0];
    if (hit) return map.get(hit);
  }
  return -1;
}

/* ---------- port names ---------- */
const FP_VIRTUAL = /^(vlan|vl\d|lag|trk|po\d|port-channel|bagg|ragg|ae\d|loopback|lo\d|mgmt|mgt|management|oob|null|tu|irb|me\d|vme|fxp|em\d|nve|inloop|meth|m-?gig|vcp|ap\d|ap-|blue|cpu|internal|ha\d|reth|ve\d|stack|fc|_|gt|sp\d|vfp|lsi|bme|jsrv|async|cel)|\.\d+$/;
/** port key -> { m: member / slot, mid: module, n: number, t: name prefix } or null for VLANs, trunks, management ... */
function fpKey(key) {
  const k = String(key || '').toLowerCase();
  if (!k || k.length > 40 || (FP_VIRTUAL.test(k) && !/^mge/.test(k))) return null;
  let x = k.match(/^(\d+):(\d+)(?::\d+)?$/); if (x) return { m: x[1], mid: '', n: +x[2], t: '' };   // EXOS stack "1:24"
  x = k.replace(/^port ?/, '').match(/^([a-z-]*?)-?((?:\d+\/){0,3})([a-z]?)(\d{1,3})(?::\d+)?$/); if (!x) return null;
  let t = x[1], letter = x[3]; const p = x[2].split('/').filter(Boolean), n = +x[4];
  if (letter && t === '' && !p.length && k.length > 1 && !/^[a-l]\d/.test(k)) return null;
  if (letter && !/[a-l]/.test(letter)) return null;
  if (!p.length) return { m: '1', mid: letter, n, t };
  if (p.length === 1) return p[0] === '0' ? { m: '1', mid: '0', n, t } : { m: p[0], mid: letter, n, t };
  if (p.length === 2) return /^eth/.test(t) ? { m: p[0], mid: '', n: +p[1], t } : { m: p[0], mid: p[1], n, t };   // eth1/49/1 = breakout of 1/49
  return null;
}
/** RJ45, SFP or QSFP socket, from what the switch says about the port ('' = it does not say) */
function fpConn(o, t) {
  const s = `${o?.type || ''} ${o?.xcvr || ''}`.toLowerCase();
  if (/qsfp|osfp|cfp/.test(s) || /^(fo|fou|hu|et|fh)$/.test(t || '')) return 'q';
  if (/sfp|fib(er|re)|base-?(s|l|e|z|x|cr|bx|cu)|\b(sx|lx|sr|lr|dac)\b/.test(s) || o?.fiber) return 's';
  if (/copper|base-?t|rj-?45|\bt\b/.test(s)) return 'c';
  return /^(twe|fif|te|xe)$/.test(t || '') ? 's' : '';
}

/* ---------- from a model to sockets with a place ---------- */
function fpTemplate(i) {
  const [name, , si] = FP_DATA.models[i], [u, list] = FP_DATA.specs[si].split('|'), out = [];
  let max = 0, gi = 0;
  for (const g of list.split(';')) {
    gi++;
    const [prefix, a, c, k] = g.split(',');
    const own = /^U$/i.test(prefix) ? max : 0;   // Extreme "U1": the switch counts on from the last port
    for (let j = 0; j < +c; j++) {
      const n = +a + j, q = own ? { m: '1', mid: '', n: own + n, t: '' } : fpKey(FP_NORMPORT(prefix.replace(/ /g, '') + n)) || { m: '1', mid: '', n, t: '' };
      if (!own) max = Math.max(max, q.n);
      out.push({ n: q.n, mid: q.mid, t: q.t, k, g: gi, alias: [] });
    }
  }
  // one SFP socket listed twice, as ge- and xe- or as Gi1/0/49 and Te1/0/1
  const drop = new Set(), fib = out.filter(p => p.k !== 'c'), by = {};
  for (const p of fib) (by[p.t + '|' + p.mid] ||= []).push(p);
  const gs = Object.values(by);
  for (let x = 0; x < gs.length; x++) for (let y = x + 1; y < gs.length; y++) {
    const A = gs[x], B = gs[y]; if (A[0].mid !== B[0].mid || A[0].t === B[0].t || !A[0].t || drop.has(A[0]) || drop.has(B[0])) continue;
    const same = A[0].n === B[0].n && A[0].k === B[0].k, moved = A.length === B.length && B[0].n === 1 && A[0].n > 1 && A[0].k === B[0].k;
    if (same || moved) B.forEach((p, i) => { const q = same ? A.find(z => z.n === p.n) : A[i]; if (q) { q.alias.push(p); drop.add(p); } });
  }
  return { name, u: +u || 1, ports: out.filter(p => !drop.has(p)) };
}
const FP_SIZE = { c: [14, 11.8, 10.8], s: [14.2, 13, 9.6], q: [19, 17.6, 9.8] };   // pitch, width, height

/** sockets -> positions. ports: [{ n, k, ... }] in panel order */
function fpLayout(ports, r = {}, u = 1) {
  const placed = [];
  // zones: runs of the same socket type in the same module
  const zones = []; let z = null, all = [...ports];
  if (r.combo) {
    const top = r.comboIn ? (all.some(p => p.n >= 45) ? 48 : 24) : 0;
    const base = all.filter(p => !p.extra), cs = r.comboIn ? base.filter(p => p.n > top - r.combo && p.n <= top) : base.slice(-r.combo);
    if (cs.length === r.combo) {
      all = all.map(p => cs.includes(p) ? { ...p, k: 'c', half: 'c' } : p);
      const at = Math.max(...cs.map(p => all.findIndex(q => q.n === p.n && q.mid === p.mid && q.t === p.t)));
      all.splice(at + 1, 0, ...cs.map(p => ({ ...p, k: 's', half: 's' })));
    }
  }
  if (r.combo2) {   // SG550X: ten-gigabit ports 1 and 2 are combo, 3 and 4 are SFP+
    const cs = all.filter(p => /^te/.test(p.t) && p.n <= 2), i = all.indexOf(cs[0]);
    if (cs.length === 2) all.splice(i, 2, ...cs.map(p => ({ ...p, k: 'c', half: 'c' })), ...cs.map(p => ({ ...p, k: 's', half: 's' })));
  }
  for (const p of all) {
    if (!z || z.k !== p.k || z.mid !== p.mid || z.half !== (p.half === 's') || z.extra !== !!p.extra || (z.t !== p.t && p.n <= z.list.at(-1).n) || (p.k !== 'c' && z.list.length >= 8 && z.g !== p.g)) zones.push(z = { k: p.k, mid: p.mid, t: p.t, half: p.half === 's', extra: !!p.extra, g: p.g, list: [] });
    z.list.push(p); z.t = p.t;
  }
  // 24 + 2, 48 + 4 ...: the odd RJ45 ports sit in a block of their own
  for (let i = 0; i < zones.length; i++) {
    const q = zones[i], n = q.list.length, main = [48, 24, 16, 12, 8].find(x => n > x && n - x <= 4);
    if (q.k === 'c' && !q.extra && main && ![12, 16, 20].includes(n)) zones.splice(i + 1, 0, { ...q, list: q.list.splice(main) });
  }
  const main = zones.reduce((a, b) => b.list.length > (a?.list.length || 0) ? b : a, null); if (!main) return null;
  const nMain = main.list.length, desk = u === 1 && !r.rack && nMain <= 12 && ports.length <= 18 && !ports.some(p => p.k === 'q');
  const rowsMain = r.rows || (u === 2 && nMain > 56 ? 4 : nMain >= 7 ? 2 : 1);
  const y0 = (k, row, rows) => rows === 3 ? [4.5, 16.5, 30.5][row] : (row > 1 ? 44 : 0) + (row % 2 ? 24.6 : 11.6) + (k === 'c' ? 0 : .6);
  /** a grid of sockets at x = 0; returns its width */
  const grid = (list, rows, order, block, gap = 4) => {
    const cols = Math.ceil(list.length / rows), out = []; let w = 0;
    list.forEach((p, i) => {
      let c, row;
      if (r.half && rows === 4) { const h = Math.ceil(list.length / 2), j = i % h; c = Math.floor(j / 2); row = (i >= h ? 2 : 0) + j % 2; }
      else if (order === 'row') { c = i % cols; row = Math.floor(i / cols); }
      else { c = Math.floor(i / rows); row = i % rows; if (order === 'low') row = rows - 1 - row; }
      if (rows === 1) row = 1;
      const [pitch, pw, ph] = FP_SIZE[p.k], x = c * pitch + (block ? Math.floor(c / block) * gap : 0);
      out.push({ ...p, x, y: y0(p.k, row, rows), w: pw, h: ph, top: row % 2 === 0 && rows !== 1, b: block ? Math.floor(c / block) : 0, r2: Math.floor(row / 2) });
      w = Math.max(w, x + pw);
    });
    return { out, w };
  };
  if (r.rear) { const back = zones.filter(q => q.mid === r.rear && q.k === 'q' && !q.extra); for (const q of back) { q.list.forEach(p => { p.rear = true; }); zones.push(...zones.splice(zones.indexOf(q), 1)); } }
  const groups = zones.map(q => {
    const n = q.list.length;
    if (q === main) return grid(q.list, rowsMain, r.order, r.block || 6, r.gap);
    const rows = rowsMain === 1 && !q.extra ? 1 : u === 2 && r.half && n > 4 ? 4 : n === 1 ? 1 : n === 2 ? (r.two || 1) : n <= 4 ? (r.four || 2) : 2;
    return grid(q.list, Math.max(1, rows), r.upOrder || (q.k === 'c' && n > 4 ? r.order : ''), n > 8 ? 6 : 0);
  });
  // RJ45 pair above SFP pair, one socket under the other
  if (r.over || r.sOver) for (let i = 0; i + 1 < zones.length; i++) {
    const [a, b] = [zones[i], zones[i + 1]]; if (a === main || b === main || a.list.length !== 2 || b.list.length !== 2 || a.k === b.k) continue;
    const up = r.combo && a.k === 'c' && !r.sOver ? (/2960/.test(r.name || '') ? [b, a] : [a, b]) : [a, b], g = up.map(q => ({ out: q.list.map((p, j) => ({ ...p, x: j * 18, y: y0(p.k, up.indexOf(q), 2), w: FP_SIZE[p.k][1], h: FP_SIZE[p.k][2], top: up.indexOf(q) === 0, b: up.indexOf(q), r2: 0 })), w: 31 }));
    groups.splice(i, 2, { out: [...g[0].out, ...g[1].out], w: 31 }); zones.splice(i, 2, { ...a, list: [] }); break;
  }
  const mi = zones.indexOf(main), before = groups.slice(0, mi), after = groups.slice(mi + 1), M = groups[mi], GAP = 8;
  const width = l => l.reduce((a, g) => a + g.w + GAP, 0);
  let W = 440, bay = null;
  const put = (g, x) => { for (const p of g.out) placed.push({ ...p, x: p.x + x }); };
  if (desk) {
    let x = 34; const ord = r.up === 'L' ? [...after.reverse(), M] : [...before, M, ...after];
    for (const g of ord) { put(g, x); x += g.w + GAP + 3; } W = Math.max(190, x + 26);
  } else if (r.up === 'L') {
    let x = 9; for (const g of [...before, ...after]) { put(g, x); x += g.w + GAP; }
    const mx = Math.max(x, 402 - M.w); put(M, mx); W = Math.max(440, mx + M.w + 30);
  } else {
    const total = width(before) + M.w + GAP + width(after), R = 416 - (r.bay && !after.length ? r.bay : 0), left = r.align === 'left' || (nMain > 24 && total < 330);
    let x = left ? 26 : Math.max(16, R - total + GAP);
    for (const g of before) { put(g, x); x += g.w + GAP; }
    put(M, x); x += M.w + GAP;
    if (left && !r.near) x = Math.max(x, R - width(after) + GAP);
    for (const g of after) { put(g, x); x += g.w + GAP; }
    W = Math.max(440, x + 10); if (r.bay && !after.length) bay = { x: 432 - r.bay, w: r.bay };
  }
  return { w: Math.round(W), h: 44 * u, ports: placed, blocks: fpPlates(placed), bay };
}

/** light plate behind each block of RJ45 sockets, dark one behind SFP cages */
function fpPlates(placed) {
  const blocks = [], open = {};
  for (const p of placed) {
    const l = (open[[p.k, !!p.extra, p.half || '', p.mid, p.b, p.r2].join('|')] ||= []), b = l.find(b => p.x >= b.x0 - 1 && p.x - b.x1 < 5);
    if (b) { b.x1 = Math.max(b.x1, p.x + p.w); b.y0 = Math.min(b.y0, p.y); b.y1 = Math.max(b.y1, p.y + p.h); }
    else { const n = { k: p.k, x0: p.x, x1: p.x + p.w, y0: p.y, y1: p.y + p.h }; l.push(n); blocks.push(n); }
  }
  return blocks;
}

/* ---------- FortiGate / FortiWiFi ----------
   Order of the sockets from left to right, after the vendor's front and back pictures. Words are blocks with a small gap between them;
   inside a block the ports fill columns of two (top, bottom). "1-8" a range, "3-1" backwards, "_" one row at the bottom, ">" a wide gap,
   "c:" / "s:" the RJ45 / SFP half of a shared port. Ports that are not named here follow at the right end.
   back: desktop models have their ports on the back, one row */
const FP_FW = [
  [/^(40F|50G|30G)/, '_wan,a,3-1', 1], [/^50GSFP/, '_sfp _wan,a,3-1', 1], [/^50GSFPPOE/, '_sfp _wan1,wan2,a,2-1', 1], [/^30E/, '_wan _4-1', 1], [/^5[01]E/, '_wan2-1 _5-1', 1],
  [/^6[01]E/, '_7-3 _2-1,wan2-1,dmz', 1], [/^6[01]EPOE/, '_8-4 _3-1,wan2-1', 1], [/^60D/, '_7-1 _dmz,wan2-1', 1], [/^(6[01]|7[01])F/, '_wan2-1,dmz,b,a _5-1', 1], [/^7[01]G/, '_wan2-1,b,a,6 _5-1', 1],
  [/^8[01]F/, 's:wan1-2 c:wan1-2 1-6,a,b', 1], [/^9[01]G/, 'x1-2 wan1-2 1-6,a,b', 1], [/^(80C|[89][01][DE])/, 'ha,dmz wan1-2 1-14', 1], [/^80D/, '> _1-4'],
  [/^100D/, 'wan1-2 dmz,mgmt ha1-2 1-8 9-16'], [/^10[01]E$/, 'dmz,mgmt wan1-2 ha1-2 1-8 9-14,c:15-16 s:15-16'], [/^100EF/, 'dmz,mgmt wan1-2 ha1-2 1-8 > 9-16'],
  [/^10[01]F/, 'dmz,mgmt wan1-2,ha1-2,1-4 5-12 x1-2 13-16,s:17-20 c:17-18 c:19-20'], [/^12[01]G/, 'ha,mgmt 1-8 9-16 x1-4 17-24'], [/^140E/, 'ha,mgmt wan1-2,1-6 7-14 15-22 23-30 31-38 dmz1-2'],
  [/^2[04]0D/, '_mgmt wan1-2 > 1-16 17-40 dmz1-2'], [/^20[01]F/, 'ha,mgmt 1-8 9-16 x1-4 > 17-24'], [/^20[01]G/, 'ha,mgmt > 1-8 9-16 > x1-8 17-24'],
  [/^3(00C|10B)/, '1-8 9-10 >'], [/^300D/, 'mgmt1-2 _1-4 _5-8'], [/^[34]0[01]E/, '_mgmt,ha 1-8 9-16 17-24 25-28,s1-2,vw1-2'], [/^40[01]F/, 'ha,mgmt > 1-8 9-16 > x1-4 x5-8 17-24'],
  [/^[56]00D/, 'mgmt1-2 1-2 3-4 5-6 7-8 9-16 > _17-18'], [/^60[01]F/, 'ha,mgmt 1-8 9-16 > 17-24 x1-4 x5-8'], [/^[56]0[01]E/, 'ha,mgmt 1-8 9-12,s1-2,vw1-2 x1-2'], [/^70[01]G/, 'ha,mgmt wan1-2,1-6 7-14 15-22 x1-4 x5-8'],
  [/^800D/, 'mgmt1-2 c:wan1,c:1 c:wan2,c:2 3-10 11-22 23-32'], [/^1000D/, 'mgmt1-2 1-8 9-16 b,a 17-24 25-32'], [/^100[01]F/, 'ha,mgmt > 1-8 9-16 17-24 25-32 _33-34'],
  [/^(1[25]00D|2600F)/, 'mgmt1-2 ha1-2 1-8 9-16 17-24 25-32 33-40'], [/^3000D/, 'mgmt1-2 > 1-16 >'], [/^300[01]F/, 'mgmt1-2 1-8 9-16 17-24 25-30,ha1-2 31-36'], [/^3200D/, 'mgmt1-2 1-16 17-32 33-48'],
  [/^3700D/, 'mgmt1-2 _1-4 > 5-8 9-16 17-24 25-32'], [/^370[01]F/, 'mgmt1-2 > ha1-2,1-6 7-14 15-22 _23-26'],
];
/** "port1", "internal1", "lan1", "GigabitEthernet1" -> 1 · "WAN 1" -> wan1 · "portA" -> a · null = not a socket (vlan, fortilink, ssl.root ...) */
function fwName(s) {
  const k = String(s || '').toLowerCase().replace(/[ _-]/g, '').replace(/^gigabit(?=wan)/, '').replace(/^management/, 'mgmt'), m = k.match(/^(?:port|internal|lan|gigabitethernet|ethernet|eth|gi|ge)?(\d{1,2}|[a-d])$/);
  return m ? (/\d/.test(m[1]) ? String(+m[1]) : m[1]) : /^(wan|dmz|ha|mgmt|x|s|vw|sfp)\d{0,2}$/.test(k) ? k : null;
}
let FW_IDX = null;
/** FortiGate model in any of the texts ("FortiGate-60F v7.4", "FGT_100F", "FWF-40F", "FG-100F-HQ") -> library entry or -1 */
function fwFind(texts) {
  if (!FW_IDX) { FW_IDX = new Map(); FP_DATA.models.forEach(([name], i) => { if (FP_ISFW.test(name)) FW_IDX.set(fpNorm(name.replace(FP_ISFW, (_, f) => f === 'FortiWiFi' ? 'W' : '')), i); }); }
  for (const t of texts.filter(Boolean)) {
    const m = String(t).slice(0, 120).match(/(FORTIGATE|FORTIWIFI|FGT|FWF|FGR|FG)[-_ ]?(RUGGED)?[-_ ]?(\d{2,4})([A-Z]{1,2})((?:[-_ ](?:POE|SFP|5G|3G4G|DUAL|II))*)/i); if (!m) continue;
    const w = /WIFI|FWF/i.test(m[1]) ? 'W' : '', rug = m[2] || /FGR/i.test(m[1]) ? 'RUGGED' : '', c = [m[3] + m[4] + m[5], m[3] + m[4], m[3] + m[4][0]].map(fpNorm);
    for (const x of c) for (const y of rug ? [rug + x] : [w + x, x]) if (FW_IDX.has(y)) return FW_IDX.get(y);
  }
  return -1;
}
/** the panel of a FortiGate from the library */
function fwBuild(i, keys) {
  const [name, , si] = FP_DATA.models[i], [u0, list] = FP_DATA.specs[si].split('|'), code = fpNorm(name.replace(FP_ISFW, '')), have = new Map();
  for (const g of list.split(';')) { const [p, a, c, k] = g.split(','); for (let j = 0; j < Math.max(1, +c); j++) { const id = fwName(p + (+c ? +a + j : '')); if (id && !have.has(id)) have.set(id, { id, k }); } }
  const [, dsl = '', back] = FP_FW.filter(([rx]) => rx.test(code)).at(-1) || [], left = new Set(have.keys()), blocks = [];
  if (/^20[01]F/.test(code)) ['wan1', 'wan2'].forEach(x => { have.delete(x); left.delete(x); });   // listed for the 201F, but the real one has no WAN ports
  const add = (text) => {
    const low = text[0] === '_', out = [];
    for (const t of text.replace(/^_/, '').split(',')) {
      const [, half, pre, a, b] = t.match(/^(?:([cs]):)?([a-z]*)(\d*)(?:-(\d+))?$/), ids = [];
      if (b) for (let n = +a, d = +b < +a ? -1 : 1; n !== +b + d; n += d) ids.push(pre + n); else ids.push(pre + a);
      for (const id of ids) { const p = have.get(id); if (p || (half && /^800D/.test(code))) { out.push({ id, k: half || p.k, half: half || undefined }); left.delete(id); } }
    }
    if (out.length) blocks.push({ low, out });
  };
  for (const w of dsl.split(' ')) if (w === '>') blocks.push(null); else if (w) add(w);
  // what the list above does not name: management first, then WAN / DMZ, then the numbered ports in eights per socket type
  const rest = [...left], pick = rx => rest.filter(x => rx.test(x)); if (!dsl) { for (const rx of [/^(ha|mgmt)/, /^(wan|dmz)/]) if (pick(rx).length) add(pick(rx).sort().join()); }
  let run = []; const flush = () => { if (run.length) add(run.join()); run = []; };
  for (const x of rest.filter(x => left.has(x))) { if (run.length === 8 || (run.length && (have.get(run[0]).k !== have.get(x).k || /\d/.test(run[0][0]) !== /\d/.test(x[0])))) flush(); run.push(x); }
  flush();
  const U = +u0 > 1 ? 2 : 1, ports = []; let x = 0, room = 0;
  blocks.forEach((B, bi) => {
    if (!B) { x += 14; return; } const rows = B.low || B.out.length === 1 ? 1 : 2, one = rows === 1;
    B.out.forEach((p, j) => {
      const [pitch, w, h] = FP_SIZE[p.k], c = Math.floor(j / rows), row = one ? 1 : j % 2, pw = Math.max(...B.out.map(q => FP_SIZE[q.k][0]));
      ports.push({ n: /^\d/.test(p.id) ? +p.id : p.id.toUpperCase(), id: p.id, mid: p.id, k: p.k, half: p.half, keys: [], key: '', b: bi, r2: 0, x: x + c * pw, y: (U - 1) * 44 + (row ? 24.6 : 11.6) + (p.k === 'c' ? 0 : .6), w, h, top: !one && !row, rear: !!back });
      room = Math.max(room, x + c * pw + w);
    });
    x = room + 8;
  });
  const desk = back && room < 190, W = Math.round(desk ? Math.max(210, room + 70) : Math.max(440, room + 34)), x0 = desk ? W - 16 - room : Math.max(16, W - 18 - room);
  for (const p of ports) p.x += x0;
  for (const key of keys) {   // some models say "wan", the program may see "wan1"
    const id = fwName(key), hit = id && [id, id + '1', id.replace(/^([a-z]+)1$/, '$1')].map(v => ports.filter(p => p.id === v)).find(l => l.length); if (hit) for (const p of hit) { p.keys.push(key); p.key ||= key; }
  }
  for (const p of ports) p.mid = p.b;   // one plate per block
  return { member: '1', body: '#e8eaea', title: name.replace(/^Fortinet (FG-)?/, (_, f) => f ? 'FortiGate ' : ''), source: 'model', back: !!back, w: W, h: 44 * U, ports, blocks: fpPlates(ports), bay: null, grille: U > 1 };
}

/**
 * The panels of one device. d: { vendor, model, name (readable model name), keys: { portKey: interface | {} }, members: [stack members] | null }
 * -> [{ member, w, h, body, title, source: 'model' | 'generic', ports: [{ key, keys, n, k, x, y, w, h, top, half }], blocks }]
 */
function fpBuild(d) {
  const fi = d.kind === 'firewall' ? fwFind([d.model, d.name, d.host]) : -1; if (fi >= 0) return [fwBuild(fi, Object.keys(d.keys || {}))];
  const box = d.kind === 'firewall' || d.kind === 'router';   // not in the library: generic, WAN / DMZ ports apart
  const found = {};   // member -> [{ key, n, mid, t, k }]
  for (const [key, o] of Object.entries(d.keys || {})) { const w = box && key.match(/^(wan|dmz|x)-?(\d{1,2})$/i), q = w ? { m: '1', mid: w[1].toLowerCase(), n: +w[2], t: '' } : fpKey(key); if (q && q.n < 200) (found[q.m] ||= []).push({ ...q, key, k: fpConn(o, q.t), o }); }
  const ti = box ? -1 : fpFind([d.model, d.name]), T = ti >= 0 ? fpTemplate(ti) : null;
  let members = Object.keys(found);
  // chassis with lettered line cards (A1, B24 ...): one panel per card
  if (!T && members.length === 1) { const l = found[members[0]]; if (l.length && l.every(p => /[a-l]/.test(p.mid))) { delete found[members[0]]; for (const p of l) (found[p.mid.toUpperCase()] ||= []).push({ ...p, mid: '' }); members = Object.keys(found); } }
  for (const m of (d.members || []).map(String)) if (!members.includes(m) && T) members.push(m);
  if (!members.length) members = ['1'];
  members.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return members.slice(0, 16).map(m => {
    const app = found[m] || [], used = new Set(); let list = null, rule, source = 'model', u = 1, title = '';
    const make = tpl => {
      const L = tpl.ports.map(p => ({ ...p, keys: [], key: '' }));
      const hit = (p, a) => { used.add(a); p.keys.push(a.key); p.key ||= a.key; };
      const same = (p, a) => [p, ...p.alias].some(q => q.n === a.n && q.mid === a.mid && q.t === a.t);
      for (const a of app) { const p = L.find(p => same(p, a)); if (p) hit(p, a); }
      // other name for the same socket (Te1/0/1 for a multigigabit port, a stack's "1/24" for "24"): the number must be unique
      for (const a of app) if (!used.has(a)) { const c = L.filter(p => [p, ...p.alias].some(q => q.n === a.n && (q.mid === a.mid || !q.mid || !a.mid))); if (c.length === 1 && (!a.mid || !c[0].mid || a.mid === c[0].mid) && !/[a-l]/.test(a.mid) && !(a.mid && a.mid !== '0' && !c[0].mid)) hit(c[0], a); }
      return L;
    };
    if (T) {
      const L = make(T); rule = { ...fpRule(T.name + ' ' + (FP_DATA.models[ti][1] || '')), name: T.name };
      // many ports beyond the last one of the library's model: it is another model after all
      const top = Math.max(...T.ports.map(p => p.n)), beyond = new Set(app.filter(a => !used.has(a) && a.n > top && T.ports.some(p => p.mid === a.mid)).map(a => a.n)).size;
      if (!app.length || (used.size >= app.length * 0.5 && beyond <= 4)) { list = L; u = T.u; title = fpPlain(T.name).replace(/[ -](Back-to-Front|Front-to-Back|FabricEngine|AF[IO]\d?|DC)\b.*$/i, ''); }
      else used.clear();
    }
    const rest = app.filter(a => !used.has(a));
    if (!list) {   // unknown model: what the switch reports, filled up to the port count in the model name
      source = 'generic'; rule = { body: FP_BODY[d.vendor] || '#4a5058' }; title = d.name || d.model || '';
      const mainMid = Object.entries(rest.filter(a => !/^(wan|dmz|x)$/.test(a.mid)).reduce((c, a) => (c[a.mid] = (c[a.mid] || 0) + 1, c), {})).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
      const txt = `${d.model || ''} ${d.name || ''}`.toUpperCase(), cnt = [...txt.matchAll(/(?:^|[^\d])(8|12|16|24|32|48)(?=X?G|[TPSFUXYQ]|\b)([A-Z]*)/g)][0] || txt.match(/FORTISWITCH-?[A-Z]?\d(08|24|48)([A-Z]?)/)?.map((x, i) => i === 2 ? 'T' : x);
      const own = rest.filter(a => a.mid === mainMid), min = own.some(a => a.n === 0) ? 0 : 1, most = own.length ? Math.max(...own.map(a => a.n)) : 0;
      // hardly any port known (not collected, only seen by a neighbour): fill up to a common size
      const few = app.length < 8 && !(cnt && !box) ? (box ? 8 : most > 24 ? 48 : 24) : 0;
      const n = Math.max(cnt && !box ? +cnt[1] : 0, few, most > 48 && most <= 56 ? 48 : most > 24 && most <= 28 ? 24 : 0), sfpMain = cnt && /^(S|F|X$|Y|SFP|XG$)/.test(cnt[2] || '') && !/^XGT/.test(cnt[2]);
      list = [];
      for (let i = min; i < Math.max(n + min, most + 1); i++) {
        const as = own.filter(a => a.n === i); if (!as.length && i >= n + min) continue;
        const k = as.map(a => a.k).find(Boolean) || (i < n + min || !n ? (sfpMain ? 's' : 'c') : 's');
        list.push({ n: i, mid: mainMid, t: '', k, keys: as.map(a => a.key), key: as[0]?.key || '', alias: [] }); as.forEach(a => used.add(a));
      }
      // one odd guess in the middle of a block (an optic in a combo port) does not split the block
      const maj = list.filter(p => p.n < n + min); if (maj.length >= 8) { const s = maj.filter(p => p.k !== 'c').length; if (s <= maj.length * .34) maj.forEach(p => { p.k = 'c'; }); else if (s >= maj.length * .66) maj.forEach(p => { if (p.k === 'c') p.k = 's'; }); }
    }
    // ports of an expansion module, or ones the library does not list: shown at the right end so no active port is missing
    const ext = {}; for (const a of app.filter(a => !used.has(a))) { const p = (ext[a.mid + '|' + a.n] ||= { n: a.n, mid: a.mid || '+', t: '', k: '', keys: [], key: a.key, alias: [], extra: true }); p.keys.push(a.key); if (p.k !== 'q' || a.k === 's') p.k = a.k || p.k; if (a.o?.link === 'up') { p.key = a.key; p.k = a.k || p.k; } }
    const ex = Object.values(ext).sort((a, b) => a.mid.localeCompare(b.mid) || a.n - b.n); ex.forEach(p => { p.k ||= 's'; });
    for (const mid of new Set(ex.map(p => p.mid))) { const g = ex.filter(p => p.mid === mid), k = g.some(p => p.k === 's') ? 's' : g[0].k; g.forEach(p => { p.k = k; }); }
    list.push(...ex); if (!list.length) return null;
    const L = fpLayout(list, rule, u); if (!L) return null;
    return { member: m, body: rule.body || FP_BODY[d.vendor] || '#4a5058', title, source, ...L };
  }).filter(Boolean);
}

/* ---------- drawing ---------- */
const FP_COL = { up: '#3dfb86', link: '#0a8f45', down: '#15181b', off: '#565c62' };
const fpDark = c => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 130; };
function fpShape(p) {
  const f = v => +v.toFixed(1), { x, y, w, h } = p;
  if (p.k !== 'c') return `M${f(x)} ${f(y)}h${w}v${h}h${-w}z`;
  // RJ45: the notch for the latch points up in the upper row and down in the lower row
  const a = f(w * .28), b = f(w * .44), n = 2.2, k = f(h - n);
  return p.top ? `M${f(x)} ${f(y + n)}h${a}v${-n}h${b}v${n}H${f(x + w)}v${k}H${f(x)}z` : `M${f(x)} ${f(y)}h${w}v${k}h${-a}v${n}h${-b}v${-n}H${f(x)}z`;
}
/** one panel as SVG (without <svg>). state(port) -> up | link | down | off; opt: { detail: numbers and tooltips, tip(port) } */
function fpSvg(F, state, opt = {}) {
  const dark = fpDark(F.body), f = v => +v.toFixed(1), sets = { up: '', link: '', down: '', off: '' }; let det = '';
  for (const p of F.ports) {
    const s = state(p), d = fpShape(p); sets[s] += d;
    if (opt.detail) {
      const tip = opt.tip ? opt.tip(p, s) : '';
      det += `<g class="fpp"${p.key ? ` data-fpkey="${FP_ESC(p.key)}"` : ''}><rect x="${f(p.x)}" y="${f(p.y)}" width="${p.w}" height="${p.h}" fill="transparent"/><text x="${f(p.x + p.w / 2)}" y="${f(p.y + p.h / 2 + 2.1)}" text-anchor="middle" font-size="${f(Math.min(5.8, p.w * 1.35 / String(p.n).length))}" font-weight="700" fill="${s === 'up' ? '#06331a' : s === 'link' ? '#ffffff' : s === 'off' ? '#d5dade' : '#a9b2ba'}">${p.n}</text>${tip ? `<title>${FP_ESC(tip)}</title>` : ''}</g>`;
    }
  }
  const back = F.blocks.map(b => `<rect x="${f(b.x0 - 1.2)}" y="${f(b.y0 - 1.2)}" width="${f(b.x1 - b.x0 + 2.4)}" height="${f(b.y1 - b.y0 + 2.4)}" rx="1" fill="${b.k === 'c' ? (dark ? '#cfd4d7' : '#8d9498') : '#8f979d'}"/>`).join('');
  const bay = F.bay ? `<rect x="${F.bay.x}" y="5" width="${F.bay.w}" height="${F.h - 10}" rx="2" fill="#000" fill-opacity=".08" stroke="${dark ? '#8a949c' : '#7d868d'}" stroke-width=".8"/>` : '';
  const room = Math.min(...F.ports.map(p => p.x)), label = F.title && F.title.length * 6.9 < room - 16 ? `<text x="10" y="${F.h - 18}" font-size="11" font-weight="700" fill="${dark ? '#e3e7ea' : '#3a4249'}">${FP_ESC(F.title)}</text>` : '';
  const grille = F.grille ? `<path d="M14 8H${F.w - 12}M17 16H${F.w - 12}M14 24H${F.w - 12}M17 32H${F.w - 12}" stroke="#7d868d" stroke-width="4" stroke-linecap="round" stroke-dasharray=".1 7"/>` : '';
  return `<rect x=".6" y=".6" width="${F.w - 1.2}" height="${F.h - 1.2}" rx="3" fill="${F.body}" stroke="${dark ? '#8a949c' : '#59636b'}" stroke-width="1.2"/>${grille}${label}${bay}${back}` +
    (sets.down ? `<path d="${sets.down}" fill="${FP_COL.down}"/>` : '') + (sets.off ? `<path d="${sets.off}" fill="${FP_COL.off}"/>` : '') +
    // the glow is translucent outlines, unlike a blur filter cheap to draw for hundreds of switches; one path each in the small view
    (sets.link ? (opt.detail ? `<path d="${sets.link}" fill="none" stroke="${FP_COL.link}" stroke-opacity=".45" stroke-width="3.4" stroke-linejoin="round"/>` : '') + `<path d="${sets.link}" fill="${FP_COL.link}" stroke="#7fe0a6" stroke-width=".9"/>` : '') +
    (sets.up ? (opt.detail ? `<path d="${sets.up}" fill="none" stroke="${FP_COL.up}" stroke-opacity=".22" stroke-width="6.5" stroke-linejoin="round"/>` : '') + `<path d="${sets.up}" fill="${FP_COL.up}" stroke="${FP_COL.up}" stroke-opacity=".45" stroke-width="${opt.detail ? 2.8 : 4.4}" stroke-linejoin="round"/>` : '') + det;
}

/* ---------- from the project (browser only) ---------- */
const FP_SCALE = .56, FP_NODE_MAX = 4;   // a 1U panel is 246 px wide in the drawing; stacks show the first four members
const fpOn = () => setting('faceplates', true);
/** every port name known for a device: interfaces, spanning tree, LLDP, cables */
function fpNear(S) {
  const ix = tickMemo('fpNear|' + S.siteId, () => { const m = {}; for (const l of siteLinks(S.siteId)) { (m[l.a.sw] ||= []).push([l.a.port, l.b.sw, l.b.port]); (m[l.b.sw] ||= []).push([l.b.port, l.a.sw, l.a.port]); } return m; });
  return ix[S.id] || [];
}
function fpKeys(S) {
  const keys = { ...(S.data?.ifs || {}) };
  for (const I of Object.values(S.data?.stp?.instances || {})) for (const k of Object.keys(I.ports || {})) keys[k] ||= {};
  for (const n of S.data?.lldp || []) if (n.key) keys[n.key] ||= {};
  for (const [port] of fpNear(S)) if (port) keys[normPort(port)] ||= {};
  return keys;
}
const FP_CACHE = new Map();
/** panels of a device; kept until its model or ports change */
function fpOf(S) {
  if (S.kind === 'ap') return [];
  return tickMemo('fp|' + S.id, () => {
    const keys = fpKeys(S), name = modelName(S), st = S.data?.stack?.members || null;
    const sig = [S.kind, S.kind === 'firewall' ? S.hostname : '', S.model, name, S.vendor, st, Object.entries(keys).map(([k, o]) => k + (o.type || '') + (o.xcvr || '') + (o.fiber ? 1 : '') + (o.link === 'up' ? 1 : '')).join()].join('|');
    const c = FP_CACHE.get(S.id); if (c && c.sig === sig) return c.v;
    let v = []; try { v = fpBuild({ kind: S.kind || 'switch', host: S.hostname, vendor: S.vendor, model: S.model, name, keys, members: st }); } catch (e) { console.error(e); }   // never let a panel stop the drawing
    if (FP_CACHE.size > 3000) FP_CACHE.clear();
    FP_CACHE.set(S.id, { sig, v }); return v;
  });
}
/** is the port in use, and does it lead to another switch, router or firewall */
function fpState(S) {
  return tickMemo('fpState|' + S.id, () => {
    const net = new Map(), lags = new Set(), cable = new Set(), id = curInst(), I = inst(S, id) || Object.values(S.data?.stp?.instances || {})[0];
    for (const [port, o, oport] of fpNear(S)) {
      if (!port) continue; const k = normPort(port), O = swById(o); cable.add(k);
      if (O && O.kind !== 'ap') { net.set(k, `${O.hostname || O.ip || '?'} ${oport || ''}`.trim()); const lg = lagOf(S, port); lags.add(k); if (lg) lags.add(normPort(lg)); }
    }
    for (const n of S.data?.lldp || []) if (looksLikeSwitchNeighbor(S, n)) { if (!net.has(n.key)) net.set(n.key, `${n.sysName || n.chassis || '?'} ${n.portId || ''}`.trim()); const lg = lagOf(S, n.key); if (lg) lags.add(normPort(lg)); }
    const lldp = new Set((S.data?.lldp || []).map(n => n.key));
    const one = k => {
      const o = S.data?.ifs?.[k] || {}, lg = lagOf(S, k), sp = I?.ports?.[k] || (lg && I?.ports?.[normPort(lg)]);
      const up = o.link ? o.link === 'up' : lldp.has(k) || (sp?.state ? sp.state !== 'Down' && sp.role !== 'Disabled' : cable.has(k));
      if (!up) return o.shutdown || o.enabled === false ? 'off' : 'down';
      return net.has(k) || (lg && lags.has(normPort(lg))) ? 'link' : 'up';
    };
    const fibre = k => fpConn(S.data?.ifs?.[k] || {}, '') === 's';
    const state = p => {
      const all = p.keys.map(one), s = all.includes('link') ? 'link' : all.includes('up') ? 'up' : all.includes('off') ? 'off' : 'down';
      // combo port: light the socket that is in use
      return p.half && (s === 'up' || s === 'link') && (p.half === 's') !== p.keys.some(fibre) ? 'down' : s;
    };
    state.net = net; return state;
  });
}
/** the drawing of a panel, kept until a port changes: dragging redraws the topology many times a second */
function fpSmall(F, st) {
  const key = F.ports.map(p => st(p)[0] + st(p)[1]).join(''); if (F.sKey !== key) { F.sKey = key; F.sSvg = fpSvg(F, st); }
  return F.sSvg;
}
const fpHidden = S => !fpOn() || schemOn() || !fpOf(S).length;
/** space the panels take inside a device box: [width, height] */
function fpBox(S) {
  if (fpHidden(S)) return [0, 0]; const l = fpOf(S), v = l.slice(0, FP_NODE_MAX);
  return [Math.round(Math.max(...v.map(F => F.w)) * FP_SCALE) + (l.length > 1 ? 12 : 0) + 18, Math.round(v.reduce((a, F) => a + F.h * FP_SCALE + 3, 0)) + 7 + (l.length > FP_NODE_MAX ? 12 : 0)];
}
/** the panels inside a device box in the drawing; W = width of the box, y = top edge */
function fpNodeSvg(S, W, y, th) {
  if (fpHidden(S)) return ''; const l = fpOf(S), st = fpState(S), num = l.length > 1 ? 12 : 0; let o = '';
  const lite = drag && drag.sw !== S && siteSw().length > 80;   // large sites: keep dragging smooth
  for (const F of l.slice(0, FP_NODE_MAX)) {
    const x = (W - F.w * FP_SCALE + num) / 2;
    if (num) o += `<text x="${(x - 8).toFixed(1)}" y="${(y + F.h * FP_SCALE / 2 + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="${th.sub}">${FP_ESC(F.member)}</text>`;
    o += `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${FP_SCALE})">${lite ? `<rect width="${F.w}" height="${F.h}" rx="3" fill="${F.body}"/>` : fpSmall(F, st)}</g>`; y += F.h * FP_SCALE + 3;
  }
  if (l.length > FP_NODE_MAX) o += `<text x="${W / 2}" y="${(y + 8).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${th.sub}">+ ${l.length - FP_NODE_MAX} more – select the device to see all</text>`;
  return `<g class="fp">${o}</g>`;
}
function fpTip(S, p, s) {
  const o = p.keys.map(k => S.data?.ifs?.[k]).find(x => x?.link === 'up') || S.data?.ifs?.[p.key] || {}, net = fpState(S).net, k = p.keys.find(k => net.has(k)), n = p.keys.map(k => lldpOn(S, k)).find(Boolean);
  const sock = { c: 'RJ45', s: 'SFP', q: 'QSFP' }[p.k];
  return [`Port ${o.port || p.key || p.n} · ${sock}${p.rear ? ' (on the back)' : ''}`, { up: 'Active', link: 'Active – uplink / downlink', down: 'No link', off: 'Disabled' }[s] + (s === 'up' || s === 'link' ? (o.speed ? ' · ' + (/^\d+$/.test(o.speed) ? (+o.speed >= 1000 ? +o.speed / 1000 + ' Gb/s' : o.speed + ' Mb/s') : o.speed) : '') : ''),
    k ? 'To ' + net.get(k) : n ? 'To ' + (n.sysName || n.chassis || '?') : '', o.desc && 'Description: ' + o.desc, (o.untagged || []).length && 'Untagged VLAN ' + o.untagged.join(', ')].filter(Boolean).join('\n');
}
const FP_LEGEND = [['up', 'Active'], ['link', 'Uplink / downlink'], ['down', 'No link'], ['off', 'Disabled']];
const fpLegend = (keys = ['up', 'link', 'down', 'off']) => FP_LEGEND.filter(([k]) => keys.includes(k)).map(([k, t]) => `<span class="fpl"><i style="background:${FP_COL[k]};${k === 'up' ? `box-shadow:0 0 5px ${FP_COL.up}` : ''}"></i>${t}</span>`).join('');
/** front panels for the device panel (and the large view) */
function fpPanelHtml(S, big) {
  const l = fpOf(S); if (!l.length) return ''; const st = fpState(S), n = { up: 0, link: 0 }, seen = new Set();
  const svg = l.map(F => {
    for (const p of F.ports) { const s = st(p), k = F.member + '|' + (p.key || p.mid + p.n); if ((s === 'up' || s === 'link') && !seen.has(k)) { seen.add(k); n[s]++; } }
    return `<div class="fprow">${l.length > 1 ? `<b title="Stack member / slot ${FP_ESC(F.member)}">${FP_ESC(F.member)}</b>` : ''}<svg viewBox="0 0 ${F.w} ${F.h}" style="max-width:${big ? 'none' : Math.round(F.w * 1.4) + 'px'}" role="img" aria-label="Front panel">${fpSvg(F, st, { detail: true, tip: (p, s) => fpTip(S, p, s) })}</svg></div>`;
  }).join('');
  const gen = l.some(F => F.source === 'generic'), back = l.some(F => F.back);
  return `<div class="fpbox${big ? ' big' : ''}">${svg}<div class="fpleg">${fpLegend()}<span class="muted">${n.up + n.link} active${n.link ? `, ${n.link} of them to other network devices` : ''}</span>${big ? '' : '<button class="btn sm" data-fpbig title="Show the front panel larger">Enlarge</button>'}</div>${gen ? `<div class="muted fpgen">Generic panel: ${S.model ? 'this model is not in the library' : 'the model is not known'}, so the placement of the ports is a guess.</div>` : ''}${back ? '<div class="muted fpgen">This model has its ports on the back, so the back is shown.</div>' : ''}${S.data ? '' : '<div class="muted fpgen">Not collected yet: only ports with a known cable are lit.</div>'}</div>`;
}
function fpBind(el, S) { const b = $('[data-fpbig]', el); if (b) b.onclick = () => modal({ title: `${S.hostname || S.ip || ''} – front panel`, width: Math.min(1500, innerWidth - 60), body: fpPanelHtml(S, true) }); }
/** panels make device boxes larger: move devices apart once when they appear, keeping the arrangement.
    A site with a map or groups is not stretched, there only boxes that would overlap move */
function fpMakeRoom(s = site()) {
  if (schemOn() || !fpOn()) return; const sws = siteSw(s.id), n = sws.filter(S => !fpHidden(S)).length, key = layoutMode(s) + '|' + n;
  if (!n || s.fpRoom === key) return; const clean = !layoutDirty(s); s.fpRoom = key;
  if (!s.fpWide && !s.bg && !sws.some(S => S.group)) {   // first time: stretch the drawing, so the port names between two boxes keep their room
    const mid = a => a.sort((x, y) => x - y)[a.length >> 1], [w, h] = [0, 1].map(i => mid(sws.filter(S => !fpHidden(S)).map(S => fpBox(S)[i])));
    const fx = (w + 80) / (w + 30), fy = (h + 150) / 150, cx = sws.reduce((a, S) => a + S.x, 0) / sws.length, top = Math.min(...sws.map(S => S.y));
    for (const S of sws) { S.x = Math.round(cx + (S.x - cx) * fx); S.y = Math.round(top + (S.y - top) * fy); }
  }
  s.fpWide = true; resolveOverlaps(sws, 10); if (clean) snapLayout(s); save();
}

if (typeof module !== 'undefined') module.exports = { fpBuild, fpFind, fwFind, fwName, FP_ISFW, fpKey, fpConn, fpSvg, fpTemplate, fpLayout, fpRule, FP_DATA };
