/* ============================== TABLE VIEWS ============================== */
function sortRows(key, rows, cols) {
  const st = ui.sort[key]; if (!st) return rows;
  const c = cols.find(c => c.k === st.k); if (!c) return rows;
  const v = r => { const x = c.sv ? c.sv(r) : c.v(r); return x == null ? '' : x; };
  return [...rows].sort((a, b) => { const x = v(a), y = v(b); const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }); return st.dir * r; });
}
function tableHtml(key, cols, rows) {
  const st = ui.sort[key] || {};
  return `<div class="tbl-wrap"><table class="t" data-tkey="${key}"><thead><tr>${cols.map(c => `<th data-sk="${c.k}">${c.h}${st.k === c.k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
    <tbody>${sortRows(key, rows, cols).map(r => `<tr>${cols.map(c => `<td>${c.html ? c.html(r) : esc(c.v(r) ?? '')}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="muted" style="padding:20px">Nothing here yet.</td></tr>`}</tbody></table></div>`;
}
function bindSort(root, rerender) {
  $$('th[data-sk]', root).forEach(th => th.onclick = () => {
    const key = th.closest('table').dataset.tkey; const k = th.dataset.sk; const cur = ui.sort[key];
    ui.sort[key] = { k, dir: cur && cur.k === k ? -cur.dir : 1 }; rerender();
  });
}
const swLink = s => `<a href="#" data-goto="${s.id}">${esc(s.hostname)}</a>`;
function bindGoto(root) { $$('[data-goto]', root).forEach(a => a.onclick = e => { e.preventDefault(); if (a.dataset.goto) go('topology', a.dataset.goto); }); }

/* ---------- Switches ---------- */
/** the suggestion that fixes a device's clock ('clock') or unsaved running-config ('cfg'), when it can go to the install
    wizard from here; null otherwise. ctx: () => the site's suggestion context (made once per page) */
function devFixItem(s, what, ctx) {
  if (!s?.data || s.stub || typeof sugBestPractice !== 'function' || typeof sugCanQueue !== 'function') return null;
  const dr = what === 'clock' ? driftInfo(s) : null;
  if (what === 'clock' ? !(dr && (dr.bad || dr.warn)) : cfgState(s) !== 'diff') return null;
  const key = what === 'cfg' ? 'unsaved' : dr.bad && dr.hours ? 'tz' : 'clock';
  const it = sugBestPractice(s, ctx()).find(x => x.id === `${s.id}:${key}`);
  return it && sugCanQueue(s, it) ? it : null;
}
/** the small "fix" button beside the clock deviation / "not saved" flag (or a tick once it is in the install wizard) */
function devFixBtn(s, what, ctx) {
  const it = devFixItem(s, what, ctx); if (!it) return '';
  if (sugQueued(s, it)) return ` <a href="#" class="badge ok" data-devfixgo title="Waiting in the install wizard – open it to push">✓ in wizard</a>`;
  return ` <button class="btn sm fixmini" data-devfix="${s.id}|${what}" title="${esc(what === 'cfg' ? 'Save the running-config – adds it to the install wizard' : it.title + ' – adds the fix to the install wizard')}">fix</button>`;
}
/** the fields of a device: the table columns and opened cards on the Devices page, and the device window on the topology.
    win: the device window, where the running-config is only in the right-click menu */
function devCols(ctx, win) {
  const id = curInst(), R = rootInfo();
  return [
    { k: 'h', h: 'Hostname', v: s => s.hostname, html: s => { const p = pendGet(s, 'hostname', '', 'value'); return `<input type="text" data-id="${s.id}" data-f="hostname" value="${esc(p ? p.to : s.hostname)}"${lockAttr(s, 'hostname')}${p ? ` class="pendv" title="pending on the switch: ${esc(s.hostname)} → ${esc(p.to)}"` : ''}>`; } },
    { k: 'ip', h: 'Mgmt IP', v: s => s.ip, sv: s => (s.ip || '').split('.').map(x => x.padStart(3, '0')).join('.'), html: s => { const p = pendGet(s, 'ip', '', 'value'); return `<input type="text" data-id="${s.id}" data-f="ip" value="${esc(p ? p.to : s.ip || '')}" placeholder="–" style="font-family:var(--mono)"${lockAttr(s, 'ip')}${p ? ` class="pendv" title="pending on the switch: ${esc(s.ip)} → ${esc(p.to)}"` : ''}>`; } },
    { k: 'v', h: 'Vendor', v: s => s.vendor, html: s => s.data && !s.stub ? `<span title="Read from the switch – collect again to update">${esc(VENDORS[s.vendor] || s.vendor || '–')}</span>` : `<select data-id="${s.id}" data-f="vendor">${Object.entries(VENDORS).map(([k, v]) => `<option value="${k}" ${s.vendor === k ? 'selected' : ''}>${v}</option>`).join('')}<option value="" ${!s.vendor ? 'selected' : ''}>–</option></select>` },
    { k: 'm', h: 'Model', v: s => s.model, html: s => s.data && !s.stub && s.model ? `<span class="mono" title="Read from the switch – collect again to update">${esc(s.model)}</span>` : `<input type="text" data-id="${s.id}" data-f="model" value="${esc(s.model || '')}">` },
    { k: 'mn', h: 'Model name', v: s => modelName(s) },
    { k: 'ty', h: 'Type', v: s => s.kind || 'switch', html: s => `<select data-id="${s.id}" data-f="kind">${[['switch', 'Switch'], ['router', 'Router/GW'], ['firewall', 'Firewall'], ['ap', 'Access point']].map(([k, l]) => `<option value="${k}" ${(s.kind || 'switch') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` },
    ...(APP ? [{ k: 'lg', h: 'Login', v: s => credFor(s.ip)?.user || '', html: s => s.ip ? `<a href="#" data-login="${s.id}">${loginLabel(s)}</a>` : '' }] : []),
    { k: 'sn', h: 'Serial', v: s => devSerial(s), html: s => `<span class="mono">${esc(devSerial(s))}</span>` },
    { k: 'mv', h: 'MAC vendor', v: s => macVendor(devMac(s))?.name || '', html: s => devMac(s) ? `<span class="mono" style="font-size:11.5px;white-space:nowrap">${esc(devMac(s))}</span><div class="nowrap" style="font-size:11.5px">${macVendorHtml(devMac(s), false)}</div>` : '' },
    { k: 'st', h: 'Status', v: s => s.stub ? 'LLDP discovered' : s.data ? 'collected' : 'manual', html: s => (s.stub ? '<span class="badge">LLDP discovered</span>' : s.data ? `<span class="badge ok">collected</span>` : '<span class="badge info">manual</span>') + (fortiBadge(s) ? ' ' + fortiBadge(s) : '') },
    { k: 'p', h: 'STP', v: s => s.data?.stp?.protocol || '' },
    { k: 'bp', h: 'Bridge prio', v: s => inst(s, id)?.bridgePrio, html: s => R.sw?.id === s.id ? `<b style="color:var(--amber)">${inst(s, id)?.bridgePrio ?? '?'} ROOT</b>` : esc(inst(s, id)?.bridgePrio ?? '') },
    { k: 'tc', h: 'TC count', v: s => inst(s, id)?.tcCount, html: s => { const n = inst(s, id)?.tcCount; return n == null ? '' : `<span style="color:${n >= 10000 ? 'var(--red)' : n >= 1000 ? 'var(--amber)' : 'inherit'}">${fmtN(n)}</span>`; } },
    ...(APP ? [{ k: 'pg', h: 'Ping', v: s => s.ip && PING[s.ip] ? PING[s.ip].ms : null, html: s => { const p = s.ip && PING[s.ip]; return !p ? '' : p.ms >= 0 ? `<span class="flag ok">${p.ms} ms</span>` : '<span class="flag crit">no reply</span>'; } }] : []),
    { k: 'ck', h: 'Clock deviation', v: s => s.data?.time?.driftSec ?? null, html: s => { const d = driftInfo(s); return !d ? '' : `<span class="nowrap"><span class="flag ${d.bad ? 'crit' : d.warn ? 'warn' : 'ok'}">${d.bad ? '⚑ ' : ''}${d.sec > 0 ? '+' : d.sec < 0 ? '−' : '±'}${fmtSec(d.sec).trim()}</span>${devFixBtn(s, 'clock', ctx)}</span>`; } },
    { k: 'ntp', h: 'NTP', v: s => s.data?.time?.ntp?.synced, html: s => { const n = s.data?.time?.ntp; if (!n) return ''; return !n.servers?.length ? '<span class="flag warn">none</span>' : n.synced === true ? '<span class="flag ok">synced</span>' : n.synced === false ? '<span class="flag warn">not synced</span>' : '<span class="dim">configured</span>'; } },
    { k: 'cf', h: 'Config', v: s => ({ diff: 0, unknown: 1, same: 2, '': 3 })[cfgState(s)], html: s => { const st = cfgState(s); if (!st) return '';
      return `${st === 'diff' ? '<a href="#" data-cfgdiff="' + s.id + '"><span class="flag crit" title="running-config ≠ startup-config: write memory">⚑ not saved</span></a>' + devFixBtn(s, 'cfg', ctx) : st === 'same' ? '<span class="flag ok">saved</span>' : '<span class="flag">not checked</span>'}${s.data?.cfgId && !win ? ` <a href="#" data-cfgv="${s.id}" title="View running-config">view</a> · <a href="#" data-cfgd="${s.id}" title="Download running-config">⤓</a>` : ''}`; } },
    { k: 'c', h: 'Collected', v: s => s.data?.collected || s.importedAt || '', html: s => esc((s.data?.collected || s.importedAt || '').slice(0, 16).replace('T', ' ')) },
  ];
}
const NOTES_COL = { k: 'no', h: 'Notes', v: s => s.notes || '', html: s => `<input type="text" data-id="${s.id}" data-f="notes" value="${esc(s.notes || '')}" placeholder="–">` };
const devField = (h, html, wide) => `<div class="df${wide ? ' w2' : ''}"><label>${h}</label><div>${html}</div></div>`;
/** the fields and links made by devCols. o.redraw: draw the page or window again, o.renamed: a new name or IP was stored,
    o.stored: another field was stored */
function devFieldBind(root, o) {
  $$('[data-f]', root).forEach(inp => inp.onchange = () => {
    const s = swById(inp.dataset.id), f = inp.dataset.f; if (!s) return;
    if (fieldLocked(s, f)) { toast(esc(devLocked(s)), { err: true }); return o.redraw(); }
    if (f === 'hostname' || (f === 'ip' && chgIpOk(s))) { editHostOrIp(s, f, inp.value, o.renamed); return; }
    if (f === 'ip') { if (!setIpByHand(s, inp.value)) { inp.value = s.ip || ''; return; } } else s[f] = inp.value.trim();
    o.stored(s, f);
  });
  $$('[data-devfix]', root).forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); const [sid, what] = b.dataset.devfix.split('|'), s = swById(sid), it = devFixItem(s, what, o.ctx); if (it) sugAddDialog(s, [it], it.title); });
  $$('[data-devfixgo]', root).forEach(a => a.onclick = e => { e.preventDefault(); e.stopPropagation(); wizSt().do.pending = true; go('push'); });
  $$('a[data-cfgdiff]', root).forEach(a => a.onclick = e => { e.preventDefault(); showCfgDiff(swById(a.dataset.cfgdiff)); });
  $$('[data-login]', root).forEach(a => a.onclick = e => { e.preventDefault(); loginDialog(swById(a.dataset.login), o.redraw); });
}
const devSubline = s => [s.ip, modelName(s) || s.model, VENDORS[s.vendor] || ''].filter(Boolean).map(esc).join(' · ') || 'no management IP yet';
/** what needs to be seen first about a device: root, collected, not saved, clock, ping, pending changes */
function devBadges(s, ctx) {
  const np = s.data && !s.stub ? pendFor(s).length : 0, ping = APP && s.ip && PING[s.ip], d = driftInfo(s);
  return `${rootInfo().sw?.id === s.id ? '<span class="badge warn">STP root</span>' : ''}${s.stub ? '<span class="badge">LLDP discovered</span>' : s.data ? '<span class="badge ok">collected</span>' : '<span class="badge info">manual</span>'}${fortiBadge(s) || ''}
        ${cfgState(s) === 'diff' ? '<span class="flag crit" title="running-config ≠ startup-config: write memory">⚑ not saved</span>' + devFixBtn(s, 'cfg', ctx) : ''}${d?.bad ? '<span class="flag crit">clock off</span>' + devFixBtn(s, 'clock', ctx) : ''}
        ${ping ? (ping.ms >= 0 ? `<span class="flag ok">${ping.ms} ms</span>` : '<span class="flag crit">no reply</span>') : ''}${np ? `<span class="badge warn" title="Interface changes waiting in the Install wizard">${np} pending</span>` : ''}`;
}
function renderSwitches(pg) {
  const id = curInst(); const R = rootInfo();
  let sctx = null; const ctx = () => (sctx ||= sugSiteCtx(site().id));
  const rows = siteSw().filter(s => !ui.filter || (s.hostname + ' ' + s.ip + ' ' + s.model).toLowerCase().includes(ui.filter.toLowerCase()));
  const cols = [
    { k: '_x', h: `<input type="checkbox" id="swAll" title="Select all shown" ${rows.length && rows.every(r => ui.multi.has(r.id)) ? 'checked' : ''}>`, v: () => '', html: s => `<input type="checkbox" data-pick="${s.id}" ${ui.multi.has(s.id) ? 'checked' : ''}>` },
    ...devCols(ctx),
    { k: 'a', h: '', v: () => '', html: s => `<span class="row-acts"><a href="#" class="ia" data-goto="${s.id}" title="Show on topology" aria-label="Show on topology">${icon('topology')}</a>${fwOk(s) ? `<a href="#" class="ia" data-fwup="${s.id}" title="Update switch firmware…" aria-label="Update switch firmware">⬆</a>` : ''}<a href="#" class="ia danger" data-del="${s.id}" title="Remove" aria-label="Remove">${icon('close')}</a></span>` },
  ];
  const view = ui.devView === 'table' ? 'table' : 'cards';
  const open = (ui.devOpen ||= new Set());
  const rr = () => renderSwitches(pg);
  const fieldCols = [...devCols(ctx), NOTES_COL];
  const sortable = cols.filter(c => !['_x', 'a'].includes(c.k));
  const st = ui.sort.sw || {};
  const cardHead = s => {
    return `<input type="checkbox" data-pick="${s.id}" ${ui.multi.has(s.id) ? 'checked' : ''} title="Select (shift-click for a range)">
      <svg width="24" height="20" viewBox="0 0 28 28">${nodeIcon(s.kind || 'switch', VCOLOR[s.vendor || ''])}</svg>
      <span class="dname"><a href="#" data-goto="${s.id}" title="Show on topology">${esc(s.hostname)}</a><small>${devSubline(s)}</small></span>
      <span class="cnt">${devBadges(s, ctx)}
        <span class="row-acts">${fwOk(s) ? `<a href="#" class="ia" data-fwup="${s.id}" title="Update switch firmware…" aria-label="Update switch firmware">⬆</a>` : ''}<a href="#" class="ia danger" data-del="${s.id}" title="Remove" aria-label="Remove">${icon('close')}</a></span></span>`;
  };
  const cardBody = s => `<div class="dacts"><button class="btn sm" data-goto="${s.id}">${icon('topology')}<span>Show on topology</span></button>${APP && s.ip ? `<button class="btn sm" data-col1="${s.id}">⟳ Collect now</button>` : ''}${fwOk(s) ? `<button class="btn sm" data-fwup="${s.id}">⬆ Update firmware…</button>` : ''}${APP && s.data && !s.stub ? `<button class="btn sm" data-hist1="${s.id}">${icon('history')}<span>Config history</span></button>` : ''}</div>
    <div class="dsec">Device</div>
    <div class="dgrid">${fieldCols.map(c => { const h = c.html ? c.html(s) : esc(c.v(s) ?? ''); return devField(c.h, h === '' || h == null ? '<span class="dim">–</span>' : h); }).join('')}</div>
    <div class="dsec">Interfaces</div>
    ${s.data && !s.stub ? devIfaceHtml(s) : `<p class="muted" style="margin:0">${s.stub ? 'Seen via LLDP only – give it a management IP and collect it to see its interfaces.' : 'Collect this device to see and change its interfaces.'}</p>`}`;
  const cardsHtml = () => sortRows('sw', rows, cols).map(s => `<details class="igrp dcard" data-dc="${s.id}" ${open.has(s.id) ? 'open' : ''}><summary>${cardHead(s)}</summary><div class="ibody">${open.has(s.id) ? cardBody(s) : ''}</div></details>`).join('') || '<p class="muted">No devices match.</p>';
  if (view === 'table') cols[cols.length - 1] = { ...cols[cols.length - 1], html: s => `<span class="row-acts"><a href="#" class="ia" data-dopen="${s.id}" title="Open the device card (fields and interfaces)" aria-label="Open">${icon('switches')}</a><a href="#" class="ia" data-goto="${s.id}" title="Show on topology" aria-label="Show on topology">${icon('topology')}</a>${fwOk(s) ? `<a href="#" class="ia" data-fwup="${s.id}" title="Update switch firmware…" aria-label="Update switch firmware">⬆</a>` : ''}<a href="#" class="ia danger" data-del="${s.id}" title="Remove" aria-label="Remove">${icon('close')}</a></span>` };
  pg.innerHTML = `<h2>Devices · ${esc(site().name)}</h2><p class="lead">Every switch, router, firewall and access point in this site. Open a device to edit its name, management IP and type, and to change its interfaces – interface changes wait in the Install wizard until you push them. Values read from a switch (vendor, model, serial, MAC) are locked; “LLDP discovered” devices are neighbours that are not collected yet.</p>
    <div class="dtool"><input type="search" id="swFilter" placeholder="Filter name, IP, model…" value="${esc(ui.filter)}" style="width:240px">
      <span class="seg" role="group" aria-label="View"><button id="dvCards" class="${view === 'cards' ? 'on' : ''}" title="One card per device – open it for fields and interfaces">▤ Cards</button><button id="dvTable" class="${view === 'table' ? 'on' : ''}" title="Compact table with every column">☷ Table</button></span>
      ${view === 'cards' ? `<label class="chk" title="Select all shown"><input type="checkbox" id="swAll" ${rows.length && rows.every(r => ui.multi.has(r.id)) ? 'checked' : ''}> All</label>
      <span class="sortby">Sort <select id="dvSort"><option value="">as added</option>${sortable.map(c => `<option value="${c.k}" ${st.k === c.k ? 'selected' : ''}>${esc(c.h)}</option>`).join('')}</select><button class="btn sm ghost" id="dvDir" title="Reverse the order" ${st.k ? '' : 'disabled'}>${st.dir < 0 ? '▼' : '▲'}</button></span>
      <button class="btn sm ghost" id="dvOpenAll">Open all</button><button class="btn sm ghost" id="dvCloseAll">Close all</button>` : ''}
      <span class="muted" style="margin-left:auto">${rows.length} device(s) · ${rows.filter(s => s.ip).length} with IP</span>
      <button class="btn primary" data-do="addSwitch">${icon('plus')}<span>Add device</span></button><button class="btn" id="bulkAdd">Paste list…</button>${APP ? '<button class="btn" id="swReset" title="Zero the interface and spanning-tree topology-change counters for a fresh view (Cisco, ArubaOS-Switch, AOS-CX – statistics only)">⟲ Reset statistics…</button><button class="btn" id="swFw" title="Upload a firmware image to Cisco, ArubaOS-Switch or AOS-CX switches – the ticked switches are already selected">⬆ Update switch…</button>' : ''}</div>
    <div id="bulkBar" class="bulkbar" style="${rows.some(r => ui.multi.has(r.id)) ? '' : 'display:none'}"><b id="bulkN"></b>
      <button class="btn sm" id="bkEdit">✎ Edit…</button>${APP ? '<button class="btn sm" id="bkCollect">⟳ Collect</button><button class="btn sm" id="bkLogin">🔑 Login…</button><button class="btn sm" id="bkReset" title="Reset statistics on the selected switches (review the commands first)">⟲ Reset statistics…</button><button class="btn sm" id="bkFw" title="Update the firmware of the selected switches">⬆ Update switch…</button>' : ''}
      <button class="btn sm" id="bkShow">◎ Show in topology</button><button class="btn sm danger" id="bkDel">✕ Remove</button><button class="btn ghost sm" id="bkClear">Clear selection</button></div>
    ${view === 'table' ? tableHtml('sw', cols, rows) : `<div id="dvCardsBox">${cardsHtml()}</div>`}`;
  bindSort(pg, () => renderSwitches(pg)); bindGoto(pg);
  const picked = () => rows.filter(r => ui.multi.has(r.id));
  const syncBar = () => { const n = picked().length; $('#bulkBar').style.display = n ? '' : 'none'; $('#bulkN').textContent = `${n} selected`; const all = $('#swAll'); if (!all) return; all.checked = n > 0 && n === rows.length; all.indeterminate = n > 0 && n < rows.length; };
  $('#swAll').onclick = e => { e.stopPropagation(); rows.forEach(r => e.target.checked ? ui.multi.add(r.id) : ui.multi.delete(r.id)); $$('[data-pick]', pg).forEach(c => c.checked = e.target.checked); syncBar(); };
  $$('[data-pick]', pg).forEach(c => c.onchange = () => { c.checked ? ui.multi.add(c.dataset.pick) : ui.multi.delete(c.dataset.pick); syncBar(); });
  $('#bkEdit').onclick = () => bulkEditDialog(picked());
  if ($('#bkCollect')) $('#bkCollect').onclick = () => startCollect(picked().filter(s => s.ip));
  if ($('#bkLogin')) $('#bkLogin').onclick = () => bulkLoginDialog(picked());
  if ($('#bkReset')) $('#bkReset').onclick = () => { const c = picked().filter(resetStatsOk); if (!c.length) { toast('Select one or more Cisco, ArubaOS-Switch or AOS-CX switches with a management IP.', { err: true }); return; } resetStatsReview(c); };
  if ($('#swReset')) $('#swReset').onclick = () => resetStatsDialog(null);
  if ($('#swFw')) $('#swFw').onclick = () => fwDialog(picked());
  if ($('#bkFw')) $('#bkFw').onclick = () => fwDialog(picked());
  $$('[data-fwup]', pg).forEach(a => a.onclick = e => { e.preventDefault(); fwDialog([swById(a.dataset.fwup)]); });
  $('#bkDel').onclick = () => deleteDevices(picked().map(s => s.id));
  $('#bkClear').onclick = () => { ui.multi.clear(); renderSwitches(pg); };
  $('#bkShow').onclick = () => { selectIds(picked().map(s => s.id), false); go('topology'); };
  syncBar();
  $('#dvCards').onclick = () => { ui.devView = 'cards'; rr(); };
  $('#dvTable').onclick = () => { ui.devView = 'table'; rr(); };
  if ($('#dvSort')) $('#dvSort').onchange = e => { if (e.target.value) ui.sort.sw = { k: e.target.value, dir: ui.sort.sw?.dir || 1 }; else delete ui.sort.sw; rr(); };
  if ($('#dvDir')) $('#dvDir').onclick = () => { if (ui.sort.sw) ui.sort.sw.dir = -ui.sort.sw.dir; rr(); };
  if ($('#dvOpenAll')) $('#dvOpenAll').onclick = () => { rows.forEach(r => open.add(r.id)); rr(); };
  if ($('#dvCloseAll')) $('#dvCloseAll').onclick = () => { open.clear(); rr(); };
  $$('details[data-dc]', pg).forEach(d => d.ontoggle = () => { const id = d.dataset.dc; if (d.open === open.has(id)) return; d.open ? open.add(id) : open.delete(id); rr(); });
  $$('[data-dopen]', pg).forEach(a => a.onclick = e => { e.preventDefault(); ui.devView = 'cards'; open.add(a.dataset.dopen); rr(); requestAnimationFrame(() => $(`details[data-dc="${a.dataset.dopen}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })); });
  $$('[data-col1]', pg).forEach(b => b.onclick = () => startCollect([swById(b.dataset.col1)]));
  $$('[data-hist1]', pg).forEach(b => b.onclick = () => cfgHistDialog(swById(b.dataset.hist1)));
  devIfaceBind(pg, rr);
  $('#swFilter').oninput = e => { ui.filter = e.target.value; renderSwitches(pg); const f = $('#swFilter'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); };
  devFieldBind(pg, { ctx, redraw: rr, renamed: () => { rr(); renderSites(); }, stored: () => { save(); renderSites(); } });
  $$('[data-cfgv]', pg).forEach(a => a.onclick = e => { e.preventDefault(); showConfig(swById(a.dataset.cfgv)); });
  $$('[data-cfgd]', pg).forEach(a => a.onclick = e => { e.preventDefault(); downloadConfig(swById(a.dataset.cfgd)); });
  $$('[data-del]', pg).forEach(a => a.onclick = e => { e.preventDefault(); deleteSwitch(a.dataset.del).then(() => {}); });
  $('#bulkAdd').onclick = () => modal({ title: 'Paste switches', width: 640, body: `<p class="muted" style="margin-top:0">One per line: <code>hostname, ip, vendor</code> (vendor: cisco, ciscosb, aruba, arubacx, fortinet, comware, juniper, extreme, voss). Columns may also be separated by tabs or semicolons – pasting from Excel works.</p><textarea id="bulkTa" rows="12" placeholder="SW-CORE-01, 10.10.0.1, arubacx&#10;SW-ACC-01, 10.10.0.11, aruba"></textarea>`,
    buttons: [{ label: 'Cancel' }, { label: 'Add', cls: 'primary', onClick: bg => {
      const lines = $('#bulkTa', bg).value.split(/\n/).map(l => l.split(/[,;\t]/).map(x => x.trim())).filter(x => x[0]);
      const csv = 'hostname,ip,vendor\n' + lines.map(([h, ip, v]) => [h, ip || (isIp(h) ? h : ''), (v || '').toLowerCase()].map(x => `"${x}"`).join(',')).join('\n');
      const r = importHostsCsv(csv); save(); render(); toast(`${r.added} added, ${r.updated} updated`);
    } }] });
}

/* ---------- Spanning-Tree ---------- */
function renderStp(pg) {
  const id = curInst(); const R = rootInfo(); const { depth } = depthMap();
  const sws = siteSw().filter(s => inst(s, id) || s.stub);
  const tcs = sws.map(s => inst(s, id)?.tcCount).filter(v => v != null);
  const recent = sws.filter(s => inst(s, id)?.tcLastSec != null).sort((a, b) => inst(a, id).tcLastSec - inst(b, id).tcLastSec)[0];
  const top = sws.filter(s => inst(s, id)?.tcCount != null).sort((a, b) => inst(b, id).tcCount - inst(a, id).tcCount)[0];
  const blockedAll = sws.flatMap(s => Object.values(inst(s, id)?.ports || {}).filter(p => ['Alternate', 'Backup'].includes(p.role)).map(p => ({ s, p })));
  const protos = [...new Set(sws.map(s => s.data?.stp?.protocol).filter(Boolean))];
  const regions = [...new Set(sws.map(s => s.data?.region?.region ? `${s.data.region.region} r${s.data.region.revision ?? '?'}` : '').filter(Boolean))];
  const cols = [
    { k: 'h', h: 'Switch', v: s => s.hostname, html: s => swLink(s) + (R.sw?.id === s.id ? ' <span class="badge warn">ROOT</span>' : '') + (s.stub ? ' <span class="badge">LLDP discovered</span>' : '') },
    { k: 'd', h: 'Hops', v: s => depth[s.id] },
    { k: 'bp', h: 'Prio', v: s => inst(s, id)?.bridgePrio },
    { k: 'mac', h: 'Bridge MAC', v: s => inst(s, id)?.bridgeMac, html: s => `<span class="mono">${esc(inst(s, id)?.bridgeMac || '')}</span>` },
    { k: 'rp', h: 'Root port → upstream', v: s => inst(s, id)?.rootPort, html: s => { const I = inst(s, id); if (!I) return ''; if (R.sw?.id === s.id) return '<span class="muted">root</span>'; const u = upstreamOf(s, id); return `<span class="mono">${esc(I.rootPort || '?')}</span>${u?.name ? ' → ' + (u.sw ? swLink(u.sw) : esc(u.name)) : ''}`; } },
    { k: 'rc', h: 'Root cost', v: s => inst(s, id)?.rootCost, html: s => fmtN(inst(s, id)?.rootCost) },
    { k: 'rm', h: 'Sees root', v: s => inst(s, id)?.rootMac, html: s => { const m = inst(s, id)?.rootMac; return m ? `<span class="mono" style="color:${m !== R.mac ? 'var(--red)' : 'inherit'}">${esc(m)}</span>` : ''; } },
    { k: 'tc', h: 'TC count', v: s => inst(s, id)?.tcCount, html: s => { const n = inst(s, id)?.tcCount; return n == null ? '' : `<b style="color:${n >= 10000 ? 'var(--red)' : n >= 1000 ? 'var(--amber)' : 'inherit'}">${fmtN(n)}</b>`; } },
    { k: 'tr', h: 'TC/day', v: s => tcRate(s, id), html: s => { const r = tcRate(s, id); return r == null ? '<span class="dim">–</span>' : fmtN(Math.round(r)); } },
    { k: 'tl', h: 'Last TC', v: s => inst(s, id)?.tcLastSec, html: s => { const I = inst(s, id); return I ? (I.tcLastSec != null ? fmtAgo(I.tcLastSec) + ' ago' : esc(I.tcLast || '')) : ''; } },
    { k: 'tf', h: 'TCs come from', v: s => tcSourcePort(s, id)?.port, html: s => { const t = tcSourcePort(s, id); if (!t) return ''; const l = findLink(s.siteId, s.id, t.port); const o = l && swById(l.a.sw === s.id ? l.b.sw : l.a.sw); return `<span class="mono">${esc(t.port)}</span>${o ? ' → ' + swLink(o) : ' <span class="badge warn">host port</span>'}`; } },
    { k: 'bl', h: 'Blocking', v: s => Object.values(inst(s, id)?.ports || {}).filter(p => ['Alternate', 'Backup'].includes(p.role)).length, html: s => Object.values(inst(s, id)?.ports || {}).filter(p => ['Alternate', 'Backup'].includes(p.role)).map(p => `<span class="mono" style="color:var(--red)">${esc(p.port)}</span>`).join(' ') },
    { k: 'ne', h: 'Host ports not edge', v: s => hostPortsNotEdge(s, id).length, html: s => { const n = hostPortsNotEdge(s, id).length; return n ? `<span style="color:var(--amber)">${n}</span>` : '<span class="dim">0</span>'; } },
  ];
  const trailStart = R.sw?.data ? R.sw : top;
  const trail = trailStart ? traceTc(trailStart, id) : [];
  const insts = siteInstances();
  const instPick = insts.length > 1 ? `<div class="inst-pick"><label for="instSel">STP instance</label><select id="instSel">${insts.map(i => { const n = instInfo(i); return `<option value="${i}" ${i === id ? 'selected' : ''}>${i}${n.vlans ? ' · VLAN ' + esc(n.vlans.length > 30 ? n.vlans.slice(0, 30) + '…' : n.vlans) : i === 'MST0' ? ' · CIST' : ''}${!n.withData ? ' · no data yet' : ''}</option>`; }).join('')}</select><span class="muted">the tree, table and topology colours follow this instance</span></div>` : '';
  pg.innerHTML = `${instPick}<div id="stpView"></div>
    <h2 style="margin-top:22px">All switches · ${esc(id)}</h2>
    <p class="lead">Topology changes (TCs) flush MAC address tables across the tree. The counters are since boot; “TCs come from” is the port that received the most topology-change notifications (or the last TC on Cisco) – follow it hop by hop to the source.</p>
    <div class="kpis">
      <div class="kpi"><div class="l">Root bridge</div><div class="v" style="font-size:16px">${R.sw ? swLink(R.sw) : R.mac ? '<span class="mono" style="font-size:13px">' + esc(R.mac) + '</span>' : '–'}</div><div class="s">priority ${R.prio ?? '?'}${R.guess ? ' · derived' : ''}${R.macs.length > 1 ? ` · <span style="color:var(--red)">${R.macs.length} roots seen!</span>` : ''}</div></div>
      <div class="kpi"><div class="l">Protocol / region</div><div class="v" style="font-size:16px">${esc(protos.join(', ') || '–')}</div><div class="s">${esc(regions.join(' | ') || 'no MST region')}</div></div>
      <div class="kpi"><div class="l">Topology changes</div><div class="v">${fmtN(tcs.reduce((a, b) => a + b, 0) || null)}</div><div class="s">${top ? 'highest: ' + esc(top.hostname) + ' (' + fmtK(inst(top, id).tcCount) + ')' : ''}</div></div>
      <div class="kpi"><div class="l">Most recent TC</div><div class="v">${recent ? fmtAgo(inst(recent, id).tcLastSec) : '–'}</div><div class="s">${recent ? 'on ' + esc(recent.hostname) + ' (at collection time)' : ''}</div></div>
      <div class="kpi"><div class="l">Blocking ports</div><div class="v">${blockedAll.length}</div><div class="s">${blockedAll.slice(0, 3).map(x => esc(x.s.hostname + ' ' + x.p.port)).join(', ')}</div></div>
      <div class="kpi"><div class="l">Diameter</div><div class="v">${Math.max(0, ...Object.values(depth)) || '–'}</div><div class="s">hops from the root (≤ 7 recommended)</div></div>
    </div>
    ${trail.some(t => t.port) ? `<div class="card" style="margin-bottom:14px"><h3>Topology-change trail</h3><div class="row" style="gap:6px">${trail.map((t, i) => `<span class="chip" data-goto="${t.sw.id}">${esc(t.sw.hostname)}</span>${t.port ? `<span class="muted">— <span class="mono">${esc(t.port)}</span>${t.n != null ? ' (' + fmtK(t.n) + ')' : ''} →</span>` : ''}`).join('')}
      ${(() => { const l = trail[trail.length - 1]; return l.end === 'edge' ? `<span class="badge crit">source: ${esc(l.port)}${l.sw && stpPort(l.sw, l.port, id)?.desc ? ' – ' + esc(stpPort(l.sw, l.port, id).desc) : ''}</span>` : l.end === 'not-collected' ? '<span class="badge warn">collect this switch next</span>' : ''; })()}</div></div>` : ''}
    ${tableHtml('stp', cols, sws)}`;
  bindSort(pg, () => renderStp(pg)); bindGoto(pg);
  try { renderStpView($('#stpView', pg)); } catch (e) { console.error(e); $('#stpView', pg).innerHTML = `<p class="muted">The tree view could not be drawn: ${esc(e.message)}</p>`; }
}

/* ---------- LLDP ---------- */
function renderLldp(pg) {
  const rows = [];
  for (const s of siteSw()) for (const n of s.data?.lldp || []) {
    const t = findSwitchFor(s.siteId, n, s.id);
    rows.push({ s, n, t, sw: looksLikeSwitchNeighbor(s, n) });
  }
  const f = (ui.lfilter || '').toLowerCase();
  const show = rows.filter(r => (!ui.lonlySw || r.sw || r.t) && (!f || [r.s.hostname, r.n.local, r.n.sysName, r.n.chassis, r.n.portId, r.n.mgmt].join(' ').toLowerCase().includes(f)));
  const cols = [
    { k: 'l', h: 'Local port', v: r => r.n.local, html: r => `<span class="mono">${esc(r.n.local)}</span>` },
    { k: 'n', h: 'Neighbour', v: r => r.n.sysName || r.n.chassis, html: r => r.t ? swLink(r.t) + (r.t.stub ? ' <span class="badge">LLDP discovered</span>' : '') : esc(r.n.sysName || r.n.chassis || '') },
    { k: 'p', h: 'Neighbour port', v: r => r.n.portId, html: r => `<span class="mono">${esc(r.n.portId || '')}</span>${r.n.portDesc && r.n.portDesc !== r.n.portId ? ' <span class="muted">' + esc(r.n.portDesc) + '</span>' : ''}` },
    { k: 'ip', h: 'Mgmt IP', v: r => r.n.mgmt, html: r => `<span class="mono">${esc(r.n.mgmt || '')}</span>` },
    { k: 'mv', h: 'MAC vendor', v: r => macVendor(r.n.chassisMac || r.n.chassis)?.name || '', html: r => { const m = r.n.chassisMac || normMac(r.n.chassis); return m ? `<span class="mono" style="font-size:11.5px">${esc(m)}</span><br>${macVendorHtml(m)}` : ''; } },
    { k: 'c', h: 'Type', v: r => r.sw ? 'switch' : 'endpoint', html: r => r.sw ? '<span class="badge info">switch</span>' : `<span class="muted">${esc(r.n.caps || r.n.platform || 'endpoint')}</span>` },
    { k: 'd', h: 'Port description', v: r => r.s.data.ports?.[r.n.key]?.desc || '' },
    { k: 'a', h: '', v: () => '', html: r => !r.t && r.sw ? `<button class="btn sm" data-addn="${esc(JSON.stringify({ h: r.n.sysName || r.n.chassis, ip: r.n.mgmt || '' }))}">Add</button>` : (r.t?.stub && r.n.mgmt && !r.t.ip ? `<button class="btn sm" data-setip="${r.t.id}" data-ip="${esc(r.n.mgmt)}">Use IP</button>` : '') },
  ];
  // one closed block per switch, like the Interfaces page - open a switch to see its LLDP ports
  const groups = []; const by = {};
  for (const r of show) (by[r.s.id] ||= []).push(r);
  for (const s of siteSw()) if (by[s.id] || (!f && !ui.lonlySw && s.data?.lldp)) groups.push({ s, rows: by[s.id] || [] });
  groups.sort((a, b) => a.s.hostname.localeCompare(b.s.hostname, undefined, { numeric: true }));
  ui.lOpen ||= {};
  const unknownSw = rows.filter(r => r.sw && !r.t);
  const nSw = rows.filter(r => r.sw || r.t).length;
  pg.innerHTML = `<h2>LLDP neighbours · ${esc(site().name)}</h2><p class="lead">Every neighbour seen in the collected LLDP/CDP output, per switch – open a switch to see its LLDP ports. Switch neighbours that are not in the inventory can be added in one click.</p>
    <div class="kpis"><div class="kpi"><div class="l">Switches with LLDP</div><div class="v">${siteSw().filter(s => s.data?.lldp?.length).length}</div></div><div class="kpi"><div class="l">Neighbours</div><div class="v">${rows.length}</div></div>
      <div class="kpi"><div class="l">Switch neighbours</div><div class="v">${nSw}</div></div><div class="kpi"><div class="l">Not in inventory</div><div class="v" style="color:${unknownSw.length ? 'var(--amber)' : 'inherit'}">${unknownSw.length}</div></div></div>
    <div class="row" style="margin-bottom:10px"><input type="search" id="lFilter" placeholder="Filter switch, port, neighbour, IP…" value="${esc(ui.lfilter || '')}" style="width:300px">
      <label class="chk"><input type="checkbox" id="lOnly" ${ui.lonlySw ? 'checked' : ''}>Switches only</label>
      ${unknownSw.length ? `<button class="btn" id="addAllN">Add ${unknownSw.length} unknown switch neighbour(s)</button>` : ''}
      <button class="btn sm" id="lReview" title="Show the window for switches found via LLDP outside your scan subnets again">Review unknown switches…</button>
      <button class="btn sm" id="lOpenAll" style="margin-left:auto">Open all</button><button class="btn sm" id="lCloseAll">Close all</button>
      <span class="muted">${show.length} of ${rows.length} neighbours · ${groups.length} switch(es)</span></div>
    <div id="lGroups">${groups.map(g => {
      const sws = g.rows.filter(r => r.sw || r.t).length, unk = g.rows.filter(r => r.sw && !r.t).length;
      return `<details class="igrp" data-lg="${g.s.id}" ${ui.lOpen[g.s.id] ? 'open' : ''}><summary>
        <svg width="22" height="18" viewBox="0 0 28 28">${nodeIcon(g.s.kind || 'switch', VCOLOR[g.s.vendor || ''])}</svg>
        <a href="#" data-goto="${g.s.id}" title="Show in the drawing">${esc(g.s.hostname)}</a><span class="muted" style="font-weight:400;font-size:12px">${esc(g.s.ip || '')}${modelName(g.s) ? ' · ' + esc(modelName(g.s)) : ''} · ${g.rows.length} neighbour${g.rows.length === 1 ? '' : 's'}</span>
        <span class="cnt">${sws ? `<span class="badge info">${sws} switch${sws > 1 ? 'es' : ''}</span>` : ''}${unk ? `<span class="badge warn">${unk} not in inventory</span>` : ''}</span></summary>
        <div class="ibody" data-lbody="${g.s.id}"></div></details>`; }).join('') || '<p class="muted">No LLDP neighbours match.</p>'}</div>`;
  const fill = (g, body) => {
    const list = sortRows('lldp', g.rows, cols);
    body.innerHTML = list.length ? tableHtml('lldp', cols, list) : '<p class="muted" style="margin:6px 0">No neighbours with the current filter.</p>';
    bindSort(body, () => renderLldp(pg)); bindGoto(body);
    $$('[data-addn]', body).forEach(b => b.onclick = () => { const x = JSON.parse(b.dataset.addn); importHostsCsv(`hostname,ip\n"${x.h}","${x.ip}"`); relink(); save(); renderLldp(pg); renderSites(); });
    $$('[data-setip]', body).forEach(b => b.onclick = () => { swById(b.dataset.setip).ip = b.dataset.ip; save(); renderLldp(pg); });
  };
  for (const g of groups) {
    const d = $(`details[data-lg="${g.s.id}"]`, pg), body = $('.ibody', d);
    if (d.open) fill(g, body);
    d.ontoggle = () => { ui.lOpen[g.s.id] = d.open; if (d.open && !body.innerHTML) fill(g, body); else if (!d.open) body.innerHTML = ''; };
  }
  bindGoto(pg);
  $('#lFilter').oninput = e => { ui.lfilter = e.target.value; renderLldp(pg); const el = $('#lFilter'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); };
  $('#lOnly').onchange = e => { ui.lonlySw = e.target.checked; renderLldp(pg); };
  $('#lReview').onclick = () => { ROGUE_LATER.clear(); PENDING.length = 0; relink(site().id); if (!PENDING.length) toast(site().subnets?.trim() ? 'No unknown switches are waiting for a decision.' : 'Unknown switches are only asked about when the site has scan subnets (Collect page) – without them they are added to the drawing directly.'); else showPendingRogue(); };
  $('#lOpenAll').onclick = () => { for (const g of groups) ui.lOpen[g.s.id] = true; renderLldp(pg); };
  $('#lCloseAll').onclick = () => { ui.lOpen = {}; renderLldp(pg); };
  if ($('#addAllN')) $('#addAllN').onclick = () => {
    for (const r of unknownSw) { const n = r.n; if (!findSwitchFor(site().id, n, r.s.id)) createStub(site().id, n, r.s); }
    relink(); save(); renderLldp(pg); renderSites(); toast('Added as “LLDP discovered” switches. Fill in missing IPs on the Devices tab.');
  };
}

/* ---------- Suggestions: see suggest.js ---------- */

/* ---------- Import & Scan ---------- */
function renderImport(pg) {
  const s = site();
  const nested = APP && pg.id === 'impBox';
  pg.innerHTML = `${nested ? '' : `<h2>Collect · ${esc(s.name)}</h2>`}
    <p class="lead">Drop the text files written by the SecureCRT collector (one per switch). The page detects the vendor, reads spanning-tree and LLDP, and draws cables between switches automatically. Everything is processed in this browser – nothing is uploaded.</p>
    <div class="grid2">
      <div class="card"><h3>1 · Collected switch output</h3>
        <div class="drop" id="drop"><b>Drop .txt / .log files here</b><br><span style="font-size:12px">or click to choose · also accepts a scan / host-list .csv</span></div>
        <div class="row" style="margin-top:10px"><label class="chk"><input type="checkbox" id="useHdrSite" ${ui.useHdrSite ? 'checked' : ''}>Put switches in the site named in the file (#STPCOLLECT site=) – creates missing sites</label></div>
        <details style="margin-top:10px"><summary class="muted" style="cursor:pointer">…or paste a session log</summary>
          <textarea id="pasteTa" rows="8" placeholder="Paste the output of show run / show spanning-tree / show lldp … including the prompt lines"></textarea>
          <button class="btn sm" id="pasteBtn" style="margin-top:6px">Parse pasted text</button></details>
        <div class="import-log" id="importLog">${ui.importLog || ''}</div>
      </div>
      ${APP ? `<div class="card"><h3>2 · Previous collections</h3><div id="runsList" class="muted">Loading…</div></div>` : ''}
      <div class="card" ${APP ? 'style="display:none"' : ''}><h3>2 · Find switches on the network</h3>
        <p class="muted" style="margin-top:0">A web page cannot open network connections itself, so the scan runs as a small PowerShell script on your PC: it sweeps the subnets for SSH, reads SSH banners, ARP/MAC vendor and (optionally) SNMP sysName/sysDescr, and writes a CSV you drop in the box on the left.</p>
        <div class="form">
          <label>Subnets / ranges</label><textarea id="scanNets" rows="3" style="font-family:var(--mono)" placeholder="10.10.0.0/24&#10;10.10.0.1-60">${esc(s.subnets || '')}</textarea>
          <label>SNMP v2c community</label><input type="password" id="scanComm" placeholder="optional – read-only community" autocomplete="off">
        </div>
        <div class="row" style="margin-top:10px"><button class="btn primary" id="scanBtn">Scan network – get script</button></div>
        <ol class="steps" style="margin-top:14px;font-size:12.5px">
          <li>Run it: <code>powershell -ExecutionPolicy Bypass -File .\\Scan-Switches.ps1</code></li>
          <li>Drop the resulting <code>scan-….csv</code> on the left – switches appear with IP and vendor.</li>
          <li>Go to <a href="#" data-do="go:export">Export</a> → create SecureCRT sessions and the collector for this site.</li>
          <li>Run the collector in SecureCRT, then drop its output files here.</li>
        </ol>
        <p class="muted" style="font-size:12px;margin-bottom:0">Tip: after the first collection, the LLDP tab lists neighbour switches with their management IPs – add them with one click to grow the inventory without scanning.</p>
      </div>
    </div>`;
  if (APP) loadRuns($('#runsList'));
  const drop = $('#drop');
  drop.onclick = () => $('#fileLogs').click();
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); handleFiles([...e.dataTransfer.files]); };
  $('#useHdrSite').onchange = e => { ui.useHdrSite = e.target.checked; };
  $('#pasteBtn').onclick = () => { const t = $('#pasteTa').value; if (!t.trim()) return; const r = importText(t, 'pasted.txt', { useHeaderSite: ui.useHdrSite }); logImport([[ 'pasted text', r ]]); save(); render(); };
  $('#scanNets').onchange = e => { s.subnets = e.target.value; save(); };
  $('#scanBtn').onclick = () => {
    s.subnets = $('#scanNets').value; save();
    const nets = s.subnets.split(/[\s,;]+/).filter(Boolean);
    if (!nets.length) return toast('Enter at least one subnet, e.g. 10.0.0.0/24', { err: true });
    showFile('Scan-Switches.ps1', scanScript(nets, $('#scanComm').value), 'Save and run on a Windows PC that can reach the management network. Read-only: TCP connect to port 22 and two SNMP GETs.');
  };
}
async function handleFiles(files) {
  const res = []; const emptyBefore = new Set(P.sites.filter(s => !siteSw(s.id).length).map(s => s.id));
  for (const f of files) {
    const text = await f.text();
    try {
      if (/\.csv$/i.test(f.name)) { const r = importHostsCsv(text); res.push([f.name, { csv: r }]); }
      else res.push([f.name, importText(text, f.name, { useHeaderSite: ui.useHdrSite })]);
    } catch (e) { res.push([f.name, { err: e.message }]); console.error(e); }
  }
  for (const s of P.sites) relink(s.id);
  setTimeout(showPendingRogue, 300);
  // a site that was empty before gets a tree layout straight away
  for (const sid of emptyBefore) if (siteSw(sid).some(s => s.data)) { const cur = P.activeSiteId; P.activeSiteId = sid; autoLayout(true); site()._fitted = false; P.activeSiteId = cur; }
  logImport(res); save(); render();
}
function logImport(res) {
  ui.importLog = `<table class="ptbl" style="margin-top:6px"><tr><th>File</th><th>Result</th></tr>${res.map(([n, r]) => `<tr><td class="desc" style="max-width:180px" title="${esc(n)}">${esc(n)}</td><td>${r.err ? `<span style="color:var(--red)">${esc(r.err)}</span>` : r.csv ? `CSV: ${r.csv.added} added, ${r.csv.updated} updated` :
    `${r.isNew ? '<span class="badge ok">new</span>' : '<span class="badge info">updated</span>'} <b>${esc(r.sw.hostname)}</b> · ${esc(VENDORS[r.d.vendor] || r.d.vendor)} · ${Object.keys(r.d.stp.instances).length} STP inst · ${r.d.lldp.length} LLDP${r.sid !== site().id ? ' · site ' + esc(P.sites.find(s => s.id === r.sid)?.name) : ''}${!Object.keys(r.d.stp.instances).length ? ' <span style="color:var(--amber)">no STP output found</span>' : ''}`}</td></tr>`).join('')}</table>`;
  const n = res.filter(r => r[1].sw).length;
  if (n) toast(`Imported ${n} switch file(s). Cables were drawn from LLDP.`, { action: 'Show topology', onAction: () => { site()._fitted = false; go('topology'); } });
}

/* ---------- Export ---------- */
const pyStr = s => JSON.stringify(String(s ?? ''));
function hostsPy(list, siteName) { return list.map(s => `    (${pyStr(siteName)}, ${pyStr(s.hostname)}, ${pyStr(s.ip)}, ${pyStr(s.vendor && s.vendor !== 'unknown' ? s.vendor : '')}),`).join('\n'); }
const TITLES = { auto: 'Auto-detect vendor', cisco: 'Cisco IOS / IOS-XE', aruba: 'Aruba ProVision (ArubaOS-Switch)', arubacx: 'Aruba AOS-CX', fortinet: 'FortiSwitch', comware: 'H3C / HPE Comware', ciscosb: 'Cisco Small Business', juniper: 'Juniper Junos', voss: 'Extreme Fabric Engine / VOSS' };
function collectorScript(vendor, list) {
  const s = site();
  list = list || siteSw().filter(x => x.ip && (vendor === 'auto' || x.vendor === vendor));
  return TPL.core.replace('%%TITLE%%', () => TITLES[vendor] + ' – site ' + s.name).replace('%%VENDOR%%', () => vendor).replace('%%SITE%%', () => s.name.replace(/"/g, ''))
    .replace('%%HOSTS%%', () => hostsPy(list, s.name) || '    # no hosts with an IP address in this site yet').replace(/\n/g, '\r\n');
}
function sessionsScript(root, user) {
  const s = site(); const list = siteSw().filter(x => x.ip);
  return TPL.sessions.replace('%%ROOT%%', () => root.replace(/"/g, '')).replace('%%USER%%', () => user.replace(/"/g, '')).replace('%%HOSTS%%', () => hostsPy(list, s.name)).replace(/\n/g, '\r\n');
}
function scanScript(nets, comm) {
  const s = site(); const psq = x => "'" + String(x).replace(/'/g, "''") + "'";
  return TPL.scan.replace(/%%SITE%%/g, () => s.name.replace(/["`$]/g, '')).replace('%%SUBNETS%%', () => nets.map(n => `"${n.replace(/"/g, '')}"`).join(','))
    .replace('%%COMMUNITY%%', () => String(comm || '').replace(/["`$]/g, '')).replace('%%SITEFILE%%', () => psq(safeName(s.name))).replace(/\n/g, '\r\n');
}
function hostsCsv(all) {
  const rows = (all ? P.switches : siteSw()).filter(s => s.ip);
  return 'site,hostname,ip,vendor,model,role\r\n' + rows.map(s => [P.sites.find(x => x.id === s.siteId)?.name, s.hostname, s.ip, s.vendor, s.model, s.role].map(csvCell).join(',')).join('\r\n');
}
function renderExport(pg) {
  const s = site(); const sws = siteSw(); const withIp = sws.filter(x => x.ip);
  const byV = v => withIp.filter(x => x.vendor === v).length;
  pg.innerHTML = `<h2>Export · ${esc(s.name)}</h2><p class="lead">SecureCRT scripts are generated with this site's switches and IPs built in. In SecureCRT: <b>Script → Run…</b> and pick the .py file (Python 3 scripting, SecureCRT 9.x).</p>
    <div class="grid2">
      <div class="card"><h3>SecureCRT · collect STP & LLDP</h3>
        <p class="muted" style="margin-top:0">${withIp.length} of ${sws.length} switches have an IP. Each script also offers “saved sessions in a folder” and “host list CSV” when you run it.</p>
        <div class="stack">
          <div class="row"><button class="btn primary" data-col="auto">All vendors (auto per switch) · ${withIp.length}</button></div>
          <div class="row">${['cisco', 'aruba', 'arubacx', 'fortinet', 'comware', 'ciscosb', 'juniper', 'voss'].map(v => `<button class="btn" data-col="${v}"><span style="width:8px;height:8px;border-radius:2px;background:${VCOLOR[v]}"></span>${VENDORS[v]} · ${byV(v)}</button>`).join('')}</div>
        </div>
        ${byV('extreme') ? '<p class="muted" style="font-size:12px">Extreme EXOS changes its prompt after every command, which these scripts cannot follow – collect those switches with NETCOLLECT itself.</p>' : ''}
        <h3>SecureCRT · create saved sessions</h3>
        <div class="form"><label>Session folder</label><input type="text" id="sessRoot" value="${esc(ui.sessRoot || 'Customers/' + s.name)}"><label>Username</label><input type="text" id="sessUser" value="${esc(ui.sessUser || '')}" placeholder="optional"></div>
        <div class="row" style="margin-top:10px"><button class="btn" id="sessBtn">Session creator script</button><button class="btn" id="csvBtn">Host list CSV (this site)</button><button class="btn ghost" id="csvAllBtn">…all sites</button></div>
        <p class="muted" style="font-size:12px;margin-bottom:0">Creates SSH2 sessions as <code>${esc(ui.sessRoot || 'Customers/' + s.name)}/&lt;hostname&gt;</code> based on your Default session. Passwords are never stored by this page.</p>
      </div>
      <div class="card"><h3>Project</h3>
        <p class="muted" style="margin-top:0">The project autosaves in ${APP ? 'the data folder on this PC' : 'this browser'}. Save a file to back it up, move it to another PC or share it with a colleague.</p>
        <div class="row"><button class="btn primary" id="projSave">Save project (.json)</button><button class="btn" id="projOpen">Open project…</button>${APP ? '<button class="btn" data-do="backups">Restore a backup…</button>' : ''}<button class="btn" id="siteSave">Export this site only</button></div>
        <h3>Diagram & reports</h3>
        <div class="row"><button class="btn" data-do="image:png">Topology PNG</button><button class="btn" data-do="image:svg">Topology SVG</button><button class="btn" data-do="drawio" title="Editable diagram with vendor icons for draw.io / diagrams.net">Topology draw.io</button><button class="btn" data-do="netbox" title="CSV files for NetBox's Import pages">NetBox import (.csv)</button>
          <button class="btn primary" data-do="report">Customer report (PDF)…</button>${APP ? '<button class="btn" data-do="aireport">AI report…</button>' : ''}<button class="btn" id="mdBtn">Suggestions report (.md)</button><button class="btn" id="swCsv">Switch inventory (.csv)</button><button class="btn" id="lkCsv">Cable list (.csv)</button></div>
        <h3>Danger zone</h3>
        <div class="row"><button class="btn danger" id="clrData">Clear collected data in this site</button><button class="btn danger" id="resetAll">Reset everything</button></div>
      </div>
    </div>`;
  $$('[data-col]', pg).forEach(b => b.onclick = () => {
    const v = b.dataset.col;
    showFile(v === 'auto' ? `STP-Collect-${safeName(s.name)}.py` : `STP-Collect-${safeName(s.name)}-${v}.py`, collectorScript(v),
      'Run in SecureCRT (Script → Run…). It asks for username/password once, connects to each switch in a new tab, runs the show commands and writes one file per switch to Documents\\STP-Collect\\&lt;date&gt;\\&lt;site&gt;. Drop those files on the Import tab.');
  });
  const keep = () => { ui.sessRoot = $('#sessRoot').value; ui.sessUser = $('#sessUser').value; };
  $('#sessBtn').onclick = () => { keep(); showFile(`Create-Sessions-${safeName(s.name)}.py`, sessionsScript(ui.sessRoot, ui.sessUser), 'Run once in SecureCRT (Script → Run…). Existing sessions with the same name are skipped.'); };
  $('#csvBtn').onclick = () => download(`hosts-${safeName(s.name)}.csv`, hostsCsv(false), 'text/csv');
  $('#csvAllBtn').onclick = () => download(`hosts-all-sites.csv`, hostsCsv(true), 'text/csv');
  $('#projSave').onclick = saveProjectFile;
  $('#projOpen').onclick = () => $('#fileProject').click();
  $('#siteSave').onclick = () => { const sub = { version: 1, name: P.name, activeSiteId: s.id, sites: [s], switches: siteSw(), links: siteLinks() }; download(`${safeName(s.name)}-site.json`, JSON.stringify(sub, null, 1), 'application/json'); };
  $('#mdBtn').onclick = sugReport;
  $('#swCsv').onclick = () => { const id = curInst(); download(`${safeName(s.name)}-switches.csv`, 'hostname,ip,vendor,model,role,stp,bridge_prio,bridge_mac,root_port,root_cost,tc_count,last_tc_sec\r\n' + sws.map(x => { const I = inst(x, id) || {}; return [x.hostname, x.ip, x.vendor, x.model, x.role, x.data?.stp?.protocol, I.bridgePrio, I.bridgeMac, I.rootPort, I.rootCost, I.tcCount, I.tcLastSec].map(csvCell).join(','); }).join('\r\n'), 'text/csv'); };
  $('#lkCsv').onclick = () => { const id = curInst(); download(`${safeName(s.name)}-cables.csv`, 'switch_a,port_a,role_a,switch_b,port_b,role_b,media,label,source\r\n' + siteLinks().map(l => { const A = swById(l.a.sw), B = swById(l.b.sw); return [A?.hostname, l.a.port, stpPort(A, l.a.port, id)?.role, B?.hostname, l.b.port, stpPort(B, l.b.port, id)?.role, l.media, l.label, l.src].map(csvCell).join(','); }).join('\r\n'), 'text/csv'); };
  $('#clrData').onclick = async () => { if (!await confirmBox('Clear collected data', `Remove imported STP/LLDP data, LLDP-discovered switches and LLDP cables in <b>${esc(s.name)}</b>? Manually added switches, positions, hand-drawn cables and the map stay.`, 'Clear', true)) return;
    const stubIds = new Set(sws.filter(x => x.stub).map(x => x.id)); P.switches = P.switches.filter(x => !stubIds.has(x.id)); for (const x of siteSw()) { delete x.data; delete x.importedAt; }
    P.links = P.links.filter(l => l.siteId !== s.id || l.src === 'manual'); save(); render(); };
  $('#resetAll').onclick = async () => { if (!await confirmBox('Reset everything', `Delete all sites, switches, cables and maps from this ${APP ? 'PC' : 'browser'}? Save a project file first if you may need it.`, 'Reset', true)) return; P = newProject(); ui.sel = null; save(true); render(); };
}
function saveProjectFile() { download(`${safeName(P.name)}-${new Date().toISOString().slice(0, 10)}.stp-topology.json`, JSON.stringify(P, null, 1), 'application/json'); }
/** the program keeps a copy of the project for every hour with changes (the last 96); one opens like a project file */
async function backupsDialog() {
  let list; try { list = await api('/api/backups', {}); } catch (e) { return toast(esc(e.message), { err: true }); }
  const when = n => { const m = n.match(/(\d{4})(\d\d)(\d\d)-(\d\d)/); return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:00` : n; };
  const mb = modal({ title: 'Restore a backup', width: 520, body: `<p class="muted" style="margin-top:0">NETCOLLECT keeps a copy of the project as it was at the first change in each hour. You see what is in a backup before anything is replaced.</p>
    ${list.length ? `<div style="max-height:50vh;overflow:auto"><table class="ptbl"><tr><th>First change after</th><th>Size</th><th></th></tr>${list.map(b => `<tr><td class="mono">${esc(when(b.name))}</td><td>${b.size < 1048576 ? Math.ceil(b.size / 1024) + ' KB' : fmtMB(b.size)}</td><td><button class="btn sm" data-bk="${esc(b.name)}">Open…</button></td></tr>`).join('')}</table></div>` : '<p>There are no backups yet.</p>'}` }).el;
  $$('[data-bk]', mb).forEach(b => b.onclick = async () => {
    try { const d = await api('/api/backups', { name: b.dataset.bk }); mb.remove(); openProjectFile(new File([JSON.stringify(d)], b.dataset.bk), true); }
    catch (e) { toast(esc(e.message), { err: true }); }
  });
}
/** backup: a copy of this very project, so its settings come back too */
async function openProjectFile(file, backup) {
  let d; try { d = JSON.parse(await file.text()); } catch (e) { return toast('Not a valid project file.', { err: true }); }
  if (!d || !Array.isArray(d.sites)) return toast('Not a valid project file.', { err: true });
  const choice = await new Promise(res => modal({ title: 'Open project', body: `<p style="margin-top:0"><b>${esc(d.name || file.name)}</b> – ${d.sites.length} site(s), ${(d.switches || []).length} switches.</p><p class="muted">${APP?.loadFailed ? 'It takes the place of the project that could not be opened.' : 'Replace the current project, or add its sites to the current one?'}</p>`,
    buttons: [{ label: 'Cancel', onClick: () => res(null) }, ...(APP?.loadFailed ? [] : [{ label: 'Add sites', onClick: () => res('merge') }]), { label: 'Replace', cls: 'primary', onClick: () => res('replace') }] }));
  if (!choice) return;
  if (choice === 'replace' && APP) { APP.ready = true; APP.loadFailed = false; }   // the user chose what replaces a project that could not be read
  if (choice === 'replace' && backup) P = d;
  else if (choice === 'replace') P = { version: 1, name: d.name || 'Project', activeSiteId: d.activeSiteId || d.sites[0].id, sites: d.sites, switches: d.switches || [], links: d.links || [] };
  else {
    const map = {};
    for (const s of d.sites) { const n = { ...s, id: uid() }; map[s.id] = n.id; if (P.sites.some(x => x.name === n.name)) n.name += ' (imported)'; P.sites.push(n); }
    const swMap = {};
    for (const s of d.switches || []) { const n = { ...s, id: uid(), siteId: map[s.siteId] }; swMap[s.id] = n.id; P.switches.push(n); }
    for (const l of d.links || []) P.links.push({ ...l, id: uid(), siteId: map[l.siteId], a: { ...l.a, sw: swMap[l.a.sw] }, b: { ...l.b, sw: swMap[l.b.sw] } });
    P.activeSiteId = map[d.sites[0].id];
    for (const s of P.switches) if (Object.values(swMap).includes(s.id)) s.uuid = newUuid();
  }
  for (const s of P.sites) s._fitted = false;
  ui.sel = null; ui.multi.clear(); normalizeProject(); snapAll(); save(); render(); toast('Project loaded.');
}

/* ============================== global wiring ============================== */
document.addEventListener('click', e => {
  const st = e.target.closest('[data-site]');
  if (st) { if (P.activeSiteId !== st.dataset.site) { P.activeSiteId = st.dataset.site; siteChanged(); save(); render(); } return; }
  if (e.target.closest('#addSite')) return addSite();
  const tb = e.target.closest('[data-tab]');
  if (tb) { ui.tab = tb.dataset.tab; render(); return; }
  if (e.target.closest('#siteSettings')) return siteSettings();
});
document.addEventListener('dblclick', e => { if (e.target.closest('[data-site]')) siteSettings(); });
/* ---------- shift-click: tick or untick a whole range in any list of checkboxes ----------
   Works in every list where devices (or ports, changes …) are ticked: click one box, then shift-click another and
   everything in between gets the same state. Each box is changed through its own 'change' handler, so selections,
   counters and re-rendered lists stay right. Lists are told apart by their data-… attribute and their table / dialog. */
const SHIFTSEL = { key: null, val: null };
const dataAttr = n => 'data-' + n.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
function cbGroup(cb) {
  const names = Object.keys(cb.dataset).sort(); if (!names.length || cb.id) return null;   // "select all" boxes have an id and no data-…
  const box = cb.closest('table, .modal, .ctx, .tb-pop, #page, .view') || document.body;
  const sel = names.map(n => `[${dataAttr(n)}]`).join('');
  const list = $$(`input[type=checkbox]${sel}`, box).filter(x => !x.disabled && !x.id && x.offsetParent !== null);
  return { key: names.join('|'), attr: names[0], list };
}
const cbAttrSel = (attr, v) => `input[type=checkbox][${dataAttr(attr)}="${CSS.escape(v)}"]`;
document.addEventListener('mousedown', e => {   // no text selection while shift-clicking boxes
  if (e.shiftKey && e.target.closest('input[type=checkbox], label')) e.preventDefault();
}, true);
document.addEventListener('click', e => {
  const cb = e.target;
  if (!(cb instanceof HTMLInputElement) || cb.type !== 'checkbox' || cb.disabled) return;
  const g = cbGroup(cb); if (!g) return;
  const val = cb.dataset[g.attr];
  const prev = SHIFTSEL.key === g.key ? g.list.find(x => x.dataset[g.attr] === SHIFTSEL.val) : null;
  SHIFTSEL.key = g.key; SHIFTSEL.val = val;
  if (!e.shiftKey || !prev || prev === cb) return;
  const a = g.list.indexOf(prev), b = g.list.indexOf(cb); if (a < 0 || b < 0) return;
  const want = cb.checked;
  // values first: a list may re-render after every change, so each box is looked up again before it is changed
  const vals = g.list.slice(Math.min(a, b), Math.max(a, b) + 1).filter(x => x !== cb).map(x => x.dataset[g.attr]);
  setTimeout(() => {   // after the clicked box's own handler has run
    for (const v of vals) {
      const x = document.querySelector(cbAttrSel(g.attr, v));
      if (!x || x.disabled || x.checked === want) continue;
      x.checked = want; x.dispatchEvent(new Event('change', { bubbles: true }));
    }
    SHIFTSEL.val = val;
  }, 0);
});
document.addEventListener('change', e => { if (e.target.id === 'instSel') { site().inst = e.target.value; TICK = null; save(); render(); } });
document.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || $('.modal-bg')) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); return; }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && ['topology', 'switches'].includes(ui.tab)) { e.preventDefault(); selectIds(siteSw().map(s => s.id), false); if (ui.tab === 'topology') { drawTopo(); renderPanel(); } else renderMain(); return; }
  if (e.key === 'Escape' && ui.multi.size) { ui.sel = null; ui.multi.clear(); if (ui.tab === 'topology') { drawTopo(); renderPanel(); } else renderMain(); return; }
  if (e.key === 'Escape' && ui.panelBig && ui.tab === 'topology') { setPanelBig(false); return; }
  if (e.key === 'Escape') { if (ui.linkMode || ui.bgEdit) { ui.linkMode = false; ui.linkFrom = null; ui.bgEdit = false; render(); } else if (ui.sel) { ui.sel = null; drawTopo(); renderPanel(); } }
  if ((e.key === 'Delete' || e.key === 'Backspace') && ui.sel && ui.tab === 'topology') {
    if (ui.sel.type === 'multi') deleteDevices(multiList().map(s => s.id));
    else if (ui.sel.type === 'sw') deleteSwitch(ui.sel.id);
    else { const l = P.links.find(x => x.id === ui.sel.id); if (l) { P.links = P.links.filter(x => x !== l); ui.sel = null; save(); drawTopo(); renderPanel(); toast('Cable deleted.'); } }
  }
  if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey) && ui.tab === 'topology' && $('#tbFind')) { e.preventDefault(); $('#tbFind').focus(); $('#tbFind').select(); return; }
  if (e.key === 'f' && ui.tab === 'topology') fit();
});
$('#fileProject').onchange = e => { const f = e.target.files[0]; if (f) openProjectFile(f); e.target.value = ''; };
$('#fileBg').onchange = e => { const f = e.target.files[0]; if (f) loadBgFile(f); e.target.value = ''; };
$('#fileLogs').onchange = e => { const fs = [...e.target.files]; if (fs.length) handleFiles(fs); e.target.value = ''; };
// A pinch (Ctrl + wheel) or Ctrl + / - / 0 never zooms the whole program window; the topology zooms its drawing itself (onWheel).
// The desktop window must let the pinch through to the page for that (zoom_hotkeys_enabled in main.rs).
window.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false, capture: true });
window.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && (['+', '-', '=', '_', '0'].includes(e.key) || ['NumpadAdd', 'NumpadSubtract', 'Numpad0'].includes(e.code))) e.preventDefault(); }, true);
window.addEventListener('resize', () => { if (ui.tab === 'topology') drawTopo(); });
// drop files anywhere on the page
document.addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (e.target.closest('#drop')) return;
  const fs = [...(e.dataTransfer?.files || [])]; if (!fs.length) return; e.preventDefault();
  if (fs.length === 1 && /^image\//.test(fs[0].type)) return loadBgFile(fs[0]);
  if (fs.length === 1 && /\.json$/i.test(fs[0].name)) return openProjectFile(fs[0]);
  handleFiles(fs);
});
/** a separate window (opened from Push changes) that only shows the running ping; it never saves the project */
const PINGWIN = APP && /^#pingwin/.test(location.hash) ? (decodeURIComponent(location.hash.split('=')[1] || '') || true) : null;
async function initPingWin() {
  try { const r = await fetch('/api/state', { headers: { 'X-STP-Token': APP.token } }); const d = await r.json(); if (r.ok && d && Array.isArray(d.sites) && d.sites.length) P = d; } catch (e) { console.error(e); }
  APP.ready = false;   // save() does nothing in this window
  normalizeProject();
  if (PINGWIN !== true && P.sites.some(x => x.id === PINGWIN)) P.activeSiteId = PINGWIN;
  applyTheme();
  document.body.classList.add('pingwin');
  document.title = `Ping · ${site().name} – NETCOLLECT`;
  ui.tab = 'ping';
  const pg = $('#main'); pg.innerHTML = '<div class="view"><div class="page" id="pingPage"></div></div>';
  renderPing($('#pingPage'));
  const h = $('#pingPage h2'); if (h) h.insertAdjacentHTML('afterend', '<p class="muted" style="margin-top:-6px">This window keeps pinging in the background. Close it to stop the ping. Use it beside the main window while you push changes.</p>');
}
async function init() {
  if (PINGWIN) return initPingWin();
  if (APP) {
    // the project file is encrypted by the vault: with a vault passphrase it can only be read after unlocking.
    // Until then nothing is saved, so the empty start project never replaces the real one.
    for (;;) {
      let r = null;
      try { r = await fetch('/api/state', { headers: { 'X-STP-Token': APP.token } }); } catch (e) { console.error(e); APP.loadFailed = true; break; }
      if (r.status === 423) { await vaultUnlockDialog(true); continue; }
      try { const d = await r.json(); if (d && Array.isArray(d.sites) && d.sites.length) P = d; } catch (e) { console.error(e); }
      if (!r.ok) APP.loadFailed = true;
      break;
    }
    APP.ready = !APP.loadFailed;
    if (APP.loadFailed) toast('The project could not be opened. Nothing will be saved over it. Restart NETCOLLECT, or restore a backup.', { err: true, ms: 60000, action: 'Restore a backup…', onAction: () => backupsDialog() });
    try { learnModelNames(); } catch (e) { }
    appChrome();
  }
  normalizeProject();
  snapAll();
  applyTheme();
  render();
  save(true);
  recheckCfgDiffs().catch(e => console.error(e));
}
init();
