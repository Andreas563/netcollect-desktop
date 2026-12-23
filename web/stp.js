
/* ---------- Spanning-Tree page: the STP tree as a schematic sheet ----------
   Every switch hangs off the link it uses to reach the root (its root port), cores on the left.
   Colour by MST settings / effective region / topology changes, highlight each loop (ring) that STP blocks,
   click a switch for its STP facts and links. Built only from the collected data of this site. */
const STPV_PAL = ['#6C9BE0', '#E3A63B', '#A880E6', '#E06B9A', '#4CC39C', '#58BFE0', '#C98400', '#21906F'];
const STPV_GREY = '#6C7782', STPV_SINGLE = '#56616C';
const STPV = { COLW: 158, NW: 128, NH: 32, ROWH: 40, PADX: 18, PADY: 46, BLKH: 16 };

function stpShort(S) {
  const h = S?.hostname || '';
  const t = h.split(/[-_.]/).filter(Boolean);
  const ci = t.findIndex(x => /^core$/i.test(x));
  if (ci >= 0) return t.slice(ci).join('-');
  const ni = t.findIndex(x => /^\d{2,4}$/.test(x));
  if (ni >= 0 && ni < t.length - 1) return `${t[ni]} · ${t[t.length - 1]}`;
  return h;
}
const stpCut = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
function stpSpeedMb(S, port) {
  const o = S?.data?.ifs?.[normPort(port)]; if (!o || !o.speed) return null;
  const v = String(o.speed).toLowerCase().replace(/^a-/, ''); const n = parseFloat(v); if (isNaN(n)) return null;
  return /g/.test(v) ? n * 1000 : /m/.test(v) || n >= 10 ? n : n * 1000;
}
const stpSpeedTxt = mb => mb == null ? '' : mb >= 1000 ? `${mb / 1000 >= 1 ? Math.round(mb / 100) / 10 : mb / 1000}G`.replace('.0G', 'G') : `${mb}M`;
/** how a cable is drawn by its speed: from this many Mbit/s, line width, colour while forwarding (teal, slightly greener when slow and bluer when fast) */
const CABLE_SPEED = [[100000, 7.6, '#5a8be6'], [40000, 6.6, '#4f93e0'], [25000, 5.6, '#4699d8'], [10000, 4.6, '#3f9fcf'], [2500, 3.3, '#3eabba'], [1000, 2.3, '#3fb6a8'], [100, 1.2, '#5dba90'], [0, 0.9, '#72bb80']];
const CABLE_NOSPEED = { mb: null, w: 2.2, col: '#3fb6a8' };
/** speed from the collected interface data of either end; without it the cable keeps the standard line */
function cableSpeed(l) {
  const mb = stpSpeedMb(swById(l.a.sw), l.a.port) || stpSpeedMb(swById(l.b.sw), l.b.port);
  if (!mb) return CABLE_NOSPEED;
  const [, w, col] = CABLE_SPEED.find(x => mb >= x[0]); return { mb, w, col };
}
/** the speeds that are in use on these cables, for the legend */
function cableSpeedLegend(links, k = 1, col = '') {
  const seen = new Map(); for (const l of links) { const c = cableSpeed(l); if (c.mb) seen.set(c.mb, c); }
  return [...seen.values()].sort((a, b) => a.mb - b.mb).map(c => `<span><svg width="26" height="8"><line x1="0" y1="4" x2="26" y2="4" stroke="${col || c.col}" stroke-width="${(c.w * k).toFixed(1)}"/></svg>${stpSpeedTxt(c.mb)}</span>`).join('');
}
function stpIdent(S) {
  if (!S.data || S.stub) return { key: 'unknown', label: 'Not collected' };
  const r = S.data.region || {}, proto = (S.data.stp?.protocol || '').toUpperCase();
  if (!r.region && !/MST/.test(proto)) return { key: 'p:' + (proto || '?'), label: proto ? `${proto} (no MST region)` : 'No STP data' };
  const nm = r.region || 'no region name', inst = Object.keys(r.instances || {}).sort();
  const map = inst.map(k => k + '=' + r.instances[k]).join(';');
  return { key: `${nm}|${r.revision ?? ''}|${map}|${r.digest || ''}`, label: `${nm} / rev ${r.revision ?? '?'}${inst.length ? ` / ${inst.length} MSTI` : ''}` };
}

function stpModel() {
  const id = curInst(), R = rootInfo();
  const sws = siteSw().filter(s => s.kind !== 'ap' && ((s.kind || 'switch') === 'switch' || inst(s, id)));
  const ids = new Set(sws.map(s => s.id));
  const { parent, ports, cores } = schemTree(sws);
  for (const k of Object.keys(parent)) if (!ids.has(parent[k])) delete parent[k];
  const kids = {}; for (const [c, p] of Object.entries(parent)) (kids[p] ||= []).push(c);
  const num = S => { const m = stpShort(S).match(/^(\d+)/); return m ? +m[1] : 1e6; };
  const size = i => 1 + (kids[i] || []).reduce((a, k) => a + size(k), 0);
  for (const k of Object.keys(kids)) kids[k].sort((a, b) => num(swById(a)) - num(swById(b)) || swById(a).hostname.localeCompare(swById(b).hostname));
  const coreIds = new Set(cores.map(c => c.id));
  let roots = sws.filter(s => !parent[s.id]).sort((a, b) => (coreIds.has(b.id) - coreIds.has(a.id)) || ((R.sw?.id === b.id) - (R.sw?.id === a.id)) || size(b.id) - size(a.id) || a.hostname.localeCompare(b.hostname));
  // the cores sit in the first column, centred on their branches; everything else is a tree off its parent
  const { COLW, ROWH, PADX, PADY } = STPV; const pos = {}; let row = 0;
  const place = (i, d) => {
    const ch = kids[i] || [];
    if (!ch.length) { pos[i] = { x: PADX + d * COLW, y: PADY + row * ROWH, d }; row++; return; }
    ch.forEach(c => place(c, d + 1));
    const ys = ch.map(c => pos[c].y); pos[i] = { x: PADX + d * COLW, y: (Math.min(...ys) + Math.max(...ys)) / 2, d };
  };
  const top = roots.filter(r => (kids[r.id] || []).length), lone = roots.filter(r => !(kids[r.id] || []).length);
  top.forEach((r, i) => { place(r.id, cores.length && !coreIds.has(r.id) ? 1 : 0); if (i < top.length - 1) row += 0.45; });
  if (lone.length) { row += top.length ? 0.6 : 0; lone.forEach(r => place(r.id, cores.length && !coreIds.has(r.id) ? 1 : 0)); }   // unconnected switches: never in the core column
  // cores without their own branch (e.g. the second core of a pair) next to the first core
  for (const c of cores) if (!(kids[c.id] || []).length && pos[c.id]) { const o = cores.find(x => x !== c && (kids[x.id] || []).length); if (o) pos[c.id].y = pos[o.id].y + STPV.NH + 14; }
  const maxD = Math.max(0, ...Object.values(pos).map(p => p.d));
  const W = PADX * 2 + maxD * COLW + STPV.NW + 30; let H = PADY + Math.max(row, 1) * ROWH + 30;
  // links between drawn switches
  const blockedOf = (S, port) => { const p = stpPort(S, port, id); return p && (['Alternate', 'Backup'].includes(p.role) || ['Blocking', 'Broken', 'Discarding'].includes(p.state) && p.role !== 'Disabled') ? p : null; };
  const treeLink = new Set(Object.values(ports).map(p => p?.link).filter(Boolean));
  const links = siteLinks().filter(l => ids.has(l.a.sw) && ids.has(l.b.sw) && l.a.sw !== l.b.sw && !(mcPeer(swById(l.a.sw))?.id === l.b.sw)).map(l => {
    const A = swById(l.a.sw), B = swById(l.b.sw);
    const ba = blockedOf(A, l.a.port), bb = blockedOf(B, l.b.port);
    const sp = stpSpeedMb(A, l.a.port) ?? stpSpeedMb(B, l.b.port);
    return { l, A, B, tree: treeLink.has(l.id), blocked: !!(ba || bb), blkSw: ba ? A : bb ? B : null, blkPort: ba ? l.a.port : bb ? l.b.port : '', speed: sp };
  });
  // room between the rows for the "blocked" marks, so they never cover a switch
  const gaps = new Set();
  for (const k of links) { const B = k.blkSw && pos[k.blkSw.id], O = B && pos[(k.blkSw === k.A ? k.B : k.A).id]; if (O) gaps.add(O.y > B.y ? B.y + 0.01 : B.y - 0.01); }
  for (const p of Object.values(pos)) p.y += [...gaps].filter(g => g < p.y).length * STPV.BLKH;
  H += gaps.size * STPV.BLKH;
  // MST identity, effective regions (connected switches with the same MST settings) and TC heat
  const ident = {}; for (const S of sws) ident[S.id] = stpIdent(S);
  const cnt = {}; for (const S of sws) if (ident[S.id].key !== 'unknown') cnt[ident[S.id].key] = (cnt[ident[S.id].key] || 0) + 1;
  const identKeys = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
  const uf = {}; const f = x => uf[x] === x ? x : (uf[x] = f(uf[x])); for (const S of sws) uf[S.id] = S.id;
  for (const k of links) if (ident[k.A.id].key === ident[k.B.id].key && ident[k.A.id].key !== 'unknown' && k.A.data && k.B.data) uf[f(k.A.id)] = f(k.B.id);
  const regMembers = {}; for (const S of sws) if (S.data && !S.stub && inst(S, id)) (regMembers[f(S.id)] ||= []).push(S);   // switches without STP data are no region
  const regions = Object.values(regMembers).sort((a, b) => b.length - a.length);
  const regionOf = {}; regions.forEach((m, i) => m.forEach(S => { regionOf[S.id] = i; }));
  const regTop = m => m.slice().sort((a, b) => (pos[a.id]?.d ?? 99) - (pos[b.id]?.d ?? 99))[0];
  // loops that STP blocks: the tree path between both ends of a blocked cable
  const up = i => { const out = [i]; while (parent[out[out.length - 1]]) out.push(parent[out[out.length - 1]]); return out; };
  const rings = links.filter(k => k.blocked && pos[k.A.id] && pos[k.B.id]).map((k, n) => {
    const ua = up(k.A.id), ub = up(k.B.id), sb = new Set(ub); const lca = ua.find(x => sb.has(x));
    const pa = lca ? ua.slice(0, ua.indexOf(lca) + 1) : ua, pb = lca ? ub.slice(0, ub.indexOf(lca)) : ub;
    const members = new Set([...pa, ...pb]); const pairs = new Set();
    for (let i = 0; i < pa.length - 1; i++) pairs.add(pa[i] + '|' + pa[i + 1]);
    for (let i = 0; i < pb.length; i++) pairs.add(pb[i] + '|' + (pb[i + 1] || lca));
    pairs.add(k.A.id + '|' + k.B.id);
    return { n: n + 1, k, lca, members, pairs };
  });
  return { id, R, sws, ids, parent, ports, kids, cores, coreIds, pos, maxD, W, H, links, ident, identKeys, cnt, regions, regionOf, regTop, rings, size, blockedOf };
}

