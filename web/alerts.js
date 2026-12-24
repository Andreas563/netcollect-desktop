/* ============================== Alerts: what changed since the previous scheduled collect ==============================
   After every scheduled collect each switch is compared with what the scheduled collect before it found: the
   configuration (by its revision in the config history), the neighbouring network devices (LLDP / CDP) and the spanning
   tree. A manual collect in between does not hide a change: only scheduled collects move the point of comparison.
   Something that could not be read is never reported as a change; it is compared again the next time.
   Kept in P.watch, outside the undo steps, so Ctrl+Z never brings an alert back or removes one:
   { notify, sites: { siteId: { on: { cfg, nb, stp }, run, list: [alert…], base: { switch id: what it looked like }, pushed: { switch id: time } } } } */
const AL_KINDS = { cfg: ['Configuration', 'history'], nb: ['Neighbours', 'lldp'], stp: ['Spanning tree', 'stp'] };
const AL_MAX = 300;   // per site; the oldest reviewed ones go first
const alAll = () => { P.watch ||= {}; P.watch.sites ||= {}; return P.watch; };
const alSite = (sid = P.activeSiteId) => { const w = alAll().sites[sid] ||= {}; w.on ||= { cfg: true, nb: true, stp: true }; w.list ||= []; w.base ||= {}; w.pushed ||= {}; return w; };
const alOpen = sid => (P.watch?.sites?.[sid]?.list || []).filter(a => !a.seen);
const alCount = () => P.sites.reduce((n, s) => n + alOpen(s.id).length, 0);
/** a change made from NETCOLLECT itself (install wizard, firmware): the next alert for this switch says so */
function alPushed(sw) { if (sw) alSite(sw.siteId).pushed[sw.id] = new Date().toISOString(); }

/* ---------- what is remembered of a switch ---------- */
const alNbId = n => n.chassisMac || Parser.shortName(n.sysName) || String(n.chassis || '').trim().toLowerCase();
const alNbName = n => n.sysName || n.mgmt || n.chassisMac || n.chassis || 'unnamed device';
/** nb: the network devices (switches, routers, firewalls, access points) with their ports; other: ids of phones, PCs … */
function alNeighbours(sw, d) {
  const nb = {}, other = new Set();
  for (const n of d.lldp || []) {
    const id = alNbId(n); if (!id) continue;
    const t = findSwitchFor(sw.siteId, n, sw.id), kind = classifyNeighbor(sw, n, sw.siteId) || (t && (t.kind || 'switch')); if (!kind) { other.add(id); continue; }
    const x = nb[id] ||= { name: alNbName(n), kind, ports: [] }; if (!x.ports.includes(n.local)) x.ports.push(n.local);
  }
  for (const id of Object.keys(nb)) other.delete(id);
  return { nb, other: [...other] };
}
function alTree(sw, d) {
  const inst = {};
  for (const [id, I] of Object.entries(d.stp?.instances || {})) {
    const me = !!I.isRoot; inst[id] = { root: (me && I.bridgeMac) || I.rootMac || '', me, up: me ? '' : I.rootPort || '', blk: Object.values(I.ports || {}).filter(p => ['Alternate', 'Backup'].includes(p.role)).map(p => p.port).sort() };
  }
  return { mode: stpModeOf({ ...sw, data: d }).mode, inst };
}
const alSnap = (sw, d, at, rev) => ({ at, rev: rev ?? null, host: sw.hostname, ...alNeighbours(sw, d), stp: alTree(sw, d) });

