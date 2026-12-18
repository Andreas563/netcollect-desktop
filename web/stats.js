/* ============================== Reset statistics ==============================
   Zeroes the interface counters and the spanning-tree BPDU / topology-change counters, so you get a
   fresh view to find bad ports and rogue switches. Cisco IOS / NX-OS, ArubaOS-Switch, AOS-CX and H3C / HPE Comware.
   Two steps, like Push VLANs: pick the switches, then review the exact lines for every switch and
   approve (tick + type the number of switches). The reviewed lines are sent to the backend, which
   only accepts them if they are exactly its own list for the switch's OS (guard::reset_stats_cmds) and
   refuses to run if the switch reports another OS when connected. Only counters are cleared: no
   configuration change, nothing is saved, so there is no rollback. */

// which switches this works on (desktop app, a Cisco / ArubaOS-Switch / AOS-CX switch with a management IP)
const RESET_VENDORS = ['cisco', 'aruba', 'arubacx', 'comware'];
function resetStatsOk(sw) { return APP && sw && sw.ip && RESET_VENDORS.includes(sw.vendor) && (!sw.kind || sw.kind === 'switch'); }

/* The commands per OS - the same table as guard::reset_stats_cmds on the backend, which refuses anything else.
   "clear spanning-tree detected-protocols" is never used (it forces a spanning-tree re-negotiation and can
   disrupt traffic). */
const RESET_CMDS = {
  ios: [['clear counters', 'interface counters (errors, drops, input/output)'], ['clear spanning-tree counters', 'spanning-tree BPDU and topology-change counters']],
  nxos: [['clear counters interface all', 'interface counters (errors, drops, input/output)'], ['clear spanning-tree counters', 'spanning-tree BPDU and topology-change counters']],
  aruba: [['clear statistics global', 'port counters on all ports'], ['spanning-tree clear-debug-counters', 'spanning-tree debug counters (BPDUs, TCNs, topology changes)']],
  arubacx: [['clear interface statistics global', 'interface counters for all sessions (the plain form only clears your own CLI view)'], ['clear spanning-tree statistics', 'spanning-tree BPDU statistics']],
  comware: [['reset counters interface', 'interface counters on all interfaces (errors, drops, input/output)'], ['reset stp', 'spanning-tree BPDU and topology-change statistics']],
};
/* the quick check right after a reset: read-only, only the commands whose counters were just cleared */
const RESET_CHECK = {
  ios: ['show interfaces', 'show spanning-tree detail'],
  nxos: ['show interfaces', 'show spanning-tree detail'],
  aruba: ['show interfaces', 'show spanning-tree detail'],
  arubacx: ['show interface', 'show spanning-tree detail'],
  comware: ['display interface', 'display stp'],
};
const RESET_OS_NAME = { ios: 'Cisco IOS', nxos: 'Cisco NX-OS', aruba: 'ArubaOS-Switch', arubacx: 'AOS-CX', comware: 'Comware' };
const resetOs = S => S.vendor === 'cisco' ? pushOs(S) : S.vendor;
const resetCmds = S => (RESET_CMDS[resetOs(S)] || []).map(x => x[0]);

/** every line for this switch, as reviewed: '!' lines are notes, the rest is sent */
function resetScript(S) {
  const os = resetOs(S), cmds = RESET_CMDS[os] || [];
  const out = [`! ${RESET_OS_NAME[os] || os} - counters only: no configuration change, nothing is saved`];
  for (const [c, d] of cmds) {
    out.push(`! ${d}`);
    out.push(c);
    if (os === 'ios' && c === 'clear counters') out.push('!   the switch asks "[confirm]" - answered with Enter');
    if (os === 'arubacx' && c.endsWith(' global')) out.push('!   the switch asks "Continue (y/n)?" - answered y');
  }
  out.push('! afterwards a quick read-only check (nothing is changed), these should now show zero or near-zero counters:');
  for (const c of RESET_CHECK[os] || []) out.push(`!   ${c}`);
  if (os === 'aruba' || os === 'arubacx') out.push(`! if this release only accepts a line in configuration mode: ${os === 'aruba' ? 'configure' : 'configure terminal'} -> the same line -> end (nothing is configured)`);
  if (os === 'ios' || os === 'nxos') out.push(`! the OS comes from the collected data - if the switch turns out to run ${os === 'ios' ? 'NX-OS' : 'IOS'}, nothing is run`);
  return out;
}
const resetScriptHtml = lines => lines.map(l => l.startsWith('!') ? `<span class="muted">${esc(l)}</span>` : `<b>${esc(l)}</b>`).join('\n');

/** step 1 - pick the switches.
    `sw`     – optional device the button was pressed on (pre-selected, gets a "Just this one" shortcut)
    `preSel` – optional switch ids to pre-tick (e.g. the ones selected in the Devices table) */
