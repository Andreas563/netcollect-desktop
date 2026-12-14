/* ============================== Reset statistics ==============================
   A button in the Device panel that zeroes the interface counters and the spanning-tree
   topology-change / BPDU counters, so you get a fresh view to find bad ports and rogue
   switches. Cisco only (IOS and NX-OS). The exact commands are generated on the backend from
   the switch OS and run through a dedicated reset-stats guard (change.rs / guard.rs): they only
   clear counters and never change the configuration, forwarding or spanning-tree. There is no
   save and no rollback - nothing to roll back. */

// which switches this works on (desktop app, a Cisco switch with a management IP)
function resetStatsOk(sw) { return APP && sw && sw.ip && sw.vendor === 'cisco' && (!sw.kind || sw.kind === 'switch'); }

// shown in the preview. The interface-counter command differs between IOS and NX-OS; both are shown
// because the OS is only known once connected. "clear spanning-tree detected-protocols" is NOT used
// (it forces a protocol re-negotiation and can disrupt traffic) - only the counter-clearing command is.
const RESET_STATS_PREVIEW = [
  ['clear counters', 'clear counters interface all', 'Interface counters (errors, drops, input/output rates) – statistics only'],
  ['clear spanning-tree counters', 'clear spanning-tree counters', 'Spanning-tree BPDU and topology-change counters'],
];

/** open the preview + confirm dialog.
    `sw`   – optional device the button was pressed on (gets a "Just this one" shortcut and is pre-selected)
    `preSel` – optional list of switch ids to pre-tick (e.g. the ones selected in the Devices table). */