/* ---------- comparing ---------- */
const alPorts = l => l.join(', ');
const alKey = l => l.map(p => Parser.normPort(p)).sort().join();
const AL_WORD = { switch: 'switch', router: 'router', firewall: 'firewall', ap: 'access point' };
function alCmpNb(a, b) {
  const out = [], add = (title, detail) => out.push({ type: 'nb', sev: 'warn', title, detail });
  const had = Object.keys(a.nb), now = new Set([...Object.keys(b.nb), ...b.other]);
  // the switch answers, but it sees nobody any more: one alert, not one per neighbour
  if (had.length > 1 && !now.size) { add('No neighbours are reported any more', [`Before: ${had.map(i => a.nb[i].name).join(', ')}.`, 'LLDP / CDP may have been switched off, or the cables are down.']); return out; }
  // the same name on another MAC (a stack with a new master) is still the same device
  const byName = o => { const m = {}; for (const [i, x] of Object.entries(o)) { const n = Parser.shortName(x.name); if (n) m[n] = i; } return m; }, na = byName(a.nb), nb = byName(b.nb);
  for (const i of had) {
    const x = a.nb[i], y = b.nb[i] || b.nb[nb[Parser.shortName(x.name)]];
    if (y) { if (alKey(x.ports) !== alKey(y.ports)) add(`${x.name} is on other ports`, [`${alPorts(x.ports)} → ${alPorts(y.ports)}`]); }
    else if (!now.has(i)) add(`${x.name} is gone`, [`Was the ${AL_WORD[x.kind] || 'device'} on port ${alPorts(x.ports)}.`]);
  }
  for (const [i, y] of Object.entries(b.nb)) if (!a.nb[i] && !a.nb[na[Parser.shortName(y.name)]] && !a.other.includes(i)) add(`New ${AL_WORD[y.kind] || 'device'}: ${y.name}`, [`On port ${alPorts(y.ports)}.`]);
  return out;
}
/** the device with this bridge address, by name */
function alBridge(sid, mac) {
  const l = siteSw(sid), s = l.find(s => swMacs(s).has(mac)); if (s) return s.hostname;
  for (const x of l) for (const n of x.data?.lldp || []) if (n.chassisMac === mac && n.sysName) return n.sysName;
  return mac;
}
const alInst = l => l.length > 6 ? `${l.slice(0, 6).join(', ')} and ${l.length - 6} more` : l.join(', ');
function alCmpStp(a, b, sid) {
  const out = [], add = (sev, title, detail, key) => out.push({ type: 'stp', sev, title, detail, key });
  const A = a.inst, B = b.inst;
  if (b.mode === 'off' && a.mode !== 'off' && a.mode !== '?') { add('crit', 'Spanning tree is switched off', [`Ran ${a.mode} before. Nothing stops a loop on this switch now.`]); return out; }
  if (Object.keys(A).length && !Object.keys(B).length) { add('crit', 'No spanning tree is reported any more', [`Ran ${a.mode} before.`]); return out; }
  if (a.mode !== '?' && b.mode !== '?' && a.mode !== b.mode) { add('warn', `Spanning-tree mode changed: ${a.mode} → ${b.mode}`, []); return out; }
  const by = {}, put = (kind, from, to, i) => ((by[kind] ||= {})[from + '\n' + to] ||= []).push(i);
  for (const i of Object.keys(A)) {
    const x = A[i], y = B[i]; if (!y) continue;   // an instance that comes or goes with its VLAN is in the configuration
    if (x.root && y.root && x.root !== y.root) put('root', x.root, y.root, i);   // other ports follow from a new root
    else if (x.up && y.up && Parser.normPort(x.up) !== Parser.normPort(y.up)) put('up', x.up, y.up, i);
    else if (alKey(x.blk) !== alKey(y.blk)) put('blk', alPorts(x.blk) || 'none', alPorts(y.blk) || 'none', i);
  }
  for (const [k, l] of Object.entries(by.root || {})) { const [f, t] = k.split('\n'); add('crit', `New root bridge: ${alBridge(sid, t)}`, [`Was ${alBridge(sid, f)}. In ${alInst(l)}.`], 'root|' + k); }
  for (const [k, l] of Object.entries(by.up || {})) { const [f, t] = k.split('\n'); add('warn', 'The way to the root bridge moved to another port', [`${f} → ${t} in ${alInst(l)}.`]); }
  for (const [k, l] of Object.entries(by.blk || {})) { const [f, t] = k.split('\n'); add('warn', 'Other ports are blocked', [`${f} → ${t} in ${alInst(l)}.`]); }
  return out;
}
/** only block names and counts are kept, with passwords and keys hidden; the lines stay in the config history */
async function alCmpCfg(sw, from, to) {
  const x = { type: 'cfg', sev: 'warn', title: 'Configuration changed', detail: [], rev: to, from };
  const get = n => api('/api/cfgrev', { action: 'get', dev: revKey(sw), n });
  let old; try { old = await get(from); } catch (e) { return [{ ...x, from: null, detail: ['The earlier configuration is no longer kept, so the lines cannot be compared.'] }]; }
  const now = await get(to), ops = CfgDiff.diff(old.text ?? '', now.text ?? ''), c = CfgDiff.counts(ops); if (!c.add && !c.del) return [];
  const sum = CfgDiff.summary(ops), name = s => { const t = maskLine(s); return t.length > 60 ? t.slice(0, 60) + '…' : t; };
  return [{ ...x, add: c.add, del: c.del, detail: [sum.slice(0, 5).map(s => name(s.sec)).join(' · ') + (sum.length > 5 ? ` · and ${sum.length - 5} more` : '')] }];
}