function resetStatsDialog(sw, preSel) {
  const all = siteSw().filter(resetStatsOk).sort((a, b) => (a.hostname || '').localeCompare(b.hostname || ''));
  if (!all.length) { toast('No Cisco, ArubaOS-Switch, AOS-CX or Comware switches with a management IP in this site.', { err: true }); return; }
  const ids = new Set(all.map(s => s.id));
  let start = [];
  if (preSel && preSel.length) start = preSel.filter(id => ids.has(id));
  else if (sw && ids.has(sw.id)) start = [sw.id];
  const sel = new Set(start);
  const listHtml = all.map(s => `<label class="chk" style="display:block"><input type="checkbox" data-rs="${s.id}" ${sel.has(s.id) ? 'checked' : ''}> ${esc(s.hostname || s.ip)} <span class="mono muted">${esc(s.ip)}</span> <span class="muted">· ${esc(RESET_OS_NAME[resetOs(s)] || s.vendor)}</span></label>`).join('');
  const m = modal({
    title: 'Reset statistics – pick switches', width: 760, body: `
      <p style="margin-top:0">Zeroes the interface and spanning-tree counters so you get a fresh view to spot bad ports and rogue switches. Only counters are cleared – <b>no configuration change</b>, forwarding and spanning-tree keep running, and nothing is saved. Works on Cisco IOS / NX-OS, ArubaOS-Switch, AOS-CX and H3C / HPE Comware.</p>
      <div style="margin:6px 0"><b><span id="rsN">${sel.size}</span></b> of ${all.length} switch(es) in ${esc(site().name)} selected:
        <button class="btn sm ghost" id="rsAll">Select all</button> <button class="btn sm ghost" id="rsNone">Clear</button>${sw && ids.has(sw.id) ? ' <button class="btn sm ghost" id="rsOne">Just this one</button>' : ''}</div>
      <div style="max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:6px">${listHtml}</div>
      <p class="muted" style="margin-bottom:0">Next you review the exact commands for each switch before anything runs.</p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Review commands…', cls: 'primary', onClick: () => {
      if (!sel.size) { toast('Pick at least one switch.', { err: true }); return false; }
      resetStatsReview(all.filter(s => sel.has(s.id)));
    } }],
  });
  const upd = () => { $('#rsN', m.el).textContent = sel.size; };
  $$('[data-rs]', m.el).forEach(c => c.onchange = () => { c.checked ? sel.add(c.dataset.rs) : sel.delete(c.dataset.rs); upd(); });
  $('#rsAll', m.el).onclick = () => { all.forEach(s => sel.add(s.id)); $$('[data-rs]', m.el).forEach(c => c.checked = true); upd(); };
  $('#rsNone', m.el).onclick = () => { sel.clear(); $$('[data-rs]', m.el).forEach(c => c.checked = false); upd(); };
  if ($('#rsOne', m.el)) $('#rsOne', m.el).onclick = () => { sel.clear(); sel.add(sw.id); $$('[data-rs]', m.el).forEach(c => c.checked = c.dataset.rs === sw.id); upd(); };
}

/** step 2 - the review: every line for every switch. Approval = tick + type the number of switches (as on Push VLANs). */
function resetStatsReview(sws) {
  const n = sws.length;
  modal({ title: `Review the reset – ${n} switch${n > 1 ? 'es' : ''}`, width: 900, body: `
    <p style="margin-top:0">These are the exact lines sent to each switch, one switch after the other. Bold lines are sent; grey lines are notes.</p>
    ${sws.map(S => `<h4 style="margin:12px 0 4px">${esc(S.hostname || S.ip)} <span class="mono muted">${esc(S.ip)}</span> <span class="muted">${esc(RESET_OS_NAME[resetOs(S)] || S.vendor)}</span></h4>
      <pre class="cli" style="max-height:none;white-space:pre-wrap">${resetScriptHtml(resetScript(S))}</pre>`).join('')}
    <label class="chk" style="margin-top:10px"><input type="checkbox" id="rsRead"> I have read the commands for all ${n} switch${n > 1 ? 'es' : ''}</label>
    <div style="margin-top:8px">Type <b>${n}</b> (the number of switches) to approve: <input type="text" id="rsConf" style="width:60px"></div>`,
    buttons: [{ label: 'Back', onClick: () => { resetStatsDialog(null, sws.map(s => s.id)); } }, { label: `Reset statistics on ${n} switch${n > 1 ? 'es' : ''}`, cls: 'danger', onClick: bg => {
      if (!$('#rsRead', bg).checked || $('#rsConf', bg).value.trim() !== String(n)) { toast(`Tick the box and type ${n}.`, { err: true }); return false; }
      resetStatsRun(sws);
    } }] });
}

/** run it: approve a reset-stats change with the reviewed lines, then per switch connect -> clearstats -> disconnect. Live log. */
async function resetStatsRun(sws) {
  const login = { username: site().loginUser ?? (defaultCred(site())?.user || ''), password: CRED.pw, enable: CRED.enable, loginKey: siteLoginKey(site()), legacy: appSettings().legacy };
  const hasLogin = CRED.pw || defaultCred()?.hasPassword || sws.every(s => credFor(s.ip)?.hasPassword);
  if (!hasLogin) { toast('Enter the username and password on the Collect page first (or save a login per switch).', { err: true }); return; }
  const log = [];
  const line = (m) => { log.push(`${new Date().toLocaleTimeString()}  ${m}`); const el = $('#rsLog'); if (el) { el.textContent = log.join('\n'); el.scrollTop = el.scrollHeight; } };
  let done = false;
  modal({ title: `Reset statistics – ${sws.length} switch(es)`, width: 820,
    body: `<pre class="cli" id="rsLog" style="max-height:50vh;white-space:pre-wrap">Starting…</pre>`,
    buttons: [{ label: 'Close', onClick: () => { if (!done) { toast('Still running – it will finish in the background.'); } } }] });
  let r;
  try {
    r = await api('/api/change/approve', { kind: 'resetstats', siteId: site().id, siteName: site().name, dryRun: false,
      confirm: String(sws.length), rollbackMin: 0, saveAfter: false, ...login,
      summary: 'Reset statistics (clear interface + spanning-tree counters)',
      switches: sws.map(s => ({ id: s.id, ip: s.ip, hostname: s.hostname, vendor: s.vendor, commands: resetCmds(s) })) });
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
      if (res.ok) {
        // quick check-collect: read only the counters that were just cleared and keep them in the app
        const cmds = RESET_CHECK[c.os] || [];
        if (cmds.length) {
          line(`${H}: check after reset (read-only): ${cmds.join(', ')}`);
          try {
            const t = (await step('show', { cmds })).text;
            const after = Parser.parse(t, H + '.txt');
            for (const l of resetCheckSummary(after)) line(`${H}:   ${l}`);
            resetApplyCheck(S, after); save();
          } catch (e) { line(`${H}: check after reset failed (the reset itself worked): ${e.message}`); }
        }
      }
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

/** what the check-collect saw, in a few lines: interface errors and spanning-tree counters */
function resetCheckSummary(d) {
  const out = [];
  const ifs = Object.values(d.ifs || {}).filter(o => o.inErrors != null || o.crc != null || o.outErrors != null || o.rxPkts != null);
  if (ifs.length) {
    const sum = f => ifs.reduce((a, o) => a + (+o[f] || 0), 0);
    const crc = sum('crc'), ie = sum('inErrors'), oe = sum('outErrors');
    const left = ifs.filter(o => (o.crc || 0) + (o.inErrors || 0) + (o.outErrors || 0) > 0).map(o => o.port);
    out.push(`interfaces: ${ifs.length} read – CRC ${crc}, input errors ${ie}, output errors ${oe}${left.length ? ` (already counting again on ${left.slice(0, 8).join(', ')}${left.length > 8 ? ' …' : ''})` : ' – all zero'}`);
  } else out.push('interfaces: no counters in the output (this switch does not list them here)');
  const ins = Object.entries(d.stp?.instances || {});
  for (const [id, I] of ins.filter(([, I]) => I.tcCount != null).slice(0, 6)) {
    const ps = Object.values(I.ports || {});
    const rx = ps.reduce((a, p) => a + (+p.bpduRx || 0), 0), tcn = ps.reduce((a, p) => a + (+p.tcnRx || 0), 0);
    out.push(`spanning-tree ${id}: topology changes ${I.tcCount ?? '?'}${I.tcLast ? ` (last ${I.tcLast} ago)` : ''}${ps.some(p => p.bpduRx != null) ? `, BPDUs received ${rx}, TCNs received ${tcn}` : ''}${I.tcCount > 50 ? ' – still high: this switch probably does not clear it (it counts since boot)' : ''}`);
  }
  if (ins.length > 6) out.push(`spanning-tree: ${ins.length - 6} more instance(s) read`);
  if (!ins.length) out.push('spanning-tree: no instances in the output');
  return out;
}
/** keep the fresh counters in the app (interface counters / flags, spanning-tree counters) - nothing else is touched */
function resetApplyCheck(S, d) {
  if (!S || !S.data) return;
  const IF = ['rxPkts', 'txPkts', 'rxBytes', 'txBytes', 'inErrors', 'outErrors', 'crc', 'txDrops', 'rxDrops', 'flags', 'sev'];
  S.data.ifs ||= {};
  for (const [k, o] of Object.entries(d.ifs || {})) {
    const t = S.data.ifs[k]; if (!t) continue;
    for (const f of IF) if (f in o) t[f] = o[f];
  }
  for (const [id, I] of Object.entries(d.stp?.instances || {})) {
    const T = S.data.stp?.instances?.[id]; if (!T) continue;
    for (const f of ['tcCount', 'tcLast', 'tcLastSec', 'tcFrom']) if (I[f] != null && I[f] !== '') T[f] = I[f];
    for (const [k, p] of Object.entries(I.ports || {})) {
      const q = T.ports?.[k]; if (!q) continue;
      for (const f of ['bpduTx', 'bpduRx', 'tcnTx', 'tcnRx']) if (p[f] != null) q[f] = p[f];
    }
  }
  S.data.statsResetAt = new Date().toISOString();
}