function stpColour(M, S) {
  if (M.coreIds.has(S.id) && !inst(S, M.id)) return 'var(--text)';
  const mode = ui.stpMode || 'ident';
  if (!S.data || S.stub) return STPV_GREY;
  if (mode === 'mode') return STP_MODES[stpModeOf(S).mode]?.c || STPV_GREY;
  if (mode === 'ident') { const i = M.identKeys.indexOf(M.ident[S.id].key); return i >= 0 && i < STPV_PAL.length ? STPV_PAL[i] : STPV_SINGLE; }
  if (mode === 'region') { const i = M.regionOf[S.id]; return i != null && M.regions[i].length > 1 && i < STPV_PAL.length ? STPV_PAL[i] : STPV_SINGLE; }
  const tc = inst(S, M.id)?.tcCount; return tc == null ? STPV_GREY : tc < 100 ? '#3A454F' : tc < 10000 ? '#C99B2A' : tc < 50000 ? '#D9752E' : '#E5574B';
}
function stpLegend(M) {
  const mode = ui.stpMode || 'ident'; const sw = c => `style="--sw:${c}"`; let it = [];
  if (mode === 'ident') it = M.identKeys.slice(0, STPV_PAL.length).map((k, i) => `<span><i ${sw(STPV_PAL[i])}></i>${esc(M.sws.find(s => M.ident[s.id].key === k) ? M.ident[M.sws.find(s => M.ident[s.id].key === k).id].label : k)} (${M.cnt[k]})</span>`).concat(M.identKeys.length > STPV_PAL.length ? [`<span><i ${sw(STPV_SINGLE)}></i>Other settings</span>`] : []);
  if (mode === 'region') { it = M.regions.slice(0, STPV_PAL.length).filter(m => m.length > 1).map((m, i) => `<span><i ${sw(STPV_PAL[i])}></i>Region under ${esc(stpShort(M.regTop(m)))} (${m.length})</span>`); it.push(`<span><i ${sw(STPV_SINGLE)}></i>Single-switch region</span>`); }
  if (mode === 'mode') { const sm = stpModeSummary(M.sws); it = sm.modes.map(k => `<span><i ${sw(STP_MODES[k].c)}></i>${esc(k)} (${sm.by[k].length})</span>`); }
  if (mode === 'tc') it = [['#3A454F', '< 100'], ['#C99B2A', '100 – 10k'], ['#D9752E', '10k – 50k'], ['#E5574B', '> 50k']].map(([c, t]) => `<span><i ${sw(c)}></i>${t} TCs (since boot)</span>`);
  it.push(`<span><i ${sw('var(--text)')}></i>Core</span>`, `<span><i class="nc" ${sw(STPV_GREY)}></i>Not collected (dashed)</span>`,
    `<span><b class="ln"></b>10G+</span>`, `<span><b class="ln thin"></b>1G</span>`, `<span><b class="ln blk"></b>Blocked (STP)</span>`);
  return it.join('');
}