/* ---------- a scheduled collect ---------- */
/** called before its files are imported: the first time, what is known now is the point of comparison */
function alBefore(sid) {
  const w = alSite(sid);
  for (const s of siteSw(sid)) if (s.data && !s.stub && !w.base[s.id]) w.base[s.id] = alSnap(s, s.data, s.importedAt || '', s.data.cfgRev?.n);
}
/** called after they are imported and linked. done: [{ sw, d }] of the switches that were read completely. Returns the number of new alerts */
async function alAfter(sid, run, done) {
  const w = alSite(sid), at = new Date(run.time).toISOString(), fresh = [];
  for (const { sw, d } of done) {
    if (!P.switches.includes(sw)) continue;   // merged with another device while importing
    const rev = await (CFGHIST.adds.get(d) || null), a = w.base[sw.id], b = alSnap(sw, d, at, rev ?? a?.rev);
    if (a) {
      const found = [...(w.on.nb ? alCmpNb(a, b) : []), ...(w.on.stp ? alCmpStp(a.stp, b.stp, sid) : [])];
      if (w.on.cfg && a.rev != null && rev != null && rev !== a.rev) try { found.unshift(...await alCmpCfg(sw, a.rev, rev)); } catch (e) { console.error(e); b.rev = a.rev; }
      const p = w.pushed[sw.id], pushed = p > a.at && p <= at ? p : '';
      for (const f of found) {
        const same = f.key && fresh.find(x => x.key === f.key);   // every switch sees a new root bridge: one alert
        if (same) { same.sw.push({ id: sw.id, name: sw.hostname }); same.pushed ||= pushed; continue; }
        fresh.push({ id: uid(), at, since: a.at, sw: [{ id: sw.id, name: sw.hostname }], ...(pushed ? { pushed } : {}), ...f });
      }
    }
    w.base[sw.id] = b; if (w.pushed[sw.id] <= at) delete w.pushed[sw.id];
  }
  const ids = new Set(siteSw(sid).map(s => s.id)); for (const o of [w.base, w.pushed]) for (const id of Object.keys(o)) if (!ids.has(id)) delete o[id];
  const failed = (run.items || []).filter(i => i.status !== 'done').map(i => i.hostname || i.ip);
  w.run = { at, ok: (run.items || []).length - failed.length, failed };
  for (const f of fresh) delete f.key;
  w.list.unshift(...fresh);
  while (w.list.length > AL_MAX) { const i = w.list.findLastIndex(a => a.seen); w.list.splice(i < 0 ? w.list.length - 1 : i, 1); }
  return fresh.length;
}
/** the tray icon shows the number, and Windows shows a notification when there are new ones (no customer names in it) */
let alSent = -1;
function alSync(fresh = 0) {
  if (!APP || APP.ready === false) return;
  const n = alCount(); if (n === alSent && !fresh) return;
  alSent = n; api('/api/alerts', { open: n, fresh: alAll().notify === false ? 0 : fresh }).catch(() => { });
}

/* ---------- on every page: a button in the menu row while something is not reviewed ---------- */
function alPill() {
  const n = alCount(); alSync(); if (!n) return '';
  const crit = P.sites.some(s => alOpen(s.id).some(a => a.sev === 'crit'));
  return `<button class="btn sm al-pill ${crit ? 'crit' : ''}" data-do="alerts" title="${esc(P.sites.filter(s => alOpen(s.id).length).map(s => `${s.name}: ${alOpen(s.id).length}`).join(' · '))}">${icon('alerts')}<span>${n} alert${n === 1 ? '' : 's'}</span></button>`;
}
/** opens the page on this site, or on the first site that has something to review */
function alGo() {
  const s = alOpen(P.activeSiteId).length ? null : P.sites.find(s => alOpen(s.id).length);
  if (s) { P.activeSiteId = s.id; siteChanged(); save(); }
  go('alerts');
}

