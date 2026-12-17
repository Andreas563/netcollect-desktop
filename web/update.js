/* ============================== One-click update (desktop app) ============================== */
// The program asks GitHub for the newest release (on start and every 6 hours, can be turned off).
// When there is one, an "Update" button appears in the header: one click downloads it, the program checks
// the SHA-256 and the release signature, installs it silently and NETCOLLECT opens again on the new version.
const UPD = { st: null, check: null, busy: false, timer: 0 };

function updButton() {
  const c = UPD.check, hdr = document.querySelector('.hdr-right');
  let b = document.getElementById('btnUpdate');
  const show = APP && APP.desktop && c && c.available && c.ready;
  if (!show) { if (b) b.remove(); return; }
  if (!b && hdr) { b = document.createElement('button'); b.id = 'btnUpdate'; b.className = 'btn sm primary'; b.style.marginRight = '8px'; hdr.prepend(b); b.onclick = () => startUpdate(); }
  if (b) { b.textContent = `⬆ Update to ${c.latest}`; b.title = `NETCOLLECT Desktop ${c.latest} is available (you have ${c.current}). One click: download, verify and install – NETCOLLECT opens again by itself.`; }
}

async function updCheck(auto) {
  try {
    const r = await api('/api/update/check', { auto: !!auto });
    if (!r.skipped) UPD.check = r;
  } catch (e) {
    if (!auto) throw e;
  }
  updButton();
  return UPD.check;
}

async function startUpdate() {
  if (UPD.busy) return;
  const c = UPD.check;
  if (!c || !c.available) return;
  // the same checks as Quit – only asked when something would be lost or stopped
  if (P.sites.some(layoutDirty) && !await confirmBox('Unsaved layout', 'You have layout changes that are not saved. Update anyway and lose them?', 'Update', true)) return;
  if (JOB.cur && JOB.snap?.state === 'running' && !await confirmBox('Update', 'A job is still running. Stop it and update now?', 'Update', true)) return;
  if (c.kind !== 'nsis' && !await confirmBox('Update', `This copy of NETCOLLECT was not installed with the Setup (MSI or portable), so it cannot replace itself. The verified Setup for ${esc(c.latest)} will be downloaded and its folder opened.`, 'Download')) return;
  UPD.busy = true;
  save(true);
  const m = modal({ title: `Updating to ${c.latest}`, body: '<div id="updProg" style="min-width:340px">Starting…</div>', buttons: [] });
  const paint = s => {
    const el = document.getElementById('updProg'); if (!el) return;
    const pct = s.total ? Math.floor(100 * s.done / s.total) : 0;
    el.innerHTML = s.phase === 'downloading' ? `Downloading… ${pct}%<div style="height:6px;background:var(--border);border-radius:3px;margin-top:8px"><div style="height:6px;width:${pct}%;background:var(--accent);border-radius:3px"></div></div>`
      : s.phase === 'verifying' ? 'Checking the download (SHA-256' + (s.signed ? ' and signature' : '') + ')…'
      : s.phase === 'installing' ? 'Verified. Installing – NETCOLLECT closes now and opens again on the new version in a few seconds.'
      : s.phase === 'downloaded' ? 'Verified Setup downloaded – the folder is open. Run it to install.' : esc(s.phase);
  };
  try {
    await api('/api/update/install', {});
    for (;;) {
      await new Promise(r => setTimeout(r, 400));
      let s;
      try { s = await api('/api/update'); } catch (e) { if (UPD.st?.phase === 'installing') return; throw e; } // the program has gone: installer is running
      UPD.st = s; paint(s);
      if (s.phase === 'error') throw new Error(s.error);
      if (s.phase === 'downloaded') { UPD.busy = false; setTimeout(() => m.close(), 6000); return; }
      if (s.phase === 'installing') { document.title = 'NETCOLLECT – updating…'; }
    }
  } catch (e) {
    m.close(); UPD.busy = false;
    toast('Update failed: ' + esc(e.message), { err: true, ms: 12000 });
  }
}