function stpSvg(M) {
  const { NW, NH, COLW, PADX } = STPV; let G = '', T = '', Nd = '';
  const coreWord = M.cores.length ? 'core' : 'root';
  for (let d = 0; d <= M.maxD; d++) G += `<text x="${PADX + d * COLW}" y="22" class="colhead">${d === 0 ? (M.cores.length ? 'Core' : 'Root') : `${d} hop${d > 1 ? 's' : ''} from ${coreWord}`}</text>`;
  for (const k of M.links) {
    let P = k.A, C = k.B; if (M.parent[k.A.id] === k.B.id || (M.pos[k.A.id] && M.pos[k.B.id] && M.pos[k.A.id].d > M.pos[k.B.id].d)) { P = k.B; C = k.A; }
    const pp = M.pos[P.id], cp = M.pos[C.id]; if (!pp || !cp) continue;
    const cls = ['wire', k.speed == null ? 'gu' : k.speed >= 10000 ? 'g10' : k.speed >= 1000 ? 'g1' : 'g100'];
    let d;
    if (!k.blocked && (k.tree || cp.d === pp.d + 1)) {
      const x1 = pp.x + NW, y1 = pp.y + NH / 2, x2 = cp.x, y2 = cp.y + NH / 2, mx = x1 + (x2 - x1) / 2;
      d = `M${x1},${y1} H${mx} V${y2} H${x2}`;
    } else {
      const ax = pp.x + NW / 2, ay = pp.y + (cp.y > pp.y ? NH : 0), bx = cp.x + NW / 2, by = cp.y + (cp.y > pp.y ? 0 : NH);
      const bend = Math.max(60, Math.abs(by - ay) * 0.12);
      d = `M${ax},${ay} C${ax + bend},${ay + (by - ay) * 0.35} ${bx + bend},${by - (by - ay) * 0.35} ${bx},${by}`;
    }
    if (k.blocked) cls.push('blocked');
    const pa = k.l.a.sw === P.id ? k.l.a.port : k.l.b.port, pc = k.l.a.sw === C.id ? k.l.a.port : k.l.b.port;
    const st = (S, port) => { const p = stpPort(S, port, M.id); return p ? `${p.role || ''} ${p.state || ''}`.trim() : 'n/a'; };
    const pk = [k.A.id + '|' + k.B.id, k.B.id + '|' + k.A.id];
    G += `<path d="${d}" class="${cls.join(' ')}" data-pair="${pk[0]}" data-pair2="${pk[1]}"><title>${esc(stpShort(P))} port ${esc(pa || '?')} (${esc(st(P, pa))})  ↔  ${esc(stpShort(C))} port ${esc(pc || '?')} (${esc(st(C, pc))})  ·  ${k.speed == null ? 'speed n/a' : stpSpeedTxt(k.speed)}</title></path>`;
    if (k.blocked && k.blkSw && M.pos[k.blkSw.id]) {
      const B = M.pos[k.blkSw.id], O = M.pos[(k.blkSw === k.A ? k.B : k.A).id];
      const mx = B.x + NW / 2, my = O.y > B.y ? B.y + NH + 9 : B.y - 9;
      const lx = mx + 12, ly = my + 3.5, txt = String(k.blkPort).length > 8 ? normPort(k.blkPort) : k.blkPort;   // short, so it stays under its own switch
      T += `<g data-pair="${pk[0]}" data-pair2="${pk[1]}" class="bx"><title>${esc(stpShort(k.blkSw))} port ${esc(k.blkPort)} is blocked by STP</title><path d="M${mx - 5},${my - 5} L${mx + 5},${my + 5} M${mx + 5},${my - 5} L${mx - 5},${my + 5}" class="xmark"/><rect x="${lx - 3}" y="${ly - 10}" width="${txt.length * 6.2 + 6}" height="14" rx="3" class="lbg"/><text x="${lx}" y="${ly}" class="elabel">${esc(txt)}</text></g>`;
    }
    if (M.coreIds.has(P.id) && cp.d === 1 && k.tree) G += `<text x="${cp.x - 6}" y="${cp.y + NH / 2 - 5}" class="clabel" text-anchor="end" data-pair="${pk[0]}" data-pair2="${pk[1]}">${esc(pc || '')} ↔ ${esc(pa || '')}</text>`;
  }
  ALL_INS = analyze(); const flagged = new Set(ALL_INS.filter(x => ['crit', 'warn'].includes(x.sev)).flatMap(x => x.who || []));
  for (const S of M.sws) {
    const p = M.pos[S.id]; if (!p) continue;
    const c = stpColour(M, S), nc = !S.data || S.stub;
    const sub = S.data?.location || (M.coreIds.has(S.id) ? 'Core' : '') || S.ip || '';
    Nd += `<g class="node${nc ? ' missing' : ''}${ui.stpSel === S.id ? ' sel' : ''}" data-stpn="${S.id}" transform="translate(${p.x},${p.y})" tabindex="0" role="button" aria-label="${esc(S.hostname)}">
      <rect class="halo" x="-3" y="-3" width="${NW + 6}" height="${NH + 6}" rx="7"/>
      <rect class="bgr" x="0" y="0" width="${NW}" height="${NH}" rx="5"/>
      <rect class="box" x="0" y="0" width="${NW}" height="${NH}" rx="5" style="stroke:${c};fill:color-mix(in srgb,${c} 20%,transparent)"/>
      <text x="8" y="13.5" class="nl">${esc(stpCut(stpShort(S), 17))}</text><text x="8" y="26" class="pl">${esc(stpCut(sub, 22))}</text>
      ${flagged.has(S.id) ? `<circle class="flag" cx="${NW - 8}" cy="8" r="3.2"/>` : ''}${M.R.sw?.id === S.id ? `<text x="${NW - 14}" y="27" class="rt" text-anchor="end">ROOT</text>` : ''}
      <title>${esc(S.hostname)}</title></g>`;
  }
  return `<svg id="stpSvg" viewBox="0 0 ${M.W} ${M.H}" role="img" aria-label="Spanning-tree topology from the core outwards"><g>${G}</g><g>${Nd}</g><g>${T}</g></svg>`;
}