function resetStatsDialog(sw, preSel) {
  const all = siteSw().filter(resetStatsOk).sort((a, b) => (a.hostname || '').localeCompare(b.hostname || ''));
  if (!all.length) { toast('No Cisco switches with a management IP in this site. Resetting statistics is supported on Cisco switches.', { err: true }); return; }
  const ids = new Set(all.map(s => s.id));
  let start = [];
  if (preSel && preSel.length) start = preSel.filter(id => ids.has(id));
  else if (sw && ids.has(sw.id)) start = [sw.id];
  const sel = new Set(start);
  const cmdHtml = RESET_STATS_PREVIEW.map(([ios, nx, d]) =>
    `<div style="margin:2px 0"><span class="mono">${esc(ios)}</span>${nx !== ios ? ` <span class="muted">(NX-OS: <span class="mono">${esc(nx)}</span>)</span>` : ''}<div class="muted" style="font-size:12px;margin-left:6px">${esc(d)}</div></div>`).join('');
  const listHtml = all.map(s => `<label class="chk" style="display:block"><input type="checkbox" data-rs="${s.id}" ${sel.has(s.id) ? 'checked' : ''}> ${esc(s.hostname || s.ip)} <span class="mono muted">${esc(s.ip)}</span></label>`).join('');
  const m = modal({
    title: 'Reset statistics', width: 760, body: `
      <p style="margin-top:0">Zeroes the counters so you get a fresh view to spot bad ports and rogue switches. These commands only clear statistics – they do <b>not</b> change the configuration, forwarding or spanning-tree, and nothing is saved.</p>
      <div class="card" style="padding:10px;margin:8px 0">${cmdHtml}</div>
      <div style="margin:6px 0"><b>Run on</b> <span id="rsN">${sel.size}</span> of ${all.length} Cisco switch(es) in ${esc(site().name)}:
        <button class="btn sm ghost" id="rsAll">Select all</button> <button class="btn sm ghost" id="rsNone">Clear</button>${sw && ids.has(sw.id) ? ' <button class="btn sm ghost" id="rsOne">Just this one</button>' : ''}</div>
      <div style="max-height:200px;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:6px">${listHtml || '<span class="muted">No Cisco switches here.</span>'}</div>
      <div style="margin-top:10px">Type the number of switches (<b id="rsNum">${sel.size}</b>) to confirm: <input type="text" id="rsConf" style="width:60px"></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Reset statistics', cls: 'danger', onClick: bg => {
      const n = sel.size;
      if (!n) { toast('Pick at least one switch.', { err: true }); return false; }
      if ($('#rsConf', bg).value.trim() !== String(n)) { toast(`Type ${n} to confirm.`, { err: true }); return false; }
      resetStatsRun(all.filter(s => sel.has(s.id)));
    } }],
  });
  const upd = () => { const n = sel.size; $('#rsN', m.el).textContent = n; $('#rsNum', m.el).textContent = n; };
  $$('[data-rs]', m.el).forEach(c => c.onchange = () => { c.checked ? sel.add(c.dataset.rs) : sel.delete(c.dataset.rs); upd(); });
  $('#rsAll', m.el).onclick = () => { all.forEach(s => sel.add(s.id)); $$('[data-rs]', m.el).forEach(c => c.checked = true); upd(); };
  $('#rsNone', m.el).onclick = () => { sel.clear(); $$('[data-rs]', m.el).forEach(c => c.checked = false); upd(); };
  if ($('#rsOne', m.el)) $('#rsOne', m.el).onclick = () => { sel.clear(); sel.add(sw.id); $$('[data-rs]', m.el).forEach(c => c.checked = c.dataset.rs === sw.id); upd(); };
}

/** run it: approve a reset-stats change, then per switch connect -> clearstats -> disconnect. Live log. */
async function resetStatsRun(sws) {
  const login = { username: site().loginUser ?? (defaultCred(site())?.user || ''), password: CRED.pw, enable: CRED.enable, loginKey: siteLoginKey(site()), legacy: appSettings().legacy };
  const hasLogin = CRED.pw || defaultCred()?.hasPassword || sws.every(s => credFor(s.ip)?.hasPassword);
  if (!hasLogin) { toast('Enter the username and password on the Collect page first (or save a login per switch).', { err: true }); return; }
  const log = [];
  const line = (m) => { log.push(`${new Date().toLocaleTimeString()}  ${m}`); const el = $('#rsLog'); if (el) { el.textContent = log.join('\n'); el.scrollTop = el.scrollHeight; } };
  let done = false, closeBtn;
  const m = modal({ title: `Reset statistics – ${sws.length} switch(es)`, width: 820,
    body: `<pre class="cli" id="rsLog" style="max-height:50vh;white-space:pre-wrap">Starting…</pre>`,
    buttons: [{ label: 'Close', onClick: () => { if (!done) { toast('Still running – it will finish in the background.'); } } }] });
  let r;
  try {
    r = await api('/api/change/approve', { kind: 'resetstats', siteId: site().id, siteName: site().name, dryRun: false,
      confirm: String(sws.length), rollbackMin: 0, saveAfter: false, ...login,
      summary: 'Reset statistics (clear interface + spanning-tree counters)',
      switches: sws.map(s => ({ id: s.id, ip: s.ip, hostname: s.hostname, vendor: s.vendor })) });
  } catch (e) { line('NOT STARTED: ' + e.message); done = true; return; }
  line(`Approved – audit log: ${r.dir}`);
  let ok = 0, fail = 0;
  for (const S of sws) {
    const H = S.hostname || S.ip;
    const step = (s, extra = {}) => api('/api/change/step', { id: r.id, sw: S.id, step: s, ...extra });
    try {
      line(`${H}: connecting to ${S.ip}`);
      const c = await step('connect');
      line(`${H}: logged in (${c.os})`);
      const res = await step('clearstats');
      for (const l of res.lines || []) line(`${H} ›  ${l.cmd}${l.out && l.out.trim() ? '  →  ' + l.out.trim().split('\n').join(' | ') : '  (ok)'}`);
      await step('disconnect').catch(() => {});
      if (res.ok) { ok++; line(`${H}: DONE – statistics reset`); }
      else { fail++; line(`${H}: FAILED – ${res.error || 'a command was refused'}`); }
    } catch (e) { fail++; line(`${H}: FAILED – ${e.message}`); await step('disconnect').catch(() => {}); }
  }
  try { await api('/api/change/finish', { id: r.id }); } catch (e) {}
  done = true;
  line(`Finished: ${ok} of ${sws.length} switch(es) reset${fail ? `, ${fail} failed` : ''}.`);
  toast(`Statistics reset on ${ok} of ${sws.length} switch(es)${fail ? `, ${fail} failed` : ''}.`, fail ? { err: true } : {});
}
