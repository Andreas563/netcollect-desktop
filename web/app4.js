/* ============================== Desktop program: collect via Windows OpenSSH ============================== */
async function api(path, body) {
  const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-STP-Token': APP.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = { error: t }; }
  if (!r.ok) throw new Error((j && j.error) || r.statusText);
  return j;
}
const JOB = { cur: null, snap: null, outSeen: 0, logSeen: 0, log: [], scan: null, emptyBefore: new Set(), info: null, profiles: null };
const CRED = { pw: '', enable: '', community: '' };   // memory only – never saved
function appSettings() { P.settings ||= {}; const s = P.settings; s.username ??= ''; s.parallel ??= 6; s.legacy ??= true; s.autoCollect ??= true; s.tryUnknown ??= false; s.saveLogin ??= true; s.sshClient ??= 'auto'; return s; }

/* ---------- saved logins (encrypted by the program in its local vault; the page only sees user names) ---------- */
function loadCreds() { if (!APP) return Promise.resolve(); return api('/api/creds').then(c => { JOB.creds = c; }).catch(() => { }); }
const credKey = k => String(k || '').trim().toLowerCase();
const credFor = ip => ip ? (JOB.creds || []).find(c => c.key && credKey(c.key) === credKey(ip)) : undefined;
/** the default login of a site: its own ("site-<id>"), one shared with another site, or "" = the shared default of older projects */
const siteLoginKey = (s = site()) => s.loginKey ?? '';
const defaultCred = (s = site()) => (JOB.creds || []).find(c => c.key === siteLoginKey(s));
const ownSiteKey = (s = site()) => 'site-' + s.id;
function loginKeyLabel(k) {
  if (k === '') return 'Shared default login (older sites)';
  const st = P.sites.find(x => 'site-' + x.id === k); return st ? `Default login of “${st.name}”` : null;
}
function loginLabel(sw) {
  const c = credFor(sw.ip), d = defaultCred(P.sites.find(x => x.id === sw.siteId) || site());
  if (c) return `<span class="badge info">own login</span> ${esc(c.user)}`;
  if (d) return `<span class="muted">default</span> ${esc(d.user)}`;
  return '<span class="muted">none saved</span>';
}
function loginDialog(sw, after) {
  if (!sw?.ip) return toast('Set a management IP first.', { err: true });
  const c = credFor(sw.ip);
  modal({ title: `Login for ${sw.hostname} (${sw.ip})`, body: `<p class="muted" style="margin-top:0">A login set here is used for this switch instead of the default login – for collecting and for SSH. It is stored encrypted with Windows DPAPI for your Windows user only, and never shown again.</p>
    <div class="form"><label>Username</label><input type="text" id="lgUser" value="${esc(c?.user || '')}" autocomplete="off">
    <label>Password</label><input type="password" id="lgPw" placeholder="${c?.hasPassword ? 'saved – leave empty to keep' : ''}" autocomplete="new-password">
    <label>Enable password</label><input type="password" id="lgEn" placeholder="${c?.hasEnable ? 'saved – leave empty to keep' : 'optional'}" autocomplete="new-password"></div>`,
    buttons: [...(c ? [{ label: 'Use default login', cls: 'danger', onClick: () => { api('/api/creds', { key: sw.ip, remove: true }).then(x => { JOB.creds = x; refreshAfterCreds(after); }); } }] : []), { label: 'Cancel' },
      { label: 'Save', cls: 'primary', onClick: bg => {
        const u = $('#lgUser', bg).value.trim(), pw = $('#lgPw', bg).value, en = $('#lgEn', bg).value;
        if (!u || (!pw && !c?.hasPassword)) { toast('Username and password are required.', { err: true }); return false; }
        api('/api/creds', { key: sw.ip, username: u, password: pw, enable: en, keep: true }).then(x => { JOB.creds = x; toast('Login saved (encrypted).'); refreshAfterCreds(after); }).catch(e => toast(esc(e.message), { err: true }));
      } }] });
}
function refreshAfterCreds(after) { if (after) after(); else if (ui.tab === 'topology') renderPanel(); else renderMain(); }
function openSsh(sw) {
  if (!sw?.ip) return toast('This device has no management IP – set one in the side panel first.', { err: true });
  if (APP) {
    const how = { own: 'its own login', 'own+default-password': 'its own username and the default password', 'own-user': 'its own username – type the password', default: 'the default login', none: 'no saved login – type it' };
    api('/api/ssh', { ip: sw.ip, client: appSettings().sshClient, loginKey: siteLoginKey(P.sites.find(x => x.id === sw.siteId) || site()) }).then(r => toast(`Opening SSH to ${esc(sw.hostname)} in ${esc(r.client)}${r.user ? ` as <b>${esc(r.user)}</b>` : ''} – ${how[r.login] || 'saved login'}.`)).catch(e => toast(esc(e.message), { err: true }));
  } else {
    location.href = 'ssh://' + encodeURIComponent(sw.ip);
    toast(`Opening ssh://${esc(sw.ip)} – handled by SecureCRT or your default SSH app.`);
  }
}