function updCardHtml() {
  const s = UPD.st || {}, c = UPD.check;
  const kind = s.kind === 'nsis' ? 'Setup (per user) – updates install silently' : 'MSI or portable – the verified Setup is downloaded for you to run';
  return `<div class="card" id="updCard" style="margin-top:14px"><h3 style="margin-top:0">Updates</h3>
    <div class="kv"><div>This version</div><div>${esc(APP.version)}</div>
      <div>Newest</div><div id="updLatest">${c ? (c.available ? `<b>${esc(c.latest)}</b> available${c.ready === false ? ` <span style="color:var(--amber)">– ${esc(c.problem || 'cannot be installed automatically')}</span>` : ''}` : `${esc(c.latest)} – up to date`) : '<span class="muted">not checked yet</span>'}</div>
      <div>Installed as</div><div>${esc(kind)}</div>
      <div>Checks</div><div>${s.signed ? 'Release signature (Ed25519, key built into this program) + SHA-256' : '<span style="color:var(--amber)">SHA-256 only – this build has no update signing key</span>'}; only from github.com/${esc(s.repo || '')}${c?.source && c.source !== s.repo ? ` (this check: ${esc(c.source)})` : ''}</div></div>
    <label class="chk setrow"><input type="checkbox" id="updAuto" ${s.auto !== false ? 'checked' : ''}><span>Check for updates automatically<div class="muted" style="font-size:11.5px">On start and every 6 hours. Asks api.github.com only – nothing about your network is sent.</div></span></label>
    <div class="form" style="margin-top:8px"><label>GitHub token</label><div class="row"><input type="password" id="updTok" placeholder="${s.hasToken ? 'saved (encrypted with Windows DPAPI) – type to replace' : 'not needed – releases come from the public releases repository'}" autocomplete="off" style="flex:1">
      <button class="btn sm" id="updTokSave">Save</button>${s.hasToken ? '<button class="btn sm ghost" id="updTokDel">Remove</button>' : ''}</div></div>
    <p class="muted" style="font-size:12px">Optional. Updates come from the public repository that holds only the release files, so no login is needed. A token (fine-grained, only netcollect-desktop, <b>Contents: Read-only</b>) is only used as a fallback to read the private source repository.</p>
    <div class="row"><button class="btn sm" id="updCheck">Check now</button>${c?.available && c.ready ? `<button class="btn sm primary" id="updNow">⬆ Update to ${esc(c.latest)}</button>` : ''}${c?.url ? ` <a href="#" id="updNotes" class="muted" style="font-size:12px">release notes</a>` : ''}</div>
  </div>`;
}
function bindUpdCard(pg) {
  const card = $('#updCard', pg); if (!card) return;
  const redraw = () => { card.outerHTML = updCardHtml(); bindUpdCard(pg); };
  $('#updAuto', card).onchange = e => api('/api/update', { auto: e.target.checked }).then(s => { UPD.st = s; });
  $('#updTokSave', card).onclick = () => { const t = $('#updTok', card).value.trim(); if (!t) return;
    api('/api/update', { token: t }).then(s => { UPD.st = s; toast('Token saved.'); redraw(); }).catch(e => toast(esc(e.message), { err: true })); };
  if ($('#updTokDel', card)) $('#updTokDel', card).onclick = () => api('/api/update', { token: '' }).then(s => { UPD.st = s; redraw(); });
  $('#updCheck', card).onclick = async e => { e.target.disabled = true; e.target.textContent = 'Checking…';
    try { await updCheck(false); } catch (er) { toast(esc(er.message), { err: true, ms: 9000 }); } redraw(); };
  if ($('#updNow', card)) $('#updNow', card).onclick = () => startUpdate();
  if ($('#updNotes', card)) $('#updNotes', card).onclick = e => { e.preventDefault();
    modal({ title: `NETCOLLECT Desktop ${UPD.check.latest}`, body: `<pre style="white-space:pre-wrap;max-height:60vh;overflow:auto;font-size:12px">${esc(UPD.check.notes || 'No release notes.')}</pre>`, width: 720 }); };
}

if (APP && APP.desktop) {
  const _renderSettings = renderSettings;
  renderSettings = function (pg) {
    _renderSettings(pg);
    pg.insertAdjacentHTML('beforeend', updCardHtml());
    bindUpdCard(pg);
    api('/api/update').then(s => { UPD.st = s; if (ui.tab === 'settings' && $('#updCard', pg)) { $('#updCard', pg).outerHTML = updCardHtml(); bindUpdCard(pg); } }).catch(() => { });
  };
  setTimeout(() => {
    api('/api/update').then(s => { UPD.st = s; }).catch(() => { });
    updCheck(true);
    UPD.timer = setInterval(() => updCheck(true), 6 * 3600 * 1000);
  }, 8000);
}