/* ---------- the page ---------- */
function renderAlerts(pg) {
  if (!APP) { pg.innerHTML = '<h2>Alerts</h2><p class="lead">Alerts need the desktop app, which collects by itself.</p>'; return; }
  const s = site(), w = alSite(s.id), sc = (JOB.sched || []).find(x => x.siteId === s.id), on = !!sc?.enabled, open = alOpen(s.id), old = w.list.filter(a => a.seen);
  const when = t => t ? esc(histWhen(t)) : 'the collect before';
  const row = a => {
    const live = a.sw.map(x => ({ ...x, d: swById(x.id) })), one = live.length === 1 && live[0].d;
    return `<div class="al ${a.sev}${a.seen ? ' seen' : ''}" data-al="${a.id}"><span class="al-ic" title="${AL_KINDS[a.type][0]}">${icon(AL_KINDS[a.type][1])}</span>
      <div class="al-t"><b>${esc(a.title)}</b>${a.add != null ? ` ${histDelta(a.add, a.del)}` : ''}${a.sev === 'crit' ? ' <span class="badge crit">important</span>' : ''}
        <div>${live.slice(0, 8).map(x => x.d ? swLink(x.d) : esc(x.name)).join(', ')}${live.length > 8 ? ` and ${live.length - 8} more` : ''}</div>
        ${a.detail.filter(Boolean).map(t => `<div class="al-d">${esc(t)}</div>`).join('')}
        ${a.pushed ? `<div class="al-d">You changed this switch from NETCOLLECT on ${when(a.pushed)}, so this may be your own change.</div>` : ''}
        <div class="muted al-w">Between ${when(a.since)} and ${when(a.at)}</div></div>
      <div class="al-b">${a.type === 'cfg' && one ? `<button class="btn sm" data-alcfg="${a.id}">Show lines</button>` : ''}${a.type === 'stp' ? '<button class="btn sm" data-do="go:stp">Spanning tree</button>' : ''}${a.type === 'nb' && one ? `<button class="btn sm" data-goto="${one.id}">Show in drawing</button>` : ''}
        ${a.seen ? '' : `<button class="btn sm primary" data-alok="${a.id}">Reviewed</button>`}</div></div>`;
  };
  const f = w.run?.failed || [];
  pg.innerHTML = `<div class="row" style="align-items:flex-start;gap:12px"><div style="flex:1;min-width:0"><h2>Alerts · ${esc(s.name)}</h2>
      <p class="lead" style="margin-top:0">What changed on the switches since the scheduled collect before. Look at each one and mark it as reviewed. Nothing is changed on a switch from this page.</p></div>
      ${open.length > 1 ? `<button class="btn" id="alAllOk">Mark all ${open.length} as reviewed</button>` : ''}</div>
    ${on ? '' : `<div class="ins warn" style="margin:8px 0"><b>This site is not collected automatically, so nothing new is found.</b> <a href="#" data-do="go:collect">Set a schedule on the Collect page</a>.</div>`}
    <div class="kpis"><div class="kpi" style="--kc:${open.length ? 'var(--amber)' : 'var(--green)'}"><div class="l">To review</div><div class="v">${open.length}</div></div>
      <div class="kpi"><div class="l">Last scheduled collect</div><div class="v" style="font-size:16px">${w.run ? when(w.run.at) : '–'}</div><div class="s">${w.run ? `${w.run.ok} of ${w.run.ok + f.length} switches compared` : 'none yet'}</div></div>
      <div class="kpi"><div class="l">Next</div><div class="v" style="font-size:16px">${on && sc.next ? when(sc.next) : '–'}</div></div></div>
    ${f.length ? `<div class="ins warn" style="margin:8px 0"><b>Not compared, because they could not be read:</b> ${f.slice(0, 12).map(esc).join(', ')}${f.length > 12 ? ` and ${f.length - 12} more` : ''}.</div>` : ''}
    <div class="card al-list">${open.map(row).join('') || `<p class="muted" style="margin:0">${w.run ? 'Nothing to review.' : 'The first scheduled collect is compared with what is known now.'}</p>`}</div>
    ${old.length ? `<details class="igrp" id="alOld" ${ui.alOld ? 'open' : ''}><summary>Reviewed<span class="cnt"><span class="badge">${old.length}</span></span></summary><div class="ibody">${old.map(row).join('')}</div></details>` : ''}
    <div class="card"><h3 style="margin-top:0">What to watch on this site</h3><div class="row" style="gap:18px">${Object.entries(AL_KINDS).map(([k, [l]]) => `<label class="chk"><input type="checkbox" data-alon="${k}" ${w.on[k] ? 'checked' : ''}>${l}</label>`).join('')}</div>
      <label class="chk setrow" style="margin-top:10px"><input type="checkbox" id="alNote" ${alAll().notify === false ? '' : 'checked'}><span>Windows notification when something is found (all sites)<div class="muted" style="font-size:11.5px">It shows only the number of alerts, never names of customers or switches</div></span></label></div>`;
  const re = () => { save(); render(); };
  $$('[data-alok]', pg).forEach(b => b.onclick = () => { const a = w.list.find(x => x.id === b.dataset.alok); if (a) a.seen = new Date().toISOString(); re(); });
  $$('[data-alcfg]', pg).forEach(b => b.onclick = () => { const a = w.list.find(x => x.id === b.dataset.alcfg); cfgHistDialog(swById(a.sw[0].id), a.rev, a.from); });
  $$('[data-alon]', pg).forEach(c => c.onchange = () => { w.on[c.dataset.alon] = c.checked; save(); });
  $('#alNote', pg).onchange = e => { alAll().notify = e.target.checked; save(); };
  $('#alAllOk', pg)?.addEventListener('click', () => { const t = new Date().toISOString(); for (const a of open) a.seen = t; re(); });
  $('#alOld', pg)?.addEventListener('toggle', e => { ui.alOld = e.target.open; });
  bindGoto(pg);
}