/* ---------- unknown switches outside the scanned subnets ---------- */
function showPendingRogue(tries = 0) {
  if (!PENDING.length) return;
  if ($('.modal-bg')) { if (tries < 30) setTimeout(() => showPendingRogue(tries + 1), 2000); return; }
  const list = PENDING.slice();
  modal({ title: `${list.length} switch${list.length > 1 ? 'es' : ''} found via LLDP that the scan did not find`, width: 760, body: `<p style="margin-top:0">Your switches see these neighbours via LLDP, but they were not found by the subnet scan (or are not in the inventory). Collect them too, add them to the drawing without collecting, or ignore them.</p>
    ${APP ? `<p class="muted" style="font-size:12.5px">“Collect selected” logs in with the site's login (or their own saved login). Switches without a management IP are added to the drawing but cannot be collected – set their IP first.</p>` : ''}
    <div class="tbl-wrap" style="max-height:360px"><table class="t"><thead><tr><th></th><th>Name / chassis</th><th>Mgmt IP</th><th>Seen from</th><th>Site</th></tr></thead><tbody>
    ${list.map((x, i) => `<tr><td><input type="checkbox" data-rg="${i}" checked></td><td>${esc(x.name)}${x.platform ? `<div class="muted" style="font-size:11.5px">${esc(x.platform)}</div>` : ''}</td><td class="mono">${esc(x.ip || 'unknown')}</td><td>${esc(x.from)} <span class="mono">${esc(x.port)}</span></td><td>${esc(P.sites.find(s => s.id === x.sid)?.name || '')}</td></tr>`).join('')}
    </tbody></table></div>`,
    buttons: [{ label: 'Ignore all', cls: 'danger', onClick: () => decideRogue(list, list.map(() => false), true) }, { label: 'Decide later', onClick: () => { for (const x of PENDING) ROGUE_LATER.add(x.sid + '|' + x.key); PENDING.length = 0; } },
      { label: 'Add to drawing', onClick: bg => decideRogue(list, list.map((_, i) => $(`[data-rg="${i}"]`, bg).checked), false) },
      ...(APP ? [{ label: 'Collect selected', cls: 'primary', onClick: bg => decideRogue(list, list.map((_, i) => $(`[data-rg="${i}"]`, bg).checked), false, true) }] : [])] });
}
function decideRogue(list, picks, ignoreRest, collect) {
  const touched = new Set();
  list.forEach((x, i) => {
    const st = P.sites.find(s => s.id === x.sid); if (!st) return; touched.add(st.id);
    if (picks[i]) (st.rogueAccepted ||= []).push(x.key); else if (ignoreRest) (st.rogueIgnored ||= []).push(x.key);
  });
  PENDING.length = 0;
  for (const sid of touched) relink(sid);
  PENDING.length = 0;
  save(); render();
  const n = picks.filter(Boolean).length; if (n && !collect) toast(`${n} unknown switch(es) added to the drawing.`);
  if (collect && n) {
    const picked = list.filter((_, i) => picks[i]);
    const bySite = {};
    for (const x of picked) {
      const sw = siteSw(x.sid).find(s => rogueKey({ sysName: s.hostname, chassisMac: s.mac }) === x.key || (x.ip && s.ip === x.ip));
      if (sw && sw.ip) (bySite[x.sid] ||= []).push(sw);
    }
    const sids = Object.keys(bySite);
    if (!sids.length) return toast('None of the accepted switches has a management IP – set one in the side panel to collect them.', { err: true });
    const keep = P.activeSiteId; P.activeSiteId = sids[0];
    startCollect(bySite[sids[0]]);
    P.activeSiteId = keep;
    const skipped = picked.length - bySite[sids[0]].length;
    toast(`Collecting ${bySite[sids[0]].length} accepted switch(es) with the last login${skipped ? ` – ${skipped} without IP were only added` : ''}.`);
  }
}

/* ---------- Discovered switches: LLDP neighbours that are not in the site yet, listed live beside the collect list.
   Each one can be collected right away (queued while a job runs), with another IP or its own login, added to the
   drawing without collecting, or ignored. Replaces the pop-up at the end of a collection on the Collect page. ---------- */
JOB.queue = [];   // switches waiting for the running job to finish: { id, sid }
const discId = x => x.sid + '|' + x.key;
const discList = (sid = site().id) => PENDING.filter(x => x.sid === sid);
function discIp(x) { ui.discIp ||= {}; return ui.discIp[discId(x)] ?? x.ip ?? ''; }
const discFind = id => PENDING.find(x => discId(x) === id);
function discLoginBtn(ip) { const c = credFor(ip); return `<button class="btn sm ${c ? 'on' : ''}" data-dlogin title="${ip ? 'Own login for this switch – when it differs from the default login' : 'Set the IP first'}" ${ip ? '' : 'disabled'}>${icon('creds')}<span>${c ? 'own: ' + esc(c.user) : 'default login'}</span></button>`; }
function paintDiscovered(force) {
  const box = $('#discCard'); if (!box) return;
  const s = site(), list = discList(), busy = JOB.snap?.state === 'running';
  const queued = JOB.queue.filter(q => q.sid === s.id).map(q => swById(q.id)).filter(Boolean);
  const sig = list.map(discId).join(',') + '#' + queued.map(x => x.id).join(',') + '#' + (busy ? 1 : 0) + '#' + (JOB.creds || []).map(c => c.key + c.user).join(',');
  if (!force && box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  // keep the field being typed in (the list can grow while you type)
  const fa = document.activeElement, focusId = box.contains(fa) && fa.matches('[data-dip]') ? fa.closest('[data-dk]').dataset.dk : null, caret = focusId ? fa.selectionStart : 0;
  ui.discSeen ||= new Set();
  const withIp = list.filter(x => discIp(x).trim()).length;
  box.innerHTML = `<div class="disc-top"><h3 style="margin:0">Discovered switches ${list.length ? `<span class="badge info">${list.length}</span>` : ''}</h3>${busy ? '<span class="disc-live" title="Updated while the job runs"><span class="spin"></span>live</span>' : ''}</div>
    <p class="muted disc-lead">Neighbours your switches see via LLDP that are not in this site yet. Collect them now – change the IP or set their own login first if it differs.</p>
    ${list.length > 1 ? `<div class="row" style="gap:6px;margin-bottom:4px"><button class="btn sm primary" id="dAll" ${withIp ? '' : 'disabled'} title="Collect every discovered switch that has an IP">${busy ? 'Queue all' : 'Collect all'}${withIp && withIp < list.length ? ` (${withIp})` : ''}</button><button class="btn sm" id="dAddAll">Add all to drawing</button><button class="btn sm ghost" id="dIgnAll" style="margin-left:auto">Ignore all</button></div>` : ''}
    <div class="disc-list">${list.map(x => {
      const id = discId(x), ip = discIp(x).trim(), fresh = !ui.discSeen.has(id); ui.discSeen.add(id);
      return `<div class="disc-item${ip ? '' : ' noip'}${fresh ? ' fresh' : ''}" data-dk="${esc(id)}">
        <div class="disc-head"><span class="disc-name" title="${esc(x.name)}">${esc(x.name)}</span><button class="btn sm ghost icon-only" data-dign title="Ignore – not asked about again" aria-label="Ignore">✕</button></div>
        <div class="disc-meta">${x.platform ? esc(x.platform) + '<br>' : ''}Seen from <b>${esc(x.from)}</b> port <span class="mono">${esc(x.port)}</span></div>
        <div class="disc-row"><input type="text" class="mono" data-dip value="${esc(discIp(x))}" placeholder="management IP" spellcheck="false" title="The IP to collect it on – change it if LLDP reports another address">${discLoginBtn(ip)}</div>
        ${ip ? '' : '<div class="disc-warn">LLDP sent no management IP – type it to collect this switch.</div>'}
        <div class="disc-actions"><button class="btn sm primary" data-dcol ${ip ? '' : 'disabled'} title="${busy ? 'Collected as soon as the running job finishes' : 'Collect this switch now'}">${busy ? 'Queue collect' : 'Collect'}</button><button class="btn sm" data-dadd title="Add it to the drawing without collecting">Add to drawing</button><button class="btn sm ghost" data-dssh ${ip ? '' : 'disabled'} title="Open an SSH session">SSH</button></div></div>`;
    }).join('') || `<div class="disc-empty">${icon('search')}<div>No new switches yet.</div><div class="muted">While a collection runs, LLDP neighbours that are not in this site appear here as soon as they are seen.</div></div>`}
    ${queued.length ? `<div class="disc-q"><div class="muted" style="font-size:12px;font-weight:600;margin-bottom:4px">Queued – collected when the running job finishes</div>${queued.map(w => `<div class="disc-qrow"><span class="spin"></span><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(w.hostname)}</span><span class="mono muted">${esc(w.ip)}</span><button class="btn sm ghost icon-only" data-dunq="${w.id}" title="Take it out of the queue" aria-label="Remove from queue">✕</button></div>`).join('')}</div>` : ''}
    </div>`;
  const item = el => discFind(el.closest('[data-dk]')?.dataset.dk);
  $$('[data-dip]', box).forEach(inp => {
    inp.oninput = () => { const x = item(inp); if (!x) return; ui.discIp[discId(x)] = inp.value; const card = inp.closest('[data-dk]'), ok = !!inp.value.trim();
      $('[data-dcol]', card).disabled = !ok; $('[data-dssh]', card).disabled = !ok; card.classList.toggle('noip', !ok); $('.disc-warn', card)?.remove(); };
    inp.onchange = () => { const x = item(inp); if (x) { const card = inp.closest('[data-dk]'); $('[data-dlogin]', card).outerHTML = discLoginBtn(inp.value.trim()); bindLogin(card); } };
    inp.onkeydown = e => { if (e.key === 'Enter') { const b = $('[data-dcol]', inp.closest('[data-dk]')); if (!b.disabled) b.click(); } };
  });
  const bindLogin = root => $$('[data-dlogin]', root).forEach(b => b.onclick = () => { const x = item(b); if (x) loginDialog({ hostname: x.name, ip: discIp(x).trim() }, () => paintDiscovered(true)); });
  bindLogin(box);
  $$('[data-dcol]', box).forEach(b => b.onclick = () => { const x = item(b); if (x) acceptDiscovered([x], true); });
  $$('[data-dadd]', box).forEach(b => b.onclick = () => { const x = item(b); if (x) acceptDiscovered([x], false); });
  $$('[data-dign]', box).forEach(b => b.onclick = () => { const x = item(b); if (x) ignoreDiscovered([x]); });
  $$('[data-dssh]', box).forEach(b => b.onclick = () => { const x = item(b); if (x) openSsh({ hostname: x.name, ip: discIp(x).trim(), siteId: x.sid }); });
  $$('[data-dunq]', box).forEach(b => b.onclick = () => { const w = swById(b.dataset.dunq); JOB.queue = JOB.queue.filter(q => q.id !== b.dataset.dunq); if (w) delete site().collectStatus?.[w.ip]; paintDiscovered(true); paintCollectStatus(); });
  if ($('#dAll', box)) $('#dAll', box).onclick = () => acceptDiscovered(list.filter(x => discIp(x).trim()), true);
  if ($('#dAddAll', box)) $('#dAddAll', box).onclick = () => acceptDiscovered(list, false);
  if ($('#dIgnAll', box)) $('#dIgnAll', box).onclick = async () => { if (await confirmBox('Ignore all', `Ignore ${list.length} discovered switches? They are not asked about again (the LLDP tab can review them).`, 'Ignore all', true)) ignoreDiscovered(list); };
  if (focusId) { const inp = $(`[data-dk="${CSS.escape(focusId)}"] [data-dip]`, box); if (inp) { inp.focus(); try { inp.setSelectionRange(caret, caret); } catch (e) { } } }
}
function ignoreDiscovered(items) {
  for (const x of items) { const st = P.sites.find(s => s.id === x.sid); if (st && !(st.rogueIgnored ||= []).includes(x.key)) st.rogueIgnored.push(x.key); const i = PENDING.indexOf(x); if (i >= 0) PENDING.splice(i, 1); }
  save(); paintDiscovered(true);
  toast(`${items.length} switch${items.length > 1 ? 'es' : ''} ignored.`);
}
/** accept discovered switches into the site (as LLDP-discovered devices), with the IP typed in the list, and collect them */
function acceptDiscovered(items, collect) {
  if (!items.length) return;
  for (const x of items) { const ip = discIp(x).trim(); if (ip && !isIp(ip) && !/^[A-Za-z0-9][A-Za-z0-9.\-]*$/.test(ip)) return toast(`${esc(x.name)}: “${esc(ip)}” is not a valid IP address or host name.`, { err: true }); }
  const sid = items[0].sid, st = P.sites.find(s => s.id === sid); if (!st) return;
  const before = new Set(siteSw(sid).map(s => s.id));
  for (const x of items) { if (!(st.rogueAccepted ||= []).includes(x.key)) st.rogueAccepted.push(x.key); const i = PENDING.indexOf(x); if (i >= 0) PENDING.splice(i, 1); }
  relink(sid);
  const added = [], fresh = siteSw(sid).filter(s => !before.has(s.id));
  for (const x of items) {
    const ch = String(x.chassis || '').trim().toLowerCase();
    const hit = s => rogueKey({ sysName: s.hostname, chassisMac: s.mac }) === x.key || (s.mac && s.mac === x.key) || (ch && s.lldpChassis === ch);
    const sw = fresh.find(hit) || siteSw(sid).find(hit) || (x.ip && siteSw(sid).find(s => s.ip === x.ip));
    if (!sw) continue;
    const ip = discIp(x).trim();
    if (ip && ip !== sw.ip) setIpByHand(sw, ip);
    delete ui.discIp?.[discId(x)];
    added.push(sw);
  }
  save();
  if (collect) collectOrQueue(added.filter(s => s.ip));
  else toast(`${added.length} switch${added.length === 1 ? '' : 'es'} added to the drawing.`);
  if (ui.tab === 'collect') renderMain(); else render();
}
/** collect now, or queue them when a scan / collection is running (one job at a time) */
function collectOrQueue(list) {
  if (!list.length) return toast('Set a management IP first.', { err: true });
  if (JOB.snap?.state !== 'running') return startCollect(list);
  const st = P.sites.find(s => s.id === list[0].siteId) || site(); st.collectStatus ||= {};
  let n = 0;
  for (const w of list) if (!JOB.queue.some(q => q.id === w.id)) { JOB.queue.push({ id: w.id, sid: w.siteId }); st.collectStatus[w.ip] = { status: 'queued', msg: 'collected when the running job finishes', at: new Date().toISOString() }; n++; }
  if (n) toast(`${n} switch${n > 1 ? 'es' : ''} queued – collected as soon as the running job finishes.`);
}
/** start the queued switches (of one site) once the running job has finished; true when a collection was started */
function runQueue() {
  while (JOB.queue.length) {
    const sid = JOB.queue[0].sid;
    const list = JOB.queue.filter(q => q.sid === sid).map(q => swById(q.id)).filter(w => w && w.ip);
    JOB.queue = JOB.queue.filter(q => q.sid !== sid);
    if (!list.length) continue;
    setTimeout(() => { const keep = P.activeSiteId; P.activeSiteId = sid; startCollect(list); P.activeSiteId = keep; }, 300);
    return true;
  }
  return false;
}

function appChrome() {
  $('#appBtns').innerHTML = `<span class="hdr-sep"></span><button class="btn sm ghost ${ui.tab === 'settings' ? 'on' : ''}" id="btnSettings" title="Appearance, themes, double-click, collecting and ping defaults">${icon('settings')}<span>Settings</span></button><button class="btn sm ghost ${ui.tab === 'creds' ? 'on' : ''}" id="btnCreds" title="Saved logins: see, change or delete them, and which devices use them">${icon('creds')}<span>Credentials</span></button><button class="btn sm ghost icon-only" id="btnData" title="Open the data folder (projects, collected output, scans and logs)" aria-label="Data folder">${icon('folder')}</button><button class="btn sm ghost icon-only" id="btnQuit" title="Quit NETCOLLECT (also in the tray icon)" aria-label="Quit">${icon('power')}</button>`;
  $('#btnCreds').onclick = () => go('creds');
  $('#btnSettings').onclick = () => go('settings');
  $('#btnData').onclick = () => api('/api/open', { what: 'data' }).catch(e => toast(esc(e.message), { err: true }));
  $('#btnQuit').onclick = async () => {
    if (P.sites.some(layoutDirty) && !await confirmBox('Unsaved layout', 'You have layout changes that are not saved. Quit anyway and lose them?', 'Quit', true)) return;
    if (JOB.cur && JOB.snap?.state === 'running' && !await confirmBox('Quit', 'A job is still running. Quit anyway?', 'Quit', true)) return;
    save(true); await new Promise(r => setTimeout(r, 400));
    try { await api('/api/quit', {}); } catch (e) { }
    document.body.innerHTML = '<div style="padding:40px;font:15px system-ui;color:#d8e0e8">NETCOLLECT has stopped. You can close this window.</div>';
  };
  document.title = 'NETCOLLECT' + (APP.version ? ' ' + APP.version : '');
  if (APP.version) $('#appVer').textContent = 'v' + APP.version;
  api('/api/info').then(i => { JOB.info = i; if (ui.tab === 'collect') renderMain(); }).catch(() => { });
  api('/api/profiles').then(p => { JOB.profiles = p; }).catch(() => { });
  vaultCheck().then(loadCreds);
  loadSchedule();
  setTimeout(importPending, 1500); setInterval(importPending, 60000);
  setTimeout(() => histUsage(true), 4000);   // config history above 1 GB: warn and offer a purge
}
function jobPill() {
  const s = JOB.snap; if (!s || s.state !== 'running') return '';
  const lbl = s.type === 'scan' ? `Scanning ${s.done}/${s.total}` : `Collecting ${s.done}/${s.total}`;
  return `<button class="btn sm on job-pill" onclick="go('collect')" title="Show progress"><span class="spin"></span>${lbl}</button>`;
}
function loadRuns(el) {
  if (!el) return;
  api('/api/runs').then(runs => {
    el.innerHTML = runs.length ? `<table class="ptbl">${runs.slice(0, 12).map(r => `<tr><td>${esc(r.site)}</td><td class="mono">${esc(r.run)}</td><td>${r.files} files</td>
      <td><button class="btn sm" data-reimp="${esc(r.path)}">Re-import</button> <button class="btn sm ghost" data-openrun="${esc(r.path)}">Folder</button></td></tr>`).join('')}</table>` : 'No collections yet.';
    $$('[data-reimp]', el).forEach(b => b.onclick = async () => {
      const files = await api('/api/run/load', { path: b.dataset.reimp });
      const res = files.map(f => [f.file, importText(f.text, f.file, { useHeaderSite: true })]);
      for (const s of P.sites) relink(s.id);
      save(); render(); toast(`Re-imported ${res.length} file(s).`);
    });
    $$('[data-openrun]', el).forEach(b => b.onclick = () => api('/api/open', { what: 'collected', path: b.dataset.openrun }));
  }).catch(e => { el.textContent = e.message; });
}

function renderCollect(pg) {
  const s = site(), st = appSettings(), info = JOB.info;
  const sws = siteSw().filter(x => x.ip);
  ui.collectSel ||= {};
  for (const x of sws) if (ui.collectSel[x.id] === undefined && x.kind && x.kind !== 'switch') ui.collectSel[x.id] = false;
  const snap = JOB.snap && JOB.snap.siteId === s.id ? JOB.snap : null;
  const running = JOB.snap?.state === 'running';
  const warn = info && (!info.ssh || !info.conpty);
  pg.innerHTML = `<h2>Collect · ${esc(s.name)}</h2>
    <p class="lead">The program logs in with the Windows OpenSSH client, runs <b>read-only</b> show commands only, saves the output in the data folder and updates the drawing as each switch finishes. Closing this window keeps the program running in the tray; use <b>Quit</b> to stop it.</p>
    ${warn ? `<div class="ins crit"><div class="tt">${!info.ssh ? 'Windows OpenSSH client not found' : 'Pseudo console not available'}</div><div class="dd">${!info.ssh ? 'Install it: Settings → System → Optional features → Add a feature → “OpenSSH Client”, then restart NETCOLLECT.' : 'Windows 10 version 1809 or newer is required.'}</div></div>` : ''}
    <div class="grid2">
      <div class="card"><h3>1 · Default login for “${esc(s.name)}”</h3>
        <p class="muted" style="margin-top:0;font-size:12.5px">Used for every switch in this site that has no login of its own (set those in the list below). Each site has its own default login – a new site starts empty. <a href="#" onclick="go('creds');return false">See all saved credentials →</a></p>
        <div class="form">
          <label>Use</label><select id="cLoginKey">${[ownSiteKey(s), ...(JOB.creds || []).filter(c => c.key !== ownSiteKey(s) && loginKeyLabel(c.key)).map(c => c.key)].filter((k, i, a) => a.indexOf(k) === i).map(k => { const c = (JOB.creds || []).find(x => x.key === k); return `<option value="${esc(k)}" ${siteLoginKey(s) === k ? 'selected' : ''}>${k === ownSiteKey(s) ? `This site's own login${c ? ' – ' + esc(c.user) : ' (type it below)'}` : esc(loginKeyLabel(k)) + ' – ' + esc(c?.user || '')}</option>`; }).join('')}</select>
          <label>Username</label><input type="text" id="cUser" value="${esc(s.loginUser ?? defaultCred(s)?.user ?? '')}" autocomplete="off" spellcheck="false">
          <label>Password</label><input type="password" id="cPw" value="${esc(CRED.pw)}" placeholder="${defaultCred()?.hasPassword ? 'saved – leave empty to use it' : ''}" autocomplete="new-password">
          <label>Enable password</label><input type="password" id="cEn" value="${esc(CRED.enable)}" placeholder="only if a switch lands at '>'" autocomplete="new-password">
          <label>Parallel sessions</label><input type="number" id="cPar" min="1" max="16" value="${st.parallel}" style="width:90px">
          <label></label><label class="chk"><input type="checkbox" id="cSave" ${st.saveLogin ? 'checked' : ''}>Save as default login (encrypted)</label>
          <label></label><label class="chk"><input type="checkbox" id="cLegacy" ${st.legacy ? 'checked' : ''}>Allow legacy SSH algorithms (old ProCurve / IOS: SHA-1/MD5, CBC, DH group 1/14)</label>
          <label></label><label class="chk" title="Only when SSH cannot connect (port closed, timeout, no common algorithms) – never after a wrong password"><input type="checkbox" id="cTelnet" ${s.telnetFallback ? 'checked' : ''}><span>Try telnet if SSH fails <span style="color:var(--amber)">– unencrypted: the login and the output cross the network in clear text</span> (this site only)</span></label>
          <label>SSH on double-click</label><select id="cSshClient">${[['auto', 'SecureCRT if installed, else Windows OpenSSH'], ['securecrt', 'SecureCRT'], ['openssh', 'Windows OpenSSH console']].map(([k, l]) => `<option value="${k}" ${st.sshClient === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </div>
        <p style="font-size:12.5px;margin:10px 0 4px">${defaultCred() ? `Saved default login for this site: <b>${esc(defaultCred().user)}</b> ${defaultCred().hasPassword ? '· password saved' : ''}${siteLoginKey(s) === ownSiteKey(s) ? ' <a href="#" id="cForget">forget</a>' : ` <span class="muted">(${esc(loginKeyLabel(siteLoginKey(s)) || '')})</span>`}` : '<span class="muted">No default login saved for this site.</span>'} ${(JOB.creds || []).filter(c => c.key).length ? `· ${(JOB.creds || []).filter(c => c.key).length} switch(es) with their own login` : ''}</p>
        <p class="muted" style="font-size:12px;margin-bottom:0">Logins are encrypted on this PC (AES-256 vault, see Logins page), so only your Windows user – or your vault passphrase – can open them. The page never gets a saved password back. Set a separate login per switch on the Switches tab or in the side panel. Tip: use a read-only account.</p>
      </div>
      <div class="card"><h3>2 · Find switches <span class="muted" style="font-weight:400">(optional)</span></h3>
        <div class="form">
          <label>Subnets / ranges</label><textarea id="cNets" rows="3" style="font-family:var(--mono)" placeholder="10.10.0.0/24&#10;10.10.0.1-60">${esc(s.subnets || '')}</textarea>
          <label>SNMP community</label><input type="password" id="cComm" value="${esc(CRED.community)}" placeholder="optional, read-only v2c – improves vendor detection" autocomplete="off">
          <label></label><label class="chk"><input type="checkbox" id="cTryUnknown" ${st.tryUnknown ? 'checked' : ''}>Also log in to SSH hosts whose vendor is unknown</label>
        </div>
        <div class="row" style="margin-top:10px"><button class="btn" id="cScan" ${running ? 'disabled' : ''}>Scan only</button><button class="btn primary" id="cScanCollect" ${running ? 'disabled' : ''}>Scan &amp; collect</button></div>
        <p class="muted" style="font-size:12px;margin-bottom:0">TCP/22 sweep, SSH banner, reverse DNS, ARP MAC vendor and optional SNMP sysName/sysDescr. Results are also saved as CSV in <i>scans</i>.</p>
      </div>
    </div>
    <div class="collect-split"><div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">3 · Collect from switches in this site <button class="btn sm" id="cAdd" title="Add a switch by hand – e.g. one with another IP or its own login" style="margin-left:6px;font-size:15px;line-height:1;padding:2px 9px">+</button></h3>
      <div class="row"><span class="muted" id="cSum">${sws.length} with IP</span>
      <button class="btn" id="cGo" ${running || !sws.length ? 'disabled' : ''}>Collect selected</button>
      <button class="btn primary" id="cAllBtn" ${running || !sws.length ? 'disabled' : ''} title="All switches with an IP in this site">⟳ Collect all</button>
      <button class="btn danger" id="cCancel" ${running ? '' : 'disabled'}>Cancel</button></div></div>
      ${running && JOB.snap.siteId !== s.id ? `<div class="ins warn" style="margin-top:10px"><div class="tt">A ${JOB.snap.type === 'scan' ? 'scan' : 'collection'} is running for “${esc(P.sites.find(x => x.id === JOB.snap.siteId)?.name || 'another site')}”</div><div class="dd">One job runs at a time. Collect here when it has finished (or cancel it on that site's Collect page).</div></div>` : ''}
      <div id="cProg" style="margin:10px 0 0"></div>
      <div class="tbl-wrap" style="margin-top:10px;max-height:420px"><table class="t"><thead><tr><th style="width:28px"><input type="checkbox" id="cAll"></th><th>Hostname</th><th>IP</th><th>Vendor</th><th>Login</th><th>Last collected</th><th>Status</th><th></th></tr></thead>
      <tbody>${sws.map(x => `<tr><td><input type="checkbox" data-csel="${x.id}" ${ui.collectSel[x.id] !== false ? 'checked' : ''}></td><td>${swLink(x)}${x.stub ? ' <span class="badge">LLDP discovered</span>' : ''}</td><td><input type="text" class="mono" data-cip="${x.id}" value="${esc(x.ip)}" style="width:130px;padding:2px 6px" title="Change the IP to collect this switch on its new address – an IP you type is never replaced by scans or LLDP">${x.ipManual ? ' <span class="badge" title="Set by hand – kept">✎</span>' : ''}</td><td>${x.kind && x.kind !== 'switch' ? `<span class="badge">${esc(x.kind)}</span>` : esc(VENDORS[x.vendor] || 'auto-detect')}</td>
        <td><button class="btn sm ${credFor(x.ip) ? 'on' : ''}" data-clogin="${x.id}" title="Own login for this switch">${credFor(x.ip) ? 'own: ' + esc(credFor(x.ip).user) : 'default'}</button></td>
        <td>${esc((x.data?.collected || '').replace('T', ' ').slice(0, 16))}</td><td data-cst="${esc(x.ip)}"></td><td><button class="btn sm" data-cone="${x.id}" ${running ? 'disabled' : ''} title="Collect only this switch">Collect</button></td></tr>`).join('') || `<tr><td colspan="8" class="muted" style="padding:16px">No switches with an IP yet – scan a subnet above, add them on the Switches tab, or use the LLDP tab to add neighbours.</td></tr>`}
      </tbody></table></div>
      <details style="margin-top:12px" ${ui.logClosed ?? true ? '' : 'open'} id="cLogBox"><summary style="cursor:pointer;font-weight:600">Job log <span class="muted" style="font-weight:400">– every switch and command, kept for this site</span> <button class="btn sm ghost" id="cLogClear" style="margin-left:8px">Clear log</button></summary><div id="cLog" class="joblog"></div></details>
    </div><aside class="card disc-card" id="discCard"></aside></div>
    ${scheduleCardHtml()}
    <div class="grid2" style="margin-top:16px">
      <div class="card"><h3>Read-only by design</h3>
        <p class="muted" style="margin-top:0">Every line sent to a switch passes a guard inside the program. Anything that is not on this list is refused before it reaches the SSH session, and the attempt is logged.</p>
        <pre class="mono" style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px;white-space:pre-wrap;font-size:11.5px">${esc((JOB.profiles?.guard || ['loading…']).join('\n'))}</pre>
        ${JOB.profiles ? `<details><summary class="muted" style="cursor:pointer">Exact commands per vendor</summary>${Object.keys(JOB.profiles.commands).map(v => `<p style="margin:8px 0 2px"><b>${esc(VENDORS[v] || v)}</b></p><div class="mono muted" style="font-size:11.5px">${[...JOB.profiles.paging[v], ...JOB.profiles.commands[v]].map(esc).join('<br>')}</div>`).join('')}</details>` : ''}
      </div>
      <div class="card"><h3>Program</h3>
        <div class="kv"><div>Version</div><div>${esc(APP.version)}</div><div>Data folder</div><div class="mono" style="word-break:break-all">${esc(APP.dataDir)}</div>
          <div>OpenSSH</div><div class="mono">${esc(info ? (info.ssh ? (info.sshVersion || info.ssh) : 'not found') : '…')}</div></div>
        <div class="row"><button class="btn sm" onclick="api('/api/open',{what:'data'})">Data folder</button><button class="btn sm" onclick="api('/api/open',{what:'collected'})">Collected output</button><button class="btn sm" onclick="dataFilesDialog('logs')">Logs</button></div>
        <h3>Privacy</h3>
        <p class="muted" style="font-size:12.5px;margin:0">Everything stays on this PC, in the data folder (outside OneDrive), and all of it is encrypted in a local AES-256 vault: the project and its backups, saved logins, collected configurations and their history, scans, schedules, change logs and program logs, and this window runs in its own local Edge profile without sign-in, sync or online spell-check. The program only talks to the switches you collect from (SSH), SNMP/DNS for a scan, this window on 127.0.0.1, and api.github.com to look for a new NETCOLLECT version (turn it off in Settings → Updates).</p>
        <h3>Previous collections</h3><div id="runsList" class="muted">Loading…</div>
      </div>
    </div>`;
  loadRuns($('#runsList'));
  $('#cLogBox').ontoggle = e => { ui.logClosed = !e.target.open; };
  $('#cLogClear').onclick = e => { e.preventDefault(); s.collectLog = []; save(); paintLog(); };
  paintCollectStatus(); paintLog(); paintDiscovered(true);
  const keep = () => { s.loginUser = $('#cUser').value.trim(); st.username = s.loginUser; CRED.pw = $('#cPw').value; CRED.enable = $('#cEn').value; CRED.community = $('#cComm').value;
    st.parallel = Math.max(1, Math.min(16, +$('#cPar').value || 6)); st.legacy = $('#cLegacy').checked; st.tryUnknown = $('#cTryUnknown').checked; s.subnets = $('#cNets').value;
    st.saveLogin = $('#cSave').checked; st.sshClient = $('#cSshClient').value; s.telnetFallback = $('#cTelnet').checked; save(); };
  $('#cLoginKey').onchange = e => { s.loginKey = e.target.value; s.loginUser = defaultCred(s)?.user || ''; CRED.pw = ''; save(); renderMain(); };
  $$('input,textarea,select', pg).forEach(el => { if (['cUser', 'cPw', 'cEn', 'cComm', 'cPar', 'cLegacy', 'cTelnet', 'cTryUnknown', 'cNets', 'cSave', 'cSshClient'].includes(el.id)) el.onchange = keep; });
  if ($('#cForget')) $('#cForget').onclick = e => { e.preventDefault(); api('/api/creds', { key: siteLoginKey(s), remove: true }).then(x => { JOB.creds = x; renderMain(); }); };
  $$('[data-csel]', pg).forEach(c => c.onchange = () => { ui.collectSel[c.dataset.csel] = c.checked; });
  $$('[data-cone]', pg).forEach(b => b.onclick = () => { const x = swById(b.dataset.cone); if (x) startCollect([x]); });
  $('#cAdd').onclick = () => addSwitchDialog();
  $$('[data-cip]', pg).forEach(inp => inp.onchange = () => { const x = swById(inp.dataset.cip); if (!x) return; if (setIpByHand(x, inp.value)) { save(); toast(inp.value.trim() ? `${esc(x.hostname)} will be collected on ${esc(inp.value.trim())}.` : `${esc(x.hostname)}: IP cleared.`); renderMain(); } else inp.value = x.ip || ''; });
  $('#cAll').onchange = e => { $$('[data-csel]', pg).forEach(c => { c.checked = e.target.checked; ui.collectSel[c.dataset.csel] = c.checked; }); };
  bindGoto(pg);
  $('#cGo').onclick = () => { keep(); startCollect(siteSw().filter(x => x.ip && ui.collectSel[x.id] !== false)); };
  $('#cAllBtn').onclick = () => { keep(); collectAll(); };
  $$('[data-clogin]', pg).forEach(b => b.onclick = () => loginDialog(swById(b.dataset.clogin), () => renderMain()));
  bindScheduleCard(pg);
  $('#cCancel').onclick = () => JOB.cur && api('/api/cancel', { id: JOB.cur.id });
  $('#cScan').onclick = () => { keep(); startScan(false); };
  $('#cScanCollect').onclick = () => { keep(); startScan(true); };
  bindScanResults(pg);
  updateCollectView();
}
function scanResultsHtml() {
  const r = JOB.scan;
  return `<div class="card" id="scanCard" style="margin-top:16px"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Scan result · ${r.items.length} SSH host(s)${r.live ? ` <span class="muted" style="font-weight:400">– scanning ${r.done || 0}/${r.total || '…'} addresses, the list grows as hosts are found</span>` : ''}</h3>
    <div class="row"><button class="btn" id="srAdd">Add selected to site</button><button class="btn primary" id="srAddCollect">Add &amp; collect selected</button><button class="btn ghost" id="srClose">✕</button></div></div>
    <div class="tbl-wrap" style="margin-top:10px;max-height:360px"><table class="t"><thead><tr><th></th><th>IP</th><th>Name</th><th>Vendor</th><th>Identified by</th><th>SSH banner / sysDescr</th><th>In site</th></tr></thead><tbody>
    ${r.items.map((x, i) => { const known = siteSw().find(s => s.ip === x.ip); return `<tr><td><input type="checkbox" data-sr="${i}" ${x.checked ? 'checked' : ''}></td><td class="mono">${esc(x.ip)}</td><td>${esc(x.hostname || x.dns || '')}</td>
      <td><select data-srv="${i}">${[['', 'unknown / auto'], ...Object.entries(VENDORS).filter(([k]) => k !== 'unknown')].map(([k, v]) => `<option value="${k}" ${x.vendor === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td class="muted">${esc(x.how || '')}</td><td class="muted" style="white-space:normal;word-break:break-word;min-width:260px" title="${esc((x.sysdescr || '') + ' ' + (x.banner || ''))}">${esc(x.sysdescr || x.banner || '')}</td><td>${known ? swLink(known) : ''}</td></tr>`; }).join('')}
    </tbody></table></div></div>`;
}
function bindScanResults(pg) {
  if (!$('#srAdd')) return;
  const r = JOB.scan;
  $$('[data-sr]', pg).forEach(c => c.onchange = () => { r.items[+c.dataset.sr].checked = c.checked; });
  $$('[data-srv]', pg).forEach(c => c.onchange = () => { r.items[+c.dataset.srv].vendor = c.value; });
  $('#srAdd').onclick = () => { const n = addScanned(r.items.filter(x => x.checked)); toast(`${n.added} added, ${n.updated} updated.`); render(); };
  $('#srAddCollect').onclick = () => { const sel = r.items.filter(x => x.checked); addScanned(sel); render(); startCollect(sel.map(x => siteSw().find(s => s.ip === x.ip)).filter(Boolean)); };
  $('#srClose').onclick = () => { JOB.scan = null; renderMain(); };
}
function addScanned(items) {
  const csv = 'hostname,ip,vendor,mac,sysdescr\n' + items.map(x => [x.hostname || x.dns?.split('.')[0] || x.ip, x.ip, x.vendor, x.mac, x.sysdescr].map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const r = importHostsCsv(csv); save(); return r;
}

async function startScan(andCollect) {
  const s = site(), st = appSettings();
  if (!s.subnets.trim()) return toast('Enter at least one subnet, e.g. 10.0.0.0/24', { err: true });
  if (andCollect && !CRED.pw && !defaultCred()?.hasPassword) return toast('Enter username and password first.', { err: true });
  try {
    if (andCollect && APP) {
      // scan & collect: the program logs in to each switch as soon as the scan has found it
      let key = siteLoginKey(s);
      if (st.saveLogin && CRED.pw && key !== '') { key = ownSiteKey(s); s.loginKey = key; }
      const r = await api('/api/scan', { siteId: s.id, siteName: s.name, subnets: s.subnets, community: CRED.community, andCollect: true, telnet: !!s.telnetFallback, tryUnknown: !!st.tryUnknown,
        username: s.loginUser ?? (defaultCred(s)?.user || ''), password: CRED.pw, enable: CRED.enable, parallel: st.parallel, legacy: st.legacy, save: st.saveLogin && !!CRED.pw, loginKey: key });
      if (st.saveLogin && CRED.pw) setTimeout(loadCreds, 500);
      JOB.emptyBefore = new Set(P.sites.filter(x => !siteSw(x.id).some(w => w.data)).map(x => x.id));
      beginJob(r.collectId, 'collect', s.id, { scanId: r.id });
      return;
    }
    const r = await api('/api/scan', { siteId: s.id, siteName: s.name, subnets: s.subnets, community: CRED.community, telnet: !!s.telnetFallback });
    beginJob(r.id, 'scan', s.id, { andCollect });
  } catch (e) { toast(esc(e.message), { err: true }); }
}
async function startCollect(list) {
  const s = site(), st = appSettings();
  if (!list.length) return toast('No switches selected (they need an IP address).', { err: true });
  const hasAny = CRED.pw || defaultCred()?.hasPassword || list.every(x => credFor(x.ip)?.hasPassword);
  if (!hasAny) { toast('Enter username and password first (or save a login per switch).', { err: true }); if (ui.tab !== 'collect') go('collect'); return; }
  try {
    const hosts = list.map(x => ({ hostname: x.hostname, ip: x.ip, vendor: VENDORS[x.vendor] && x.vendor !== 'unknown' ? x.vendor : '' }));
    let key = siteLoginKey(s);
    if (st.saveLogin && CRED.pw && key !== '') { key = ownSiteKey(s); s.loginKey = key; }   // a typed password is saved as this site's own login, never into another site's
    const r = await api('/api/collect', { siteId: s.id, siteName: s.name, hosts, username: s.loginUser ?? (defaultCred(s)?.user || ''), password: CRED.pw, enable: CRED.enable, parallel: st.parallel, legacy: st.legacy, save: st.saveLogin && !!CRED.pw, loginKey: key, telnet: !!s.telnetFallback });
    if (st.saveLogin && CRED.pw) setTimeout(loadCreds, 500);
    JOB.emptyBefore = new Set(P.sites.filter(x => !siteSw(x.id).some(w => w.data)).map(x => x.id));
    beginJob(r.id, 'collect', s.id, {});
  } catch (e) { toast(esc(e.message), { err: true }); }
}
function beginJob(id, type, siteId, extra) {
  if (type === 'collect') ROGUE_LATER.clear();   // “decide later” lasts until the next collection
  const st = P.sites.find(s => s.id === siteId);
  if (st) { st.collectLog ||= []; st.collectLog.push(`=== ${type === 'scan' ? 'Scan' : 'Collect'} started ${new Date().toLocaleString()} ===`); }
  JOB.cur = { id, type, siteId, ...extra }; JOB.outSeen = 0; JOB.logSeen = 0; JOB.log = []; JOB.snap = { state: 'running', type, done: 0, total: 0, siteId, items: [] };
  if (ui.tab === 'collect') renderMain(); else renderNav();
  pollJob();
}
async function pollJob() {
  const cur = JOB.cur; if (!cur) return;
  let r;
  try { r = await api(`/api/job?id=${cur.id}&since=${JOB.outSeen}&logSince=${JOB.logSeen}`); }
  catch (e) { JOB.log.push('poll error: ' + e.message); setTimeout(pollJob, 2500); return; }
  JOB.snap = r; for (const l of r.log || []) JOB.log.push(l); JOB.logSeen = r.logCount;
  // scan results grow live: during a scan, and during scan & collect (its scan runs as a second job)
  const liveScan = async () => {
    let sr = null;
    if (cur.type === 'scan') sr = r;
    else if (cur.scanId) { try { sr = await api(`/api/job?id=${cur.scanId}&since=999999&logSince=999999`); } catch (e) { } }
    if (!sr) return;
    JOB.scanSnap = sr;
    const st = appSettings(), old = new Map((JOB.scan?.siteId === cur.siteId ? JOB.scan.items : []).map(x => [x.ip, x]));
    JOB.scan = { siteId: cur.siteId, live: sr.state === 'running', done: sr.done, total: sr.total, items: (sr.items || []).map(x => old.get(x.ip) ? { ...x, checked: old.get(x.ip).checked, vendor: old.get(x.ip).vendor || x.vendor } : { ...x, checked: !!x.vendor || st.tryUnknown }) };
    // scan & collect: every switch the scan finds goes into the site's switch list right away, so the list
    // below grows and shows each one's collection status live
    {
      const fresh = JOB.scan.items.filter(x => x.checked && !siteSw(cur.siteId).some(w => w.ip === x.ip));
      if (fresh.length) {
        const keep = P.activeSiteId; P.activeSiteId = cur.siteId; addScanned(fresh); P.activeSiteId = keep;
        if (ui.tab === 'collect' && site().id === cur.siteId) { renderMain(); return; }
      }
    }
  };
  await liveScan();
  const st = P.sites.find(s => s.id === cur.siteId);
  if (st) {
    st.collectLog ||= []; for (const l of r.log || []) st.collectLog.push(l); if (st.collectLog.length > 4000) st.collectLog.splice(0, st.collectLog.length - 4000);
    st.collectStatus ||= {};
    if (r.type === 'collect') for (const it of r.items || []) st.collectStatus[it.ip] = { status: it.status, msg: it.msg || '', host: it.hostname || '', at: new Date().toISOString() };
  }
  let imported = 0;
  const outs = r.outputs || []; r.outputs = null;   // the texts are not kept once imported
  for (let i = 0; i < outs.length; i++) {
    const o = outs[i];
    try { importText(o.text, o.file, { siteId: cur.siteId, noRelink: true }); imported++; }
    catch (e) { JOB.log.push(`import of ${o.file} failed: ${e.message}`); console.error(e); }
    outs[i] = null;
    if (i + 1 < outs.length) await new Promise(res => setTimeout(res, 0));
  }
  JOB.outSeen = r.outCount;
  if (imported) {
    try { relink(cur.siteId); const dup = dedupeDevices(cur.siteId); if (dup) relink(cur.siteId); learnModelNames(); } catch (e) { console.error(e); }
    save();
  }
  const done = r.state !== 'running' && !r.more;
  if (r.more) r.state = 'running';
  if (done) finishJob(r);
  refreshLive(imported, done);
  if (!done) setTimeout(pollJob, r.more ? 50 : 900);
}
function finishJob(r) {
  const cur = JOB.cur;
  if (cur.type === 'scan') {
    const st = appSettings();
    JOB.scan = { siteId: cur.siteId, items: (r.items || []).map(x => ({ ...x, checked: !!x.vendor || st.tryUnknown })) };
    const n = JOB.scan.items.filter(x => x.checked).length;
    if (cur.andCollect && r.state === 'done') {
      const sel = JOB.scan.items.filter(x => x.checked);
      if (!sel.length) { toast('Scan finished – no switches identified. Tick hosts in the result list to collect them.'); return; }
      const cs = P.activeSiteId; P.activeSiteId = cur.siteId; addScanned(sel);
      const list = sel.map(x => siteSw().find(s => s.ip === x.ip)).filter(Boolean);
      P.activeSiteId = cs;
      setTimeout(() => { const keep = P.activeSiteId; P.activeSiteId = cur.siteId; startCollect(list); P.activeSiteId = keep; }, 50);
    } else {
      const cs = P.activeSiteId; P.activeSiteId = cur.siteId; addScanned(JOB.scan.items.filter(x => x.checked)); P.activeSiteId = cs; save();
      const other = JOB.scan.items.filter(x => !x.checked);
      if (other.length) JOB.log.push(`SSH hosts that were not identified as a switch (add one with + if it is): ${other.map(x => x.ip + (x.banner ? ' ' + x.banner : '')).join(', ')}`);
      toast(`Scan finished: ${n} switch(es) added to the list${other.length ? `, ${other.length} other SSH host(s) – see the job log` : ''}.`);
      runQueue();
      if (ui.tab === 'collect') renderMain();
    }
  } else {
    if (cur.scanId) api(`/api/job?id=${cur.scanId}&since=0&logSince=0`).then(sr => {
      const st = appSettings();
      JOB.scan = { siteId: cur.siteId, items: (sr.items || []).map(x => ({ ...x, checked: !!x.vendor || st.tryUnknown })) };
      const keep = P.activeSiteId; P.activeSiteId = cur.siteId; addScanned(JOB.scan.items.filter(x => x.checked)); P.activeSiteId = keep;
      save(); if (ui.tab === 'collect') renderMain();
    }).catch(() => { });
    const ok = (r.items || []).filter(i => i.status === 'done').length, bad = (r.items || []).length - ok;
    for (const sid of JOB.emptyBefore) if (siteSw(sid).some(s => s.data)) { const keep = P.activeSiteId; P.activeSiteId = sid; autoLayout(true); site()._fitted = false; P.activeSiteId = keep; }
    for (const s of P.sites) relink(s.id);
    const dup = dedupeDevices(cur.siteId); if (dup) { relink(cur.siteId); setTimeout(() => toast(`${dup} duplicate device(s) merged (same serial number, MAC or bridge MAC).`), 1200); }
    save();
    // switches seen via LLDP that are not in the site: listed under “Discovered switches” on the Collect page (no pop-up)
    const nd = PENDING.filter(x => x.sid === cur.siteId).length, here = ui.tab === 'collect' && site().id === cur.siteId;
    const more = runQueue();
    toast(`Collection finished: ${ok} ok${bad ? `, ${bad} not ok – see the status column` : ''}.${more ? ' Starting the queued switches…' : ''}${nd ? ` ${nd} new switch${nd > 1 ? 'es' : ''} discovered via LLDP${here ? ' – see the list on the right' : ''}.` : ''}`,
      nd && !here ? { action: 'Show discovered', onAction: () => { if (P.activeSiteId !== cur.siteId) { P.activeSiteId = cur.siteId; siteChanged(); } go('collect'); }, ms: 10000 } : { action: 'Show topology', onAction: () => go('topology'), ms: 8000 });
  }
}
function refreshLive(imported, done) {
  renderNav();
  if (ui.tab === 'topology') { if (imported || done) { drawTopo(); renderPanel(); } }
  else if (ui.tab === 'collect') { if (done) renderMain(); else updateCollectView(); }
  else if (done && ['stp', 'l3', 'lldp', 'insights'].includes(ui.tab)) renderMain();
  renderSites();
}
function updateCollectView() {
  const r = JOB.snap; if (!r) return;
  const prog = $('#cProg');
  if (prog && r.siteId === site().id) {
    const pct = r.total ? Math.round(100 * r.done / r.total) : 0;
    const counts = {}; for (const i of r.items || []) counts[i.status] = (counts[i.status] || 0) + 1;
    const ss = JOB.cur?.scanId && JOB.scanSnap ? JOB.scanSnap : null;
    const scanBar = ss ? `<div style="display:flex;gap:10px;align-items:center;margin-bottom:6px"><div style="flex:1;height:6px;background:var(--panel3);border-radius:4px;overflow:hidden"><div style="height:100%;width:${ss.total ? Math.round(100 * ss.done / ss.total) : 0}%;background:var(--blue);transition:width .3s"></div></div>
      <span class="muted" style="font-size:12px;white-space:nowrap">Scan ${esc(ss.state)} · ${ss.done}/${ss.total || '…'} addresses · ${(ss.items || []).length} found</span></div>` : '';
    prog.innerHTML = scanBar + `<div style="display:flex;gap:10px;align-items:center"><div style="flex:1;height:8px;background:var(--panel3);border-radius:4px;overflow:hidden"><div style="height:100%;width:${pct}%;background:var(--accent);transition:width .3s"></div></div>
      <span class="muted" style="font-size:12px;white-space:nowrap">${r.type === 'scan' ? 'Scan' : 'Collect'} ${esc(r.state)} · ${r.done}/${r.total}${r.type === 'collect' ? ' · ' + Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ') : ''}</span></div>`;
  }
  paintCollectStatus();
  paintLog();
  paintDiscovered();
}

/* status column + job log are kept per site (P.sites[].collectStatus / collectLog) until the device is removed */
function paintCollectStatus() {
  const st = site(); const map = st.collectStatus || {};
  const colour = { done: 'var(--green)', failed: 'var(--red)', partial: 'var(--amber)', cancelled: 'var(--dim)', queued: 'var(--dim)' };
  $$('[data-cst]').forEach(cell => {
    const it = map[cell.dataset.cst]; if (!it) { cell.innerHTML = '<span class="dim">not collected yet</span>'; return; }
    cell.innerHTML = `<span style="color:${colour[it.status] || 'var(--blue)'};font-weight:600">${esc(it.status)}</span> <span class="muted">${esc(it.msg || '')}</span>${it.at && !['collecting', 'connecting', 'authenticating', 'detecting', 'enable', 'logged in', 'queued'].includes(it.status) ? `<div class="dim" style="font-size:11px">${esc(new Date(it.at).toLocaleString())}</div>` : ''}`;
  });
}
function logLineHtml(l) {
  if (/^===/.test(l)) return `<div class="jl-run">${esc(l)}</div>`;
  let m = l.match(/^(\d\d:\d\d:\d\d)\s+(.*)$/); const t = m ? m[1] : '', rest = m ? m[2] : l;
  let h = esc(rest);
  // "<ip> <host> › <cmd> … done (x s)"
  h = h.replace(/^(\S+(?: [^›]+?)?) › /, (_, who) => `<span class="jl-host">${who}</span> › `);
  h = h.replace(/ … done(.*)$/, (_, x) => ` … <span class="jl-ok">done</span><span class="jl-t">${x}</span>`);
  h = h.replace(/(all \d+ commands done)/, '<span class="jl-ok">$1</span>');
  h = h.replace(/(FAILED|PARTIAL|failed|authentication failed|timeout[^<]*)/, '<span class="jl-bad">$1</span>');
  h = h.replace(/(Finished: \d+ ok)/, '<span class="jl-ok">$1</span>');
  return `<div><span class="jl-t">${t}</span>  ${h}</div>`;
}
function paintLog() {
  const lg = $('#cLog'); if (!lg) return;
  const lines = (site().collectLog || []).slice(-1500);
  const atEnd = lg.scrollTop + lg.clientHeight >= lg.scrollHeight - 30;
  lg.innerHTML = lines.length ? lines.map(logLineHtml).join('') : '<span class="dim">No jobs run for this site yet.</span>';
  if (atEnd || !lg.dataset.init) { lg.scrollTop = lg.scrollHeight; lg.dataset.init = 1; }
}

/* ---------- collect all + schedule ---------- */
function collectAll() {
  const list = siteSw().filter(x => x.ip && (!x.kind || x.kind === 'switch'));
  if (!list.length) return toast('No switches with an IP in this site yet.', { err: true });
  startCollect(list);
}
function loadSchedule() { return Promise.all([api('/api/schedule').then(x => { JOB.sched = x; }), api('/api/autostart').then(x => { JOB.autostart = x.on; })]).then(() => { if (ui.tab === 'collect') { const c = $('#schedCard'); if (c) { c.outerHTML = scheduleCardHtml(); bindScheduleCard(document); } } }).catch(() => { }); }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function scheduleCardHtml() {
  const sc = (JOB.sched || []).find(x => x.siteId === site().id) || { enabled: false, mode: 'daily', every: 24, at: '06:00', days: [1, 2, 3, 4, 5] };
  const hasLogin = defaultCred()?.hasPassword;
  return `<div class="card" id="schedCard" style="margin-top:16px"><h3>Schedule · collect all switches in “${esc(site().name)}” automatically</h3>
    <div class="row" style="gap:14px;align-items:center">
      <label class="chk"><input type="checkbox" id="scOn" ${sc.enabled ? 'checked' : ''}><b>Run automatically</b></label>
      <select id="scMode"><option value="daily" ${sc.mode === 'daily' ? 'selected' : ''}>Daily at</option><option value="interval" ${sc.mode === 'interval' ? 'selected' : ''}>Every</option></select>
      <span id="scDaily" style="${sc.mode === 'daily' ? '' : 'display:none'}"><input type="text" id="scAt" value="${esc(sc.at || '06:00')}" style="width:70px;font-family:var(--mono)">
        ${DAYS.map((d, i) => `<label class="chk" style="margin-left:6px"><input type="checkbox" data-day="${i}" ${(sc.days || []).length === 0 || (sc.days || []).includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</span>
      <span id="scEvery" style="${sc.mode === 'interval' ? '' : 'display:none'}"><input type="number" id="scHours" min="1" max="168" value="${sc.every || 24}" style="width:70px"> hours</span>
      <button class="btn primary" id="scSave">Save schedule</button>
    </div>
    <p style="font-size:12.5px;margin:10px 0 0">${sc.enabled && sc.next ? `Next run: <b>${esc(new Date(sc.next).toLocaleString())}</b>` : '<span class="muted">Not scheduled.</span>'}${sc.lastRun ? ` · last run ${esc(new Date(sc.lastRun).toLocaleString())} – ${esc(sc.lastResult || '')}` : ''}</p>
    ${hasLogin ? '' : '<p style="color:var(--amber);font-size:12.5px;margin:6px 0 0">⚠ Scheduled runs use saved logins only – save a default login above (or a login per switch) first.</p>'}
    <div class="row" style="margin-top:10px"><label class="chk"><input type="checkbox" id="scAuto" ${JOB.autostart ? 'checked' : ''}>Start NETCOLLECT with Windows (in the tray) so schedules also run when this window is closed</label></div>
    <p class="muted" style="font-size:12px;margin:6px 0 0">Scheduled runs collect every switch with an IP in this site, read-only, with the legacy-algorithm and parallel settings above. Results are added to the drawing and the job log the next time this window is open.</p>
  </div>`;
}
function bindScheduleCard(root) {
  const m = $('#scMode', root); if (!m) return;
  m.onchange = () => { $('#scDaily').style.display = m.value === 'daily' ? '' : 'none'; $('#scEvery').style.display = m.value === 'interval' ? '' : 'none'; };
  $('#scSave').onclick = async () => {
    const st = appSettings(), s = site();
    const days = $$('[data-day]').filter(c => c.checked).map(c => +c.dataset.day);
    if (!/^\d{1,2}:\d{2}$/.test($('#scAt').value.trim())) return toast('Time must be HH:MM, e.g. 06:30', { err: true });
    try {
      JOB.sched = await api('/api/schedule', { siteId: s.id, siteName: s.name, enabled: $('#scOn').checked, mode: m.value, at: $('#scAt').value.trim(), days, every: +$('#scHours').value || 24, legacy: st.legacy, parallel: st.parallel });
      toast($('#scOn').checked ? 'Schedule saved.' : 'Schedule turned off.'); const c = $('#schedCard'); c.outerHTML = scheduleCardHtml(); bindScheduleCard(document);
    } catch (e) { toast(esc(e.message), { err: true }); }
  };
  $('#scAuto').onchange = e => api('/api/autostart', { on: e.target.checked }).then(x => { JOB.autostart = x.on; toast(x.on ? 'NETCOLLECT starts with Windows.' : 'Autostart turned off.'); });
}
/** results of scheduled runs (made while this window was closed) are imported here */
let importingPending = false;
async function importPending() {
  if (!APP || importingPending) return;
  importingPending = true;
  try {
    const list = await api('/api/schedule/pending');
    for (const pr of list) {
      const st = P.sites.find(s => s.id === pr.siteId);
      if (st) {
        const files = await api('/api/run/load', { path: pr.path }).catch(() => []);
        for (const f of files) { try { importText(f.text, f.file, { siteId: st.id }); } catch (e) { console.error(e); } }
        relink(st.id);
        st.collectLog ||= []; st.collectLog.push(`=== Scheduled collection ${new Date(pr.time).toLocaleString()} ===`); for (const l of pr.log || []) st.collectLog.push(l); if (st.collectLog.length > 4000) st.collectLog.splice(0, st.collectLog.length - 4000);
        st.collectStatus ||= {}; for (const it of pr.items || []) st.collectStatus[it.ip] = { status: it.status, msg: it.msg || '', host: it.hostname || '', at: pr.time };
        toast(`Scheduled collection for ${esc(st.name)} imported (${files.length} switch file(s)).`);
      }
      await api('/api/schedule/ack', { id: pr.id });
    }
    if (list.length) { learnModelNames(); save(); render(); loadSchedule(); }
  } catch (e) { console.error(e); }
  importingPending = false;
}

/* ---------- Collect tab: collector + file import ---------- */
function renderCollectWithImport(pg) {
  renderCollect(pg);
  const c = document.createElement('div'); c.className = 'card'; c.id = 'impCard'; c.style.marginTop = '16px';
  c.innerHTML = `<h3 style="margin-top:0">Import files</h3>
    <p class="muted" style="margin-top:0;font-size:12.5px">Add switch output collected another way (.txt / .log, e.g. from SecureCRT – one or more switches per file), or open a saved project (.json). You can also drop files anywhere on this window.</p>
    <div class="row" style="gap:8px"><button class="btn" id="impFiles">📄 Choose output files…</button><button class="btn" id="impProj">📁 Open project file…</button></div>`;
  $('#schedCard').before(c);   // importing is used more often than the schedule
  $('#impFiles').onclick = () => $('#fileLogs').click();
  $('#impProj').onclick = () => $('#fileProject').click();
}

/* ---------- ping (ICMP echo from this PC, read-only) ---------- */
let pingBusy = false;
async function pingSite(manual) {
  if (!APP || pingBusy) return;
  const ips = [...new Set(siteSw().filter(s => s.ip && Parser.isIp(s.ip)).map(s => s.ip))];
  if (!ips.length) { if (manual) toast('No devices with an IP address in this site.'); return; }
  pingBusy = true;
  try {
    const r = await api('/api/ping', { ips });
    const now = Date.now(); let ok = 0;
    for (const [ip, ms] of Object.entries(r.results || {})) { PING[ip] = { ms, t: now }; if (ms >= 0) ok++; }
    if (ui.tab === 'topology') { drawTopo(); if (manual) renderPanel(); }
    else if (['switches', 'insights'].includes(ui.tab) && !document.activeElement?.matches('input,select,textarea')) renderMain();
    renderNav();
    if (manual) toast(`Ping: ${ok} of ${ips.length} device(s) answered.`, { err: ok < ips.length });
  } catch (e) { if (manual) toast('Ping failed: ' + e.message, { err: true }); }
  finally { pingBusy = false; }
}
if (APP) setTimeout(() => pingPoll(true), 1500);   // a ping run may still be going in the program

/* ---------- Ping tab: continuous ping with troubleshooting statistics (runs in the program) ---------- */
const PINGRUN = { st: null, timer: null };
function pingOpts() { P.settings ||= {}; const o = (P.settings.ping ||= {}); o.interval ??= 1; o.count ??= 1000; o.timeout ??= 1000; o.size ??= 32; o.scope ??= 'all'; return o; }
function pingTargets() {
  const o = pingOpts();
  const list = o.scope === 'sel' && multiList().length ? multiList() : siteSw();
  return list.filter(s => s.ip && isIp(s.ip));
}
/** the rows shown on the Ping tab: the devices of the run, plus every target device that is not in it yet –
    so the list and the graph are there before Start, and one device can be pinged on its own */
function pingRows(st) {
  const run = st?.rows || [], seen = new Set(run.map(r => r.ip)), out = [...run];
  for (const d of pingTargets()) if (!seen.has(d.ip)) { seen.add(d.ip); out.push({ ip: d.ip, idle: true, sent: 0, ok: 0, fail: 0, lastMs: -1, minMs: -1, maxMs: -1, avgMs: -1, ttl: -1, consecFail: 0, maxConsecFail: 0, status: '', hist: [] }); }
  return out;
}
async function pingOne(ip) {
  const o = pingOpts(), st = PINGRUN.st;
  if (st?.running && (st.rows || []).length === 1 && st.rows[0].ip === ip) { PINGRUN.st = await api('/api/ping/stop'); paintPing(); renderNav(); return; }
  try { PINGRUN.st = await api('/api/ping/start', { ips: [ip], interval: o.interval, count: o.count, timeout: o.timeout, size: o.size }); pingPoll(); toast(`Pinging ${esc(devByIp(ip)?.hostname || ip)} only – press Start to ping all devices again.`); }
  catch (e) { toast('Ping failed: ' + esc(e.message), { err: true }); }
}
function devByIp(ip) { return siteSw().find(s => s.ip === ip) || P.switches.find(s => s.ip === ip) || null; }
async function pingPoll(once) {
  clearTimeout(PINGRUN.timer);
  try { PINGRUN.st = await api('/api/ping/status'); } catch (e) { return; }
  const st = PINGRUN.st;
  for (const r of st.rows || []) if (r.sent) PING[r.ip] = { ms: r.status === 'Success' ? r.lastMs : -1, t: Date.parse(r.lastTime) || Date.now() };
  if (ui.tab === 'ping') paintPing(); else if (ui.tab === 'topology' && (st.rows || []).length) drawTopo();
  $('#nav [data-tab=ping]')?.classList.toggle('live', !!st.running);
  // live: on the Ping tab the table follows the run (every 0.5–1 s); elsewhere only the topology dots are refreshed
  if (st.running) PINGRUN.timer = setTimeout(pingPoll, ui.tab === 'ping' ? Math.min(1000, Math.max(500, st.intervalMs || 1000)) : 3000);
  else if (ui.tab === 'ping' && (st.rows || []).length) PINGRUN.timer = setTimeout(() => { if (ui.tab === 'ping' && !PINGRUN.st?.running) paintPing(); }, 5000);
  else if (!once && ui.tab !== 'ping') renderNav();
}
const agoTxt = iso => { if (!iso) return ''; const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 60 ? s + ' s ago' : s < 3600 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s ago' : fmtAgo(s) + ' ago'; };
const hms = iso => iso ? new Date(iso).toLocaleTimeString([], { hour12: false }) + '.' + String(new Date(iso).getMilliseconds()).padStart(3, '0') : '';
function renderPing(pg) {
  if (!APP) { pg.innerHTML = '<h2>Ping</h2><p class="lead">Pinging needs the NETCOLLECT program – the standalone page cannot send ICMP.</p>'; return; }
  const o = pingOpts(); const sel = multiList().length;
  const opt = (id, vals, cur, lab) => `<select id="${id}">${vals.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  pg.innerHTML = `<h2>Ping · ${esc(site().name)}</h2>
    <p class="lead">Continuous ping (ICMP echo) from this PC with statistics for troubleshooting. The program keeps pinging while you use other tabs; results stay until you start a new run or reset.</p>
    <div class="card"><div class="row" style="gap:14px;flex-wrap:wrap;align-items:flex-end">
      <label class="fld">Devices<select id="pgScope"><option value="all" ${o.scope !== 'sel' ? 'selected' : ''}>All with an IP in this site (${siteSw().filter(s => s.ip).length})</option><option value="sel" ${o.scope === 'sel' ? 'selected' : ''} ${sel ? '' : 'disabled'}>Selected devices (${sel})</option></select></label>
      <label class="fld">Seconds between pings${opt('pgInt', [[0.2, '0.2 s'], [0.5, '0.5 s'], [1, '1 s'], [2, '2 s'], [5, '5 s'], [10, '10 s'], [30, '30 s'], [60, '60 s']], o.interval)}</label>
      <label class="fld">Total pings${opt('pgCnt', [[10, '10'], [100, '100'], [1000, '1 000'], [10000, '10 000'], [0, 'Unlimited']], o.count)}</label>
      <label class="fld">Timeout${opt('pgTo', [[500, '500 ms'], [1000, '1 000 ms'], [2000, '2 000 ms'], [5000, '5 000 ms']], o.timeout)}</label>
      <label class="fld">Packet size${opt('pgSz', [[32, '32 bytes'], [64, '64 bytes'], [512, '512 bytes'], [1472, '1 472 bytes (MTU test)']], o.size)}</label>
      <div class="row" style="gap:6px"><button class="btn primary" id="pgStart">▶ Start</button><button class="btn" id="pgStop">■ Stop</button><button class="btn" id="pgReset">Reset</button><button class="btn" id="pgCsv" title="All statistics as a CSV file (opens in Excel)">Export CSV</button><button class="btn" id="pgTxt" title="Readable report for a ticket or e-mail">Export report</button></div>
    </div><div id="pgState" class="muted" style="margin-top:10px;font-size:12.5px"></div></div>
    <div id="pgGraph" style="margin-top:12px"></div>
    <div id="pgTbl" style="margin-top:12px"></div>`;
  const keep = () => { const sc = o.scope !== $('#pgScope').value; o.scope = $('#pgScope').value; o.interval = +$('#pgInt').value; o.count = +$('#pgCnt').value; o.timeout = +$('#pgTo').value; o.size = +$('#pgSz').value; save(); if (sc) paintPing(); };
  ['#pgScope', '#pgInt', '#pgCnt', '#pgTo', '#pgSz'].forEach(i => $(i).onchange = keep);
  $('#pgStart').onclick = async () => {
    keep(); let ips = [...new Set(pingTargets().map(s => s.ip))];
    if (!ips.length) return toast('No devices with an IP address to ping.', { err: true });
    if (ips.length > 1024) { toast(`Only the first 1 024 of ${ips.length} devices are pinged (limit of one run).`, { err: true }); ips = ips.slice(0, 1024); }
    try { PINGRUN.st = await api('/api/ping/start', { ips, interval: o.interval, count: o.count, timeout: o.timeout, size: o.size }); pingPoll(); toast(`Pinging ${ips.length} device(s).`); } catch (e) { toast('Ping failed: ' + esc(e.message), { err: true }); }
  };
  $('#pgStop').onclick = async () => { PINGRUN.st = await api('/api/ping/stop'); paintPing(); renderNav(); };
  $('#pgReset').onclick = async () => { PINGRUN.st = await api('/api/ping/reset'); paintPing(); renderNav(); };
  $('#pgCsv').onclick = () => {
    const rows = PINGRUN.st?.rows || []; if (!rows.length) return toast('Nothing to export yet.');
    const h = ['device', 'ip', 'state', 'last_status', 'last_ms', 'min_ms', 'avg_ms', 'max_ms', 'ttl', 'sent', 'succeeded', 'failed', 'pct_failed', 'consecutive_fails', 'max_consecutive_fails', 'last_success', 'last_failure', 'last_ping'];
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map(r => [devByIp(r.ip)?.hostname || '', r.ip, r.status === 'Success' ? 'up' : r.sent ? 'down' : '', r.status, r.lastMs, r.minMs, r.avgMs, r.maxMs, r.ttl, r.sent, r.ok, r.fail, r.sent ? (100 * r.fail / r.sent).toFixed(2) : '', r.consecFail, r.maxConsecFail, r.lastOk || '', r.lastFail || '', r.lastTime || ''].map(q).join(','));
    download(`${safeName(site().name)}-ping-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.csv`, [h.join(','), ...lines].join('\r\n'), 'text/csv');
  };
  $('#pgTxt').onclick = () => {
    const st = PINGRUN.st, rows = st?.rows || []; if (!rows.length) return toast('Nothing to export yet.');
    const pad = (v, n) => String(v ?? '').padEnd(n), lp = (v, n) => String(v ?? '').padStart(n);
    const ms = v => v == null || v < 0 ? '-' : v;
    let t = `NETCOLLECT ping report – ${site().name}\nGenerated: ${new Date().toLocaleString()}\nRun: started ${st.started ? new Date(st.started).toLocaleString() : '-'}${st.stopped ? ', stopped ' + new Date(st.stopped).toLocaleString() : st.running ? ', still running' : ''}\n`;
    t += `Options: every ${st.intervalMs / 1000} s, ${st.count ? st.count + ' pings' : 'unlimited'}, timeout ${st.timeoutMs} ms, ${st.size} bytes\n\n`;
    t += pad('Device', 28) + pad('IP', 16) + pad('State', 7) + lp('Sent', 7) + lp('OK', 7) + lp('Fail', 6) + lp('%fail', 7) + lp('Min', 6) + lp('Avg', 7) + lp('Max', 6) + lp('TTL', 5) + lp('MaxCons', 8) + '  Last success\n' + '-'.repeat(140) + '\n';
    for (const r of rows) t += pad((devByIp(r.ip)?.hostname || '').slice(0, 27), 28) + pad(r.ip, 16) + pad(r.status === 'Success' ? 'up' : r.sent ? 'DOWN' : '', 7) + lp(r.sent, 7) + lp(r.ok, 7) + lp(r.fail, 6) + lp(r.sent ? (100 * r.fail / r.sent).toFixed(1) : '', 7) + lp(ms(r.minMs), 6) + lp(ms(r.avgMs), 7) + lp(ms(r.maxMs), 6) + lp(r.ttl >= 0 ? r.ttl : '-', 5) + lp(r.maxConsecFail, 8) + '  ' + (r.lastOk ? new Date(r.lastOk).toLocaleString() : 'never') + '\n';
    const bad = rows.filter(r => r.fail);
    if (bad.length) { t += '\nDevices with failures:\n'; for (const r of bad) t += `  ${devByIp(r.ip)?.hostname || r.ip} (${r.ip}): ${r.fail} of ${r.sent} failed, max ${r.maxConsecFail} in a row, last failure ${r.lastFail ? new Date(r.lastFail).toLocaleString() : '-'} (${r.status === 'Success' ? 'now up' : r.status})\n`; }
    download(`${safeName(site().name)}-ping-report.txt`, t, 'text/plain');
  };
  paintPing(); pingPoll();
}
function paintPing() {
  const st = PINGRUN.st; const box = $('#pgTbl'), stt = $('#pgState'); if (!box) return;
  const runRows = st?.rows || [], rows = pingRows(st);
  if (stt) {
    const maxSent = Math.max(0, ...runRows.map(r => r.sent));
    stt.innerHTML = !st || !st.started ? 'Not started – press Start to ping all devices below, or ▶ on one device to ping only that one. Limits per run: 1 024 devices, 64 pings in flight at a time, 400 pings per second in total – with many devices the interval is stretched automatically.' : `${st.running ? '<span class="flag ok">● running</span>' : '<span class="flag">finished / stopped</span>'} &nbsp;Started ${esc(new Date(st.started).toLocaleTimeString())}${st.stopped ? ' · stopped ' + esc(new Date(st.stopped).toLocaleTimeString()) : ''} · every ${st.intervalMs / 1000} s${st.intervalMs > pingOpts().interval * 1000 + 1 ? ` (stretched from ${pingOpts().interval} s for ${runRows.length} devices)` : ''} · ${fmtN(maxSent)} of ${st.count ? fmtN(st.count) : '∞'} pings per device · ${runRows.length === 1 ? `only <b>${esc(devByIp(runRows[0].ip)?.hostname || runRows[0].ip)}</b>` : `${runRows.length} devices`} · timeout ${st.timeoutMs} ms · ${st.size} bytes`;
    const b1 = $('#pgStart'), b2 = $('#pgStop'); if (b1) b1.disabled = !!st?.running; if (b2) b2.disabled = !st?.running;
  }
  const ms = v => v == null || v < 0 ? '<span class="dim">–</span>' : v + ' ms';
  const cols = [
    { k: 'd', h: 'Device', v: r => devByIp(r.ip)?.hostname || '', html: r => { const d = devByIp(r.ip); return d ? swLink(d) : '<span class="dim">–</span>'; } },
    { k: 'ip', h: 'IP', v: r => r.ip, sv: r => r.ip.split('.').map(x => x.padStart(3, '0')).join('.'), html: r => `<span class="mono">${esc(r.ip)}</span>` },
    { k: 'go', h: '', v: r => r.idle ? 1 : 0, html: r => { const solo = st?.running && runRows.length === 1 && runRows[0].ip === r.ip; return `<button class="btn sm pg-one ${solo ? 'on' : ''}" data-pgone="${esc(r.ip)}" title="${solo ? 'Stop pinging this device' : 'Ping only this device'}">${solo ? '■ Stop' : '▶ Ping'}</button>`; } },
    { k: 's', h: 'State', v: r => r.status === 'Success' ? 0 : r.sent ? 1 : r.idle ? 3 : 2, html: r => r.idle ? `<span class="dim">${st?.started ? 'not in this run' : 'not pinged yet'}</span>` : !r.sent ? '<span class="dim">waiting</span>' : r.status === 'Success' ? '<span class="flag ok">● up</span>' : `<span class="flag crit">● down</span> <span class="muted" style="font-size:11px">${esc(r.status)}</span>` },
    { k: 'lm', h: 'Last reply', v: r => r.lastMs, html: r => ms(r.status === 'Success' ? r.lastMs : -1) },
    { k: 'mn', h: 'Min', v: r => r.minMs, html: r => ms(r.minMs) },
    { k: 'av', h: 'Avg', v: r => r.avgMs, html: r => ms(r.avgMs) },
    { k: 'mx', h: 'Max', v: r => r.maxMs, html: r => ms(r.maxMs) },
    { k: 'ttl', h: 'TTL', v: r => r.ttl, html: r => r.ttl >= 0 ? esc(r.ttl) : '<span class="dim">–</span>' },
    { k: 'se', h: 'Sent', v: r => r.sent, html: r => fmtN(r.sent) },
    { k: 'ok', h: 'Succeeded', v: r => r.ok, html: r => fmtN(r.ok) },
    { k: 'fa', h: 'Failed', v: r => r.fail, html: r => r.fail ? `<b style="color:var(--red)">${fmtN(r.fail)}</b>` : '0' },
    { k: 'pf', h: '% failed', v: r => r.sent ? r.fail / r.sent : 0, html: r => { if (!r.sent) return ''; const p = 100 * r.fail / r.sent; return `<span style="color:${p >= 5 ? 'var(--red)' : p > 0 ? 'var(--amber)' : 'inherit'}">${p.toFixed(p && p < 1 ? 2 : 1)} %</span>`; } },
    { k: 'cf', h: 'Consecutive fails now', v: r => r.consecFail, html: r => r.consecFail ? `<b style="color:var(--red)">${r.consecFail}</b>` : '0' },
    { k: 'mcf', h: 'Max consecutive fails', v: r => r.maxConsecFail, html: r => r.maxConsecFail ? `<span style="color:var(--amber)">${r.maxConsecFail}</span>` : '0' },
    { k: 'lo', h: 'Since last success', v: r => r.lastOk ? -Date.parse(r.lastOk) : -1e15, html: r => r.lastOk ? `<span title="${esc(r.lastOk)}">${agoTxt(r.lastOk)}</span>` : (r.sent ? '<span style="color:var(--red)">never</span>' : '') },
    { k: 'lf', h: 'Last failure', v: r => r.lastFail || '', html: r => r.lastFail ? `<span class="mono" title="${esc(r.lastFail)}">${hms(r.lastFail)}</span>` : '' },
    { k: 'lt', h: 'Last ping', v: r => r.lastTime || '', html: r => `<span class="mono">${hms(r.lastTime)}</span>` },
  ];
  paintPingGraph(st);
  // keep the scroll position while the table is refreshed
  const w0 = $('.tbl-wrap', box), sl = w0?.scrollLeft || 0, stp = w0?.scrollTop || 0;
  box.innerHTML = rows.length ? tableHtml('ping', cols, rows) : '<p class="muted">No devices with an IP address in this site yet.</p>';
  const w1 = $('.tbl-wrap', box); if (w1) { w1.scrollLeft = sl; w1.scrollTop = stp; }
  bindSort(box, paintPing); bindGoto(box);
  $$('[data-pgone]', box).forEach(b => b.onclick = e => { e.stopPropagation(); pingOne(b.dataset.pgone); });
}

/* ---------- Ping graph: one strip per device, newest result on the right; a device that fails stands out in red ---------- */
const PG_SLOW = 100;   // ms: slower replies are drawn in amber
function pingGraphRows(st) {
  const rows = pingRows(st);
  const rank = r => !r.sent ? 3 : r.status !== 'Success' ? 0 : (r.hist || []).some(v => v < 0) ? 1 : 2;
  return rows.map(r => ({ r, k: rank(r), name: devByIp(r.ip)?.hostname || r.ip }))
    .sort((a, b) => a.k - b.k || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
function paintPingGraph(st) {
  const box = $('#pgGraph'); if (!box) return;
  const list = pingGraphRows(st);
  if (!list.length) { box.innerHTML = ''; ui.pgGraphSig = ''; return; }
  const n = st?.histLen || 180, iv = (st?.intervalMs || pingOpts().interval * 1000) / 1000;
  const act = list.filter(x => x.r.sent), down = list.filter(x => x.k === 0), flaky = list.filter(x => x.k === 1);
  const span = n * iv, spanTxt = span >= 120 ? `${Math.round(span / 60)} min` : `${Math.round(span)} s`;
  const head = !act.length
    ? `<b>${list.length} device${list.length === 1 ? '' : 's'} ready</b> <span class="muted">– press Start to ping all, or click a device name to ping only that one</span>`
    : down.length
    ? `<b style="color:var(--red)">● ${down.length} of ${act.length} device${act.length === 1 ? '' : 's'} not answering now:</b> ${down.slice(0, 12).map(x => esc(x.name)).join(', ')}${down.length > 12 ? ` and ${down.length - 12} more` : ''}`
    : `<b style="color:var(--green)">● ${act.length === 1 ? esc(act[0].name) + ' answers' : `All ${act.length} pinged devices answer`}</b>`;
  const sub = flaky.length ? ` · <span style="color:var(--amber)">${flaky.length} device${flaky.length === 1 ? "" : "s"} missed replies in the last ${spanTxt}:</span> ${flaky.slice(0, 8).map(x => esc(x.name)).join(', ')}${flaky.length > 8 ? ' …' : ''}` : '';
  // build the frame once; later polls only redraw the canvas and the headline
  const sig = list.length + '|' + (ui.pgAll ? 1 : 0) + '|' + (act.length ? 1 : 0);
  if (!$('#pgCanvas', box) || ui.pgGraphSig !== sig) {
    ui.pgGraphSig = sig;
    box.innerHTML = `<div class="card" style="padding:10px 12px">
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><span id="pgHead"></span><span style="margin-left:auto"></span>
        <span class="muted" style="font-size:12px"><span style="display:inline-block;width:10px;height:10px;background:var(--green);border-radius:2px"></span> reply
        <span style="display:inline-block;width:10px;height:10px;background:var(--amber);border-radius:2px;margin-left:8px"></span> slow (≥ ${PG_SLOW} ms)
        <span style="display:inline-block;width:10px;height:10px;background:var(--red);border-radius:2px;margin-left:8px"></span> no reply</span>
        ${list.length > 30 && act.length ? `<button class="btn sm ghost" id="pgAll">${ui.pgAll ? 'Only devices with problems' : 'Show all devices'}</button>` : ''}</div>
      <div style="max-height:52vh;overflow:auto;margin-top:8px"><canvas id="pgCanvas" style="display:block;width:100%"></canvas></div>
      <div class="muted" style="font-size:11.5px;display:flex;justify-content:space-between;margin-left:170px"><span id="pgAxL"></span><span>now</span></div></div>`;
    const b = $('#pgAll', box); if (b) b.onclick = () => { ui.pgAll = !ui.pgAll; paintPingGraph(PINGRUN.st); };
    const cv = $('#pgCanvas', box);
    cv.onmousemove = e => { const h = cv._hit; if (!h) return; const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const row = h.rows[Math.floor((y - h.top) / h.rh)]; if (!row || y < h.top) { cv.title = ''; return; }
      if (x < h.lw) { cv.title = `${row.name} (${row.r.ip}) – click to ping only this device`; cv.style.cursor = 'pointer'; return; }
      cv.style.cursor = ''; const hist = row.r.hist || [], c = Math.floor((x - h.lw) / h.cw), i = hist.length - (h.n - c);
      if (i < 0 || i >= hist.length) { cv.title = `${row.name}: no result yet`; return; }
      const ago = Math.round((hist.length - 1 - i) * h.iv), v = hist[i];
      cv.title = `${row.name} (${row.r.ip}) · ${ago ? ago + ' s ago' : 'now'}: ${v < 0 ? 'no reply' : v + ' ms'}`; };
    cv.onclick = e => { const h = cv._hit; if (!h) return; const r = cv.getBoundingClientRect(); if (e.clientX - r.left >= h.lw) return;
      const row = h.rows[Math.floor((e.clientY - r.top - h.top) / h.rh)]; if (row && e.clientY - r.top >= h.top) pingOne(row.r.ip); };
  }
  $('#pgHead', box).innerHTML = head + sub;
  $('#pgAxL', box).textContent = `−${spanTxt}`;
  const show = list.length > 30 && !ui.pgAll && act.length ? list.filter(x => x.k < 2) : list;
  const cv = $('#pgCanvas', box), css = getComputedStyle(document.body), col = v => css.getPropertyValue(v).trim();
  const C = { ok: col('--green') || '#3fb950', slow: col('--amber') || '#d29922', bad: col('--red') || '#f85149', none: col('--panel3') || '#2a2f37', txt: col('--text') || '#ddd', mut: col('--muted') || '#888', sum: col('--panel2') || '#1b1f24' };
  const W = Math.max(400, cv.parentElement.clientWidth - 2), lw = 170, rh = 16, top = 34, n2 = n;
  const H = top + Math.max(1, show.length) * rh + 2, dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const cw = (W - lw) / n2;
  g.font = '12px system-ui, sans-serif'; g.textBaseline = 'middle';
  // top: how many devices failed in each round (aligned on the newest result)
  const fails = new Array(n2).fill(0), seen = new Array(n2).fill(0);
  for (const x of list) { const h = x.r.hist || []; for (let i = 0; i < h.length; i++) { const c = n2 - h.length + i; if (c < 0) continue; seen[c]++; if (h[i] < 0) fails[c]++; } }
  const mx = Math.max(1, ...fails);
  g.fillStyle = C.mut; g.fillText('Failed per round', 4, 14);
  g.fillStyle = C.sum; g.fillRect(lw, 2, W - lw, top - 8);
  for (let c = 0; c < n2; c++) if (fails[c]) { const hh = Math.max(2, (top - 10) * fails[c] / mx); g.fillStyle = C.bad; g.fillRect(lw + c * cw, top - 6 - hh, Math.max(1, cw - 0.5), hh); }
  g.fillStyle = C.mut; g.textAlign = 'right'; g.fillText(`max ${Math.max(0, ...fails)}`, lw - 6, 14); g.textAlign = 'left';
  // one strip per device
  show.forEach((x, j) => {
    const y = top + j * rh, h = x.r.hist || [];
    g.fillStyle = x.k === 0 ? C.bad : x.k === 1 ? C.slow : x.k === 3 ? C.mut : C.txt;
    g.fillText((x.k === 0 ? '● ' : '') + (x.name.length > 22 ? x.name.slice(0, 21) + '…' : x.name), 4, y + rh / 2);
    g.fillStyle = C.none; g.fillRect(lw, y + 2, W - lw, rh - 4);
    for (let i = 0; i < h.length; i++) {
      const c = n2 - h.length + i; if (c < 0) continue;
      g.fillStyle = h[i] < 0 ? C.bad : h[i] >= PG_SLOW ? C.slow : C.ok;
      g.fillRect(lw + c * cw, y + 2, Math.max(1, cw - (cw > 3 ? 1 : 0)), rh - 4);
    }
  });
  if (!show.length) { g.fillStyle = C.mut; g.fillText(`No device with a missed reply – ${list.length} devices hidden`, lw + 6, top + rh / 2); }
  cv._hit = { rows: show, top, rh, lw, cw, n: n2, iv };
}

/* ---------- Credentials page: all saved logins, which devices use them, edit / delete ---------- */
function credUsers(c) {
  const devs = P.switches.filter(s => s.ip);
  const siteKeyOf = s => siteLoginKey(P.sites.find(x => x.id === s.siteId) || {});
  if (c.key === '' || loginKeyLabel(c.key)) return devs.filter(s => !credFor(s.ip) && siteKeyOf(s) === c.key);   // a site default: the site's devices without their own login
  return devs.filter(s => credKey(s.ip) === credKey(c.key));
}
function devChip(s) { const st = P.sites.find(x => x.id === s.siteId); return `<span class="chip" data-cgoto="${s.id}" title="${esc(st?.name || '')} · ${esc(s.ip)}">${esc(s.hostname)}${P.sites.length > 1 ? ` <span class="muted">${esc(st?.name || '')}</span>` : ''}</span>`; }
function credEditDialog(key, title, after) {
  const c = (JOB.creds || []).find(x => x.key === key);
  modal({ title, body: `<p class="muted" style="margin-top:0">Stored encrypted (AES-256 vault) on this PC. Saved passwords are never shown – leave a password field empty to keep it.</p>
    <div class="form"><label>Username</label><input type="text" id="ceUser" value="${esc(c?.user || '')}" autocomplete="off">
    <label>Password</label><input type="password" id="cePw" placeholder="${c?.hasPassword ? 'saved – leave empty to keep' : ''}" autocomplete="new-password">
    <label>Enable password</label><input type="password" id="ceEn" placeholder="${c?.hasEnable ? 'saved – leave empty to keep' : 'optional'}" autocomplete="new-password"></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: bg => {
      const u = $('#ceUser', bg).value.trim(), pw = $('#cePw', bg).value, en = $('#ceEn', bg).value;
      if (!u || (!pw && !c?.hasPassword)) { toast('Username and password are required.', { err: true }); return false; }
      api('/api/creds', { key, username: u, password: pw, enable: en, keep: true }).then(x => { JOB.creds = x; toast('Login saved (encrypted).'); after?.(); }).catch(e => toast(esc(e.message), { err: true }));
    } }] });
}
function credAddDialog(after) {
  const devs = P.switches.filter(s => s.ip).sort((a, b) => a.hostname.localeCompare(b.hostname));
  if (!devs.length) return toast('No devices with an IP address yet.', { err: true });
  modal({ title: 'Add a login for devices', width: 640, body: `<p class="muted" style="margin-top:0">The login is saved for each ticked device and used instead of the default login.</p>
    <input type="text" id="caFilter" placeholder="Filter devices…" style="width:100%;margin-bottom:6px">
    <div id="caList" style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:6px 10px">${devs.map(s => `<label class="chk" style="display:flex;gap:8px;padding:2px 0" data-f="${esc((s.hostname + ' ' + s.ip).toLowerCase())}"><input type="checkbox" value="${esc(s.ip)}">${esc(s.hostname)} <span class="muted mono">${esc(s.ip)}</span>${credFor(s.ip) ? ' <span class="badge info">has own login</span>' : ''}</label>`).join('')}</div>
    <div class="form" style="margin-top:10px"><label>Username</label><input type="text" id="caUser" autocomplete="off"><label>Password</label><input type="password" id="caPw" autocomplete="new-password"><label>Enable password</label><input type="password" id="caEn" placeholder="optional" autocomplete="new-password"></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: bg => {
      const ips = [...new Set($$('#caList input:checked', bg).map(i => i.value))];
      const u = $('#caUser', bg).value.trim(), pw = $('#caPw', bg).value, en = $('#caEn', bg).value;
      if (!ips.length) { toast('Tick at least one device.', { err: true }); return false; }
      if (!u || !pw) { toast('Username and password are required.', { err: true }); return false; }
      (async () => { for (const ip of ips) { try { JOB.creds = await api('/api/creds', { key: ip, username: u, password: pw, enable: en, keep: true }); } catch (e) { } } toast(`Login saved for ${ips.length} device(s).`); after?.(); })();
    } }] });
  setTimeout(() => { const f = $('#caFilter'); if (f) f.oninput = () => $$('#caList label').forEach(l => l.style.display = l.dataset.f.includes(f.value.toLowerCase()) ? '' : 'none'); }, 30);
}
async function renderCreds(pg) {
  $('#btnCreds')?.classList.add('on');
  pg.innerHTML = '<h2>Credentials</h2><p class="muted">Loading…</p>';
  await loadCreds();
  if (ui.tab !== 'creds') return;
  const list = (JOB.creds || []).slice().sort((a, b) => (a.key ? 1 : 0) - (b.key ? 1 : 0) || a.user.localeCompare(b.user) || a.key.localeCompare(b.key));
  const def = list.find(c => c.key === siteLoginKey());
  // credentials grouped by username: which devices log in with which user
  const byUser = {};
  for (const c of list) { const u = credUsers(c); (byUser[c.user] ||= { users: new Set(), entries: 0, dflt: false }); byUser[c.user].entries++; if (!c.key) byUser[c.user].dflt = true; u.forEach(s => byUser[c.user].users.add(s)); }
  const rowsHtml = list.map(c => {
    const users = credUsers(c); const i = (JOB.creds || []).indexOf(c);
    const name = !c.key || loginKeyLabel(c.key) ? `<b>${esc(loginKeyLabel(c.key) || 'Default login')}</b><div class="muted" style="font-size:11.5px">used by the devices of ${c.key ? 'that site' : 'older sites'} without their own login</div>`
      : users.length ? `<span class="mono">${esc(c.key)}</span>` : `<span class="mono">${esc(c.key)}</span> <span class="badge warn">not used by any device</span>`;
    const chips = users.length > 40 ? users.slice(0, 40).map(devChip).join('') + `<span class="muted"> … and ${users.length - 40} more</span>` : users.map(devChip).join('');
    return `<tr><td>${name}</td><td class="mono">${esc(c.user)}</td><td>${c.hasPassword ? '<span class="flag ok">saved</span>' : '<span class="flag warn">missing</span>'}</td><td>${c.hasEnable ? '<span class="flag ok">saved</span>' : '<span class="dim">–</span>'}</td>
      <td class="muted" style="font-size:12px">${c.updated ? esc(new Date(c.updated).toLocaleString()) : ''}</td>
      <td><div style="display:flex;flex-wrap:wrap;gap:4px;max-width:520px">${chips || '<span class="dim">none</span>'}</div></td>
      <td style="white-space:nowrap"><button class="btn sm" data-cedit="${i}">Edit</button> <button class="btn sm danger" data-cdel="${i}">Delete</button></td></tr>`;
  }).join('');
  const noLogin = P.switches.filter(s => s.ip && !credFor(s.ip));
  const again = () => { if (ui.tab === 'creds') renderCreds(pg); };
  await vaultCheck(true);
  pg.innerHTML = `<h2>Credentials</h2>
    <p class="lead">All saved logins. They are encrypted with AES-256 in the local vault and stored only on this PC (<span class="mono">%LOCALAPPDATA%\\NETCOLLECT</span>). Passwords are never shown and never sent to this page. A device uses its own login if it has one, otherwise the default login.</p>
    <div class="row" style="margin-bottom:12px;gap:8px"><button class="btn primary" id="crAdd">＋ Add login for devices…</button>${def ? '' : `<button class="btn" id="crDef">Set default login for “${esc(site().name)}”…</button>`}
      <span class="muted" style="margin-left:auto">${list.length} saved login(s) · ${P.switches.filter(s => s.ip).length} device(s) with IP${!def && noLogin.length ? ` · <span style="color:var(--amber)">${noLogin.length} device(s) without any login</span>` : ''}</span></div>
    ${list.length ? `<div class="card" style="margin-bottom:14px"><h3 style="margin-top:0">By username</h3><div style="display:flex;flex-direction:column;gap:8px">${Object.entries(byUser).map(([u, g]) => `<div><span class="mono"><b>${esc(u)}</b></span> <span class="muted">· ${g.users.size} device(s)${g.dflt ? ' · includes the default login' : ''} · ${g.entries} saved entr${g.entries === 1 ? 'y' : 'ies'}</span></div>`).join('')}</div></div>` : ''}
    ${list.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Login for</th><th>Username</th><th>Password</th><th>Enable</th><th>Changed</th><th>Used by</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
      : '<p class="muted">No saved logins yet. Save the default login on the Collect tab, or add a login for specific devices.</p>'}
    ${vaultCardHtml()}`;
  bindVaultCard(pg, again);
  $('#crAdd').onclick = () => credAddDialog(again);
  if ($('#crDef')) $('#crDef').onclick = () => { const k = siteLoginKey() === '' ? '' : ownSiteKey(); if (k) site().loginKey = k; save(); credEditDialog(k, loginKeyLabel(k) || 'Default login', again); };
  $$('[data-cedit]', pg).forEach(b => b.onclick = () => { const c = JOB.creds[+b.dataset.cedit]; credEditDialog(c.key, loginKeyLabel(c.key) || (c.key ? `Login for ${c.key}` : 'Default login'), again); });
  $$('[data-cdel]', pg).forEach(b => b.onclick = async () => {
    const c = JOB.creds[+b.dataset.cdel]; const n = credUsers(c).length;
    if (!await confirmBox('Delete login', `Delete the ${c.key ? 'login for <b>' + esc(c.key) + '</b>' : '<b>default login</b>'} (user <b>${esc(c.user)}</b>)?${n ? `<br><br>${n} device(s) use it${c.key ? ' – they will use the default login instead' : ' and will need another login to collect'}.` : ''}`, 'Delete', true)) return;
    try { JOB.creds = await api('/api/creds', { key: c.key, remove: true }); toast('Login deleted.'); } catch (e) { toast(esc(e.message), { err: true }); }
    again();
  });
  $$('[data-cgoto]', pg).forEach(ch => ch.onclick = () => { const s = swById(ch.dataset.cgoto); if (!s) return; P.activeSiteId = s.siteId; go('topology', s.id); });
}

/** add a switch to this site by hand: IP (or host name), optional name and its own login */
function addSwitchDialog() {
  modal({ title: 'Add a switch', width: 520, body: `<p class="muted" style="margin-top:0">For a switch the scan does not find, or one that needs another IP or its own login. The IP you type is kept – scans and LLDP never change it.</p>
    <div class="form"><label>IP address / host</label><input type="text" id="asIp" class="mono" placeholder="10.0.0.20" autocomplete="off">
    <label>Name</label><input type="text" id="asName" placeholder="optional – taken from the switch when collected" autocomplete="off">
    <label>Vendor</label><select id="asVendor"><option value="">detect when collecting</option>${Object.entries(VENDORS).filter(([k]) => k !== 'unknown').map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select>
    <label></label><label class="chk"><input type="checkbox" id="asOwn">Own login for this switch</label>
    <label>Username</label><input type="text" id="asUser" autocomplete="off" disabled>
    <label>Password</label><input type="password" id="asPw" autocomplete="new-password" disabled>
    <label>Enable password</label><input type="password" id="asEn" placeholder="only if needed" autocomplete="new-password" disabled></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Add', onClick: bg => addSwitchSave(bg, false) }, ...(APP ? [{ label: 'Add & collect', cls: 'primary', onClick: bg => addSwitchSave(bg, true) }] : [])] });
  setTimeout(() => { const own = $('#asOwn'); if (!own) return; own.onchange = () => ['asUser', 'asPw', 'asEn'].forEach(i => $('#' + i).disabled = !own.checked); $('#asIp').focus(); }, 30);
}
function addSwitchSave(bg, collect) {
  const ip = $('#asIp', bg).value.trim(), name = $('#asName', bg).value.trim(), vendor = $('#asVendor', bg).value;
  if (!ip || (!isIp(ip) && !/^[A-Za-z0-9][A-Za-z0-9.\-]*$/.test(ip))) { toast('Enter a valid IP address or host name.', { err: true }); return false; }
  let sw = siteSw().find(x => x.ip === ip);
  if (!sw) {
    importHostsCsv(`hostname,ip,vendor\n"${(name || ip).replace(/"/g, '')}","${ip}","${vendor}"`);
    sw = siteSw().find(x => x.ip === ip);
  } else { if (name && !sw.data) sw.hostname = name; if (vendor) sw.vendor = vendor; }
  if (!sw) { toast('Could not add the switch.', { err: true }); return false; }
  sw.ipManual = true; ui.collectSel[sw.id] = true;
  const own = $('#asOwn', bg).checked, user = $('#asUser', bg).value.trim(), pw = $('#asPw', bg).value, en = $('#asEn', bg).value;
  const after = () => { save(); render(); if (collect) setTimeout(() => startCollect([sw]), 100); };
  if (own && APP && user) api('/api/creds', { key: ip, username: user, password: pw, enable: en, keep: true }).then(x => { JOB.creds = x; toast(`${esc(sw.hostname)} added with its own login.`); after(); }).catch(e => toast(esc(e.message), { err: true }));
  else { toast(`${esc(sw.hostname)} added.`); after(); }
}

/* ---------- local vault: logins, running-configs and collect output are sealed on disk ---------- */
// AES-256 + HMAC-SHA-512 with one random 256-bit key (symmetric only = considered quantum-safe). The key is
// wrapped by Windows DPAPI, or – with a vault passphrase – only by the passphrase (PBKDF2-HMAC-SHA-512).
async function vaultCheck(quiet) {
  if (!APP) return;
  try { JOB.vault = await api('/api/vault'); } catch (e) { return; }
  if (!JOB.vault.unlocked && !quiet && !document.querySelector('#vPass')) await vaultUnlockDialog();
}
function vaultUnlockDialog(required) {
  return new Promise(res => {
    const mm = modal({ title: 'Unlock the NETCOLLECT vault', body: `<p style="margin-top:0">${required ? 'The project, saved logins and collected configurations are encrypted with your vault passphrase. Enter it to open them.' : 'Saved logins and collected configurations are protected with your vault passphrase.'}</p>
      <div class="form"><label>Passphrase</label><input type="password" id="vPass" autocomplete="current-password"></div><p class="muted" id="vErr" style="color:var(--red)"></p>`,
      buttons: [...(required ? [] : [{ label: 'Later', onClick: () => res(false) }]), { label: 'Unlock', cls: 'primary', onClick: bg => {
        const pass = $('#vPass', bg).value;
        api('/api/vault', { action: 'unlock', passphrase: pass }).then(r => { if (!r.ok) { $('#vErr', bg).textContent = r.error || 'Wrong passphrase'; return; } JOB.vault = r; bg.remove(); toast('Vault unlocked'); loadCreds(); res(true); })
          .catch(e => { $('#vErr', bg).textContent = e.message; });
        return false;
      } }] });
    if (required) mm.el.addEventListener('mousedown', e => { if (e.target === mm.el) e.stopImmediatePropagation(); }, true);   // no closing by a click beside it
    setTimeout(() => { const i = $('#vPass'); if (i) i.onkeydown = e => { if (e.key === 'Enter') i.closest('.modal').querySelector('.btn.primary').click(); }; }, 50);
  });
}
function vaultCardHtml() {
  const v = JOB.vault; if (!APP || !v) return '';
  return `<div class="card" style="margin-top:16px"><h3 style="margin-top:0">Local vault ${v.unlocked ? '<span class="badge ok">open</span>' : '<span class="badge crit">locked</span>'} ${v.passphrase ? '<span class="badge info">passphrase</span>' : '<span class="badge">Windows login</span>'}</h3>
    <p class="muted" style="margin-top:0;font-size:12.5px">Everything NETCOLLECT keeps on this PC – the project and its backups, saved logins, collected configurations and their revision history, raw collect files, scans, schedules, change audit logs and program logs – is encrypted with <b>${esc(v.cipher)}</b> using one random 256-bit key. Host keys in <span class="mono">known_hosts</span> are stored with hashed names.
      Only symmetric cryptography is used, which is considered safe against quantum computers (no RSA or elliptic curves that a quantum computer could break).
      The key itself is protected by <b>${esc(v.kdf)}</b>.${v.passphrase ? ' No Windows key backup is involved – without the passphrase nothing can be opened, so keep it safe: it cannot be recovered.' :
      ' On a domain PC, Windows also keeps a backup of that protection encrypted with the domain’s RSA key. Set a vault passphrase to remove that path too – then you type it once each time NETCOLLECT starts (scheduled collects wait until it is entered).'}</p>
    <div class="row" style="gap:8px">${!v.unlocked ? '<button class="btn primary" id="vUnlock">Unlock…</button>' : v.passphrase ? '<button class="btn" id="vChange">Change passphrase…</button><button class="btn" id="vRemove">Remove passphrase</button><button class="btn" id="vLock">Lock now</button>' : '<button class="btn primary" id="vSet">Set vault passphrase…</button>'}</div></div>`;
}
function bindVaultCard(pg, again) {
  const set = () => modal({ title: 'Vault passphrase', body: `<p style="margin-top:0">At least 12 characters. A long sentence is easiest to remember. <b>If it is lost, the saved logins and stored configurations cannot be opened</b> (collect again and re-enter logins).</p>
      <div class="form"><label>Passphrase</label><input type="password" id="vP1" autocomplete="new-password"><label>Again</label><input type="password" id="vP2" autocomplete="new-password"></div><p id="vErr" style="color:var(--red)"></p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Set passphrase', cls: 'primary', onClick: bg => {
      const a = $('#vP1', bg).value, b = $('#vP2', bg).value;
      if (a.length < 12) { $('#vErr', bg).textContent = 'Use at least 12 characters.'; return false; }
      if (a !== b) { $('#vErr', bg).textContent = 'The two entries differ.'; return false; }
      api('/api/vault', { action: 'setpass', passphrase: a }).then(r => { JOB.vault = r; toast('Vault passphrase set – the key is no longer protected by Windows DPAPI'); again(); }).catch(e => toast(esc(e.message), { kind: 'err' }));
    } }] });
  $('#vSet', pg)?.addEventListener('click', set);
  $('#vChange', pg)?.addEventListener('click', set);
  $('#vRemove', pg)?.addEventListener('click', async () => { if (!await confirmBox('Remove passphrase', 'Protect the vault key with your Windows login (DPAPI) again? NETCOLLECT then opens without a passphrase.', 'Remove passphrase')) return;
    try { JOB.vault = await api('/api/vault', { action: 'setpass', passphrase: '' }); again(); } catch (e) { toast(esc(e.message), { kind: 'err' }); } });
  $('#vLock', pg)?.addEventListener('click', async () => { JOB.vault = await api('/api/vault', { action: 'lock' }); again(); });
  $('#vUnlock', pg)?.addEventListener('click', () => vaultUnlockDialog().then(again));
}