function stpIntro(M) {
  const R = M.R, pts = [];
  const blk = M.links.filter(k => k.blocked);
  if (R.sw) pts.push(`${esc(R.sw.hostname)} is the root bridge (priority ${R.prio ?? '?'})${M.cores.length && !M.coreIds.has(R.sw.id) ? ' – <b>not one of the core switches</b>' : ''}.`);
  else if (R.mac) pts.push(`The root bridge ${esc(R.mac)} is not collected yet – collect it so the tree is complete.`);
  pts.push(blk.length ? `${blk.length === 1 ? 'Only one port blocks' : `${blk.length} ports block`} in the whole site: ${blk.map(k => `${esc(stpShort(k.blkSw || k.A))} port ${esc(k.blkPort)}`).join(', ')}. Use the ring buttons to see each loop.` : 'No port blocks, so there is no redundant loop in the collected part of the network.');
  if (M.cores.length) {
    const first = M.cores.flatMap(c => M.kids[c.id] || []).map(swById).filter(Boolean);
    const homes = S => new Set(M.links.filter(k => (k.A === S || k.B === S) && (M.coreIds.has(k.A.id) || M.coreIds.has(k.B.id))).map(k => k.A === S ? k.B.id : k.A.id)).size;
    const single = first.filter(S => homes(S) < 2).sort((a, b) => M.size(b.id) - M.size(a.id)), dual = first.filter(S => homes(S) >= 2);
    if (single.length) pts.push(`${single.slice(0, 4).map(S => `${esc(stpShort(S))} (${M.size(S.id) - 1} below)`).join(', ')}${single.length > 4 ? ` and ${single.length - 4} more` : ''} hang off the core on one link each.${dual.length ? ` Dual-homed: ${dual.map(S => esc(stpShort(S))).join(', ')}.` : ' None are dual-homed.'}`);
  }
  const multi = M.regions.filter(m => m.length > 0).length;
  if (multi > 1) pts.push(`${multi} MST regions (connected switches with the same MST settings). Switch “Colour by” to Effective region to see them, or to Topology changes to see where TC counters are high.`);
  const tcs = M.sws.filter(S => inst(S, M.id)?.tcCount != null).sort((a, b) => inst(b, M.id).tcCount - inst(a, M.id).tcCount).slice(0, 3);
  if (tcs.length && inst(tcs[0], M.id).tcCount >= 1000) pts.push(`Most topology changes: ${tcs.map(S => `${esc(stpShort(S))} (${fmtK(inst(S, M.id).tcCount)})`).join(', ')}.`);
  const nc = M.sws.filter(S => !S.data || S.stub).length; if (nc) pts.push(`${nc} switch${nc > 1 ? 'es are' : ' is'} seen via LLDP but not collected (dashed boxes).`);
  return `<div class="intro"><h3>How to read it</h3>
    <p>The ${M.cores.length ? 'core is' : 'root bridge is'} on the left. Each switch hangs off the link it uses to reach the root bridge, so the drawing is the active STP tree. Thick lines are 10G, thin lines 1G. Red dashed lines are links that STP blocks. Click a switch for its ports and settings; a red dot marks switches with a finding.</p>
    <h3>Key points</h3><ol>${pts.map(p => `<li>${p}</li>`).join('')}</ol></div>`;
}
function stpRingHtml(M, r) {
  const names = [...r.members].map(swById).filter(Boolean);
  const top = swById(r.lca); const k = r.k;
  const climb = i => { const out = []; let x = i; while (x && x !== r.lca) { out.push(x); x = M.parent[x]; } return out; };
  const a = climb(k.A.id), b = climb(k.B.id);
  const seq = [r.lca, ...a.slice().reverse()].map(i => esc(stpShort(swById(i)))).join(' → ') + ' ✕ ' + [...b].map(i => esc(stpShort(swById(i)))).join(' → ') + (r.lca ? ' → ' + esc(stpShort(top)) : '');
  const slow = M.links.filter(x => r.pairs.has(x.A.id + '|' + x.B.id) || r.pairs.has(x.B.id + '|' + x.A.id)).filter(x => x.speed != null && x.speed < 10000).length;
  return `<div class="intro"><h3>Ring ${r.n}</h3><p>${seq}.</p>
    <p>Blocked at ${esc(stpShort(k.blkSw || k.A))} port ${esc(k.blkPort)} toward ${esc(stpShort(k.blkSw === k.A ? k.B : k.A))}. ${names.length} switches in the loop${slow ? `, ${slow} segment${slow > 1 ? 's are' : ' is'} slower than 10G` : ''}.</p></div>`;
}
function stpInspector(M, i) {
  const S = swById(i); if (!S) return '';
  const I = inst(S, M.id), id = M.ident[S.id], c = stpColour(M, S);
  const par = M.parent[S.id] ? swById(M.parent[S.id]) : null;
  const ins = (ALL_INS || []).filter(x => (x.who || []).includes(S.id) && x.sev !== 'ok');
  const regRoot = I?.regionalRootMac ? (M.sws.find(x => swMacs(x).has(I.regionalRootMac)) || null) : null;
  const rows = M.links.filter(k => k.A === S || k.B === S).map(k => {
    const me = k.A === S, o = me ? k.B : k.A, lp = me ? k.l.a.port : k.l.b.port, op = me ? k.l.b.port : k.l.a.port;
    const p = stpPort(S, lp, M.id); const b = k.blocked && k.blkSw === S;
    return `<div><span>${esc(lp || '?')}</span><span><a data-stpgo="${o.id}">${esc(stpShort(o))}</a> <span class="st">· ${esc(op || '?')}</span></span><span class="st${b ? ' b' : ''}">${esc(stpSpeedTxt(k.speed))} ${esc(p ? p.role || p.state || '' : '')}</span></div>`;
  }).join('');
  return `<div><h3>${esc(S.data?.location || (M.coreIds.has(S.id) ? 'Core' : 'Switch'))}</h3><h2>${esc(S.hostname)}</h2></div>
    <div><span class="pill" style="--sw:${c}">${esc(id.label)}</span>${M.R.sw?.id === S.id ? ' <span class="pill" style="--sw:var(--amber)">ROOT</span>' : ''}</div>
    ${ins.length ? `<div><h3>Suggestions</h3><ul class="notes">${ins.slice(0, 8).map(x => `<li>${esc(insTitle(x, S))}</li>`).join('')}</ul></div>` : ''}
    <dl>
      ${S.model || S.data?.model ? `<dt>Model</dt><dd>${esc(modelName(S) || S.model || S.data.model)}${S.data?.version ? ' · ' + esc(S.data.version) : ''}</dd>` : ''}
      ${(() => { const md = stpModeDetails(S); return `<dt>STP mode</dt><dd><span class="pill" style="--sw:${STP_MODES[md.mode]?.c}">${esc(md.mode === '?' ? 'unknown' : md.mode)}</span> <span class="st" title="${esc(md.how)}">ⓘ</span></dd>` + md.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join(''); })()}
      <dt>MST config</dt><dd>${esc(id.label)}</dd>
      ${I ? `<dt>Region root</dt><dd>${regRoot ? esc(stpShort(regRoot)) + (regRoot === S ? ' (itself)' : '') : esc(I.regionalRootMac || '–')}</dd>
      <dt>Uplink (root port)</dt><dd>${esc(I.rootPort || (M.R.sw?.id === S.id ? 'none – root bridge' : '–'))}${par ? ` → <a data-stpgo="${par.id}">${esc(stpShort(par))}</a>` : ''}</dd>
      <dt>Cost to root</dt><dd>${I.rootCost ?? '–'}</dd>
      <dt>Bridge priority</dt><dd>${I.bridgePrio ?? '–'}</dd>
      <dt>Topology changes</dt><dd>${I.tcCount != null ? fmtN(I.tcCount) : '–'} · last ${I.tcLastSec != null ? fmtAgo(I.tcLastSec) + ' ago' : esc(I.tcLast || '–')}</dd>
      ${(() => { const r = M.tc?.rows.find(x => x.S === S); if (!r?.src) return ''; const e = r.end; return `<dt>TCs arrive on</dt><dd>${esc(r.src.port)}${r.nb ? ` → <a data-stpgo="${r.nb.id}">${esc(stpShort(r.nb))}</a>` : ''} (${{ up: 'from the root side', down: 'from below', local: 'start here', none: '' }[r.dir]})</dd>${e && e.sw !== S ? `<dt>TCs start at</dt><dd><a data-stpgo="${e.sw.id}">${esc(stpShort(e.sw))}</a>${e.port ? ' port ' + esc(e.port) : ''}</dd>` : ''}`; })()}` : `<dt>STP</dt><dd>${S.data ? 'no spanning-tree data' : 'not collected – seen via LLDP'}</dd>`}
    </dl>
    <div><h3>Links</h3><div class="links">${rows || '<span class="st">No links collected</span>'}</div></div>
    <div class="row" style="gap:6px"><button class="btn sm" data-goto="${S.id}">Show in Topology</button>${ins.length ? '<button class="btn sm" data-do="go:insights">All suggestions</button>' : ''}</div>`;
}

