/* ============================== Config history ==============================
   Every collect keeps each switch's running-config (and startup-config) as a revision in the program's encrypted
   store (revisions.rs) - a new revision only when the configuration really changed, otherwise the existing one is
   marked as "seen again". This page shows, per site, which switches changed and when, and a diff viewer shows
   exactly what changed between any two revisions, grouped by interface / VLAN / block. Desktop app only. */

const revKey = sw => sw?.uuid || sw?.id || '';
const CFGHIST = { ov: null, loading: false, err: '', usage: null, warned: false, adds: new WeakMap() };
const fmtBytes = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(0, Math.round(b / 1024)) + ' KB';

/** size of the history; above 1 GB the page warns once per start and offers to purge old revisions */
async function histUsage(warn) {
  if (!APP) return null;
  try { CFGHIST.usage = await api('/api/cfgrev', { action: 'usage' }); } catch (e) { return null; }
  if (warn && CFGHIST.usage.over && !CFGHIST.warned) {
    CFGHIST.warned = true;
    toast(`The config history uses ${fmtBytes(CFGHIST.usage.bytes)} (more than 1 GB).`, { action: 'Free space…', onAction: () => histPurgeDialog(), ms: 20000 });
  }
  return CFGHIST.usage;
}

/** purge revisions replaced more than X days ago; the space it frees is shown before anything is deleted */
function histPurgeDialog() {
  const u = CFGHIST.usage;
  const m = modal({ title: 'Free space in the config history', width: 560, body: `
    <p style="margin-top:0">The config history ${u ? `uses <b>${fmtBytes(u.bytes)}</b> for ${u.revisions} revision(s) of ${u.devices} device(s)` : 'is stored encrypted on this PC'}. Revisions are never deleted by themselves – only when you purge them here.</p>
    <div class="form"><label>Delete revisions replaced more than</label><div class="row" style="gap:6px"><input type="number" id="hpDays" min="1" max="36500" value="90" style="width:90px"> <span>days ago</span></div></div>
    <p id="hpInfo" class="muted">Counting…</p>
    <p class="muted" style="font-size:12px;margin-bottom:0">The current configuration of every switch is always kept, however old it is. A revision counts by the day it was replaced by the next one, so a configuration that was active until recently stays.</p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Purge', cls: 'danger', onClick: bg => { purge(); return false; } }] });
  const $m = s => m.el.querySelector(s), btn = [...m.el.querySelectorAll('.mf .btn')].pop();
  let last = null, t = null;
  const days = () => Math.max(1, Math.min(36500, Math.round(+$m('#hpDays').value || 90)));
  const preview = async () => {
    const d = days();
    try { last = await api('/api/cfgrev', { action: 'purge', days: d }); } catch (e) { $m('#hpInfo').textContent = e.message; return; }
    if (d !== days()) return;
    $m('#hpInfo').innerHTML = last.revisions ? `Frees <b>${fmtBytes(last.bytes)}</b>: ${last.revisions} revision(s) of ${last.devices} switch(es).` : `Nothing to delete: no revision was replaced more than ${d} days ago.`;
    btn.disabled = !last.revisions;
  };
  const purge = async () => {
    const d = days();
    if (!last?.revisions || !await confirmBox('Purge config history', `Delete ${last.revisions} revision(s) replaced more than ${d} days ago and free ${fmtBytes(last.bytes)}? This cannot be undone.`, 'Purge', true)) return;
    try { const r = await api('/api/cfgrev', { action: 'purge', days: d, apply: true }); toast(`Purged ${r.revisions} revision(s), freed ${fmtBytes(r.bytes)}.`); }
    catch (e) { toast(esc(e.message), { err: true }); return; }
    m.close(); CFGHIST.ov = null; await histUsage(false); if (ui.tab === 'history') renderMain();
  };
  $m('#hpDays').oninput = () => { clearTimeout(t); t = setTimeout(preview, 250); };
  preview();
}

/** called on import (cfgKeep): keep this collect as a revision */
function cfgRevAdd(sw, d) {
  if (!APP || !d?.cfgText || !revKey(sw)) return;
  const at = d.collected || new Date().toISOString();
  // Alerts waits for the revision number; null when it could not be stored
  CFGHIST.adds.set(d, api('/api/cfgrev', { action: 'add', dev: revKey(sw), text: d.cfgText, start: d.startText ?? null, at, host: d.hostname || sw.hostname || '', ip: sw.ip || '', site: P.sites.find(s => s.id === sw.siteId)?.name || '' })
    .then(r => { d.cfgRev = { n: r.n, changed: !!r.changed, first: !!r.first, added: r.added || 0, removed: r.removed || 0 }; CFGHIST.ov = null; if (r.changed) { clearTimeout(CFGHIST.ut); CFGHIST.ut = setTimeout(() => histUsage(true), 5000); } return r.n; })
    .catch(e => { console.warn('config history:', e.message); return null; }));
}

async function histOverview(force) {
  if (!APP) return [];
  if (CFGHIST.ov && !force) return CFGHIST.ov;
  try { CFGHIST.ov = await api('/api/cfgrev', { action: 'overview' }); CFGHIST.err = ''; }
  catch (e) { CFGHIST.ov = []; CFGHIST.err = e.message; }
  return CFGHIST.ov;
}

const histWhen = iso => { if (!iso) return ''; const t = new Date(iso); return isNaN(t) ? iso : t.toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const histAgo = iso => { if (!iso) return ''; const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 3600 ? Math.max(1, Math.round(s / 60)) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) === 1 ? '1 day ago' : Math.round(s / 86400) + ' days ago'; };
const histDelta = (a, r) => `<span class="hd-add">+${a}</span> <span class="hd-del">−${r}</span>`;

/* ---------- the page ---------- */
function renderHistory(pg) {
  if (!APP) { pg.innerHTML = '<h2>Config history</h2><p class="lead">Config history is kept by the desktop app.</p>'; return; }
  const draw = () => {
    if (ui.tab !== 'history' || !pg.isConnected) return;
    const ov = CFGHIST.ov || [];
    const byDev = new Map(ov.map(o => [o.dev, o]));
    const sws = siteSw().filter(s => !s.stub && (!s.kind || s.kind === 'switch'));
    const rows = sws.map(s => ({ s, h: byDev.get(revKey(s)) })).sort((a, b) => (Date.parse(b.h?.lastChange || 0) || 0) - (Date.parse(a.h?.lastChange || 0) || 0) || String(a.s.hostname).localeCompare(b.s.hostname));
    const week = Date.now() - 7 * 86400e3;
    const tracked = rows.filter(r => r.h), changed7 = rows.filter(r => r.h?.lastChange && Date.parse(r.h.lastChange) > week);
    const revs = rows.reduce((n, r) => n + (r.h?.count || 0), 0);
    const lastSeen = rows.map(r => r.h?.lastSeen).filter(Boolean).sort().pop();
    const recent = rows.flatMap(r => (r.h?.changes || []).map(c => ({ ...c, s: r.s }))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 40);
    const seed = sws.filter(s => s.data?.cfgId && !byDev.has(revKey(s)));
    const f = (ui.hfilter || '').toLowerCase();
    const shown = rows.filter(r => !f || [r.s.hostname, r.s.ip, r.s.model].join(' ').toLowerCase().includes(f));
    pg.innerHTML = `<div class="row" style="align-items:flex-start;gap:12px"><div style="flex:1;min-width:0"><h2>Config history</h2>
      <p class="lead" style="margin-top:0">Every collect saves each switch's running-config as a revision when it has changed since the last collect. Pick a switch or a change to see exactly which lines were added and removed. All revisions are encrypted on this PC (AES-256 vault).</p></div>
      <div class="row" style="gap:6px;flex:none">${seed.length ? `<button class="btn sm" id="hSeed" title="Save the configuration that is on this PC now as the first revision of ${seed.length} switch(es)">Start history for ${seed.length} switch(es)</button>` : ''}<button class="btn sm" id="hRuns" title="Read earlier collects of this site from the data folder into the history">Add earlier collects…</button><button class="btn sm" id="hPurge" title="Delete old revisions to free space">Free space…</button><button class="btn sm ghost" id="hReload">Refresh</button></div></div>
      ${CFGHIST.usage?.over ? `<div class="ins warn" style="margin:8px 0"><b>The config history uses ${fmtBytes(CFGHIST.usage.bytes)}</b> – more than 1 GB. Nothing is deleted by itself; <a href="#" id="hPurge2">free space by purging old revisions</a>.</div>` : ''}
      ${CFGHIST.err ? `<div class="ins crit" style="margin:8px 0"><b>Could not read the history:</b> ${esc(CFGHIST.err)}</div>` : ''}
      <div class="kpis">
        <div class="kpi" style="--kc:var(--accent)"><div class="l">Switches with history</div><div class="v">${tracked.length}<span class="muted" style="font-size:13px"> / ${sws.length}</span></div><div class="s">${revs} revision(s) here${CFGHIST.usage ? ` · ${fmtBytes(CFGHIST.usage.bytes)} in all sites` : ''}</div></div>
        <div class="kpi" style="--kc:${changed7.length ? 'var(--amber)' : 'var(--green)'}"><div class="l">Changed in the last 7 days</div><div class="v">${changed7.length}</div><div class="s">${changed7.length ? esc(changed7.slice(0, 3).map(r => r.s.hostname).join(', ')) + (changed7.length > 3 ? ' …' : '') : 'no configuration changes'}</div></div>
        <div class="kpi" style="--kc:var(--blue)"><div class="l">Last collected</div><div class="v" style="font-size:16px">${lastSeen ? esc(histWhen(lastSeen)) : '–'}</div><div class="s">${lastSeen ? esc(histAgo(lastSeen)) : 'collect the site to start'}</div></div>
      </div>
      <div class="hist-grid">
        <div class="card" style="padding:0;overflow:hidden"><div class="hist-h">Recent changes <span class="muted">${recent.length ? '' : '– none yet'}</span></div>
          ${recent.length ? `<div class="hist-tl">${recent.map(c => `<button class="hist-ev" data-hopen="${c.s.id}" data-hn="${c.n}" title="Show what changed">
            <span class="hist-dot"></span><span class="hist-ev-t">${esc(histWhen(c.at))}</span><b>${esc(c.s.hostname)}</b><span class="hist-ev-d">${histDelta(c.added, c.removed)}</span></button>`).join('')}</div>`
            : `<p class="muted" style="padding:0 14px 12px;margin:0">Changes appear here after the next collect that finds a different configuration.</p>`}</div>
        <div class="card" style="padding:0;overflow:hidden"><div class="hist-h">Switches <input type="search" id="hQ" placeholder="Filter…" value="${esc(ui.hfilter || '')}" style="margin-left:auto;width:180px;padding:3px 8px;font-size:12px"></div>
          <div class="tbl-wrap" style="max-height:none"><table class="t"><thead><tr><th>Switch</th><th>IP</th><th>Revisions</th><th>Last change</th><th>Last collected</th><th></th></tr></thead><tbody>
          ${shown.map(({ s, h }) => `<tr><td>${swLink(s)}</td><td class="mono">${esc(s.ip || '')}</td>
            <td>${h ? h.count : '<span class="muted">–</span>'}</td>
            <td>${h?.lastChange ? `${esc(histWhen(h.lastChange))} <span class="muted">${esc(histAgo(h.lastChange))}</span>` : h ? '<span class="muted">unchanged since first collect</span>' : `<span class="muted">${s.data?.cfgId ? 'not started' : 'no configuration collected'}</span>`}</td>
            <td>${h?.lastSeen ? esc(histWhen(h.lastSeen)) : ''}</td>
            <td style="text-align:right">${h ? `<button class="btn sm" data-hopen="${s.id}">History</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No switches in this site.</td></tr>'}
          </tbody></table></div></div>
      </div>`;
    $$('[data-hopen]', pg).forEach(b => b.onclick = () => cfgHistDialog(swById(b.dataset.hopen), b.dataset.hn ? +b.dataset.hn : null));
    $('#hReload', pg).onclick = () => { CFGHIST.ov = null; load(true); };
    $('#hPurge', pg).onclick = () => histPurgeDialog();
    $('#hPurge2', pg)?.addEventListener('click', e => { e.preventDefault(); histPurgeDialog(); });
    $('#hQ', pg).oninput = e => { ui.hfilter = e.target.value; const p = e.target.selectionStart; draw(); const q = $('#hQ', pg); q.focus(); q.setSelectionRange(p, p); };
    $('#hSeed', pg)?.addEventListener('click', () => histSeed(seed).then(() => load(true)));
    $('#hRuns', pg).onclick = () => histFromRuns().then(() => load(true));
  };
  const load = force => Promise.all([histOverview(force), histUsage(false)]).then(draw);
  if (CFGHIST.ov) draw(); else { pg.innerHTML = '<h2>Config history</h2><p class="muted">Loading…</p>'; }
  load(!CFGHIST.ov);
}

/** first revision from the configuration that is on this PC now (switches collected before the history existed) */
async function histSeed(list) {
  let n = 0;
  for (const s of list) {
    const text = await cfgStore.get(s.data.cfgId); if (text == null) continue;
    const start = await cfgStore.get(s.data.cfgId + '-s');
    try { await api('/api/cfgrev', { action: 'add', dev: revKey(s), text, start, at: s.data.collected || s.data.cfgAt, host: s.hostname, ip: s.ip || '', site: site().name }); n++; } catch (e) { toast(esc(e.message), { err: true }); break; }
  }
  toast(`History started for ${n} switch(es).`);
}

/** earlier collects of this site (in the data folder) into the history, oldest first */
async function histFromRuns() {
  let runs; try { runs = await api('/api/runs'); } catch (e) { toast(esc(e.message), { err: true }); return; }
  const folder = safeName(site().name).toLowerCase(), alt = site().name.replace(/[^\w\-. ]/g, '_').trim().toLowerCase();
  runs = runs.filter(r => [folder, alt].includes(String(r.site).toLowerCase())).reverse();
  if (!runs.length) { toast('No earlier collects of this site in the data folder.'); return; }
  if (!await confirmBox('Add earlier collects', `Read ${runs.length} earlier collect(s) of <b>${esc(site().name)}</b> into the config history? Only configurations that differ are stored as revisions. The drawing and the device data are not changed.`, 'Add')) return;
  toast(`Reading ${runs.length} earlier collect(s)…`);
  let added = 0, seen = 0;
  for (const r of runs) {
    let files; try { files = await api('/api/run/load', { path: r.path }); } catch (e) { continue; }
    for (const f of files) {
      if (!/\.txt$/i.test(f.file) || f.file.startsWith('_')) continue;
      let d; try { d = Parser.parse(f.text, f.file); } catch (e) { continue; }
      if (!d.cfgText) continue;
      const sw = findDeviceForImport(site().id, d); if (!sw) continue;
      try { const x = await api('/api/cfgrev', { action: 'add', dev: revKey(sw), text: d.cfgText, start: d.startText ?? null, at: d.collected || r.time, host: d.hostname, ip: sw.ip || '', site: site().name }); if (x.changed) added++; else seen++; } catch (e) { }
    }
  }
  toast(`Earlier collects read: ${added} new revision(s), ${seen} unchanged.`);
}

/* ---------- one switch: revisions and what changed ---------- */
async function cfgHistDialog(sw, focusN, fromN) {
  if (!sw) return;
  let L; try { L = await api('/api/cfgrev', { action: 'list', dev: revKey(sw) }); } catch (e) { toast(esc(e.message), { err: true }); return; }
  const revs = (L.revs || []).slice().reverse();   // newest first
  if (!revs.length) { toast(`No configuration history for ${esc(sw.hostname)} yet – collect it.`); return; }
  const cache = new Map();
  const getRev = async n => { if (!cache.has(n)) cache.set(n, await api('/api/cfgrev', { action: 'get', dev: revKey(sw), n })); return cache.get(n); };
  const st = { sel: focusN && revs.some(r => r.n === focusN) ? focusN : (revs.find(r => !r.first) || revs[0]).n, base: fromN != null && fromN !== focusN && revs.some(r => r.n === fromN) ? String(fromN) : 'prev', which: 'run', secrets: false, full: false };
  const m = modal({ title: `${sw.hostname} – configuration history`, width: 1280, body: `<div class="hist-dlg">
      <div class="hist-revs" id="hrList"></div>
      <div class="hist-main"><div class="hist-bar" id="hrBar"></div><div id="hrSum" class="hist-sum"></div><div id="hrDiff" class="hist-diff"></div></div></div>`,
    buttons: [{ label: 'Download revision', onClick: () => { dl('rev'); return false; } }, { label: 'Download diff', onClick: () => { dl('diff'); return false; } }, { label: 'Close', cls: 'primary' }] });
  const $m = s => m.el.querySelector(s);
  const idx = n => revs.findIndex(r => r.n === n);
  const baseN = () => st.base === 'prev' ? revs[idx(st.sel) + 1]?.n ?? null : +st.base;
  const listHtml = () => revs.map((r, i) => `<button class="hist-rev ${r.n === st.sel ? 'on' : ''}" data-n="${r.n}">
      <div class="row" style="gap:6px"><b>${esc(histWhen(r.at))}</b>${i === 0 ? '<span class="badge ok">current</span>' : ''}</div>
      <div class="muted" style="font-size:11.5px">${r.first ? 'first revision' : histDelta(r.added, r.removed) + ' line(s)'}${r.seen > 1 ? ` · seen ${r.seen}× until ${esc(histWhen(r.lastSeen))}` : ''}</div>
      ${r.host && r.host !== sw.hostname ? `<div class="muted" style="font-size:11px">as ${esc(r.host)}</div>` : ''}</button>`).join('');
  let ops = [], cur = null, base = null;
  async function draw() {
    $m('#hrList').innerHTML = listHtml();
    m.el.querySelectorAll('.hist-rev').forEach(b => b.onclick = () => { st.sel = +b.dataset.n; st.base = 'prev'; draw(); });
    const bn = baseN(), selR = revs[idx(st.sel)];
    const hasStart = selR?.hasStart;
    if (st.which === 'start' && !hasStart) st.which = 'run';
    $m('#hrBar').innerHTML = `<label class="muted">Compare</label><b>${esc(histWhen(selR.at))}</b><label class="muted">with</label>
      <select id="hrBase"><option value="prev" ${st.base === 'prev' ? 'selected' : ''}>the revision before${revs[idx(st.sel) + 1] ? ' (' + esc(histWhen(revs[idx(st.sel) + 1].at)) + ')' : ' (none)'}</option>${revs.filter(r => r.n !== st.sel).map(r => `<option value="${r.n}" ${String(st.base) === String(r.n) ? 'selected' : ''}>${esc(histWhen(r.at))}</option>`).join('')}</select>
      <select id="hrWhich" title="Which configuration"><option value="run">running-config</option>${hasStart ? `<option value="start" ${st.which === 'start' ? 'selected' : ''}>startup-config</option>` : ''}</select>
      <span style="flex:1"></span><label class="chk"><input type="checkbox" id="hrFull" ${st.full ? 'checked' : ''}> Whole config</label><label class="chk"><input type="checkbox" id="hrSec" ${st.secrets ? 'checked' : ''}> Show secrets</label>`;
    $m('#hrBase').onchange = e => { st.base = e.target.value; draw(); };
    $m('#hrWhich').onchange = e => { st.which = e.target.value; draw(); };
    $m('#hrFull').onchange = e => { st.full = e.target.checked; paint(); };
    $m('#hrSec').onchange = e => { st.secrets = e.target.checked; paint(); };
    $m('#hrDiff').innerHTML = '<p class="muted" style="padding:12px">Loading…</p>';
    try {
      cur = await getRev(st.sel); base = bn != null ? await getRev(bn) : null;
    } catch (e) { $m('#hrDiff').innerHTML = `<p style="color:var(--red);padding:12px">${esc(e.message)}</p>`; return; }
    const k = st.which === 'start' ? 'start' : 'text';
    ops = CfgDiff.diff(base ? base[k] ?? '' : '', cur[k] ?? '');
    paint();
  }
  function paint() {
    const mask = l => st.secrets ? l : maskLine(l), cut = t => t.length > 48 ? t.slice(0, 48) + '…' : t;   // a block name can be a line with a password in it
    const c = CfgDiff.counts(ops);
    const sum = CfgDiff.summary(ops);
    $m('#hrSum').innerHTML = !base ? `<span class="muted">First revision – nothing to compare with. The whole configuration is shown.</span>`
      : !c.add && !c.del ? `<span class="flag ok">no changes</span> <span class="muted">The configurations are the same (apart from timestamps).</span>`
      : `${histDelta(c.add, c.del)} <span class="muted">in ${sum.length} block(s):</span> ${sum.slice(0, 40).map((x, i) => `<a href="#" class="hist-chip" data-sec="${i}" title="+${x.add} −${x.del}">${esc(cut(mask(x.sec)))} <span class="hd-add">+${x.add}</span><span class="hd-del">−${x.del}</span></a>`).join('')}${sum.length > 40 ? ` <span class="muted">+${sum.length - 40} more</span>` : ''}`;
    const row = o => `<tr class="hl-${o.t === '+' ? 'add' : o.t === '-' ? 'del' : 'ctx'}"${o.t !== ' ' ? ` data-sec="${esc(mask(o.sec || '(top)'))}"` : ''}><td class="ln">${o.a >= 0 ? o.a + 1 : ''}</td><td class="ln">${o.b >= 0 ? o.b + 1 : ''}</td><td class="sg">${o.t === ' ' ? '' : o.t === '-' ? '−' : '+'}</td><td class="tx">${esc(mask(o.l))}</td></tr>`;
    let html;
    if (!base || st.full) html = `<table class="hist-tbl">${ops.map(row).join('')}</table>`;
    else {
      const hs = CfgDiff.hunks(ops, 3);
      html = hs.length ? hs.map((h, i) => `<div class="hist-hunk" data-h="${i}"><div class="hist-hh"><span class="mono">@@ ${h.a} / ${h.b}</span> <b>${esc(h.secs.slice(0, 3).map(mask).join(' · ') + (h.secs.length > 3 ? ` · +${h.secs.length - 3} more` : ''))}</b> <span style="margin-left:auto">${histDelta(h.add, h.del)}</span></div><table class="hist-tbl">${h.ops.map(row).join('')}</table></div>`).join('')
        : '<p class="muted" style="padding:12px">No lines differ.</p>';
    }
    $m('#hrDiff').innerHTML = html;
    m.el.querySelectorAll('.hist-chip').forEach(a => a.onclick = e => {
      e.preventDefault(); const sec = mask(sum[+a.dataset.sec].sec);
      const tr = [...m.el.querySelectorAll('#hrDiff tr[data-sec]')].find(t => t.dataset.sec === sec);
      (tr?.closest('.hist-hunk') || tr)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }
  function dl(what) {
    if (!cur) return;
    const k = st.which === 'start' ? 'start' : 'text', day = String(cur.at || '').slice(0, 16).replace(/[:T]/g, '-');
    const name = `${(sw.hostname || 'switch').replace(/[^\w.\-]+/g, '_')}_${st.which === 'start' ? 'startup' : 'running'}-config_${day}`;
    if (what === 'rev') { download(name + '.txt', cur[k] || ''); toast('Downloaded as a normal (unencrypted) text file – it contains the switch configuration with its secrets.'); return; }
    download(name + '.diff', CfgDiff.unified(ops.map(o => ({ ...o, l: st.secrets ? o.l : maskLine(o.l) })), base ? `${sw.hostname} ${base.at}` : '/dev/null', `${sw.hostname} ${cur.at}`));
  }
  draw();
}

/* ---------- encrypted logs, change audit logs and scan results, opened inside the app ---------- */
/** collected output, scans and program logs older than X days: what goes is shown first; the daily clean-up is off until ticked */
async function cleanOldDialog() {
  let st; try { st = await api('/api/cleanup/old', {}); } catch (e) { return toast(esc(e.message), { err: true }); }
  const m = modal({ title: 'Clean up old files', width: 560, body: `
    <p style="margin-top:0">Deletes <b>raw collected output</b>, <b>scan results</b> and <b>program logs</b> that are older than you choose.</p>
    <div class="form"><label>Older than</label><div class="row" style="gap:6px"><input type="number" id="coDays" min="7" max="36500" value="${+st.days}" style="width:90px"> <span>days</span></div></div>
    <p id="coInfo" class="muted" role="status">Counting…</p>
    <label class="chk setrow"><input type="checkbox" id="coAuto" ${st.auto ? 'checked' : ''}><span>Do this every day by itself<div class="muted" style="font-size:11.5px">Runs while NETCOLLECT is open or in the tray</div></span></label>
    <p class="muted" style="font-size:12px;margin-bottom:0">Always kept: the project and its backups, saved configurations and their history, change audit logs, saved logins, and the newest collection of every site.</p>`,
    buttons: [{ label: 'Close' }, { label: 'Delete now', cls: 'danger', onClick: () => { run(); return false; } }] });
  const $m = s => m.el.querySelector(s), btn = [...m.el.querySelectorAll('.mf .btn')].pop(); let last = null, t = null; btn.disabled = true;
  const days = () => Math.max(7, Math.min(36500, Math.round(+$m('#coDays').value || 90)));
  const what = r => `${r.runs} collection(s), ${r.scans} scan(s) and ${r.logs} log file(s)`;
  const preview = async () => {
    const d = days(); btn.disabled = true; let r; try { r = await api('/api/cleanup/old', { days: d }); } catch (e) { $m('#coInfo').textContent = e.message; return; }
    if (d !== days()) return; last = r; const n = r.runs + r.scans + r.logs;
    $m('#coInfo').innerHTML = n ? `Frees <b>${fmtBytes(r.bytes)}</b>: ${what(r)}.` : `Nothing is older than ${d} days.`; btn.disabled = !n;
  };
  const keep = async () => { try { await api('/api/cleanup/old', { save: true, days: days(), auto: $m('#coAuto').checked }); } catch (e) { toast(esc(e.message), { err: true }); return false; } return true; };
  const run = async () => {
    const d = days(); if (!last || last.days !== d || !await confirmBox('Clean up old files', `Delete ${what(last)} older than ${d} days and free ${fmtBytes(last.bytes)}? This cannot be undone.`, 'Delete', true)) return;
    try { const r = await api('/api/cleanup/old', { days: d, apply: true }); toast(`Deleted ${what(r)}, freed ${fmtBytes(r.bytes)}.${r.failed ? ` ${r.failed} could not be deleted, see the logs.` : ''}`); } catch (e) { return toast(esc(e.message), { err: true }); }
    m.close(); if (ui.tab === 'collect') renderMain();
  };
  $m('#coDays').oninput = () => { btn.disabled = true; clearTimeout(t); t = setTimeout(() => { preview(); if ($m('#coAuto').checked) keep(); }, 400); };
  $m('#coAuto').onchange = async e => {
    const on = e.target.checked;
    if (on && !await confirmBox('Clean up every day', `Every day, files older than ${days()} days are deleted without asking.${last && last.runs + last.scans + last.logs ? ` The first time that is ${what(last)}.` : ''}`, 'Switch on')) { $m('#coAuto').checked = false; return; }
    if (await keep()) toast(on ? `Old files are cleaned up every day (older than ${days()} days).` : 'The daily clean-up is off.'); else $m('#coAuto').checked = !on;
  };
  preview();
}
async function dataFilesDialog(what = 'logs') {
  const titles = { logs: 'Program logs', changes: 'Change audit logs', scans: 'Scan results' };
  const m = modal({ title: 'Data files', width: 1180, body: `<p class="muted" style="margin-top:0">These files are encrypted on this PC, so they can only be read here. <b>Export</b> saves a normal (unencrypted) copy where you choose.</p>
    <div class="row" style="gap:6px;margin-bottom:8px">${Object.entries(titles).map(([k, l]) => `<button class="btn sm ${k === what ? 'on' : ''}" data-fw="${k}">${l}</button>`).join('')}</div>
    <div class="hist-dlg" style="height:62vh"><div class="hist-revs" id="dfList"><p class="muted">Loading…</p></div><div class="hist-main"><div class="hist-bar"><b id="dfName" class="mono"></b><span style="flex:1"></span><input type="search" id="dfQ" placeholder="Search…" style="width:200px"></div><pre id="dfText" class="mono hist-pre"></pre></div></div>`,
    buttons: [{ label: 'Export…', onClick: () => { if (cur.text != null) download(cur.name.split('\\').pop(), cur.text); return false; } }, { label: 'Close', cls: 'primary' }] });
  const $m = s => m.el.querySelector(s);
  const cur = { name: '', text: null };
  const show = () => { const q = $m('#dfQ').value.trim().toLowerCase(); const t = cur.text || ''; $m('#dfText').innerHTML = !q ? esc(t) : t.split('\n').filter(l => l.toLowerCase().includes(q)).map(esc).join('\n') || '<span class="muted">no matching lines</span>'; };
  $m('#dfQ').oninput = show;
  const open = async (w, f) => {
    cur.name = f; $m('#dfName').textContent = f; $m('#dfText').textContent = 'Loading…';
    try { const r = await api('/api/files/read', { what: w, path: f }); cur.text = r.text; show(); if (w === 'logs' || w === 'changes') { const p = $m('#dfText'); p.scrollTop = p.scrollHeight; } }
    catch (e) { cur.text = null; $m('#dfText').textContent = e.message; }
  };
  const load = async w => {
    what = w; m.el.querySelectorAll('[data-fw]').forEach(b => b.classList.toggle('on', b.dataset.fw === w));
    let list = []; try { list = await api('/api/files', { what: w }); } catch (e) { $m('#dfList').innerHTML = `<p style="color:var(--red)">${esc(e.message)}</p>`; return; }
    $m('#dfList').innerHTML = list.length ? list.map((f, i) => `<button class="hist-rev ${i === 0 ? 'on' : ''}" data-f="${esc(f.path)}"><b class="mono" style="font-size:11.5px;word-break:break-all">${esc(f.path)}</b><div class="muted" style="font-size:11px">${esc(histWhen(f.time))} · ${Math.max(1, Math.round(f.size / 1024))} KB</div></button>`).join('') : '<p class="muted">No files.</p>';
    m.el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { m.el.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === b)); open(w, b.dataset.f); });
    if (list.length) open(w, list[0].path); else { cur.text = null; $m('#dfText').textContent = ''; $m('#dfName').textContent = ''; }
  };
  m.el.querySelectorAll('[data-fw]').forEach(b => b.onclick = () => load(b.dataset.fw));
  load(what);
}