function renderStpView(box) {
  const M = stpModel(); ui.stpMode ||= 'ident'; ui.stpZoom ||= 'fit';
  if (ui.stpRing && !M.rings.some(r => r.n === ui.stpRing)) ui.stpRing = null;
  const blk = M.links.filter(k => k.blocked);
  const oneG = M.links.filter(k => k.speed != null && k.speed < 10000).length;
  const live = M.sws.filter(S => S.data && !S.stub).length, nc = M.sws.length - live;
  const regs = M.regions.length;
  const when = M.sws.map(S => S.data?.collected || '').filter(Boolean).sort().pop() || '';
  const SM = stpModeSummary(M.sws);
  const facts = [
    [SM.modes.length ? SM.modes.map(k => SM.modes.length > 1 ? `${k} ${SM.by[k].length}` : k).join(' · ') : '–', SM.mixed ? 'STP modes – mixed!' : 'STP mode', SM.mixed || !!SM.by.off || !!SM.by.STP],
    [M.R.sw ? `${stpShort(M.R.sw)} · prio ${M.R.prio ?? '?'}` : M.R.mac || '–', M.R.sw ? 'CIST root' : 'root bridge (not collected)'],
    [`${live}${nc ? ' + ' + nc : ''}`, nc ? 'switches (collected + not collected)' : 'switches collected'],
    [String(blk.length), 'blocking ports'],
    [String(regs), 'MST regions', regs > 1],
    [`${oneG} / ${M.links.length}`, 'links below 10G'],
  ];
  const seg = (idp, items, cur) => `<span class="seg" role="group">${items.map(([k, t]) => `<button data-${idp}="${k}" aria-pressed="${cur === k}">${t}</button>`).join('')}</span>`;
  box.innerHTML = `<div class="stpv">
    <div class="sv-head"><div><h1>${esc(site().name)} · Spanning tree</h1>
      <p class="sub">Live STP state${when ? ' collected ' + esc(when.replace('T', ' ').slice(0, 16)) : ''} · instance ${esc(M.id)} · every switch drawn under its STP root port</p></div>
      <div class="facts">${facts.map(([b, s, a]) => `<div class="fact${a ? ' alert' : ''}"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('')}</div></div>
    <div class="sv-tools">
      <div><span class="lbl">Colour by</span>${seg('stpmode', [['mode', 'STP mode'], ['ident', 'MST settings'], ['region', 'Effective region'], ['tc', 'Topology changes']], ui.stpMode)}</div>
      ${M.rings.length ? `<div><span class="lbl">Highlight</span>${M.rings.map(r => `<button class="btn sm ring" data-stpring="${r.n}" aria-pressed="${ui.stpRing === r.n}" title="Loop blocked at ${esc(stpShort(r.k.blkSw || r.k.A))} port ${esc(r.k.blkPort)}">Ring ${r.n} · ${esc(stpShort(r.k.blkSw || r.k.A))}</button>`).join(' ')}</div>` : ''}
      <div><span class="lbl">View</span>${seg('stpzoom', [['fit', 'Fit width'], ['100', '100%']], ui.stpZoom)}</div>
      <label><span class="lbl">Find</span><input id="stpQ" type="search" placeholder="name, number, IP…" autocomplete="off"></label>
    </div>
    <div class="sv-main">
      <div class="sv-diagram" id="stpDiag"><div class="sv-legend">${stpLegend(M)}</div>${M.sws.length ? stpSvg(M) : '<p class="muted" style="padding:20px">No switches in this site yet.</p>'}</div>
      <aside class="sv-panel" id="stpPanel" aria-live="polite"></aside>
    </div>
    <p class="sv-foot">Grey dashed boxes: switches seen via LLDP but not collected. Port pairs next to the core show <i>switch port ↔ core port</i>. Colours: MST settings = region name, revision and instance mapping as configured; Effective region = switches that are connected and share the same settings.</p>
    <div id="stpModes">${stpModesHtml(SM)}</div>
    <div id="stpTc"></div>
  </div>`;
  const panel = $('#stpPanel', box), svg = $('#stpSvg', box), diag = $('#stpDiag', box);
  const showPanel = () => {
    panel.innerHTML = ui.stpSel && swById(ui.stpSel) ? stpInspector(M, ui.stpSel) : ui.stpRing ? stpRingHtml(M, M.rings.find(r => r.n === ui.stpRing)) : stpIntro(M);
    $$('[data-stpgo]', panel).forEach(a => a.onclick = e => { e.preventDefault(); select(a.dataset.stpgo); reveal(a.dataset.stpgo); });
    bindGoto(panel);
  };
  const select = i => { ui.stpSel = i; $$('.node', svg || box).forEach(g => g.classList.toggle('sel', g.dataset.stpn === i)); showPanel(); };
  const reveal = i => { const P = M.pos[i]; if (!P || !svg) return; const s = svg.getBoundingClientRect().width / M.W; diag.scrollTo({ left: Math.max(0, P.x * s - diag.clientWidth / 3), top: Math.max(0, P.y * s - diag.clientHeight / 2), behavior: 'smooth' }); };
  let TCA = null;
  try { TCA = renderTcSection($('#stpTc', box), M, ui.stpTrail); } catch (e) { console.error(e); }
  const applyRing = () => {
    if (!svg) return; const r = M.rings.find(x => x.n === ui.stpRing) || (ui.stpTrail && TCA ? TCA.origins.find(o => o.n === ui.stpTrail) : null);
    svg.classList.toggle('dim', !!r);
    $$('.node', svg).forEach(g => g.classList.toggle('on', !!r && r.members.has(g.dataset.stpn)));
    $$('[data-pair]', svg).forEach(p => p.classList.toggle('on', !!r && (r.pairs.has(p.dataset.pair) || r.pairs.has(p.dataset.pair2))));
  };
  const size = () => { if (!svg) return; const avail = diag.clientWidth - 2; const s = ui.stpZoom === 'fit' ? Math.max(0.55, Math.min(1, avail / M.W)) : 1; svg.setAttribute('width', Math.round(M.W * s)); svg.setAttribute('height', Math.round(M.H * s)); };
  size(); applyRing(); showPanel();
  try { new ResizeObserver(size).observe(diag); } catch (e) { }
  $$('.node', svg || box).forEach(g => { g.onclick = () => select(g.dataset.stpn); g.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(g.dataset.stpn); } }; g.ondblclick = () => go('topology', g.dataset.stpn); });
  $$('[data-stpmode]', box).forEach(b => b.onclick = () => { ui.stpMode = b.dataset.stpmode; renderStpView(box); });
  $$('[data-stpzoom]', box).forEach(b => b.onclick = () => { ui.stpZoom = b.dataset.stpzoom; $$('[data-stpzoom]', box).forEach(x => x.setAttribute('aria-pressed', x === b)); size(); });
  $$('[data-tchl]', box).forEach(b => b.onclick = () => { const n = +b.dataset.tchl; ui.stpTrail = ui.stpTrail === n ? null : n; ui.stpRing = null; renderStpView(box); if (ui.stpTrail) $('#stpDiag', box)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $$('[data-stpring]', box).forEach(b => b.onclick = () => { const n = +b.dataset.stpring; ui.stpRing = ui.stpRing === n ? null : n; ui.stpTrail = null; ui.stpSel = null; $$('[data-stpring]', box).forEach(x => x.setAttribute('aria-pressed', +x.dataset.stpring === ui.stpRing)); $$('.node', svg).forEach(g => g.classList.remove('sel')); applyRing(); showPanel(); });
  $('#stpQ', box).oninput = e => {
    const q = e.target.value.trim().toLowerCase(); if (!q) return;
    const hit = M.sws.find(S => stpShort(S).toLowerCase().includes(q) || S.hostname.toLowerCase().includes(q) || (S.ip || '').includes(q));
    if (hit && M.pos[hit.id]) { select(hit.id); reveal(hit.id); }
  };
}

/* ---------- topology changes: where do they start? ----------
   For every switch: how many TCs, when the last one was, and which port they arrive on (the port that received the
   most TCNs, or "last TC from"). Following that port hop by hop leads to where they start (traceTc). Switches whose
   last TC happened within a few seconds of each other were hit by the same event. */
function tcClock(S, id) {
  const I = inst(S, id); if (!I || I.tcLastSec == null || !S.data?.collected) return null;
  const t = Date.parse(String(S.data.collected).replace(' ', 'T')); return isNaN(t) ? null : t - I.tcLastSec * 1000;
}
function tcAnalysis(M) {
  const id = M.id;
  const isRoot = (S, port) => { const I = inst(S, id); const rp = I?.rootPort; if (!rp) return false; return samePort(port, rp) || (lagOf(S, port) && samePort(lagOf(S, port), rp)); };
  const rows = M.sws.filter(S => inst(S, id)?.tcCount != null).map(S => {
    const I = inst(S, id), src = tcSourcePort(S, id);
    let dir = 'none', nb = null;
    if (src) {
      const l = findLink(S.siteId, S.id, src.port); nb = l ? swById(l.a.sw === S.id ? l.b.sw : l.a.sw) : null;
      dir = isRoot(S, src.port) ? 'up' : nb && (!nb.kind || nb.kind === 'switch') ? 'down' : 'local';
    }
    const trail = traceTc(S, id); const end = trail[trail.length - 1];
    return { S, I, tc: I.tcCount, rate: tcRate(S, id), last: I.tcLastSec, clock: tcClock(S, id), src, dir, nb, trail, end, depth: M.pos[S.id]?.d ?? 99 };
  });
  // where the trails end = where TCs start
  const og = {};
  for (const r of rows) {
    if (!r.tc || !r.end) continue;
    if (r.end.end === 'no-tc-data' && r.trail.length < 2) continue;   // a switch without per-port counters is not a source by itself
    const e = r.end, key = e.sw.id + '|' + (e.port || e.end);
    const o = (og[key] ||= { key, sw: e.sw, port: e.port || '', end: e.end, hits: [], tcs: 0, pairs: new Set(), members: new Set() });
    o.hits.push(r); o.tcs += r.tc;
    for (const st of r.trail) { o.members.add(st.sw.id); if (st.next) { o.pairs.add(st.sw.id + '|' + st.next.id); o.pairs.add(st.next.id + '|' + st.sw.id); o.members.add(st.next.id); } }
  }
  const origins = Object.values(og).filter(o => o.tcs > 0).sort((a, b) => b.hits.length - a.hits.length || b.tcs - a.tcs);
  origins.forEach((o, i) => { o.n = i + 1; });
  // same event: last TC within 10 s on several switches
  const timed = rows.filter(r => r.clock != null).sort((a, b) => a.clock - b.clock); const events = [];
  for (const r of timed) { const ev = events[events.length - 1]; if (ev && r.clock - ev.t1 <= 10000) { ev.list.push(r); ev.t1 = r.clock; } else events.push({ t0: r.clock, t1: r.clock, list: [r] }); }
  const evs = events.filter(e => e.list.length >= 2).map(e => {
    const start = e.list.find(r => r.dir === 'local') || e.list.filter(r => r.dir !== 'up').sort((a, b) => b.depth - a.depth)[0] || e.list[0];
    return { ...e, start };
  }).sort((a, b) => b.t1 - a.t1);
  // root guard: designated downlinks from the core / root bridge towards other switches
  const top = new Set([...M.coreIds, ...(M.R.sw ? [M.R.sw.id] : [])]); const rg = [];
  for (const k of M.links) for (const [A, B, pa] of [[k.A, k.B, k.l.a.port], [k.B, k.A, k.l.b.port]]) {
    if (!top.has(A.id) || top.has(B.id) || !inst(A, id)) continue;
    const p = stpPort(A, pa, id); if (!p || p.role !== 'Designated') continue;
    const cfg = A.data?.ports?.[normPort(pa)] || A.data?.ports?.[normPort(lagOf(A, pa))] || {};
    rg.push({ A, B, port: lagOf(A, pa) || pa, has: !!(p.rootGuard || cfg.rootGuard), tcnGuard: !!(p.tcnGuard || cfg.tcnGuard) });
  }
  return { rows, origins, events: evs, rootGuard: rg };
}
function fixRootGuard(vendor, ports) {
  const ps = [...new Set(ports)];
  switch (vendor) {
    case 'arubacx': return 'configure terminal\n' + ps.map(p => `interface ${p}\n    spanning-tree root-guard\n    exit`).join('\n') + '\nend';
    case 'aruba': return `configure\nspanning-tree ${ps.join(',')} root-guard\nexit`;
    case 'cisco': return 'configure terminal\n' + ps.map(p => `interface ${p}\n spanning-tree guard root\n exit`).join('\n') + '\nend';
    case 'fortinet': return 'config switch interface\n' + ps.map(p => `    edit "${p}"\n        set stp-root-guard enabled\n    next`).join('\n') + '\nend';
    case 'comware': return 'system-view\n' + ps.map(p => `interface ${p}\n stp root-protection\n quit`).join('\n') + '\nreturn';
    default: return xcli(vendor, 'root', ps);
  }
}
function fixTcnGuard(vendor, ports) {
  const ps = [...new Set(ports)];
  switch (vendor) {
    case 'arubacx': return 'configure terminal\n' + ps.map(p => `interface ${p}\n    spanning-tree tcn-guard\n    exit`).join('\n') + '\nend';
    case 'aruba': return `configure\nspanning-tree ${ps.join(',')} tcn-guard\nexit`;
    case 'comware': return 'system-view\n' + ps.map(p => `interface ${p}\n stp tc-restriction\n quit`).join('\n') + '\nreturn';
    default: return '';
  }
}
function tcAdvice(o, M) {
  const S = o.sw, v = S.vendor, p = o.port, H = esc(S.hostname), pt = esc(p);   // txt is HTML
  if (o.end === 'not-collected') return { txt: `The trail goes into ${H}, which is not collected. Collect it next to follow the TCs further.` };
  if (o.end === 'no-tc-data') return { txt: `${H} has no per-port TC counters. Run “show spanning-tree detail” there (or collect it with the detail commands) to see which port the TCs arrive on.` };
  if (o.end === 'loop') return { txt: 'The TCs arrive from several directions (the trail goes in a circle). Look at the switches with the most TCs and the most recent TC first.' };
  if (o.end === 'edge') {
    const sp = stpPort(S, p, M.id), n = lldpOn(S, p), isSw = n && looksLikeSwitchNeighbor(S, n);
    const ifo = S.data?.ifs?.[normPort(p)], lk = findLink(S.siteId, S.id, p), dev = lk ? swById(lk.a.sw === S.id ? lk.b.sw : lk.a.sw) : null;
    const facts = [sp?.edge ? 'it is an edge port' : 'it is <b>not</b> an edge port', n ? `LLDP neighbour ${esc(n.sysName || n.chassis)}` : dev ? `cabled to ${esc(dev.hostname)}${dev.kind ? ' (' + esc(dev.kind) + ')' : ''}` : 'no LLDP neighbour', ifo?.sev ? 'the interface has errors – see Interfaces' : ''].filter(Boolean).join(', ');
    if (isSw) return { txt: `Port ${pt} on ${H} leads to ${esc(n.sysName || n.chassis)}, a switch that is not collected (${facts}). The TCs start in or behind it – collect it, or check that link for flapping. Root guard on ${pt} keeps that switch from taking over the root role; TCN guard stops its TCs from spreading (only after you know why it sends them).`, fix: [fixRootGuard(v, [p]), fixTcnGuard(v, [p])].filter(Boolean).join('\n\n') };
    return { txt: `Port ${pt} on ${H} is where the TCs start (${facts}). A host, phone or AP port that goes up/down sends a TC to the whole tree unless it is an edge port. Make it an edge port with BPDU guard; if it is an uplink to an unmanaged switch, check it for flapping and consider TCN guard.`, fix: fixEdge(v, [p]) };
  }
  return { txt: '' };
}

function renderTcSection(box, M, hl) {
  const A = tcAnalysis(M); M.tc = A;
  const dirTxt = { up: '<span class="badge">from the root side</span>', down: '<span class="badge warn">from below</span>', local: '<span class="badge crit">starts here</span>', none: '<span class="muted">–</span>' };
  const clk = t => t == null ? '' : new Date(t).toLocaleString('da-DK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const top = A.rows.filter(r => r.tc > 0).sort((a, b) => b.tc - a.tc);
  const missingRg = A.rootGuard.filter(x => !x.has);
  box.innerHTML = `<h2 style="margin:22px 0 4px">Topology changes – where they start</h2>
    <p class="lead">Each switch counts the topology changes (TCs) it has seen and the port they arrived on. TCs that arrive on the root port come from elsewhere; TCs that arrive on a port towards another switch come from that branch; TCs that start on a host port start right there. Following the ports hop by hop leads to where they start. Counters are since boot – compare switches with similar uptime.</p>
    ${A.origins.length ? `<div class="tco">${A.origins.slice(0, 8).map(o => {
      const ad = tcAdvice(o, M);
      return `<div class="tco-c"><div class="row" style="gap:8px;align-items:baseline"><b>Source ${o.n}</b><span class="mono">${esc(o.sw.hostname)}${o.port ? ' · port ' + esc(o.port) : ''}</span>
        <span class="muted" style="margin-left:auto">${o.hits.length} switch${o.hits.length > 1 ? 'es' : ''} · ${fmtN(o.tcs)} TCs</span></div>
        <div class="muted" style="font-size:12px;margin:4px 0">Trail: ${o.hits.slice().sort((a, b) => b.trail.length - a.trail.length || b.tc - a.tc).slice(0, 1).map(r => r.trail.map(t => esc(stpShort(t.sw)) + (t.port ? ` <span class="mono">${esc(t.port)}</span>` : '')).join(' → ')).join('')}</div>
        <div style="font-size:12.5px">${ad.txt}</div>
        <div class="row" style="gap:6px;margin-top:6px"><button class="btn sm" data-tchl="${o.n}" aria-pressed="${hl === o.n}">${hl === o.n ? 'Hide in drawing' : 'Show in drawing'}</button>${ad.fix ? `<button class="btn sm" data-tcfix="${o.n}">🛠 Suggested fix</button>` : ''}<button class="btn sm" data-goto="${o.sw.id}">Show in Topology</button></div></div>`;
    }).join('')}</div>` : '<p class="muted">No topology-change counters in the collected output yet.</p>'}
    ${A.events.length ? `<h3 class="tch">Same event – last TC within 10 seconds on several switches</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Time (from collection time and “last TC … ago”)</th><th>Switches</th><th>Probably started at</th></tr></thead><tbody>
      ${A.events.slice(0, 10).map(e => `<tr><td class="mono">${esc(clk(e.t0))}${e.t1 - e.t0 > 999 ? ' – ' + esc(clk(e.t1).slice(-8)) : ''}</td><td>${e.list.map(r => swLink(r.S)).join(', ')}</td><td>${swLink(e.start.S)}${e.start.src ? ` port <span class="mono">${esc(e.start.src.port)}</span>` : ''} ${dirTxt[e.start.dir]}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted" style="font-size:12px">The time is only as exact as the switch clocks and the collection time – switches collected minutes apart can still be compared, because each “last TC … ago” is counted from its own collection.</p>` : ''}
    <h3 class="tch">TCs per switch</h3>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>Switch</th><th>TCs</th><th>Per day</th><th>Last TC</th><th>Arrive on</th><th>Direction</th><th>Leads to</th></tr></thead><tbody>
    ${top.slice(0, 200).map(r => `<tr><td>${swLink(r.S)}</td><td class="mono">${fmtN(r.tc)}</td><td class="mono">${r.rate != null ? fmtN(Math.round(r.rate)) : '–'}</td><td>${r.last != null ? fmtAgo(r.last) + ' ago' : esc(r.I.tcLast || '–')}${r.clock ? `<div class="muted mono" style="font-size:11px">${esc(clk(r.clock))}</div>` : ''}</td>
      <td>${r.src ? `<span class="mono">${esc(r.src.port)}</span>${r.src.n != null ? ` <span class="muted">(${fmtN(r.src.n)} TCN)</span>` : ''}${r.nb ? ' → ' + swLink(r.nb) : ''}` : '<span class="muted">no per-port counters</span>'}</td>
      <td>${dirTxt[r.dir]}</td><td>${r.end && r.end.sw !== r.S ? swLink(r.end.sw) + (r.end.port ? ` <span class="mono">${esc(r.end.port)}</span>` : '') : r.dir === 'local' ? 'here' : '–'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No topology changes counted.</td></tr>'}</tbody></table></div>
    <h3 class="tch">Root guard on the core's downlinks</h3>
    <p class="muted" style="font-size:12.5px;margin-top:0">Root guard on a designated port stops the switch behind it from ever becoming the root (a superior BPDU puts the port in root-inconsistent state). It belongs on the core / root bridge ports towards access branches, where the path to the root never has to go through the branch. It does <b>not</b> stop topology changes – for that, fix the source (edge + BPDU guard on host ports); TCN guard (Aruba) stops TCs from a branch but also stops MAC flushes there, so use it only when you know why the branch sends them. Do not put root guard on ports in a ring that must take over as root port if a link fails.</p>
    ${A.rootGuard.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Core / root switch</th><th>Port</th><th>Towards</th><th>Root guard</th><th>TCN guard</th></tr></thead><tbody>
      ${A.rootGuard.map(x => `<tr><td>${swLink(x.A)}</td><td class="mono">${esc(x.port)}</td><td>${swLink(x.B)}</td><td>${x.has ? '<span class="badge ok">on</span>' : '<span class="badge warn">off</span>'}</td><td>${x.tcnGuard ? '<span class="badge ok">on</span>' : '<span class="muted">off</span>'}</td></tr>`).join('')}</tbody></table></div>
      ${missingRg.length ? `<div class="row" style="margin-top:8px"><button class="btn sm" id="rgFix">🛠 Suggested fix – root guard on ${missingRg.length} downlink(s)</button></div>` : ''}`
      : `<p class="muted">No designated downlinks found on a collected core / root switch${M.cores.some(c => !inst(c, M.id)) ? ' – the cores have no spanning-tree data in the collection (e.g. FortiSwitch managed by FortiGate). Set root guard on the FortiSwitch ports towards the access switches in the FortiGate, or on the access switches’ uplinks use loop-protect / BPDU guard where it fits.' : '.'}</p>`}`;
  bindGoto(box);
  $$('[data-tcfix]', box).forEach(b => b.onclick = () => { const o = A.origins.find(x => x.n === +b.dataset.tcfix); const ad = tcAdvice(o, M); fixDialog({ sev: 'warn', title: `Topology changes start at ${o.sw.hostname}${o.port ? ' port ' + o.port : ''}`, who: [o.sw.id], fix: ad.fix }); });
  if ($('#rgFix', box)) $('#rgFix', box).onclick = () => {
    const by = {}; for (const x of missingRg) (by[x.A.id] ||= []).push(x.port);
    const ids = Object.keys(by);
    modal({ title: 'Suggested fix – root guard', width: 760, body: `<p class="muted" style="font-size:12.5px;margin-top:0">⚠ NETCOLLECT never changes your switches – it only collects and pings. Review the commands and run them yourself, preferably in a maintenance window. Only use them on ports towards access branches that never need to carry the path to the root.</p>` +
      ids.map((i, n) => { const S = swById(i); return `<div style="margin-top:10px"><div class="row" style="gap:8px"><b>${esc(S.hostname)}</b><button class="btn sm" data-copy="rgx${n}">Copy</button></div><pre class="cli" id="rgx${n}">${esc(fixRootGuard(S.vendor, by[i]) || '! no CLI template for this vendor')}</pre></div>`; }).join(''),
      buttons: [{ label: 'Close', cls: 'primary' }] });
    setTimeout(() => $$('[data-copy]').forEach(b => b.onclick = () => { navigator.clipboard?.writeText($('#' + b.dataset.copy).textContent); toast('Copied.'); }), 30);
  };
  return A;
}

/* ---------- spanning-tree mode per device ----------
   MSTP (802.1s), RSTP (802.1w), STP (802.1D / STP-compatible), PVST+ and Rapid-PVST+ (one tree per VLAN) behave
   differently and only interoperate through boundaries, so the mode is shown everywhere and mixed modes are flagged. */
const STP_MODES = {
  'MSTP': { c: '#6C9BE0', d: 'Multiple Spanning Tree (802.1s): VLANs mapped to a few instances; switches with the same region name, revision and VLAN mapping form one region, everything else is a boundary that runs the CIST (RSTP-like).' },
  'RSTP': { c: '#4CC39C', d: 'Rapid Spanning Tree (802.1w): one tree for all VLANs, fast convergence. To an MSTP switch it is its own region (boundary on the CIST).' },
  'Rapid-PVST+': { c: '#E3A63B', d: 'Rapid per-VLAN spanning tree: one RSTP tree per VLAN, so every VLAN can have its own root and blocked ports. Talks to MSTP only through PVST simulation on the boundary (VLAN 1 / CIST must agree).' },
  'PVST+': { c: '#D9752E', d: 'Per-VLAN spanning tree with classic 802.1D timers: one tree per VLAN and 30–50 s convergence after a change.' },
  'STP': { c: '#E5574B', d: 'Classic 802.1D (or STP-compatible mode): 30–50 s convergence after every change, and it slows down RSTP/MSTP neighbours on the same links.' },
  'off': { c: '#9AA4AE', d: 'Spanning tree is switched off: nothing prevents a loop on this switch.' },
  '?': { c: '#6C7782', d: 'The mode could not be read from the collected output.' },
};
function stpModeOf(S) {
  const d = S?.data; if (!d || S.stub) return { mode: '?', how: 'not collected' };
  const v = S.vendor || d.vendor || '', p = String(d.stp?.protocol || '').toLowerCase(), cm = String(d.stpMode || '').toLowerCase(), fv = String(d.stpForce || '').toLowerCase();
  if (d.stp?.enabled === false || (d.stpCfgOn === false && d.stp?.enabled !== true)) return { mode: 'off', how: 'spanning tree disabled' };
  const ids = Object.keys(d.stp?.instances || {});
  let mode = '', how = '';
  if (v === 'cisco' && p) { mode = /mst/.test(p) ? 'MSTP' : /rstp|rapid/.test(p) ? 'Rapid-PVST+' : /ieee|pvst/.test(p) ? 'PVST+' : ''; how = 'show spanning-tree: protocol ' + p; }
  if (!mode && p) { mode = /rapid-?pvst|rpvst/.test(p) ? 'Rapid-PVST+' : /pvst/.test(p) ? 'PVST+' : /mstp|mst\b|multiple/.test(p) ? 'MSTP' : /rstp/.test(p) ? 'RSTP' : /stp-compat|^stp|ieee|802\.1d/.test(p) ? 'STP' : ''; how = 'show spanning-tree: ' + p; }
  if (!mode && cm) { mode = /mst/.test(cm) ? 'MSTP' : /rapid-?pvst|rpvst/.test(cm) ? 'Rapid-PVST+' : /pvst/.test(cm) ? 'PVST+' : /rstp/.test(cm) ? 'RSTP' : ''; how = 'configuration: spanning-tree mode ' + cm; }
  // ProVision: force-version narrows MSTP down
  if ((mode === 'MSTP' || (!mode && v === 'aruba')) && fv) { if (/rstp/.test(fv)) { mode = 'RSTP'; how = 'force-version ' + fv; } else if (/stp-compat/.test(fv)) { mode = 'STP'; how = 'force-version ' + fv; } }
  if (!mode && ids.some(i => /^VLAN/.test(i))) { mode = 'Rapid-PVST+'; how = 'per-VLAN instances in the output'; }
  if (!mode && v === 'fortinet' && ids.length) { mode = 'MSTP'; how = 'FortiSwitch runs MSTP'; }
  if (!mode && ids.length) { mode = 'MSTP'; how = 'MST instances in the output'; }
  return { mode: mode || '?', how: how || 'no spanning-tree output' };
}
/** modes in this site, and the cables where two different modes meet */
function stpModeSummary(sws = siteSw().filter(s => s.kind !== 'ap' && (!s.kind || s.kind === 'switch'))) {
  const by = {}, of = {};
  for (const S of sws) { const m = stpModeOf(S); of[S.id] = m; if (m.mode !== '?') (by[m.mode] ||= []).push(S); }
  const ids = new Set(sws.map(s => s.id)), seen = new Set(), edges = [];
  for (const l of siteLinks()) {
    if (!ids.has(l.a.sw) || !ids.has(l.b.sw)) continue;
    const a = of[l.a.sw]?.mode, b = of[l.b.sw]?.mode; if (!a || !b || a === '?' || b === '?' || a === b) continue;
    const k = [l.a.sw, l.b.sw].sort().join('|'); if (seen.has(k)) continue; seen.add(k);
    edges.push({ l, A: swById(l.a.sw), B: swById(l.b.sw), a, b });
  }
  const modes = Object.keys(by).sort((x, y) => by[y].length - by[x].length);
  return { by, of, modes, mixed: modes.filter(m => m !== 'off').length > 1, edges, main: modes.find(m => m !== 'off') || '' };
}
function fixStpMode(vendor, mode) {
  const m = { 'MSTP': { arubacx: 'spanning-tree mode mstp', aruba: 'spanning-tree mode mstp\nspanning-tree force-version mstp-operation', cisco: 'spanning-tree mode mst', comware: 'stp mode mstp' },
    'RSTP': { aruba: 'spanning-tree force-version rstp-operation', comware: 'stp mode rstp' },
    'Rapid-PVST+': { arubacx: 'spanning-tree mode rpvst', aruba: 'spanning-tree mode rapid-pvst', cisco: 'spanning-tree mode rapid-pvst', comware: 'stp mode pvst   ! Comware 7 PVST is rapid (RSTP per VLAN)' },
    'PVST+': { cisco: 'spanning-tree mode pvst', comware: 'stp mode pvst' } }[mode]?.[vendor];
  if (!m) return '';
  if (vendor === 'comware') return 'system-view\n' + m + '\nreturn';
  return (vendor === 'aruba' ? 'configure\n' : 'configure terminal\n') + m + (vendor === 'aruba' ? '\nexit' : '\nend');
}
/** what matters for this switch in its mode (device inspector / panel) */
function stpModeDetails(S) {
  const m = stpModeOf(S), d = S.data || {}, ids = Object.keys(d.stp?.instances || {}), out = [];
  if (m.mode === 'MSTP') {
    const r = d.region || {}, msti = Object.entries(r.instances || {});
    out.push(['Region', `${r.region || '(no name)'} · revision ${r.revision ?? '?'}`]);
    out.push(['Instances', msti.length ? msti.map(([k, v]) => `${k}: VLAN ${v}`).join(', ') : 'only the CIST (MST0)']);
    const I = d.stp?.instances?.MST0; const bnd = I ? Object.values(I.ports).filter(p => p.bound || /boundary|bound|pvst|stp\b/i.test(p.type || '')).map(p => p.port) : [];
    if (I?.regionalRootMac) out.push(['Regional root', I.regionalRootMac]);
    if (bnd.length) out.push(['Boundary ports', bnd.join(', ')]);
  } else if (m.mode === 'Rapid-PVST+' || m.mode === 'PVST+') {
    const vl = ids.filter(i => /^VLAN/.test(i));
    const rootIn = vl.filter(i => d.stp.instances[i].isRoot);
    out.push(['VLAN trees', `${vl.length} VLAN${vl.length === 1 ? '' : 's'}${vl.length ? ': ' + vl.slice(0, 12).map(i => i.replace('VLAN', '')).join(', ') + (vl.length > 12 ? ' …' : '') : ''}`]);
    out.push(['Root for', rootIn.length ? rootIn.map(i => i.replace('VLAN', 'VLAN ')).slice(0, 12).join(', ') + (rootIn.length > 12 ? ' …' : '') : 'no VLAN']);
  } else if (m.mode === 'RSTP') out.push(['Tree', 'one tree for all VLANs']);
  else if (m.mode === 'STP') out.push(['Convergence', '30–50 s after a change (802.1D timers)']);
  return { ...m, info: STP_MODES[m.mode]?.d || '', rows: out };
}

function stpModesHtml(SM) {
  if (!SM.modes.length) return '';
  const rows = SM.modes.map(k => `<tr><td><span class="pill" style="--sw:${STP_MODES[k].c}">${esc(k)}</span></td><td class="mono">${SM.by[k].length}</td><td style="white-space:normal;font-size:12px">${esc(STP_MODES[k].d)}</td>
    <td style="white-space:normal">${SM.by[k].slice(0, 30).map(s => swLink(s)).join(', ')}${SM.by[k].length > 30 ? ` … +${SM.by[k].length - 30}` : ''}</td></tr>`).join('');
  return `<h2 style="margin:22px 0 4px">Spanning-tree mode</h2>
    <p class="lead">${SM.mixed ? `<b style="color:var(--amber)">This site runs more than one spanning-tree mode.</b> Different modes only work together through boundaries: an MSTP region sees an RSTP or PVST switch as a separate region and only the CIST (VLAN 1 for PVST) is shared, so per-VLAN roots, blocked ports and convergence times can differ from what you expect. Unless it is planned, run one mode on every switch. Per-VLAN switches (PVST) show their trees under the VLAN instances – pick one with “STP instance” at the top of this page; MSTP/RSTP switches are under MST0 (CIST).` : `Every collected switch runs <b>${esc(SM.main)}</b>.`}</p>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>Mode</th><th>Switches</th><th>How it behaves</th><th>Which</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${SM.edges.length ? `<h3 class="tch">Cables where two modes meet (${SM.edges.length})</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Switch</th><th>Port</th><th>Mode</th><th></th><th>Switch</th><th>Port</th><th>Mode</th></tr></thead><tbody>
      ${SM.edges.slice(0, 60).map(e => `<tr><td>${swLink(e.A)}</td><td class="mono">${esc(e.l.a.port || '')}</td><td>${esc(e.a)}</td><td>↔</td><td>${swLink(e.B)}</td><td class="mono">${esc(e.l.b.port || '')}</td><td>${esc(e.b)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
