/* ============================== UI ============================== */
function toast(msg, opts = {}) {
  const t = document.createElement('div'); t.className = 'toast' + (opts.err ? ' err' : '');
  t.innerHTML = msg + (opts.action ? ` <button class="btn sm" style="margin-left:10px">${esc(opts.action)}</button>` : '');
  document.body.appendChild(t);
  if (opts.action) t.querySelector('button').onclick = () => { opts.onAction(); t.remove(); };
  setTimeout(() => t.remove(), opts.ms || 4200);
}
function modal({ title, body, buttons = [{ label: 'Close' }], width }) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" ${width ? `style="width:min(${width}px,95vw)"` : ''}><div class="mh">${esc(title)}</div><div class="mb">${body}</div><div class="mf"></div></div>`;
  const close = () => bg.remove();
  const mf = bg.querySelector('.mf');
  for (const b of buttons) {
    const el = document.createElement('button'); el.className = 'btn ' + (b.cls || ''); el.textContent = b.label;
    el.onclick = () => { if (b.onClick && b.onClick(bg) === false) return; close(); };
    mf.appendChild(el);
  }
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  document.body.appendChild(bg);
  const f = bg.querySelector('input,select,textarea'); if (f) setTimeout(() => f.focus(), 30);
  return { el: bg, close };
}
function confirmBox(title, text, okLabel = 'OK', danger) {
  return new Promise(res => modal({ title, body: `<p style="margin:0">${text}</p>`, buttons: [{ label: 'Cancel', onClick: () => res(false) }, { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => res(true) }] }));
}
function download(name, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
function showFile(name, content, note) {
  modal({ title: name, width: 860, body: `${note ? `<p class="muted" style="margin-top:0">${note}</p>` : ''}<textarea readonly rows="22" style="white-space:pre">${esc(content)}</textarea>`,
    buttons: [{ label: 'Copy', onClick: bg => { const ta = bg.querySelector('textarea'); ta.select(); navigator.clipboard?.writeText(content).catch(() => document.execCommand('copy')); toast('Copied to clipboard'); return false; } },
      { label: 'Download', cls: 'primary', onClick: () => { download(name, content); return false; } }, { label: 'Close' }] });
}
const safeName = s => String(s || 'site').replace(/[^\w\- .]+/g, '_').trim().replace(/\s+/g, '-');

/* ---------- shell ---------- */
const HIDDEN_TABS = ['ifaces', 'push', 'lldp', 'insights', 'history'];   // Interfaces from Devices, Push changes from the header button; LLDP, Suggestions and Config history are sub-pages of Devices
const TABS = [['topology', 'Topology'], ['collect', 'Collect'], ['switches', 'Devices'], ['stp', 'Spanning-Tree'], ['l3', 'Layer 3'], ...(APP ? [['ping', 'Ping']] : []), ['export', 'Export']];
/** the pages under Devices, shown as a second row of tabs */
const DEV_SUBS = () => [['switches', 'Inventory', 'switches'], ['lldp', 'LLDP neighbours', 'lldp'], ['insights', 'Suggestions', 'insights'], ...(APP ? [['history', 'Config history', 'history']] : [])];
const isDevSub = t => DEV_SUBS().some(x => x[0] === t);
function devSubnav() {
  const sc = sugCounts(), c = sc.urgent, w = sc.rec;
  return `<div class="subnav" role="tablist">${DEV_SUBS().map(([k, l, ic]) => `<button role="tab" data-tab="${k}" aria-selected="${ui.tab === k}" class="${ui.tab === k ? 'on' : ''}">${icon(ic)}<span>${l}</span>${k === 'switches' ? ` <span class="badge">${siteSw().length}</span>` : ''}${k === 'insights' && (c || w) ? ` <span class="badge ${c ? 'crit' : 'warn'}" title="${c} urgent, ${w} recommended">${c || w}</span>` : ''}</button>`).join('')}</div>`;
}
function render() { renderSites(); renderNav(); renderMain(); $('#projName').textContent = P.name; }
function renderSites() {
  $('#sites').innerHTML = P.sites.map(s => `<button class="site-tab ${s.id === P.activeSiteId ? 'on' : ''}" data-site="${s.id}" title="Double-click for site settings">${esc(s.name)} <span class="cnt">${siteSw(s.id).filter(x => !x.stub).length}</span></button>`).join('') +
    `<button class="btn ghost sm" id="addSite" title="Add a site">${icon('plus')}<span>Site</span></button>`;
}
function renderNav() {
  const on = k => ui.tab === k || (k === 'switches' && isDevSub(ui.tab));
  $('#nav').innerHTML = backBtn() + TABS.map(([k, l]) => `<button data-tab="${k}" class="${on(k) ? 'on' : ''}">${icon(k)}<span>${l}</span>${k === 'switches' ? ` <span class="badge">${siteSw().length}</span>` : ''}</button>`).join('') +
    `<span class="spacer"></span>` + (APP ? jobPill() : '') +
    `<button class="btn ghost sm" id="siteSettings" title="Rename the site or project, notes, delete the site">${icon('site')}<span>Site settings</span></button>`;
  const sn = $('#main .subnav'); if (sn) sn.outerHTML = devSubnav();
  sugEnsureCfgs();
}
function renderMain() {
  TICK = null;
  $('#btnCreds')?.classList.toggle('on', ui.tab === 'creds');
  $('#btnSettings')?.classList.toggle('on', ui.tab === 'settings');
  const m = $('#main');
  if (ui.tab === 'import') { ui.tab = 'collect'; ui.impOpen = true; }
  if (!TABS.some(t => t[0] === ui.tab) && !HIDDEN_TABS.includes(ui.tab) && !(APP && ui.tab === 'creds') && ui.tab !== 'settings') ui.tab = 'topology';
  if (ui.tab === 'push' && !APP) ui.tab = 'topology';
  pendBadge(); backNote();
  if (ui.tab === 'topology') { ui._viewTab = 'topology'; return renderTopology(m); }
  const oldView = $('.view', m), same = oldView && ui._viewTab === ui.tab, goBack = BACK.restore, keepY = goBack ? goBack.y : same ? oldView.scrollTop : 0; ui._viewTab = ui.tab;
  if (!same && ui.wiz) ui.wiz.rank = null;   // the install wizard sorts its switches again when it is opened
  // inner scroll boxes (the switch list, the job log, tables) keep their position too
  const inner = goBack ? goBack.inner : same ? $$('.tbl-wrap, #cLog', m).map(e => e.scrollTop) : [];
  m.innerHTML = `<div class="view">${isDevSub(ui.tab) ? devSubnav() : ''}<div class="page" id="page"></div></div>`;
  const pg = $('#page');
  if (keepY || inner.some(Boolean)) {
    // parts of a page arrive later (previous collections, schedule…): keep restoring while the page grows,
    // until the user scrolls himself or 3 s have passed
    const v = $('.view', m); let stop = false;
    const back = () => {
      if (stop || !v.isConnected) return;
      if (keepY) v.scrollTop = keepY;
      $$('.tbl-wrap, #cLog', v).forEach((e, i) => { if (inner[i]) e.scrollTop = inner[i]; });
    };
    const quit = () => { stop = true; ro?.disconnect(); ['wheel', 'mousedown', 'keydown', 'touchstart'].forEach(t => v.removeEventListener(t, quit, true)); };
    ['wheel', 'mousedown', 'keydown', 'touchstart'].forEach(t => v.addEventListener(t, quit, true));
    let ro = null; try { ro = new ResizeObserver(back); ro.observe(pg); } catch (e) { }
    requestAnimationFrame(back); setTimeout(back, 120); setTimeout(back, 400); setTimeout(back, 1200); setTimeout(quit, 3000);
  }
  ({ settings: renderSettings, creds: renderCreds, collect: APP ? renderCollectWithImport : renderImport, ifaces: renderIfaces, switches: renderSwitches, stp: renderStp, l3: renderL3, push: renderPush, lldp: renderLldp, insights: renderSuggestions, ping: renderPing, history: renderHistory, export: renderExport })[ui.tab](pg);
}
function go(tab, selId) {
  ui.tab = tab; if (selId) ui.sel = { type: 'sw', id: selId };
  render();
  if (selId && tab === 'topology') { const s = swById(selId); if (s) centerOn(s); }
}

/* ---------- site management ---------- */
function siteSettings() {
  const s = site(); delete s._restore;
  setTimeout(() => $$('[data-restore]').forEach(x => x.onclick = e => { e.preventDefault(); (s._restore ||= []).push(+x.dataset.restore); x.textContent = 'will be allowed on Save'; }), 50);
  modal({ title: 'Site settings', body: `<div class="form"><label>Site name</label><input id="ssName" type="text" value="${esc(s.name)}"><label>Project name</label><input id="ssProj" type="text" value="${esc(P.name)}"><label>Notes</label><textarea id="ssNotes" rows="4" style="font-family:var(--sans)">${esc(s.notes || '')}</textarea>${removedHtml(s)}</div>`,
    buttons: [{ label: 'Delete site', cls: 'danger', onClick: () => { deleteSite(); } }, { label: 'Cancel' },
      { label: 'Save', cls: 'primary', onClick: bg => { if (s._restore?.length) { s.removed = (s.removed || []).filter((x, i) => !s._restore.includes(i)); delete s._restore; relink(s.id); } s.name = $('#ssName', bg).value.trim() || s.name; P.name = $('#ssProj', bg).value.trim() || P.name; s.notes = $('#ssNotes', bg).value; save(); render(); } }] });
}
async function deleteSite() {
  const s = site();
  if (!await confirmBox('Delete site', `Delete <b>${esc(s.name)}</b> with ${siteSw(s.id).length} devices and ${siteLinks(s.id).length} cables? This cannot be undone (save the project first if unsure).${APP ? '<br><br>All its files in the data folder are deleted too: collected output, scans, the schedule, scheduled-run results, log lines and saved logins of its devices.' : ''}`, 'Delete', true)) return;
  const gone = siteSw(s.id), otherSites = P.sites.filter(x => x.id !== s.id).map(x => x.name);
  P.switches = P.switches.filter(x => x.siteId !== s.id); P.links = P.links.filter(x => x.siteId !== s.id); P.sites = P.sites.filter(x => x.id !== s.id);
  if (!P.sites.length) P.sites.push(newSite('Site 1'));
  P.activeSiteId = P.sites[0].id; siteChanged(); save(); render();
  cleanupFiles(s.id, gone, true, s.name, otherSites);
}
function addSite() {
  modal({ title: 'New site', body: `<div class="form"><label>Site name</label><input id="nsName" type="text" placeholder="e.g. Vejle HQ"></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Create', cls: 'primary', onClick: bg => { const n = $('#nsName', bg).value.trim(); if (!n) return false; const s = newSite(n); P.sites.push(s); P.activeSiteId = s.id; siteChanged(); save(); render(); } }] });
}

/* ---------- switch / link editing ---------- */
function switchForm(sw = {}) {
  return `<div class="form">
    <label>Hostname</label><input id="fHost" type="text" value="${esc(sw.hostname || '')}">
    <label>Management IP</label><input id="fIp" type="text" value="${esc(sw.ip || '')}" placeholder="10.0.0.10">
    <label>Vendor</label><select id="fVendor">${Object.entries(VENDORS).map(([k, v]) => `<option value="${k}" ${sw.vendor === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label>Model</label><input id="fModel" type="text" value="${esc(sw.model || '')}">
    <label>Role</label><select id="fRole">${ROLES.map(r => `<option ${sw.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select>
    <label>Notes</label><input id="fNotes" type="text" value="${esc(sw.notes || '')}">
  </div>`;
}
function addSwitchDialog(at) {
  modal({ title: 'Add switch', body: switchForm({ vendor: 'arubacx', role: 'access' }),
    buttons: [{ label: 'Cancel' }, { label: 'Add', cls: 'primary', onClick: bg => {
      const h = $('#fHost', bg).value.trim(); if (!h) return false;
      const v = viewCenter();
      const sw = { id: uid(), siteId: site().id, hostname: h, ip: $('#fIp', bg).value.trim(), vendor: $('#fVendor', bg).value, model: $('#fModel', bg).value.trim(), role: $('#fRole', bg).value, notes: $('#fNotes', bg).value, x: at?.x ?? v.x, y: at?.y ?? v.y };
      P.switches.push(sw); ui.sel = { type: 'sw', id: sw.id }; save(); render();
    } }] });
}
async function deleteSwitch(id) { return deleteDevices([id]); }
function portOptions(sw) {
  const set = new Set();
  for (const I of Object.values(sw?.data?.stp?.instances || {})) for (const p of Object.values(I.ports)) set.add(p.port);
  for (const p of Object.values(sw?.data?.ports || {})) set.add(p.name);
  return [...set].slice(0, 400).map(p => `<option value="${esc(p)}">`).join('');
}
function linkDialog(aId, bId, l) {
  const A = swById(aId), B = swById(bId);
  modal({ title: l ? 'Edit cable' : 'New cable', body: `<div class="form">
    <label>${esc(A.hostname)} port</label><input id="lpA" type="text" list="dlA" value="${esc(l?.a.port || '')}" placeholder="e.g. 1/1/49"><datalist id="dlA">${portOptions(A)}</datalist>
    <label>${esc(B.hostname)} port</label><input id="lpB" type="text" list="dlB" value="${esc(l?.b.port || '')}" placeholder="e.g. Gi1/0/48"><datalist id="dlB">${portOptions(B)}</datalist>
    <label>Media</label><select id="lMedia">${['', 'Copper', 'Fiber MM', 'Fiber SM', 'DAC', 'Wireless bridge', 'VSX/ISL', 'LAG'].map(m => `<option ${l?.media === m ? 'selected' : ''}>${m}</option>`).join('')}</select>
    <label>Label</label><input id="lLabel" type="text" value="${esc(l?.label || '')}" placeholder="optional, e.g. 10G uplink">
  </div>`, buttons: [{ label: 'Cancel' }, { label: l ? 'Save' : 'Add cable', cls: 'primary', onClick: bg => {
    const x = l || { id: uid(), siteId: site().id, a: { sw: aId }, b: { sw: bId }, bend: null, src: 'manual' };
    x.a.port = $('#lpA', bg).value.trim(); x.b.port = $('#lpB', bg).value.trim(); x.b.guess = false;
    x.media = $('#lMedia', bg).value; x.label = $('#lLabel', bg).value.trim();
    if (!l) P.links.push(x);
    ui.sel = { type: 'link', id: x.id }; save(); render();
  } }] });
}

/* ============================== TOPOLOGY ============================== */
let drag = null, raf = 0;
function viewCenter() {
  const s = site(); const cw = $('#cw'); const r = cw ? cw.getBoundingClientRect() : { width: 1000, height: 700 };
  return { x: (r.width / 2 - s.view.x) / s.view.k, y: (r.height / 2 - s.view.y) / s.view.k };
}
function renderTopology(m) {
  const s = site(); const insts = siteInstances();
  m.innerHTML = `<div id="topo">
    <div class="canvas-wrap" id="cw">
      <div class="toolbar">
        <div class="tb-group">
          <button class="btn sm" id="tbAdd" title="Add a device">${icon('plus')}<span>Device</span></button>
          <button class="btn sm ${ui.linkMode ? 'on' : ''}" id="tbLink" title="Draw a cable: click two switches">${icon('cable')}<span>Cable</span></button>
        </div>
        <span id="layoutBar" class="tb-group"></span>
        <div class="tb-group">
          <label class="tb-ic" for="tbView" title="Layout">${icon('layout')}</label><select id="tbView" title="Layout – each layout keeps its own positions, move devices freely in any of them">${LAYOUTS.map(([k, l]) => `<option value="${k}" ${layoutMode(s) === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button class="btn sm icon-only" id="tbLayout" title="Re-arrange: calculate this layout again – nothing overlaps afterwards" aria-label="Re-arrange">${icon('refresh')}</button>
        </div>
        <div class="tb-group">
          <label class="tb-ic" for="tbColor" title="Colour devices and cables by">${icon('eye')}</label><select id="tbColor" title="Colour devices and cables by">${[['stp', 'STP role'], ['tc', 'Topology changes'], ['vendor', 'Vendor'], ['role', 'Device role']].map(([k, l]) => `<option value="${k}" ${ui.colorBy === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <div class="tb-menu"><button class="btn sm" data-pop="tbShowPop" title="What is drawn">Show ${icon('chevron')}</button>
            <div class="tb-pop" id="tbShowPop" hidden>
              <div class="tb-pop-h">On the drawing</div>
              <label class="chk"><input type="checkbox" id="tbPorts" ${ui.showPorts ? 'checked' : ''}>Port names on cables</label>
              <label class="chk" title="The front of each switch with its active ports lit. Not shown in the Schematic layout."><input type="checkbox" id="tbFp" ${fpOn() ? 'checked' : ''}>Switch front panels</label>
              <label class="chk" title="Add access points found via LLDP to the drawing"><input type="checkbox" id="tbAps" ${setting('showAPs', true) ? 'checked' : ''}>Access points</label>
              <label class="chk"><input type="checkbox" id="tbEnd" ${ui.showEnd ? 'checked' : ''}>Other endpoints (LLDP)</label>
              <label class="chk"><input type="checkbox" id="tbMini" ${setting('minimap', true) ? 'checked' : ''}>Overview map</label>
              <label class="chk"><input type="checkbox" id="tbLegendOn" ${setting('legend', true) ? 'checked' : ''}>Legend</label>
            </div></div>
          <button class="btn sm" id="tbCols" title="Choose what each device box shows">${icon('columns')}<span>Labels</span></button>
        </div>
        <div class="tb-group tb-find" style="position:relative">${icon('search')}<input type="search" id="tbFind" placeholder="Find device – name, IP, serial, model" value="${esc(ui.find || '')}" autocomplete="off" spellcheck="false"><div id="findList" class="findlist" hidden></div></div>
        <span class="tb-spacer"></span>
        ${APP ? `<div class="tb-group"><button class="btn sm" id="tbCollectAll" title="Collect all switches with an IP in this site">${icon('collect')}<span>Collect all</span></button></div>` : ''}
        <div class="tb-group">
          <div class="tb-menu"><button class="btn sm ${s.bg ? 'on' : ''}" data-pop="tbMapPop" title="Floor plan / site map behind the drawing">${icon('map')}<span>Map</span> ${icon('chevron')}</button>
            <div class="tb-pop" id="tbMapPop" hidden>
              <div class="tb-pop-h">Site map</div>
              <button class="btn sm" id="tbBg" title="Upload a floor plan / site map image">${icon('image')}<span>${s.bg ? 'Replace image…' : 'Upload image…'}</span></button>
              ${s.bg ? `<button class="btn sm ${ui.bgEdit ? 'on' : ''}" id="tbBgEdit" title="Move and scale the map">${ui.bgEdit ? 'Done moving' : 'Move / scale map'}</button>
              <label class="tb-range">Opacity<input type="range" id="tbBgOp" min="0.05" max="1" step="0.05" value="${s.bg.opacity}" title="Map opacity"></label>
              <button class="btn sm danger" id="tbBgDel" title="Remove map">Remove map</button>` : ''}
            </div></div>
          <div class="tb-menu"><button class="btn sm" data-pop="tbExpPop" title="Export the drawing">${icon('download')}<span>Export</span> ${icon('chevron')}</button>
            <div class="tb-pop right" id="tbExpPop" hidden>
              <div class="tb-pop-h">Export this drawing</div>
              <button class="btn sm" id="tbPng" title="Image for reports and e-mail">PNG image</button>
              <button class="btn sm" id="tbSvg" title="Scalable vector image">SVG vector</button>
              <button class="btn sm" id="tbDrawio" title="Export to draw.io / diagrams.net with vendor icons (Cisco, Fortinet, Aruba)">draw.io diagram…</button>
              <button class="btn sm" id="tbNetbox" title="CSV files for NetBox's Import pages: sites, devices, interfaces, VLANs, IP addresses and cables">NetBox import…</button>
            </div></div>
        </div>
      </div>
      <svg id="svg" class="${ui.linkMode ? 'linking' : ''}">
        <style>
          .hdl{opacity:0;transition:opacity .12s}.lkg:hover .hdl,.lkg.sel .hdl{opacity:1}
          .nd:hover rect.box{stroke:#5b7088}
          text{font-family:${TH().font}}
          .pl{font-family:Consolas,ui-monospace,monospace;font-size:10.5px;fill:${TH().pl};paint-order:stroke;stroke:${TH().plStroke};stroke-width:3px}
          .plp rect{fill:${TH().node};stroke:${TH().nodeStroke};stroke-width:1}.plp .pl{stroke:none;font-size:10px}
          .lkg .ln{transition:stroke-width .1s}.lkg:hover .ln{stroke-width:calc(var(--w) + 1.2px)}
        </style>
        <g id="vp"><defs><filter id="ndShadow" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#000" flood-opacity="${TH().canvas === '#f3f5f8' ? '.12' : '.35'}"/></filter></defs><g id="gbg"><image id="bgImg" preserveAspectRatio="none"/><rect id="bgEdge" fill="none" stroke="#3fb6a8" stroke-dasharray="8 6" stroke-width="2"/></g><g id="glinks"></g><g id="gend"></g><g id="gnodes"></g></g>
      </svg>
      <div class="legend" id="legend" ${setting('legend', true) ? '' : 'hidden'}></div>
      <div class="mapdock">
        <div class="minimap" id="minimap" ${setting('minimap', true) ? '' : 'hidden'}><svg id="mmSvg"><g id="mmContent"></g><rect id="mmView"/></svg></div>
        <div class="zoomctl">
          <button id="zIn" title="Zoom in (mouse wheel, or pinch on the touchpad)" aria-label="Zoom in">${icon('plus')}</button>
          <button id="zPct" title="Zoom to 100 %">100%</button>
          <button id="zOut" title="Zoom out" aria-label="Zoom out">${icon('minus')}</button>
          <button id="tbFit" title="Zoom to fit everything" aria-label="Fit">${icon('fit')}</button>
        </div>
      </div>
      ${ui.linkMode ? `<div class="hint">${ui.linkFrom ? 'Now click the second switch' : 'Click the first switch for the new cable'} · Esc to cancel</div>` : ''}
      ${ui.bgEdit ? `<div class="hint">Drag to move the map <input type="range" id="tbBgScale" min="0.1" max="4" step="0.02" value="${(s.bg.scale || 1)}" title="Map scale" style="width:110px;vertical-align:middle"> scale <button class="btn sm primary" id="tbBgDone">Done</button></div>` : ''}
      ${!siteSw().length ? `<div class="empty"><div class="card"><h3>No devices in “${esc(s.name)}” yet</h3><p class="muted">${APP ? 'Collect from your switches: enter a login and a subnet on the Collect tab and the program finds the switches, reads them (read-only) and draws the topology.' : 'Import the files from the SecureCRT collector, import a scan CSV, or add switches by hand.'} You can also upload a site map first and place devices on it.</p>
        <div class="row" style="justify-content:center">${APP ? `<button class="btn primary" onclick="go('collect')">Collect switches</button><button class="btn" onclick="ui.impOpen=true;go('collect')">Import files</button>` : `<button class="btn primary" onclick="go('collect')">Import files</button>`}<button class="btn" onclick="addSwitchDialog()">Add device</button><button class="btn" onclick="loadDemo();render()">Load demo site</button></div></div></div>` : ''}
    </div>
    <aside class="panel ${ui.sel ? '' : 'closed'}" id="panel"></aside>
  </div>`;
  bindTopo();
  drawTopo();
  renderPanel();
  if (!s._fitted && siteSw().length) { s._fitted = true; setTimeout(fit, 0); }
}
function bindTopo() {
  const s = site();
  $('#tbAdd').onclick = () => addSwitchDialog();
  $('#tbLink').onclick = () => { ui.linkMode = !ui.linkMode; ui.linkFrom = null; renderTopology($('#main')); };
  $('#tbLayout').onclick = () => rearrange();
  bindFind(); updateLayoutBar();
  $('#tbView').onchange = e => switchLayout(e.target.value);
  $('#tbFit').onclick = fit;
  $('#tbCols').onclick = e => columnsMenu(e.currentTarget);
  if ($('#tbCollectAll')) $('#tbCollectAll').onclick = () => collectAll();
  $('#tbColor').onchange = e => { ui.colorBy = e.target.value; P.settings ||= {}; P.settings.colorBy = ui.colorBy; save(); drawTopo(); };
  $('#tbPorts').onchange = e => { ui.showPorts = e.target.checked; P.settings ||= {}; P.settings.showPorts = ui.showPorts; save(); drawTopo(); };
  $('#tbFp').onchange = e => { P.settings ||= {}; P.settings.faceplates = e.target.checked; fpMakeRoom(); save(); drawTopo(); renderPanel(); };
  $('#tbEnd').onchange = e => { ui.showEnd = e.target.checked; drawTopo(); };
  $('#tbAps').onchange = e => { setShowAPs(e.target.checked); drawTopo(); renderSites(); renderNav(); };
  $('#tbBg').onclick = () => $('#fileBg').click();
  if (s.bg) {
    $('#tbBgEdit').onclick = () => { ui.bgEdit = !ui.bgEdit; renderTopology($('#main')); };
    $('#tbBgOp').oninput = e => { s.bg.opacity = +e.target.value; drawBg(); save(); };
    if ($('#tbBgScale')) $('#tbBgScale').oninput = e => { scaleBg(+e.target.value); };
    if ($('#tbBgDone')) $('#tbBgDone').onclick = () => { ui.bgEdit = false; renderTopology($('#main')); };
    $('#tbBgDel').onclick = async () => { if (await confirmBox('Remove map', 'Remove the background map from this site?', 'Remove', true)) { s.bg = null; ui.bgEdit = false; save(); renderTopology($('#main')); } };
  }
  bindTbMenus();
  $('#tbMini').onchange = e => { P.settings ||= {}; P.settings.minimap = e.target.checked; $('#minimap').hidden = !e.target.checked; save(); drawMinimap(); };
  $('#tbLegendOn').onchange = e => { P.settings ||= {}; P.settings.legend = e.target.checked; $('#legend').hidden = !e.target.checked; save(); };
  $('#zIn').onclick = () => zoomBy(1.25);
  $('#zOut').onclick = () => zoomBy(0.8);
  $('#zPct').onclick = () => zoomBy(1 / site().view.k);
  bindMinimap();
  $('#tbPng').onclick = () => exportImage('png');
  $('#tbSvg').onclick = () => exportImage('svg');
  $('#tbDrawio').onclick = () => drawioDialog();
  $('#tbNetbox').onclick = () => netboxDialog();
  const svg = $('#svg');
  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', onUp);
  svg.addEventListener('wheel', onWheel, { passive: false });
  window.svgMenu = (target, x, y) => {
    const e = { target, clientX: x, clientY: y };
    const n = e.target.closest?.('[data-node]'), lk = e.target.closest?.('[data-link]');
    if (!n && !lk) return;
    if (n) {
      const sw = swById(n.dataset.node);
      const many = ui.multi.has(sw.id) && ui.multi.size > 1;
      // only the menu: the panel opens with a left click. A right click beside the marked devices unmarks them
      if (!many && ui.multi.size) { ui.multi.clear(); if (ui.sel?.type === 'multi') ui.sel = null; drawTopo(); renderPanel(); }
      const grpItems = many ? [{ key: 'grp', label: `Group these ${ui.multi.size} devices…`, fn: () => groupDialog(multiList()) }] : [];
      if (ui.multi.size === 2) grpItems.push({ key: 'merge', label: 'Merge these 2 devices (same switch)…', fn: async () => {
        const [x, y] = multiList(); const keep = x.data && !y.data ? x : y.data && !x.data ? y : x, dup = keep === x ? y : x;
        if (!await confirmBox('Merge devices', `Merge <b>${esc(dup.hostname)}</b> into <b>${esc(keep.hostname)}</b>? Its cables move over and the newest collected data is kept.`)) return;
        mergeDevice(keep, dup); ui.multi.clear(); ui.sel = { type: 'sw', id: keep.id }; relink(); save(); drawTopo(); renderPanel(); toast('Devices merged.');
      } });
      if (sw.group) grpItems.push({ key: 'ungrp', label: `Ungroup “${groupName(sw)}”`, fn: () => ungroup(sw) });
      const tagItems = [...grpItems, { key: 'tag', label: many ? `Add tag to ${ui.multi.size} devices…` : 'Add tag…', fn: () => tagDialog(sw) },
        ...(sw.tags || []).map(t => ({ key: 'rt' + t.t, label: `Remove tag “${t.t}”`, fn: () => removeTag(sw, t.t) }))];
      const rsMany = many ? multiList().filter(resetStatsOk) : [];
      showCtx(e.clientX, e.clientY, [...tagItems, ...(many ? [{ key: 'bedit', label: 'Edit selected…', fn: () => bulkEditDialog(multiList()) }, ...(multiList().some(fwOk) ? [{ key: 'bfw', label: `Update firmware on ${multiList().filter(fwOk).length} switch(es)…`, fn: () => fwDialog(multiList()) }] : []), ...(rsMany.length ? [{ key: 'brs', label: `Reset statistics on ${rsMany.length} switch${rsMany.length > 1 ? 'es' : ''}…`, fn: () => resetStatsReview(rsMany) }] : []), { key: 'bdel', label: `Remove ${ui.multi.size} devices…`, cls: 'danger', fn: () => deleteDevices(multiList().map(x => x.id)) }] : deviceActions(sw))], many ? `${ui.multi.size} devices` : sw.hostname);
    }
    else { const l = P.links.find(x => x.id === lk.dataset.link);
      showCtx(e.clientX, e.clientY, [{ key: 'edit', label: 'Edit ports / label', fn: () => linkDialog(l.a.sw, l.b.sw, l) }, { key: 'str', label: 'Straighten', fn: () => { l.bend = null; save(); drawTopo(); } },
        { key: 'del', label: 'Delete cable', cls: 'danger', fn: () => { P.links = P.links.filter(x => x !== l); if (ui.sel?.id === l.id) ui.sel = null; save(); drawTopo(); renderPanel(); } }], 'Cable'); }
   };
  svg.addEventListener('dblclick', e => {
    const h = e.target.closest('[data-handle]');
    if (h) { const l = P.links.find(x => x.id === h.dataset.handle); if (l) { l.bend = null; save(); drawTopo(); } return; }
    const n = e.target.closest('[data-node]');
    if (n && !ui.linkMode) { const dc = setting('dblClick', 'ssh'); if (dc === 'ssh') openSsh(swById(n.dataset.node)); else if (dc === 'panel') { ui.sel = { type: 'sw', id: n.dataset.node }; drawTopo(); renderPanel(); } return; }
    if (!n && !ui.bgEdit) { const w = toWorld(e); addSwitchDialog(w); }
  });
}
function toWorld(e) {
  const r = $('#svg').getBoundingClientRect(); const v = site().view;
  return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k };
}
function onDown(e) {
  const s = site(); const w = toWorld(e);
  // right (or middle) button: move the map; a right click without moving opens the menu (see onUp)
  if (e.button === 2 || e.button === 1) {
    drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: s.view.x, vy: s.view.y, moved: false, right: e.button === 2, cx: e.clientX, cy: e.clientY, target: e.target };
    $('#svg').setPointerCapture(e.pointerId); $('#svg').classList.add('panning'); e.preventDefault(); return;
  }
  if (e.button !== 0) return;
  const h = e.target.closest('[data-handle]'), n = e.target.closest('[data-node]'), lk = e.target.closest('[data-link]');
  if (ui.linkMode) {
    if (n) {
      const id = n.dataset.node;
      if (!ui.linkFrom) { ui.linkFrom = id; renderTopology($('#main')); }
      else if (ui.linkFrom !== id) { const a = ui.linkFrom; ui.linkFrom = null; ui.linkMode = false; renderTopology($('#main')); linkDialog(a, id); }
    }
    return;
  }
  if (h) { const l = P.links.find(x => x.id === h.dataset.handle); drag = { type: 'bend', l, moved: false }; ui.sel = { type: 'link', id: l.id }; }
  else if (n && !ui.bgEdit && (e.shiftKey || e.ctrlKey || e.metaKey)) { toggleMulti(n.dataset.node); drawTopo(); renderPanel(); return; }
  else if (n && !ui.bgEdit) {
    const sw = swById(n.dataset.node);
    if (ui.multi.has(sw.id) && ui.multi.size > 1) drag = { type: 'group', sw, list: multiList().map(s => ({ s, ox: w.x - s.x, oy: w.y - s.y })), moved: false };
    else if (sw.group && groupMembers(sw).length > 1) drag = { type: 'group', sw, list: groupMembers(sw).map(s => ({ s, ox: w.x - s.x, oy: w.y - s.y })), moved: false };
    else drag = { type: 'node', sw, ox: w.x - sw.x, oy: w.y - sw.y, moved: false };
  }
  else if (lk && !ui.bgEdit) { ui.sel = { type: 'link', id: lk.dataset.link }; drawTopo(); renderPanel(); return; }
  else if (ui.bgEdit && s.bg) drag = { type: 'bg', sx: e.clientX, sy: e.clientY, bx: s.bg.x, by: s.bg.y, moved: false };
  // left button on empty space: drag a box to mark devices (Shift/Ctrl adds to the selection)
  else drag = { type: 'marq', x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: e.shiftKey || e.ctrlKey || e.metaKey, moved: false };
  $('#svg').setPointerCapture(e.pointerId);
  if (drag.type === 'pan') $('#svg').classList.add('panning');
}
function onMove(e) {
  if (!drag) return;
  const s = site(); const w = toWorld(e);
  const sn = setting('snap', 0), snap = v => sn ? Math.round(v / sn) * sn : Math.round(v);
  if (drag.type === 'group') { for (const g of drag.list) { g.s.x = snap(w.x - g.ox); g.s.y = snap(w.y - g.oy); } drag.moved = true; }
  else if (drag.type === 'marq') { drag.x1 = w.x; drag.y1 = w.y; drag.moved = true; drawMarquee(drag); return; }
  else if (drag.type === 'node') { const nx = snap(w.x - drag.ox), ny = snap(w.y - drag.oy); if (Math.abs(nx - drag.sw.x) + Math.abs(ny - drag.sw.y) > 1) drag.moved = true; drag.sw.x = nx; drag.sw.y = ny; }
  else if (drag.type === 'bend') {
    const l = drag.l, A = swById(l.a.sw), B = swById(l.b.sw);
    l.bend = { dx: Math.round(w.x - (A.x + B.x) / 2), dy: Math.round(w.y - (A.y + B.y) / 2) }; drag.moved = true;
  }
  else if (drag.type === 'pan') { s.view.x = drag.vx + e.clientX - drag.sx; s.view.y = drag.vy + e.clientY - drag.sy; if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3) drag.moved = true; }
  else if (drag.type === 'bg') { s.bg.x = drag.bx + (e.clientX - drag.sx) / s.view.k; s.bg.y = drag.by + (e.clientY - drag.sy) / s.view.k; drag.moved = true; }
  cancelAnimationFrame(raf); raf = requestAnimationFrame(drag.type === 'pan' ? applyView : drag.type === 'bg' ? drawBg : drawTopo);
}
function onUp() {
  if (!drag) return;
  const d = drag; drag = null; $('#svg')?.classList.remove('panning');
  if (d.type === 'marq') {
    drawMarquee(null);
    const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
    if (!d.moved || (x1 - x0 < 4 && y1 - y0 < 4)) { if (!d.add) { ui.sel = null; ui.multi.clear(); drawTopo(); renderPanel(); } return; }
    const hit = siteSw().filter(s => s.x + nodeW(s) / 2 >= x0 && s.x - nodeW(s) / 2 <= x1 && s.y + nodeH(s) / 2 >= y0 && s.y - nodeH(s) / 2 <= y1).map(s => s.id);
    selectIds(hit, d.add); drawTopo(); renderPanel(); return;
  }
  if ((d.type === 'node' || d.type === 'group') && !d.moved) { ui.multi.clear(); ui.sel = { type: 'sw', id: d.sw.id }; drawTopo(); renderPanel(); return; }
  if (d.type === 'pan' && !d.moved) { if (d.right) svgMenu(d.target, d.cx, d.cy); return; }
  if (d.type === 'bend') renderPanel();
  if (d.moved || d.type === 'pan') save();
  if (d.moved && d.type !== 'pan') updateLayoutBar();
}
function onWheel(e) {
  e.preventDefault();
  const s = site(), v = s.view; const r = $('#svg').getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  // a pinch on a touchpad arrives as Ctrl + wheel in small steps: follow the fingers; one step is never more than a notch of a mouse wheel
  const step = e.ctrlKey ? Math.max(-0.15, Math.min(0.15, e.deltaY * 0.01)) : e.deltaY * 0.0015;
  const k = Math.min(4, Math.max(0.08, v.k * Math.exp(-step)));
  v.x = mx - (mx - v.x) * k / v.k; v.y = my - (my - v.y) * k / v.k; v.k = k;
  applyView(); clearTimeout(onWheel.t); onWheel.t = setTimeout(save, 400);
}
function applyView() {
  const v = site().view; $('#vp')?.setAttribute('transform', `translate(${v.x},${v.y}) scale(${v.k})`);
  const z = $('#zPct'); if (z) z.textContent = Math.round(v.k * 100) + '%';
  mmViewRect();
}
/** zoom around the middle of the canvas (toolbar buttons) */
function zoomBy(f) {
  const s = site(), v = s.view, r = $('#svg')?.getBoundingClientRect(); if (!r) return;
  const k = Math.min(4, Math.max(0.08, v.k * f)), mx = r.width / 2, my = r.height / 2;
  v.x = mx - (mx - v.x) * k / v.k; v.y = my - (my - v.y) * k / v.k; v.k = k;
  applyView(); clearTimeout(zoomBy.t); zoomBy.t = setTimeout(save, 400);
}
/** toolbar drop-downs (Show, Map, Export): the controls stay in the page, only their box opens and closes */
function bindTbMenus() {
  const closeAll = except => $$('.tb-pop').forEach(p => { if (p !== except) p.hidden = true; });
  $$('[data-pop]').forEach(b => b.onclick = e => { e.stopPropagation(); const p = $('#' + b.dataset.pop); const open = p.hidden; closeAll(p); p.hidden = !open; });
  $$('.tb-pop').forEach(p => p.addEventListener('click', e => { if (e.target.closest('button')) p.hidden = true; }));
  if (!bindTbMenus.doc) { bindTbMenus.doc = true; document.addEventListener('mousedown', e => { if (!e.target.closest('.tb-menu')) $$('.tb-pop').forEach(p => p.hidden = true); }, true); }
}
/* ---------- overview map (bottom right): the whole site small, the visible part as a frame; click or drag to move there ---------- */
const MM = { W: 200, H: 132, b: null, k: 1, ox: 0, oy: 0 };
function drawMinimap() {
  const box = $('#minimap'), g = $('#mmContent'); if (!box || !g) return;
  const sws = siteSw().filter(S => !schemHidden(S));
  if (box.hidden || sws.length < 2) { g.innerHTML = ''; box.classList.toggle('none', sws.length < 2); MM.b = null; return; }
  box.classList.remove('none');
  const b = bbox(); if (!b) return;
  const pad = 10, k = Math.min((MM.W - 2 * pad) / (b.x1 - b.x0), (MM.H - 2 * pad) / (b.y1 - b.y0));
  MM.b = b; MM.k = k; MM.ox = (MM.W - (b.x1 - b.x0) * k) / 2 - b.x0 * k; MM.oy = (MM.H - (b.y1 - b.y0) * k) / 2 - b.y0 * k;
  const X = x => (x * k + MM.ox).toFixed(1), Y = y => (y * k + MM.oy).toFixed(1);
  const lines = siteLinks().map(l => { const A = swById(l.a.sw), B = swById(l.b.sw); return A && B && !schemHidden(A) && !schemHidden(B) ? `<line x1="${X(A.x)}" y1="${Y(A.y)}" x2="${X(B.x)}" y2="${Y(B.y)}"/>` : ''; }).join('');
  const R = rootInfo();
  const nodes = sws.map(S => { const w = Math.max(3, nodeW(S) * k), h = Math.max(2.5, nodeH(S) * k * 0.6); return `<rect x="${X(S.x - nodeW(S) / 2)}" y="${Y(S.y) - h / 2}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" class="${R.sw?.id === S.id ? 'root' : S.kind === 'ap' ? 'ap' : ''}"/>`; }).join('');
  g.innerHTML = `<g class="mm-l">${lines}</g><g class="mm-n">${nodes}</g>`;
  mmViewRect();
}
function mmViewRect() {
  const r = $('#mmView'), svg = $('#svg'); if (!r || !svg || !MM.b) { r?.setAttribute('width', 0); return; }
  const v = site().view, c = svg.getBoundingClientRect();
  const x0 = -v.x / v.k, y0 = -v.y / v.k, x1 = (c.width - v.x) / v.k, y1 = (c.height - v.y) / v.k;
  const X = x => x * MM.k + MM.ox, Y = y => y * MM.k + MM.oy;
  const ax = Math.max(1, X(x0)), ay = Math.max(1, Y(y0)), bx = Math.min(MM.W - 1, X(x1)), by = Math.min(MM.H - 1, Y(y1));
  r.setAttribute('x', ax); r.setAttribute('y', ay); r.setAttribute('width', Math.max(0, bx - ax)); r.setAttribute('height', Math.max(0, by - ay));
}
function bindMinimap() {
  const m = $('#mmSvg'); if (!m) return;
  const go2 = e => {
    if (!MM.b) return; const r = m.getBoundingClientRect(), svg = $('#svg').getBoundingClientRect(), v = site().view;
    const wx = (e.clientX - r.left - MM.ox) / MM.k, wy = (e.clientY - r.top - MM.oy) / MM.k;
    v.x = svg.width / 2 - wx * v.k; v.y = svg.height / 2 - wy * v.k; applyView();
  };
  m.addEventListener('pointerdown', e => { m.setPointerCapture(e.pointerId); m._drag = true; go2(e); });
  m.addEventListener('pointermove', e => { if (m._drag) go2(e); });
  m.addEventListener('pointerup', () => { m._drag = false; save(); });
}
function drawBg() {
  const s = site(), img = $('#bgImg'), edge = $('#bgEdge'); if (!img) return;
  if (!s.bg) { img.setAttribute('width', 0); edge.setAttribute('width', 0); return; }
  if (img.getAttribute('href') !== s.bg.img) img.setAttribute('href', s.bg.img);
  for (const el of [img, edge]) { el.setAttribute('x', s.bg.x); el.setAttribute('y', s.bg.y); el.setAttribute('width', s.bg.w * (s.bg.scale || 1)); el.setAttribute('height', s.bg.h * (s.bg.scale || 1)); }
  img.setAttribute('opacity', s.bg.opacity);
  edge.style.display = ui.bgEdit ? '' : 'none';
}
function scaleBg(k) {
  const b = site().bg; const old = b.scale || 1;
  const cx = b.x + b.w * old / 2, cy = b.y + b.h * old / 2;
  b.scale = k; b.x = cx - b.w * k / 2; b.y = cy - b.h * k / 2; drawBg(); clearTimeout(scaleBg.t); scaleBg.t = setTimeout(save, 400);
}
function tcColor(n) {
  if (n == null) return '#1b242e';
  const t = Math.min(1, Math.log10(Math.max(1, n)) / 5); // 1 → 100k
  const a = [27, 58, 52], b = [227, 168, 63], c = [205, 64, 58];
  const mix = (x, y, f) => x.map((v, i) => Math.round(v + (y[i] - v) * f));
  const col = t < 0.6 ? mix(a, b, t / 0.6) : mix(b, c, (t - 0.6) / 0.4);
  return `rgb(${col.join(',')})`;
}
const ROLECOL = { core: '#3a2f5c', distribution: '#1d3a57', access: '#1b3a33', other: '#262f3a' };
function drawTopo() {
  TICK = null;
  if (!$('#svg')) return;
  applyView(); drawBg();
  if (schemOn()) return drawSchematic();
  if (!drag) fpMakeRoom();
  const id = curInst(); const sws = siteSw(); const links = allLinks(); const R = rootInfo();
  const sel = ui.sel;
  // ---- links
  const groups = {};
  for (const l of links) { const k = [l.a.sw, l.b.sw].sort().join('|'); (groups[k] ||= []).push(l); }
  let L = '';
  const ends = [];
  for (const l of links) {
    const A = swById(l.a.sw), B = swById(l.b.sw); if (!A || !B) continue;
    if (A.data?.mclag && mcPeer(A)?.id === B.id) continue;   // stack-pair ISL: not drawn, the pair frame shows it
    const g = groups[[l.a.sw, l.b.sw].sort().join('|')]; const idx = g.indexOf(l), n = g.length;
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
    const off = (idx - (n - 1) / 2) * 30 * (A.id < B.id ? 1 : -1);
    const hx = l.bend ? mx + l.bend.dx : mx - dy / len * off, hy = l.bend ? my + l.bend.dy : my + dx / len * off;
    const cx = 2 * hx - mx, cy = 2 * hy - my;
    const pa = stpPort(A, l.a.port, id), pb = stpPort(B, l.b.port, id);
    const blocked = [pa, pb].some(p => p && (['Alternate', 'Backup'].includes(p.role) || ['Blocking', 'Broken'].includes(p.state)));
    if (blocked && setting('hideBlocked', false)) continue;
    const down = [pa, pb].some(p => p && (p.state === 'Down' || p.role === 'Disabled'));
    const known = pa || pb;
    const sp = cableSpeed(l);
    let col = known ? (blocked ? '#e5574f' : down ? '#5f6f80' : sp.col) : '#6b7785';
    let width = sp.w;
    if (ui.colorBy === 'tc') { const t = Math.max(pa?.tcnRx || 0, pb?.tcnRx || 0, pa?.tcnTx || 0, pb?.tcnTx || 0); width = 1.5 + Math.min(7, Math.log10(1 + t) * 1.4); if (t > 0) col = tcColor(t); }
    // only blocked (dashed) and down (dotted) cables are not solid lines
    const wide = Math.max(0, width - 2.2);   // the round ends of a thick line fill the gaps, so the gaps grow with it
    const dash = blocked ? `${7 + wide} ${6 + wide * 1.6}` : down ? `2 ${4 + wide * 1.6}` : '';
    const isSel = sel?.type === 'link' && sel.id === l.id;
    const d = `M${A.x},${A.y} Q${cx},${cy} ${B.x},${B.y}`;
    L += `<g class="lkg ${isSel ? 'sel' : ''}" data-link="${l.id}">
      <path d="${d}" stroke="transparent" stroke-width="14" fill="none"/>
      <title>${esc(A.hostname)} ${esc(l.a.port || '')} ↔ ${esc(B.hostname)} ${esc(l.b.port || '')}${sp.mb ? ' · ' + stpSpeedTxt(sp.mb) : ''}</title>
      ${isSel ? `<path d="${d}" stroke="#3fb6a8" stroke-opacity=".35" stroke-width="${width + 7}" fill="none"/>` : ''}
      <path class="ln" style="--w:${width.toFixed(1)}px" d="${d}" stroke="${col}" stroke-width="${width}" fill="none" ${dash ? `stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>
      ${l.label || l.media ? `<text x="${hx}" y="${hy - 9}" text-anchor="middle" class="pl" style="fill:#8a9aab">${esc(l.label || l.media)}</text>` : ''}
      <circle class="hdl" data-handle="${l.id}" cx="${hx}" cy="${hy}" r="6" fill="#0e1318" stroke="#3fb6a8" stroke-width="2" style="cursor:move"><title>Drag to bend the cable · double-click to straighten</title></circle>
    </g>`;
    ends.push([A, l.a.port, pa, cx, cy, B], [B, l.b.port, pb, cx, cy, A]);
  }
  // port labels / role markers on top of links
  let E = '';
  const apPorts = !!setting('nodeCols', {}).apIfName;
  for (const [S, port, p, cx, cy, O] of ends) {
    let ux = cx - S.x, uy = cy - S.y; const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
    const t = Math.min((nodeW(S) / 2) / Math.max(Math.abs(ux), 1e-6), (nodeH(S) / 2) / Math.max(Math.abs(uy), 1e-6));
    // no role letters on cables to access points and other end devices – only between switches
    const endDev = d => d && (d.kind === 'ap' || (d.kind && d.kind !== 'switch' && !d.data?.stp));
    const r = endDev(O) || endDev(S) || !badgeOn('bRoles') ? '' : p?.role; const letter = r === 'Root' ? 'R' : r === 'Designated' ? 'D' : r === 'Alternate' ? 'A' : r === 'Backup' ? 'B' : '';
    if (letter) {
      const fx = S.x + ux * (t + 9), fy = S.y + uy * (t + 9);
      const fill = letter === 'R' ? '#e3a83f' : letter === 'D' ? '#2a8c81' : '#e5574f';
      E += `<g><circle cx="${fx}" cy="${fy}" r="7.5" fill="${fill}" stroke="#0e1318" stroke-width="1.5"/><text x="${fx}" y="${fy + 3.6}" text-anchor="middle" font-size="10" font-weight="700" fill="#0e1318">${letter}</text><title>${esc(S.hostname)} ${esc(port)}: ${r} / ${p.state}${p.tcnRx != null ? `\nTCN rx ${fmtN(p.tcnRx)} / tx ${fmtN(p.tcnTx)}` : ''}</title></g>`;
    }
    // port names on cables to access points only when ticked under Columns › Access points
    if (ui.showPorts && badgeOn('bPorts') && port && (apPorts || (S.kind !== 'ap' && O?.kind !== 'ap'))) {
      // the port name sits on its own cable, as a small tag next to the device, so it is clear which cable it belongs to
      const txt = String(port), w = txt.length * 6.1 + 10, h = 15;
      const dist = t + (letter ? 20 : 5) + Math.abs(ux) * w / 2 + Math.abs(uy) * h / 2;
      const lx = S.x + ux * dist, ly = S.y + uy * dist;
      E += `<g class="plp"><rect x="${(lx - w / 2).toFixed(1)}" y="${(ly - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h}" rx="4"/><text x="${lx.toFixed(1)}" y="${(ly + 3.6).toFixed(1)}" text-anchor="middle" class="pl">${esc(txt)}</text></g>`;
    }
  }
  // endpoints
  let EP = '';
  if (ui.showEnd) {
    for (const S of sws) {
      if (!S.data?.lldp) continue;
      const linked = new Set(neighborsOf(S.id).map(x => normPort(x.me.port)));
      const list = S.data.lldp.filter(n => !linked.has(n.key) && !looksLikeSwitchNeighbor(S, n)).slice(0, 24);
      list.forEach((n, i) => {
        const a = (25 + 130 * (i + 0.5) / list.length) * Math.PI / 180;
        const x = S.x + Math.cos(a) * (130 + (i % 2) * 34), y = S.y + Math.sin(a) * (95 + (i % 2) * 30);
        const mv = macVendor(n.chassisMac || n.chassis || n.portId);
        const nm = n.sysName || (mv && !mv.random ? mv.name : '') || n.chassis || n.portId || '?';
        const ic = mv && OUI_ICON[mv.type] ? OUI_ICON[mv.type] + ' ' : '';
        EP += `<g><line x1="${S.x}" y1="${S.y}" x2="${x}" y2="${y}" stroke="#36475a" stroke-width="1"/><circle cx="${x}" cy="${y}" r="5" fill="#4c9be8" stroke="#0e1318"/><text x="${x}" y="${y + 15}" text-anchor="middle" font-size="9.5" fill="#8a9aab">${esc(ic + nm)}</text><title>${esc(S.hostname)} ${esc(n.local)} → ${esc(nm)} ${esc(n.portId || '')}${n.mgmt ? ' ' + esc(n.mgmt) : ''}${mv ? '\n' + esc(mv.name + ' – ' + mv.typeLabel) : ''}</title></g>`;
      });
    }
  }
  // ---- nodes
  let N = '';
  for (const S of sws) {
    const I = inst(S, id); const isRoot = R.sw?.id === S.id;
    const isSel = (sel?.type === 'sw' && sel.id === S.id) || ui.linkFrom === S.id || ui.multi.has(S.id);
    const kind = S.kind || 'switch';
    if (apCompact(S)) { N += findDim(S) ? apNodeSvg(S, isSel).replace('<g class="nd"', '<g opacity=".18" class="nd"') : apNodeSvg(S, isSel); continue; }
    const W = nodeW(S); const th = TH();
    let fill = th.node;
    if (kind === 'firewall') fill = th.fw;
    else if (kind === 'router') fill = th.router;
    else if (kind === 'ap') fill = th.ap;
    else if (ui.colorBy === 'tc') fill = tcColor(I?.tcCount);
    else if (ui.colorBy === 'vendor') fill = VCOLOR[S.vendor || ''] + '33';
    else if (ui.colorBy === 'role') fill = ROLECOL[S.role] || ROLECOL.other;
    const blockedHere = I && Object.values(I.ports).some(p => ['Alternate', 'Backup'].includes(p.role));
    // STP colouring: a neutral box with a status bar (amber = root, red = blocks a port) instead of a tinted box
    const accent = ui.colorBy === 'stp' ? (isRoot ? '#e3a83f' : blockedHere ? '#e5574f' : null) : ui.colorBy === 'vendor' ? VCOLOR[S.vendor || ''] : null;
    const stroke = isSel ? '#3fb6a8' : isRoot ? '#e3a83f' : S.rogue ? '#e5574f' : kind === 'firewall' ? '#c2566b' : kind === 'router' ? '#a07be0' : kind === 'ap' ? '#4c9be8' : S.stub ? '#5f6f80' : th.nodeStroke;
    N += nodeSvg(S, { I, isRoot, isSel, fill, stroke, th, instId: id, accent, shadow: sws.length <= 200 });
  }
  $('#glinks').innerHTML = groupOutlines(sws) + pairOutlines(sws) + fhrpLines(sws) + L; $('#gend').innerHTML = EP + E; $('#gnodes').innerHTML = N;
  drawMinimap();
  // legend
  const lg = $('#legend');
  if (lg) lg.innerHTML = `<span><svg width="26" height="8"><line x1="0" y1="4" x2="26" y2="4" stroke="#3fb6a8" stroke-width="2.5"/></svg>Forwarding</span>
    <span><svg width="26" height="8"><line x1="0" y1="4" x2="26" y2="4" stroke="#e5574f" stroke-width="2.5" stroke-dasharray="6 4"/></svg>Blocking</span>
    <span><svg width="26" height="8"><line x1="0" y1="4" x2="26" y2="4" stroke="#6b7785" stroke-width="2.2"/></svg>No STP data</span>
    <span><svg width="26" height="8"><line x1="0" y1="4" x2="26" y2="4" stroke="#5f6f80" stroke-width="2" stroke-dasharray="2 4"/></svg>Down</span>
    ${ui.colorBy === 'tc' ? '' : cableSpeedLegend(links)}
    ${badgeOn('bRoles') ? '<span><b style="color:#e3a83f">R</b> root port</span><span><b style="color:#3fb6a8">D</b> designated</span><span><b style="color:#e5574f">A</b> alternate</span>' : ''}
    ${fpOn() && sws.some(S => fpOf(S).length) ? fpLegend(['up', 'link']).replace('>Active<', '>Active port<') : ''}
    <span class="dim">Instance ${esc(id)}${R.mac ? ' · root ' + esc(R.sw ? R.sw.hostname : R.mac) : ''}</span>`;
}
function bbox() {
  const sws = siteSw(); const s = site();
  if (!sws.length && !s.bg) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const S of sws) { if (schemHidden(S)) continue; const W = nodeW(S), H = nodeH(S); x0 = Math.min(x0, S.x - W / 2 - 40); y0 = Math.min(y0, S.y - H / 2 - 40); x1 = Math.max(x1, S.x + W / 2 + 40); y1 = Math.max(y1, S.y + H / 2 + (ui.showEnd ? 150 : 40)); }
  if (s.bg && (!sws.length || ui.bgEdit)) { const k = s.bg.scale || 1; x0 = Math.min(x0, s.bg.x); y0 = Math.min(y0, s.bg.y); x1 = Math.max(x1, s.bg.x + s.bg.w * k); y1 = Math.max(y1, s.bg.y + s.bg.h * k); }
  return { x0, y0, x1, y1 };
}
function fit() {
  const b = bbox(); const svg = $('#svg'); if (!b || !svg) return;
  const r = svg.getBoundingClientRect(); const v = site().view;
  const k = Math.min(2, Math.max(0.08, Math.min((r.width - 40) / (b.x1 - b.x0), (r.height - 90) / (b.y1 - b.y0))));
  v.k = k; v.x = (r.width - (b.x1 - b.x0) * k) / 2 - b.x0 * k; v.y = 60 + (r.height - 70 - (b.y1 - b.y0) * k) / 2 - b.y0 * k;
  applyView(); save();
}
function centerOn(sw) {
  const svg = $('#svg'); if (!svg) return; const r = svg.getBoundingClientRect(); const v = site().view;
  v.x = r.width / 2 - sw.x * v.k; v.y = r.height / 2 - sw.y * v.k; applyView();
}
function autoLayout(silent) {
  const sws = siteSw(); if (!sws.length) return;
  const before = sws.map(s => [s.id, s.x, s.y]);
  const { depth, start } = depthMap();
  const levels = {};
  const placedY = {};
  for (const s of sws) { const d = depth[s.id]; const key = d == null ? 99 : d; (levels[key] ||= []).push(s); }
  const keys = Object.keys(levels).map(Number).sort((a, b) => a - b);
  const xs = {};
  const gapX = Math.max(225, Math.max(...sws.map(nodeW)) + 40), gapY = Math.max(165, Math.max(...sws.map(nodeH)) + 100);
  keys.forEach((k, li) => {
    let row = levels[k];
    if (li > 0) {
      const bary = s => { const ns = neighborsOf(s.id).map(x => xs[x.other.sw]).filter(v => v != null); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 1e9; };
      row = row.map(s => [s, bary(s)]).sort((a, b) => a[1] - b[1] || a[0].hostname.localeCompare(b[0].hostname)).map(a => a[0]);
    } else row.sort((a, b) => (a === start ? -1 : b === start ? 1 : a.hostname.localeCompare(b.hostname)));
    const perRow = k === 99 ? 8 : 12;
    row.forEach((s, i) => {
      const sub = Math.floor(i / perRow), j = i % perRow, cnt = Math.min(perRow, row.length - sub * perRow);
      s.x = Math.round((j - (cnt - 1) / 2) * gapX); s.y = Math.round((li + sub * 0.55) * gapY + (k === 99 ? 60 : 0)); xs[s.id] = s.x;
    });
  });
  for (const l of siteLinks()) l.bend = null;
  save(); drawTopo(); fit();
  if (silent === true) return;
  toast('Arranged from the root bridge downward.', { action: 'Undo', onAction: () => { for (const [id, x, y] of before) { const s = swById(id); if (s) { s.x = x; s.y = y; } } save(); drawTopo(); } });
}
function exportSvgString() {
  const b = bbox() || { x0: 0, y0: 0, x1: 800, y1: 600 };
  const w = Math.round(b.x1 - b.x0), h = Math.round(b.y1 - b.y0);
  const style = $('#svg style').outerHTML;
  const inner = $('#vp').innerHTML.replace(/<rect id="bgEdge"[^>]*>(<\/rect>)?/, '');
  return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${b.x0} ${b.y0} ${w} ${h}" width="${w}" height="${h}">${style}<rect x="${b.x0}" y="${b.y0}" width="${w}" height="${h}" fill="${TH().canvas}"/>${inner}<text x="${b.x0 + 12}" y="${b.y1 - 12}" font-size="12" fill="#5f6f80">${esc(P.name)} · ${esc(site().name)} · ${esc(curInst())} · ${new Date().toLocaleString()}</text></svg>` };
}
function exportImage(kind) {
  const { w, h, svg } = exportSvgString();
  const name = `${safeName(site().name)}-topology`;
  if (kind === 'svg') return download(name + '.svg', svg, 'image/svg+xml');
  const img = new Image(); const k = Math.min(2, 8000 / Math.max(w, h));
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
    const ctx = c.getContext('2d'); ctx.scale(k, k); ctx.drawImage(img, 0, 0);
    c.toBlob(bl => download(name + '.png', bl), 'image/png');
  };
  img.onerror = () => toast('PNG export failed in this browser – use SVG.', { err: true });
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
function loadBgFile(file) {
  const rd = new FileReader();
  rd.onload = () => {
    const im = new Image();
    im.onload = () => {
      let src = rd.result; let W = im.naturalWidth, H = im.naturalHeight;
      const max = 2600;
      if (W > max || H > max || file.size > 1.5e6) {
        const f = Math.min(1, max / Math.max(W, H)); const c = document.createElement('canvas'); c.width = Math.round(W * f); c.height = Math.round(H * f);
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(im, 0, 0, c.width, c.height);
        src = c.toDataURL('image/jpeg', 0.85); W = c.width; H = c.height;
      }
      const s = site(); const b = bbox(); const w = 1800, hgt = Math.round(1800 * H / W);
      const cx = b ? (b.x0 + b.x1) / 2 : 400, cy = b ? (b.y0 + b.y1) / 2 : 300;
      s.bg = { img: src, x: cx - w / 2, y: cy - hgt / 2, w, h: hgt, scale: 1, opacity: 0.45 };
      ui.bgEdit = true; save(); renderTopology($('#main')); setTimeout(fit, 0);
      toast('Map added. Drag it into place, scale it with the slider, then press Done.');
    };
    im.src = rd.result;
  };
  rd.readAsDataURL(file);
}

/* ---------- side panel ---------- */
function renderPanel() {
  backNote();
  const el = $('#panel'); if (!el) return;
  const sel = ui.sel;
  if (!sel) { el.classList.add('closed'); el.innerHTML = ''; return; }
  el.classList.remove('closed');
  if (setting('panelW', 0)) el.style.width = setting('panelW', 0) + 'px';
  if (sel.type === 'multi') { renderMultiPanel(el); if ($('.presize', el)) bindPanelChrome(el); return; }
  if (sel.type === 'sw') return panelSwitch(el, swById(sel.id));
  if (sel.type === 'link') return panelLink(el, P.links.find(l => l.id === sel.id));
}
/* panel sections: collapsible and re-orderable; order and open/closed state are remembered */
const PANEL_SECTIONS = ['findings', 'details', 'config', 'stp', 'ifaces', 'ports', 'l3', 'lldp'];
const SEC_COLOR = { config: '#8fa4bd', findings: '#e5574f', details: '#6b8db5', stp: '#e3a83f', ports: '#3fb6a8', ifaces: '#4c9be8', l3: '#a07be0', lldp: '#4fbf73' };
function panelOrder() {
  let o = setting('panelOrder', []);
  // v3: Interfaces moved above Spanning-tree ports
  if (!setting('panelOrderV3', false) && o.indexOf('ports') >= 0 && o.indexOf('ifaces') > o.indexOf('ports')) { o = o.filter(k => k !== 'ifaces'); o.splice(o.indexOf('ports'), 0, 'ifaces'); P.settings ||= {}; P.settings.panelOrder = o; P.settings.panelOrderV3 = true; }
   return [...o.filter(k => PANEL_SECTIONS.includes(k)), ...PANEL_SECTIONS.filter(k => !o.includes(k))]; }
// every section starts collapsed when a device is selected; ui.pcl holds the ones opened for that device
function secOpen(key, def) { const id = ui.sel?.id; return !!(ui.pcl && ui.pcl.id === id && ui.pcl.keys.has(key)); }
function secHtml(key, okey, title, badge, body, def) {
  const open = secOpen(okey, def);
  return `<div class="psec" data-psec="${key}" style="--sc:${SEC_COLOR[key]}">
    <div class="psec-h" draggable="true" data-ptoggle="${okey}" title="Click to ${open ? 'collapse' : 'expand'} · drag to move"><span class="grip">⠿</span><span class="caret">${open ? '▾' : '▸'}</span><span class="pt">${title}</span><span class="pb">${badge || ''}</span></div>
    ${open ? `<div class="psec-b">${body}</div>` : ''}</div>`;
}
function deviceActions(sw) {
  const acts = [];
  if (sw.ip) acts.push({ key: 'ssh', label: 'SSH', cls: 'primary', title: 'Open an SSH session (also: double-click)', fn: () => openSsh(sw) });
  if (APP && sw.ip && (!sw.kind || sw.kind === 'switch')) acts.push({ key: 'collect', label: 'Collect now', title: 'Read this switch again (read-only)', fn: () => { const keep = P.activeSiteId; P.activeSiteId = sw.siteId; startCollect([sw]); P.activeSiteId = keep; } });
  if (fwOk(sw)) acts.push({ key: 'fwup', label: 'Update switch…', title: 'Upload a firmware image, check it on the switch and set it as boot image', fn: () => fwDialog([sw]) });
  if (typeof chgIpOk === 'function' && chgIpOk(sw)) acts.push({ key: 'mgmtip', label: 'Change management IP / VLAN / gateway…', title: 'Move the switch to a new address, VLAN or default gateway – becomes a pending change in the install wizard', fn: () => mgmtMoveDialog(sw, '', () => { save(); render(); }) });
  if (resetStatsOk(sw)) acts.push({ key: 'resetstats', label: 'Reset statistics…', title: 'Zero the interface and spanning-tree topology-change counters for a fresh view (statistics only – no config change)', fn: () => resetStatsReview([sw]) });
  if (sw.data?.cfgId) {
    acts.push({ key: 'cfgview', label: 'Show running-config', title: 'The configuration collected from the switch (kept encrypted on this PC)', fn: () => showConfig(sw) });
    acts.push({ key: 'cfgdl', label: 'Download running-config', fn: () => downloadConfig(sw) });
  }
  acts.push({ key: 'cable', label: 'Cable from here', fn: () => { ui.linkMode = true; ui.linkFrom = sw.id; if (ui.tab !== 'topology') ui.tab = 'topology'; render(); } });
  acts.push({ key: 'remove', label: 'Remove', cls: 'danger', fn: () => deleteSwitch(sw.id) });
  return acts;
}
/* The browser's own right-click menu (Back, Refresh, Print …) never opens, except in text fields, where it has cut, copy and paste.
   Windows sends contextmenu after the button is released: by then our menu can lie under the pointer, so the whole page is covered. */
const TEXT_FIELD = 'textarea, [contenteditable=""], [contenteditable=true], input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range], [type=color], [type=file])';
document.addEventListener('contextmenu', e => { if (!e.target.closest?.(TEXT_FIELD)) e.preventDefault(); }, true);
function showCtx(x, y, items, title) {
  hideCtx();
  const m = document.createElement('div'); m.className = 'ctx'; m.id = 'ctxMenu';
  m.innerHTML = (title ? `<div class="ctx-t">${esc(title)}</div>` : '') + items.map((it, i) => `<button class="ctx-i ${it.cls || ''}" data-ci="${i}">${esc(it.label)}</button>`).join('');
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px'; m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  $$('[data-ci]', m).forEach(b => b.onclick = () => { hideCtx(); items[+b.dataset.ci].fn(); });
  setTimeout(() => document.addEventListener('mousedown', ctxAway, true), 0);
}
function ctxAway(e) { if (!e.target.closest('#ctxMenu')) hideCtx(); }
function hideCtx() { $('#ctxMenu')?.remove(); document.removeEventListener('mousedown', ctxAway, true); }
const clip = (html, rows = 4) => `<div class="clip" style="--rows:${rows}" title="Click to expand / collapse">${html}</div>`;

function panelSwitch(el, sw) {
  if (!sw) { ui.sel = null; return renderPanel(); }
  const id = curInst(); const I = inst(sw, id); const R = rootInfo(); const up = upstreamOf(sw, id);
  const isRoot = R.sw?.id === sw.id; const d = sw.data;
  const linked = Object.fromEntries(neighborsOf(sw.id).map(x => [normPort(x.me.port), swById(x.other.sw)]));
  let ports = I ? Object.values(I.ports) : [];
  const score = p => (p.role === 'Root' ? 1e12 : 0) + (['Alternate', 'Backup'].includes(p.role) ? 1e11 : 0) + (linked[p.key] ? 1e10 : 0) + (p.tcnRx || 0) + (p.bpduRx > 0 ? 1e6 : 0);
  ports.sort((a, b) => score(b) - score(a));
  const hostNE = new Set(hostPortsNotEdge(sw, id).map(p => p.key));
  if (!ui.allPorts) ports = ports.filter(p => p.state !== 'Down' && p.role !== 'Disabled');
  const maxTcn = Math.max(0, ...ports.map(p => p.tcnRx || 0));
  ALL_INS = analyze(); const myIns = ALL_INS.filter(x => (x.who || []).includes(sw.id) && x.sev !== 'ok');
  const kindName = { switch: 'Switch', router: 'Router / gateway', firewall: 'Firewall', ap: 'Access point' }[sw.kind || 'switch'];
  const S = {};
  S.findings = myIns.length ? secHtml('findings', 'findings', 'Suggestions', `<span class="badge ${myIns.some(x => x.sev === 'crit') ? 'crit' : myIns.some(x => x.sev === 'warn') ? 'warn' : 'info'}">${myIns.length}</span>`,
    myIns.map(x => `<div class="ins ${x.sev}" style="padding:7px 10px;margin-bottom:6px"><div class="tt" style="font-size:12.5px">${esc(insTitle(x, sw))}</div>${insBody(x, 5)}${fixBtn(x, ALL_INS.indexOf(x))}</div>`).join('') + `<button class="btn sm" onclick="go('insights')">Open suggestions</button>`, true) : '';
  S.details = secHtml('details', 'details', 'Device', '', `<div class="kv">
      ${fortiMgmtState(sw) ? `<div>Management</div><div>${fortiBadge(sw) || '<span class="muted">not collected</span>'}${devLocked(sw) ? `<div class="muted" style="font-size:12px">${esc(devLocked(sw))}</div>` : ''}</div>` : ''}
      <div>Hostname</div><div>${(() => { const p = pendGet(sw, 'hostname', '', 'value'); return `<input type="text" data-f="hostname" value="${esc(p ? p.to : sw.hostname)}"${lockAttr(sw, 'hostname')}${p ? ` class="pendv" title="pending on the switch: ${esc(sw.hostname)} → ${esc(p.to)}"` : ''}>`; })()}</div>
      <div>Mgmt IP</div><div>${(() => { const p = pendGet(sw, 'ip', '', 'value'); return `<input type="text" data-f="ip" value="${esc(p ? p.to : sw.ip || '')}" placeholder="needed to collect / SSH"${lockAttr(sw, 'ip')}${p ? ` class="pendv" title="pending on the switch: ${esc(sw.ip)} → ${esc(p.to)}"` : ''}>`; })()}</div>
      <div>Type</div><div><select data-f="kind">${[['switch', 'Switch'], ['router', 'Router / gateway'], ['firewall', 'Firewall'], ['ap', 'Access point']].map(([k, l]) => `<option value="${k}" ${(sw.kind || 'switch') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div>Vendor</div><div>${sw.data && !sw.stub ? `<span title="Read from the switch">${esc(VENDORS[sw.vendor] || sw.vendor || '–')}</span>` : `<select data-f="vendor">${Object.entries(VENDORS).map(([k, v]) => `<option value="${k}" ${sw.vendor === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`}</div>
      <div>Model number</div><div>${sw.data && !sw.stub && sw.model ? `<span class="mono" title="Read from the switch">${esc(sw.model)}</span>` : `<input type="text" data-f="model" value="${esc(sw.model || '')}">`}</div>
      ${modelName(sw) && modelName(sw) !== sw.model ? `<div>Model name</div><div>${esc(modelName(sw))}</div>` : ''}
      <div>Role</div><div><select data-f="role">${ROLES.map(r => `<option ${sw.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
      <div>Site</div><div><select data-f="siteId">${P.sites.map(s => `<option value="${s.id}" ${s.id === sw.siteId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div>Notes</div><div><input type="text" data-f="notes" value="${esc(sw.notes || '')}"></div>
      ${APP && sw.ip ? `<div>Login</div><div>${loginLabel(sw)}</div>` : ''}
      ${d?.version ? `<div>Software</div><div>${esc(d.version)}</div>` : ''}
      ${devSerial(sw) ? `<div>Serial</div><div class="mono">${esc(devSerial(sw))}</div>` : ''}
      ${devMac(sw) ? `<div>MAC</div><div><span class="mono">${esc(devMac(sw))}</span><br>${macVendorHtml(devMac(sw))}</div>` : ''}
      <div>Device ID</div><div class="mono dim" style="font-size:11px" title="Unique ID (UUID) of this device in NETCOLLECT. Collected output is matched to it by serial number, MAC and IP.">${esc(sw.uuid || '')}</div>
      ${d?.location ? `<div>SNMP location</div><div>${esc(d.location)}</div>` : ''}
      ${d?.uptime ? `<div>Uptime</div><div>${esc(d.uptime)}</div>` : ''}
      ${sw.importedAt ? `<div>Collected</div><div>${esc(new Date(sw.importedAt).toLocaleString())}</div>` : ''}
      ${pingRow(sw)}${timeRows(sw)}
    </div>`, true);
  S.stp = I ? secHtml('stp', 'stp', `Spanning tree · ${esc(id)}`, isRoot ? '<span class="badge warn">ROOT</span>' : I.tcCount >= 1000 ? `<span class="badge ${I.tcCount >= 10000 ? 'crit' : 'warn'}">${fmtK(I.tcCount)} TC</span>` : '', `<div class="kv">
        ${(() => { const md = stpModeDetails(sw), sm = stpModeSummary(); return `<div>Mode</div><div><span class="badge" style="border-color:${STP_MODES[md.mode]?.c};color:${STP_MODES[md.mode]?.c}">${esc(md.mode === '?' ? 'unknown' : md.mode)}</span>${sm.mixed && md.mode !== sm.main ? ` <span class="badge warn" title="Most switches in this site run ${esc(sm.main)}">differs from the site (${esc(sm.main)})</span>` : ''}<div class="muted" style="font-size:11.5px">${esc(md.info)}</div></div>` + md.rows.map(([k, v]) => `<div>${esc(k)}</div><div>${esc(v)}</div>`).join(''); })()}
        <div>Bridge</div><div class="mono">${I.bridgePrio ?? '?'} / ${esc(I.bridgeMac || '?')}</div>
        <div>Root</div><div class="mono">${I.rootPrio ?? '?'} / ${esc(I.rootMac || '?')}<br><span style="font-family:var(--sans)">${isRoot ? '<b>this switch</b>' : R.sw && R.mac === I.rootMac ? esc(R.sw.hostname) : '<span class="muted">not in inventory</span>'}</span></div>
        <div>Root port</div><div>${I.rootPort ? `<span class="mono">${esc(I.rootPort)}</span>${up?.name ? ` → <a href="#" data-goto="${up.sw?.id || ''}">${esc(up.name)}</a> <span class="mono">${esc(up.rport || '')}</span>` : ''}` : isRoot ? '–' : '?'}</div>
        <div>Root cost</div><div>${fmtN(I.rootCost)}</div>
        <div>Topology changes</div><div><b style="color:${I.tcCount >= 10000 ? 'var(--red)' : I.tcCount >= 1000 ? 'var(--amber)' : 'inherit'}">${fmtN(I.tcCount)}</b>${tcRate(sw, id) ? ` <span class="muted">(${fmtN(Math.round(tcRate(sw, id)))}/day)</span>` : ''}</div>
        <div>Last change</div><div>${I.tcLastSec != null ? fmtAgo(I.tcLastSec) + ' ago' : esc(I.tcLast || '–')}${I.tcFrom ? ` from <span class="mono">${esc(I.tcFrom)}</span>` : ''}</div>
        ${bpduTimerRow(sw)}
      </div>`, true) : (!sw.kind || sw.kind === 'switch' ? secHtml('stp', 'stp', 'Spanning tree', '', `<p class="muted" style="margin:0">${sw.stub ? 'Seen via LLDP but not collected yet. Set its management IP and collect it.' : 'No spanning-tree data yet – collect this switch.'}</p>`, true) : '');
  S.ports = I ? secHtml('ports', 'ports', 'Spanning-tree ports', `<label class="chk" style="text-transform:none;letter-spacing:0;font-weight:400"><input type="checkbox" id="allPorts" ${ui.allPorts ? 'checked' : ''}>include down</label>`,
    `<div class="twrap"><table class="ptbl"><tr><th>Port</th><th>Role</th><th>State</th><th>Edge</th><th>BPDU guard</th><th>BPDUs received</th><th>TCNs received</th><th>Neighbour / description</th></tr>
      ${ports.map(p => { const n = lldpOn(sw, p.port); const ls = linked[p.key];
        return `<tr class="${p.tcnRx && p.tcnRx === maxTcn && maxTcn > 0 ? 'hot' : ''} ${['Alternate', 'Backup'].includes(p.role) ? 'blk' : ''}">
        <td class="mono">${esc(p.port)}</td><td><span class="role ${p.role}">${esc(p.role || '')}</span></td><td class="state-${p.state}">${esc(p.state || '')}</td>
        <td>${p.edge ? 'edge' : hostNE.has(p.key) ? '<span style="color:var(--amber)">⚠ host port, not edge</span>' : '<span class="dim">no</span>'}</td>
        <td>${bpduCell(p)}</td>
        <td>${fmtN(p.bpduRx)}</td><td>${p.tcnRx ? `<b>${fmtN(p.tcnRx)}</b>` : fmtN(p.tcnRx)}</td>
        <td class="wrap">${clip(`${ls ? `<a href="#" data-goto="${ls.id}">${esc(ls.hostname)}</a>` : n ? esc(n.sysName || n.chassis) : ''}${n?.portId ? ` <span class="mono muted">${esc(n.portId)}</span>` : ''}${p.desc ? `<div class="muted">${esc(p.desc)}</div>` : ''}`, 3)}</td></tr>`; }).join('')}
      </table></div>`, true) : '';
  const bad = ifBad(sw);
  S.ifaces = ifList(sw).length ? secHtml('ifaces', 'ifaces', 'Interfaces', `${bad.length ? `<span class="badge ${bad.some(o => o.sev === 'crit') ? 'crit' : 'warn'}">${bad.length} need attention</span>` : '<span class="badge ok">no issues</span>'} <label class="chk" style="text-transform:none;letter-spacing:0;font-weight:400"><input type="checkbox" id="allIfs" ${ui.allIfs ? 'checked' : ''}>include down</label>`, ifacePanelHtml(sw), true) : '';
  const l3k = d?.l3?.isL3 ? 'l3' : 'l3-mgmt';
  S.config = d?.cfgInfo ? secHtml('config', 'config', 'Configuration', cfgBadge(sw), cfgPanelHtml(sw)) : '';
  S.l3 = d?.l3 && (d.l3.ifs.length || d.l3.routes.length || d.l3.defaultGw) ? secHtml('l3', l3k, 'Layer 3', d.l3.isL3 ? '<span class="badge info">routing</span>' : '<span class="badge">management only</span>', `
      <div class="kv"><div>IP routing</div><div>${d.l3.routing ? 'enabled' : 'not enabled in config'}</div><div>Default gateway</div><div class="mono">${esc(d.l3.defaultGw || '–')}</div></div>
      ${d.l3.ifs.length ? `<div class="twrap"><table class="ptbl"><tr><th>Interface</th><th>IP address</th><th>Name</th>${d.l3.ifs.some(x => (x.fhrp || []).length) ? '<th>Gateway</th>' : ''}</tr>${d.l3.ifs.map(x => `<tr><td class="mono">${esc(x.name)}</td><td class="mono">${esc(x.ip)}</td><td class="wrap">${esc(x.vname || '')}</td>${d.l3.ifs.some(y => (y.fhrp || []).length) ? `<td class="mono">${(x.fhrp || []).map(f => { const st = (d.l3.fhrpState || []).find(s => s.vip && s.vip === f.vip && (typeof fhrpStateType !== 'function' || fhrpStateType(sw, s) === f.type)); return `${esc(f.type.replace('VSX active-gateway', 'VSX AG'))}${f.group ? ' ' + esc(f.group) : ''} ${esc(f.vip || '')}${st ? ' · ' + esc(st.state) : ''}`; }).join('<br>')}</td>` : ''}</tr>`).join('')}</table></div>` : ''}
      ${d.l3.routes.length ? `<p class="muted" style="margin:8px 0 4px;font-size:12px">Routes other than the default route (${d.l3.routes.length})</p><div class="twrap"><table class="ptbl"><tr><th>Prefix</th><th>Next hop / interface</th><th>Type</th></tr>${d.l3.routes.map(r => `<tr><td class="mono">${esc(r.prefix)}</td><td class="mono">${esc(r.via || r.iface || '')}</td><td>${esc(r.proto)}</td></tr>`).join('')}</table></div>` : '<p class="muted" style="font-size:12px;margin:6px 0 0">No routes besides the default route.</p>'}`, !!d.l3.isL3) : '';
  S.lldp = d?.lldp?.length ? secHtml('lldp', 'lldp', 'LLDP neighbours', `<span class="badge">${d.lldp.length}</span>`, `<div class="twrap"><table class="ptbl"><tr><th>Local port</th><th>Neighbour</th><th>Neighbour port</th><th>Mgmt IP</th></tr>
      ${d.lldp.map(n => { const t = findSwitchFor(sw.siteId, n, sw.id); return `<tr><td class="mono">${esc(n.local)}</td><td class="wrap">${clip((t ? `<a href="#" data-goto="${t.id}" title="Show in the drawing">${esc(n.sysName || n.chassis)}</a>` : esc(n.sysName || n.chassis)) + (n.platform ? `<div class="muted">${esc(n.platform)}</div>` : '') + ((n.chassisMac || normMac(n.chassis)) ? `<div class="muted" style="font-size:11px">${macVendorHtml(n.chassisMac || n.chassis, false)}</div>` : ''), 3)}</td><td class="mono">${esc(n.portId || '')}</td><td class="mono">${esc(n.mgmt || '')}</td></tr>`; }).join('')}</table></div>`, true) : '';
  el.innerHTML = `<div class="presize" title="Drag to resize"></div><div class="panel-inner">
    <div class="ptop">
      <div class="pactions">${deviceActions(sw).map((a, i) => `<button class="btn sm ${a.cls || ''}" data-act="${i}" title="${esc(a.title || '')}">${esc(a.label)}</button>`).join('')}</div>
      <button class="btn ghost sm" onclick="ui.sel=null;drawTopo();renderPanel()" title="Close">✕</button>
    </div>
    <h2><span class="picon"><svg width="26" height="22" viewBox="0 0 28 28">${nodeIcon(sw.kind || 'switch', (!sw.kind || sw.kind === 'switch') ? VCOLOR[sw.vendor || ''] : null)}</svg></span>${esc(sw.hostname)} ${isRoot ? '<span class="badge warn">ROOT</span>' : ''}${sw.stub ? '<span class="badge">not collected</span>' : ''}${sw.rogue ? '<span class="badge crit">UNKNOWN</span>' : ''}</h2>
    <div class="muted" style="font-size:12px;margin-bottom:8px">${esc(kindName)}${sw.ip ? ' · ' + esc(sw.ip) : ''}${sw.vendor && VENDORS[sw.vendor] ? ' · ' + esc(VENDORS[sw.vendor]) : ''}${sw.model ? ' · ' + esc(sw.model) : ''}${modelName(sw) && modelName(sw) !== sw.model ? ' (' + esc(modelName(sw)) + ')' : ''}</div>
    ${fpPanelHtml(sw)}
    ${panelOrder().map(k => S[k] || '').join('')}
  </div>`;
  fpBind(el, sw);
  const acts = deviceActions(sw);
  $$('[data-act]', el).forEach(b => b.onclick = () => acts[+b.dataset.act].fn());
  bindCfgPanel(el, sw);
  $$('[data-f]', el).forEach(inp => inp.onchange = () => {
    const f = inp.dataset.f; if (fieldLocked(sw, f)) { toast(esc(devLocked(sw)), { err: true }); return renderPanel(); }
    if (f === 'hostname' || (f === 'ip' && chgIpOk(sw))) { editHostOrIp(sw, f, inp.value, () => { save(); drawTopo(); renderSites(); renderPanel(); }); return; }
    if (f === 'ip') { if (!setIpByHand(sw, inp.value)) { inp.value = sw.ip || ''; return; } } else sw[f] = inp.value.trim();
    if (f === 'siteId') { P.links = P.links.filter(l => l.a.sw !== sw.id && l.b.sw !== sw.id); ui.sel = null; toast('Moved to ' + esc(P.sites.find(s => s.id === sw.siteId).name) + ' (its cables were removed).'); save(); return render(); }
    save(); drawTopo(); if (f === 'hostname') renderSites(); if (f === 'kind') renderPanel();
  });
  $$('[data-goto]', el).forEach(a => a.onclick = e => { e.preventDefault(); const t = swById(a.dataset.goto); if (t) { ui.sel = { type: 'sw', id: t.id }; centerOn(t); drawTopo(); renderPanel(); } });
  const ap = $('#allPorts', el); if (ap) { ap.onclick = e => e.stopPropagation(); ap.onchange = e => { ui.allPorts = e.target.checked; renderPanel(); }; }
  const ai = $('#allIfs', el); if (ai) { ai.onclick = e => e.stopPropagation(); ai.onchange = e => { ui.allIfs = e.target.checked; renderPanel(); }; }
  bindPanelChrome(el);
}
function bindPanelChrome(el) {
  colGrips(el);
  $$('[data-ptoggle]', el).forEach(h => h.onclick = e => {
    if (e.target.closest('input,label,a,button')) return;
    const k = h.dataset.ptoggle, id = ui.sel?.id; if (!ui.pcl || ui.pcl.id !== id) ui.pcl = { id, keys: new Set() };
    if (h.closest('.psec').querySelector('.psec-b')) ui.pcl.keys.delete(k); else ui.pcl.keys.add(k); renderPanel();
  });
  let dragKey = null;
  $$('.psec-h', el).forEach(h => {
    h.ondragstart = e => { dragKey = h.closest('.psec').dataset.psec; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragKey); h.closest('.psec').classList.add('dragging'); };
    h.ondragend = () => $$('.psec', el).forEach(x => x.classList.remove('dragging', 'dropbefore'));
  });
  $$('.psec', el).forEach(sec => {
    sec.ondragover = e => { if (!dragKey) return; e.preventDefault(); $$('.psec', el).forEach(x => x.classList.remove('dropbefore')); sec.classList.add('dropbefore'); };
    sec.ondrop = e => {
      e.preventDefault(); const target = sec.dataset.psec; if (!dragKey || dragKey === target) return;
      const order = panelOrder().filter(k => k !== dragKey); order.splice(order.indexOf(target), 0, dragKey);
      P.settings ||= {}; P.settings.panelOrder = order; dragKey = null; save(); renderPanel();
    };
  });
  $$('.clip', el).forEach(c => { if (c.scrollHeight <= c.clientHeight + 2) c.classList.add('fits'); c.onclick = e => { if (e.target.closest('a')) return; c.classList.toggle('open'); }; });
  const handle = $('.presize', el);
  if (handle) handle.onmousedown = e => {
    e.preventDefault(); const startX = e.clientX, startW = el.getBoundingClientRect().width;
    const mv = ev => { const w = Math.max(360, Math.min(innerWidth - 300, startW + (startX - ev.clientX))); el.style.width = w + 'px'; };
    const upf = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', upf); P.settings ||= {}; P.settings.panelW = Math.round(el.getBoundingClientRect().width); save(); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', upf);
  };
}
function nodeIcon(kind, color) {
  if (kind === 'firewall') { const c = '#e0798b'; return `<rect x="1" y="4" width="26" height="20" rx="2.5" fill="none" stroke="${c}" stroke-width="1.8"/><path d="M1 10.7h26M1 17.3h26M9 4v6.7M19 4v6.7M5 10.7v6.6M14 10.7v6.6M23 10.7v6.6M9 17.3V24M19 17.3V24" stroke="${c}" stroke-width="1.5"/>`; }
  if (kind === 'router') { const c = '#b79cf0'; return `<circle cx="14" cy="14" r="12" fill="none" stroke="${c}" stroke-width="1.8"/><path d="M14 4.5v8M14 4.5l-3 3M14 4.5l3 3M14 23.5v-8M14 23.5l-3-3M14 23.5l3-3M4.5 14h8M4.5 14l3-3M4.5 14l3 3M23.5 14h-8M23.5 14l-3-3M23.5 14l-3 3" stroke="${c}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`; }
  if (kind === 'ap') { const c = '#6fb3f2'; return `<circle cx="14" cy="21" r="2.6" fill="${c}"/><path d="M8.3 15.6a8 8 0 0 1 11.4 0M4.4 11.6a13.6 13.6 0 0 1 19.2 0M0.8 7.7a19 19 0 0 1 26.4 0" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round"/>`; }
  const c = color || '#8a9aab';
  return `<rect x="1" y="6" width="26" height="16" rx="3" fill="none" stroke="${c}" stroke-width="1.8"/><rect x="5" y="14" width="3.2" height="3.6" rx=".6" fill="${c}"/><rect x="10" y="14" width="3.2" height="3.6" rx=".6" fill="${c}"/><rect x="15" y="14" width="3.2" height="3.6" rx=".6" fill="${c}"/><rect x="20" y="14" width="3.2" height="3.6" rx=".6" fill="${c}"/><circle cx="6.5" cy="10" r="1.1" fill="${c}"/><circle cx="10" cy="10" r="1.1" fill="${c}"/>`;
}
function panelLink(el, l) {
  if (!l) { ui.sel = null; return renderPanel(); }
  const A = swById(l.a.sw), B = swById(l.b.sw); const id = curInst();
  const end = (S, e) => { const p = stpPort(S, e.port, id); const n = lldpOn(S, e.port);
    return `<div class="card" style="padding:10px 12px;margin-top:8px"><div style="font-weight:600"><a href="#" data-goto="${S.id}">${esc(S.hostname)}</a></div>
    <div class="kv" style="margin:6px 0 0"><div>Port</div><div class="mono">${esc(e.port || '?')}${e.guess ? ' <span class="muted">(from LLDP port-id)</span>' : ''}</div>
    <div>STP</div><div>${p ? `<span class="role ${p.role}">${p.role}</span> <span class="state-${p.state}">${p.state}</span>${p.edge ? ' · edge' : ''}` : '<span class="muted">no data</span>'}</div>
    ${p ? `<div>Cost</div><div>${fmtN(p.cost)}</div><div>BPDU rx/tx</div><div>${fmtN(p.bpduRx)} / ${fmtN(p.bpduTx)}</div><div>TCN rx/tx</div><div>${fmtN(p.tcnRx)} / ${fmtN(p.tcnTx)}</div>` : ''}
    ${p?.desc ? `<div>Description</div><div>${esc(p.desc)}</div>` : ''}
    <div>LLDP</div><div>${n ? esc((n.sysName || n.chassis) + ' ' + (n.portId || '')) : '<span class="muted">nothing seen</span>'}</div></div></div>`; };
  el.innerHTML = `<div class="panel-inner"><button class="btn ghost sm x" onclick="ui.sel=null;drawTopo();renderPanel()">✕</button>
    <h2>Cable</h2><div class="muted" style="font-size:12px">${l.src === 'manual' ? 'Drawn by hand' : 'Discovered via LLDP'}${l.media ? ' · ' + esc(l.media) : ''}${l.label ? ' · ' + esc(l.label) : ''}</div>
    <div class="kv" style="margin:8px 0 0"><div>Speed</div><div>${stpSpeedTxt(cableSpeed(l).mb) || '<span class="muted">not known – collect the interface status</span>'}</div></div>
    ${end(A, l.a)}${end(B, l.b)}
    <div class="sec row"><button class="btn sm" id="lEdit">Edit ports / label</button><button class="btn sm" id="lStraight">Straighten</button><button class="btn sm danger" id="lDel">Delete cable</button></div>
    <p class="muted" style="font-size:12px">Drag the round handle in the middle of a cable to route it around other devices.</p></div>`;
  $$('[data-goto]', el).forEach(a => a.onclick = e => { e.preventDefault(); ui.sel = { type: 'sw', id: a.dataset.goto }; drawTopo(); renderPanel(); });
  $('#lEdit', el).onclick = () => linkDialog(l.a.sw, l.b.sw, l);
  $('#lStraight', el).onclick = () => { l.bend = null; save(); drawTopo(); };
  $('#lDel', el).onclick = async () => { if (await confirmBox('Delete cable', `Delete the cable ${esc(A.hostname)} ${esc(l.a.port)} ↔ ${esc(B.hostname)} ${esc(l.b.port)}?${l.src !== 'manual' ? '<br><br>It came from LLDP and will be re-created on the next import.' : ''}`, 'Delete', true)) { P.links = P.links.filter(x => x !== l); ui.sel = null; save(); drawTopo(); renderPanel(); } };
}

/* ---------- interfaces ---------- */
const SEVBG = { crit: '#3a1c1c', warn: '#33291a' };
function ifRowCells(o) {
  // zero / off values are left empty so the eye goes straight to problems; "no DOM" stays on SFP ports
  const opt = o.rxPower != null || o.txPower != null ? `${o.rxPower ?? '–'} / ${o.txPower ?? '–'}` : (o.fiber ? 'no DOM' : '');
  const pair = (a, b) => (a > 0 || b > 0) ? `${a > 0 ? fmtN(a) : '0'} / ${b > 0 ? fmtN(b) : '0'}` : '';
  const err = pair(o.inErrors, o.outErrors);
  const drops = pair(o.rxDrops, o.txDrops);
  return { u: vlanRange(o.untagged), t: vlanRange(o.tagged), opt, err, drops, link: o.link ? `${o.link}${o.speed ? ' ' + o.speed : ''}${o.duplex === 'half' ? ' HALF' : o.duplex === 'full' ? ' full' : ''}` : '' };
}
const dot1xCell = o => o.dot1x ? '<span class="flag ok">⚑ 802.1X enabled</span>' : o.macAuth ? '<span class="flag ok">⚑ MAC-auth</span>' : '';
const crcCell = o => o.crc > 0 ? `<span style="color:#ff9b94;font-weight:700">${fmtN(o.crc)}</span>` : '';
const vlanCell = v => v ? clip(`<span class="mono">${esc(v).replace(/,/g, ',<wbr>')}</span>`, 3) : '<span class="dim">–</span>';
function ifacePanelHtml(sw) {
  let list = ifList(sw);
  const linkedKeys = new Set(neighborsOf(sw.id).map(x => normPort(x.me.port)));
  if (!ui.allIfs) list = list.filter(o => o.sev || o.link === 'up' || linkedKeys.has(o.key) || (o.rxBytes > 0));
  list.sort((a, b) => ({ crit: 0, warn: 1 }[a.sev] ?? 2) - ({ crit: 0, warn: 1 }[b.sev] ?? 2) || String(a.port).localeCompare(String(b.port), undefined, { numeric: true }));
  return `<div class="twrap"><table class="ptbl"><tr><th>Port</th><th>Link</th><th>Untagged</th><th>Tagged</th><th>802.1X</th><th>RX</th><th>TX</th><th>Errors in / out</th><th>CRC</th><th>Drops rx / tx</th><th>Optics Rx / Tx dBm</th></tr>
    ${list.map(o => { const c = ifRowCells(o); return `<tr style="${o.sev ? `background:${SEVBG[o.sev]}` : ''}">
      <td class="mono">${esc(o.port)}${o.desc ? `<div class="muted" style="font-family:var(--sans);white-space:normal">${esc(o.desc)}</div>` : ''}</td>
      <td>${esc(c.link)}</td><td class="wrap">${vlanCell(c.u)}</td><td class="wrap">${vlanCell(c.t)}</td>
      <td>${dot1xCell(o)}</td>
      <td>${o.rxBytes != null ? fmtMB(o.rxBytes) : ''}</td><td>${o.txBytes != null ? fmtMB(o.txBytes) : ''}</td><td style="${c.err ? 'color:#ff9b94;font-weight:700' : ''}">${c.err}</td><td>${crcCell(o)}</td><td style="${c.drops ? 'color:#f2c76b' : ''}">${c.drops}</td>
      <td style="${o.flags.some(f => /power|light/.test(f.t)) ? 'color:#ff9b94;font-weight:700' : ''}">${esc(c.opt)}</td></tr>
      ${o.flags.length ? `<tr style="background:${SEVBG[o.sev]}"><td colspan="11" style="white-space:normal;color:${o.sev === 'crit' ? '#ff9b94' : '#f2c76b'};padding-top:0">⚑ ${esc(o.flags.map(f => f.t).join(' · '))}</td></tr>` : ''}`; }).join('')}
    </table></div>`;
}
const IF_CAP = 200;   // interfaces drawn at once – more on request, keeps the tab fast on big sites
function renderIfaces(pg) {
  ui.sort.ifs ||= { k: 'f', dir: 1 };
  const f = (ui.ifFilter || '').toLowerCase();
  const keep = (s, o) => (!ui.ifOnlyBad || o.sev) && (ui.ifAll || o.sev || o.link === 'up' || o.rxBytes > 0) &&
    (!f || [s.hostname, s.ip, o.port, o.desc, vlanRange(o.untagged), vlanRange(o.tagged)].join(' ').toLowerCase().includes(f));
  const groups = []; let total = 0, nBad = 0, nCrit = 0, nUp = 0, nX = 0;
  for (const s of siteSw()) {
    const all = ifList(s); if (!all.length) continue;
    total += all.length;
    for (const o of all) { if (o.sev) nBad++; if (o.sev === 'crit') nCrit++; if (o.link === 'up') nUp++; if (o.dot1x) nX++; }
    const show = all.filter(o => keep(s, o));
    if (show.length || (!f && !ui.ifOnlyBad)) groups.push({ s, all, show, crit: show.filter(o => o.sev === 'crit').length, bad: show.filter(o => o.sev).length });
  }
  groups.sort((a, b) => b.crit - a.crit || b.bad - a.bad || a.s.hostname.localeCompare(b.s.hostname));
  ui.ifOpen ||= {}; ui.ifMore ||= {};
  const autoOpen = false;   // every switch starts closed - click to open
  const shown = groups.reduce((a, g) => a + g.show.length, 0);
  pg.innerHTML = `<h2>Interfaces · ${esc(site().name)}</h2>
    <p class="lead">Status, VLANs, 802.1X, traffic and error counters per switch – open a switch to see its interfaces. Counters are since boot or last clear. Red flag = an engineer should look at it now (10 000+ CRC or other errors, half duplex, late collisions, very low optical power, >1 % drops); Check = 1 000+ errors or other numbers worth watching. Fewer than 1 000 errors since boot are not flagged.</p>
    <div class="kpis"><div class="kpi"><div class="l">Red flags</div><div class="v" style="color:${nCrit ? 'var(--red)' : 'inherit'}">${nCrit}</div></div><div class="kpi"><div class="l">To check</div><div class="v">${nBad - nCrit}</div></div>
      <div class="kpi"><div class="l">Ports up</div><div class="v">${nUp}</div></div><div class="kpi"><div class="l">802.1X ports</div><div class="v">${nX}</div></div></div>
    <div class="row" style="margin-bottom:10px"><input type="search" id="ifFilter" placeholder="Filter switch, IP, port, description, VLAN…" value="${esc(ui.ifFilter || '')}" style="width:300px">
      <label class="chk"><input type="checkbox" id="ifOnlyBad" ${ui.ifOnlyBad ? 'checked' : ''}>Only interfaces that need attention</label>
      <label class="chk"><input type="checkbox" id="ifAll" ${ui.ifAll ? 'checked' : ''}>Include ports that are down</label>
      <button class="btn sm" id="ifOpenBad" style="margin-left:auto">Open switches with problems</button><button class="btn sm" id="ifCloseAll">Close all</button>
      <button class="btn sm" id="ifCsv">Export CSV (all)</button><span class="muted">${shown} of ${total} interfaces · ${groups.length} switch(es)</span></div>
    <div id="ifGroups">${groups.map(g => {
      const open = ui.ifOpen[g.s.id] ?? (autoOpen && g.show.length > 0);
      const up = g.all.filter(o => o.link === 'up').length;
      return `<details class="igrp" data-ifg="${g.s.id}" ${open ? 'open' : ''}><summary>
        <svg width="22" height="18" viewBox="0 0 28 28">${nodeIcon(g.s.kind || 'switch', VCOLOR[g.s.vendor || ''])}</svg>
        <a href="#" data-goto="${g.s.id}" title="Show in the drawing">${esc(g.s.hostname)}</a><span class="muted" style="font-weight:400;font-size:12px">${esc(g.s.ip || '')}${modelName(g.s) ? ' · ' + esc(modelName(g.s)) : ''} · ${up}/${g.all.length} up${f || ui.ifOnlyBad ? ` · ${g.show.length} match` : ''}</span>
        <span class="cnt">${g.crit ? `<span class="badge crit">${g.crit} red flag</span>` : ''}${g.bad - g.crit ? `<span class="badge warn">${g.bad - g.crit} check</span>` : ''}${g.show.filter(o => o.dot1x).length ? `<span class="badge ok">${g.show.filter(o => o.dot1x).length} 802.1X</span>` : ''}</span></summary>
        <div class="ibody" data-ifbody="${g.s.id}"></div></details>`; }).join('') || '<p class="muted">No interfaces match.</p>'}</div>`;
  // tables are only built for open switches, and at most IF_CAP rows in total until "show more"
  let budget = IF_CAP;
  const fill = (g, body) => {
    const cap = ui.ifMore[g.s.id] ? g.show.length : Math.max(25, Math.min(g.show.length, budget));
    const rows = sortRows('ifs', g.show.map(o => ({ s: g.s, o })), IF_COLS).slice(0, cap);
    budget = Math.max(0, budget - rows.length);
    body.innerHTML = (g.show.length ? tableHtml('ifs', IF_COLS, rows) : '<p class="muted" style="margin:6px 0">No interfaces with the current filter.</p>') +
      (rows.length < g.show.length ? `<div class="row" style="margin:6px 0"><span class="muted">${rows.length} of ${g.show.length} shown.</span><button class="btn sm" data-ifmore="${g.s.id}">Show all ${g.show.length}</button></div>` : '');
    $$('table tbody tr', body).forEach((tr, i) => { const r = rows[i]; if (r?.o.sev) tr.style.background = SEVBG[r.o.sev]; });
    $$('.clip', body).forEach(c => { if (c.scrollHeight <= c.clientHeight + 2) c.classList.add('fits'); c.onclick = () => c.classList.toggle('open'); });
    bindSort(body, () => renderIfaces(pg));
    $$('[data-ifmore]', body).forEach(b => b.onclick = () => { ui.ifMore[g.s.id] = true; fill(g, body); });
  };
  for (const g of groups) {
    const d = $(`details[data-ifg="${g.s.id}"]`, pg), body = $('.ibody', d);
    if (d.open) fill(g, body);
    d.ontoggle = () => { ui.ifOpen[g.s.id] = d.open; if (d.open && !body.innerHTML) { budget = IF_CAP; fill(g, body); } else if (!d.open) body.innerHTML = ''; };
  }
  bindGoto(pg);
  $('#ifFilter').oninput = e => { ui.ifFilter = e.target.value; ui.ifOpen = {}; clearTimeout(ui.ifT); ui.ifT = setTimeout(() => { renderIfaces(pg); const el = $('#ifFilter'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 200); };
  $('#ifOnlyBad').onchange = e => { ui.ifOnlyBad = e.target.checked; ui.ifOpen = {}; renderIfaces(pg); };
  $('#ifAll').onchange = e => { ui.ifAll = e.target.checked; renderIfaces(pg); };
  $('#ifOpenBad').onclick = () => { ui.ifOpen = Object.fromEntries(groups.map(g => [g.s.id, g.bad > 0])); renderIfaces(pg); };
  $('#ifCloseAll').onclick = () => { ui.ifOpen = Object.fromEntries(groups.map(g => [g.s.id, false])); ui.ifMore = {}; renderIfaces(pg); };
  $('#ifCsv').onclick = () => { const rows = []; for (const s of siteSw()) for (const o of ifList(s)) rows.push({ s, o });
    download(`${safeName(site().name)}-interfaces.csv`, 'switch,ip,port,description,link,speed,duplex,untagged,tagged,dot1x,mac_auth,rx_mb,tx_mb,in_errors,out_errors,crc,rx_drops,tx_drops,rx_dbm,tx_dbm,severity,flags\r\n' +
    rows.map(({ s, o }) => [s.hostname, s.ip, o.port, o.desc, o.link, o.speed, o.duplex, vlanRange(o.untagged), vlanRange(o.tagged), o.dot1x ? 'yes' : 'no', o.macAuth ? 'yes' : 'no', o.rxBytes != null ? (o.rxBytes / 1048576).toFixed(1) : '', o.txBytes != null ? (o.txBytes / 1048576).toFixed(1) : '',
      o.inErrors, o.outErrors, o.crc, o.rxDrops, o.txDrops, o.rxPower, o.txPower, o.sev, o.flags.map(f => f.t).join('; ')].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n'), 'text/csv'); };
}
const IF_COLS = [
  { k: 'p', h: 'Port', v: r => r.o.port, sv: r => String(r.o.port).replace(/\d+/g, d => d.padStart(4, '0')), html: r => `<span class="mono">${esc(r.o.port)}</span>` },
  { k: 'd', h: 'Description', v: r => r.o.desc || '' },
  { k: 'l', h: 'Link', v: r => ifRowCells(r.o).link },
  { k: 'vu', h: 'Untagged VLAN', v: r => ifRowCells(r.o).u, html: r => vlanCell(ifRowCells(r.o).u) },
  { k: 'vt', h: 'Tagged VLANs', v: r => ifRowCells(r.o).t, html: r => vlanCell(ifRowCells(r.o).t) },
  { k: 'x', h: '802.1X', v: r => r.o.dot1x ? 2 : r.o.macAuth ? 1 : 0, html: r => dot1xCell(r.o) },
  { k: 'rx', h: 'RX', v: r => r.o.rxBytes ?? -1, html: r => r.o.rxBytes != null ? fmtMB(r.o.rxBytes) : '' },
  { k: 'tx', h: 'TX', v: r => r.o.txBytes ?? -1, html: r => r.o.txBytes != null ? fmtMB(r.o.txBytes) : '' },
  { k: 'e', h: 'Errors in/out', v: r => (r.o.inErrors || 0) + (r.o.outErrors || 0), html: r => { const e = ifRowCells(r.o).err; return e ? `<span style="color:#ff9b94;font-weight:700">${e}</span>` : ''; } },
  { k: 'c', h: 'CRC', v: r => r.o.crc ?? -1, html: r => crcCell(r.o) },
  { k: 'dr', h: 'Drops rx/tx', v: r => (r.o.rxDrops || 0) + (r.o.txDrops || 0), html: r => { const d = ifRowCells(r.o).drops; return d ? `<span style="color:#f2c76b">${d}</span>` : ''; } },
  { k: 'o', h: 'Optics Rx/Tx dBm', v: r => r.o.rxPower ?? 99, html: r => esc(ifRowCells(r.o).opt) },
  { k: 'f', h: 'Flags', v: r => ({ crit: 0, warn: 1 }[r.o.sev] ?? (r.o.dot1x ? 2 : 3)), html: r => (r.o.flags.length ? `<span class="badge ${r.o.sev}">${r.o.sev === 'crit' ? 'RED FLAG' : 'CHECK'}</span> ${esc(r.o.flags.map(x => x.t).join('; '))}` : '') + (r.o.dot1x ? ` <span class="flag ok">⚑ 802.1X enabled</span>` : '') },
];

function columnsMenu(btn) {
  hideCtx();
  const r = btn.getBoundingClientRect();
  const m = document.createElement('div'); m.className = 'ctx ctx-scroll'; m.id = 'ctxMenu';
  m.innerHTML = `<div class="ctx-t">Show in each device box</div>` + NODE_COLS.map(([k, l]) => `<label class="ctx-i" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-col="${k}" ${col(k) ? 'checked' : ''}>${esc(l)}</label>`).join('') +
    `<div class="ctx-t" style="margin-top:6px">Badges &amp; labels</div>` + BADGES.map(([k, l]) => `<label class="ctx-i" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-badge="${k}" ${badgeOn(k) ? 'checked' : ''}>${esc(l)}</label>`).join('') +
    `<div class="ctx-t" style="margin-top:6px">Access points ${setting('apMode', 'icon') === 'icon' ? '<span class="muted">(icon only when none ticked)</span>' : ''}</div>` + AP_COLS.map(([k, l]) => `<label class="ctx-i" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-apcol="${k}" ${setting('nodeCols', {})[k] ? 'checked' : ''}>${esc(l)}</label>`).join('') +
    `<div style="display:flex;gap:6px;padding:6px 6px 2px"><button class="btn sm" data-preset="min">Minimal</button><button class="btn sm" data-preset="std">Standard</button><button class="btn sm" data-preset="all">Everything</button></div>`;
  document.body.appendChild(m);
  m.style.left = r.left + 'px'; m.style.top = (r.bottom + 6) + 'px';
  const apply = () => { save(); drawTopo(); };
  $$('[data-col]', m).forEach(c => c.onchange = () => { P.settings ||= {}; (P.settings.nodeCols ||= {})[c.dataset.col] = c.checked; apply(); });
  $$('[data-badge]', m).forEach(c => c.onchange = () => { P.settings ||= {}; (P.settings.badges ||= {})[c.dataset.badge] = c.checked; save(); drawTopo(); });
  $$('[data-apcol]', m).forEach(c => c.onchange = () => { P.settings ||= {}; (P.settings.nodeCols ||= {})[c.dataset.apcol] = c.checked; apply(); });
  $$('[data-preset]', m).forEach(b => b.onclick = () => {
    const pr = b.dataset.preset; P.settings ||= {};
    P.settings.nodeCols = Object.fromEntries(NODE_COLS.map(([k, , def]) => [k, pr === 'all' ? true : pr === 'min' ? k === 'ip' : def]));
    $$('[data-col]', m).forEach(c => { c.checked = col(c.dataset.col); }); apply();
  });
  setTimeout(() => document.addEventListener('mousedown', ctxAway, true), 0);
}

/* ---------- STP ports: BPDU guard, timers, clock, ping ---------- */
function insTitle(x, sw) {
  const h = sw?.hostname; if (!h) return x.title;
  let t = x.title;
  if (t.startsWith(h + ': ')) t = t.slice(h.length + 2).replace(/^./, c => c.toUpperCase());
  if (t.endsWith(' on ' + h)) t = t.slice(0, -(h.length + 4));
  return t;
}
function bpduCell(p) {
  const out = [];
  if (p.bpduGuard) out.push('<span class="flag ok">⚑ BPDU guard enabled</span>');
  if (p.bpduFilter) out.push('<span class="flag warn" title="BPDU filter: the port neither sends nor processes BPDUs – a loop through this port is not detected by STP">⚑ BPDU filter</span>');
  if (p.rootGuard) out.push('<span class="dim">root guard</span>');
  if (p.loopGuard || p.loopProtect) out.push('<span class="dim">loop protect</span>');
  return out.join(' ') || '<span class="dim">–</span>';
}
function fmtSec(n) { n = Math.abs(n); if (n < 120) return n + ' s'; if (n < 7200) return Math.floor(n / 60) + ' min ' + (n % 60 ? (n % 60) + ' s' : ''); if (n < 172800) return Math.floor(n / 3600) + ' h ' + Math.round((n % 3600) / 60) + ' min'; return Math.round(n / 86400) + ' days'; }
function bpduTimerRow(sw) {
  const t = sw.data?.bpduTimer; if (!t) return '';
  const guarded = Object.values(sw.data.ports || {}).some(p => p.bpduGuard);
  const txt = t.sec > 0 ? `<b>${t.sec} s</b> <span class="muted">– a port shut by BPDU guard is re-enabled automatically after ${fmtSec(t.sec).trim()}${t.dflt ? ' (default)' : ''}</span>`
    : `<b>0 s</b> <span class="muted">– ${t.set ? 'set to 0: ' : 'not set: '}a port shut by BPDU guard stays down until it is re-enabled by hand</span>`;
  return `<div>BPDU guard timer</div><div>${txt}${!guarded ? ' <span class="dim">(no port has BPDU guard)</span>' : ''}</div>`;
}
function driftInfo(sw) {
  const t = sw.data?.time; if (!t || t.driftSec == null) return null;
  const a = Math.abs(t.driftSec);
  return { sec: t.driftSec, bad: a > 120, warn: a > 10 && a <= 120, hours: a > 3000 && Math.abs(a / 3600 - Math.round(a / 3600)) < 0.05 };
}
function timeRows(sw) {
  const t = sw.data?.time; if (!t) return '';
  const n = t.ntp || {}; const dr = driftInfo(sw); const r = [];
  if (t.device) r.push(`<div>Device clock</div><div class="mono">${esc(t.device)}</div>`);
  if (dr) r.push(`<div>Time deviation</div><div>${dr.bad ? `<span class="flag crit">⚑ ${dr.sec > 0 ? '+' : '−'}${fmtSec(dr.sec).trim()} off</span>${dr.hours ? ' <span class="muted">whole hours – time zone / summer time not set?</span>' : ''}` : dr.warn ? `<span class="flag warn">${dr.sec > 0 ? '+' : '−'}${fmtSec(dr.sec)}</span>` : `<span class="flag ok">${dr.sec > 0 ? '+' : dr.sec < 0 ? '−' : '±'}${Math.abs(dr.sec)} s</span>`} <span class="muted">vs. this PC${t.exact ? '' : ' (approx.)'}</span></div>`);
  const st = n.synced === true ? '<span class="flag ok">synchronised</span>' : n.synced === false ? '<span class="flag warn">⚑ not synchronised</span>' : '';
  r.push(`<div>NTP</div><div>${n.servers?.length ? `${n.mode ? esc(n.mode) + ' · ' : ''}${n.enabled === false ? 'disabled' : 'enabled'} ${st}${n.ref ? ` <span class="muted">to <span class="mono">${esc(n.ref)}</span>${n.stratum ? ', stratum ' + esc(n.stratum) : ''}</span>` : ''}` : `<span class="flag warn">⚑ no NTP server configured</span> ${st}`}</div>`);
  if (n.servers?.length) r.push(`<div>NTP servers</div><div class="mono">${n.servers.map(esc).join('<br>')}</div>`);
  if (n.timezone || n.dst) r.push(`<div>Time zone</div><div>${esc(n.timezone || '–')}${n.dst ? ` <span class="muted">· summer time ${esc(n.dst)}</span>` : ''}</div>`);
  return r.join('');
}

function pingRow(sw) {
  if (!APP || !sw.ip) return '';
  const p = PING[sw.ip];
  return `<div>Ping</div><div>${!p ? '<span class="dim">not pinged yet</span>' : p.ms >= 0 ? `<span class="flag ok">${p.ms} ms</span>` : '<span class="flag crit">⚑ no reply</span>'} ${p ? `<span class="muted">${new Date(p.t).toLocaleTimeString()}</span>` : ''} <a href="#" onclick="pingSite(true);return false">ping now</a></div>`;
}

function drawMarquee(d) {
  let r = $('#marq');
  if (!d) { r?.remove(); return; }
  if (!r) { r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); r.id = 'marq'; r.setAttribute('fill', 'rgba(63,182,168,.10)'); r.setAttribute('stroke', '#3fb6a8'); r.setAttribute('stroke-dasharray', '5 4'); r.setAttribute('vector-effect', 'non-scaling-stroke'); $('#vp').appendChild(r); }
  r.setAttribute('x', Math.min(d.x0, d.x1)); r.setAttribute('y', Math.min(d.y0, d.y1));
  r.setAttribute('width', Math.abs(d.x1 - d.x0)); r.setAttribute('height', Math.abs(d.y1 - d.y0));
}


/* ---------- table columns: fit their content, and can be dragged wider or narrower ---------- */
function colKey(t) { const h = [...t.querySelectorAll('tr:first-child > th, thead th')].map(th => th.textContent.replace(/\s*[▲▼]\s*$/, '').trim()).join('|'); return h ? 'cw:' + h.slice(0, 160) : null; }
function colApply(t) {
  const k = colKey(t); if (!k) return;
  const ths = [...t.querySelectorAll('tr:first-child > th, thead th')];
  ths.forEach((th, i) => {
    if (!th.querySelector('.colgrip') && i < ths.length - 1) { const g = document.createElement('span'); g.className = 'colgrip'; g.title = 'Drag to change the width · double-click to fit the content'; th.appendChild(g); }
    th.classList.add('cw');
  });
  t.dataset.cwk = k;
  try { domSortBind(t); } catch (e) { }
  let st = document.getElementById('cwStyle'); if (!st) { st = document.createElement('style'); st.id = 'cwStyle'; document.head.appendChild(st); }
  const all = setting('colW', {}); st.textContent = Object.entries(all).map(([kk, ww]) => Object.entries(ww).map(([i, px]) => `[data-cwk="${CSS.escape(kk)}"] tr > :nth-child(${+i + 1}){width:${px}px;min-width:${px}px;max-width:${px}px;overflow:hidden;text-overflow:ellipsis}`).join('')).join('');
}
/* any other table: click a column header to sort by it (▲ / ▼), remembered per table; IPs sort as numbers */
function domSortVal(td) {
  if (!td) return '';
  const inp = td.querySelector('input[type=text], select'); const t = (inp ? inp.value : td.textContent).trim();
  const ip = t.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)(?:\/(\d+))?/);
  if (ip) return [0, ((+ip[1] * 256 + +ip[2]) * 256 + +ip[3]) * 256 + +ip[4] + (+ip[5] || 0) / 100];
  const n = t.replace(/[\s,]/g, '').match(/^-?\d+(\.\d+)?$/); if (n) return [0, parseFloat(n[0])];
  return [1, t.toLowerCase()];
}
function domSortApply(t) {
  const k = colKey(t), st = (ui.domSort ||= {})[k];
  const ths = [...t.querySelectorAll('thead th, tr:first-child > th')];
  ths.forEach((th, i) => { th.querySelector('.sarrow')?.remove(); if (st && st.i === i) th.insertAdjacentHTML('beforeend', `<span class="sarrow">${st.dir > 0 ? ' ▲' : ' ▼'}</span>`); });
  if (!st) return;
  const tb = t.tBodies[0]; if (!tb) return;
  const rows = [...tb.rows].filter(r => !r.querySelector('td[colspan]'));
  if (rows.length < 2) return;
  rows.sort((a, b) => { const x = domSortVal(a.cells[st.i]), y = domSortVal(b.cells[st.i]); return (x[0] - y[0] || (x[0] === 0 ? x[1] - y[1] : String(x[1]).localeCompare(String(y[1]), undefined, { numeric: true }))) * st.dir; });
  for (const r of rows) tb.appendChild(r);
}
function domSortBind(t) {
  if (t.dataset.dsort || t.querySelector('th[data-sk]') || t.dataset.nosort !== undefined) return;
  t.dataset.dsort = '1';
  const ths = [...t.querySelectorAll('thead th, tr:first-child > th')];
  ths.forEach((th, i) => {
    if (!th.textContent.trim() || th.querySelector('input')) return;
    th.classList.add('dsort');
    th.addEventListener('click', e => {
      if (e.target.closest('.colgrip, input, button, a')) return;
      const k = colKey(t), cur = (ui.domSort ||= {})[k];
      ui.domSort[k] = { i, dir: cur && cur.i === i ? -cur.dir : 1 }; domSortApply(t);
    });
  });
  domSortApply(t);
}
function colGrips(root) { (root || document).querySelectorAll('table.ptbl, table.t').forEach(colApply); }
document.addEventListener('mousedown', e => {
  const g = e.target.closest('.colgrip'); if (!g) return;
  e.preventDefault(); e.stopPropagation();
  const th = g.closest('th'), t = th.closest('table'), k = colKey(t), i = [...th.parentNode.children].indexOf(th);
  const x0 = e.clientX, w0 = th.getBoundingClientRect().width; document.body.classList.add('colresize');
  const mv = ev => { const w = Math.max(28, Math.round(w0 + ev.clientX - x0)); P.settings ||= {}; ((P.settings.colW ||= {})[k] ||= {})[i] = w; colApply(t); };
  const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.body.classList.remove('colresize'); save(); };
  document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
}, true);
document.addEventListener('click', e => { if (e.target.closest('.colgrip')) { e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('dblclick', e => {
  const g = e.target.closest('.colgrip'); if (!g) return; e.stopPropagation();
  const th = g.closest('th'), t = th.closest('table'), k = colKey(t), i = [...th.parentNode.children].indexOf(th);
  const w = setting('colW', {})[k]; if (w) { delete w[i]; save(); colApply(t); }
}, true);
// tables appear in many places (and lazily): add the grips whenever new tables show up
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('table.ptbl, table.t')) colApply(n); else if (n.querySelector?.('table.ptbl, table.t')) colGrips(n); } })
  .observe(document.body, { childList: true, subtree: true });

/* ============================== running-config / startup-config ============================== */
// The config text is never part of the project file: the desktop program keeps it encrypted (vault) in
// <data>\configs\<id>.txt plus every changed version in the config history (history.js), the browser version
// keeps it in memory only.
const CFGMEM = new Map();
const cfgStore = {
  put(id, text) { if (!id || text == null) return; if (APP) return api('/api/cfgstore', { id, text }).catch(e => toast('Could not store the running-config: ' + esc(e.message), { kind: 'err' })); CFGMEM.set(id, text); },
  async get(id) { if (!id) return null; if (APP) { try { return (await api('/api/cfgstore', { id })).text; } catch (e) { toast(esc(e.message), { kind: 'err' }); return null; } } return CFGMEM.get(id) ?? null; },
  drop(id) { if (!id) return; if (APP) api('/api/cfgstore', { id, remove: true }).catch(() => { }); CFGMEM.delete(id); },
};
/** on import: move the config text out of the parsed data into the store */
function cfgKeep(sw, d) {
  if (d.cfgText != null) {
    const old = sw.data?.cfgId;
    d.cfgId = newUuid(); d.cfgAt = new Date().toISOString(); d.cfgLines = d.cfgText.split('\n').length;
    cfgStore.put(d.cfgId, d.cfgText);
    SUG_CFG.set(d.cfgId, d.cfgText); SUG_CFG.delete(old);   // the store is written in the background: Suggestions must not read it too early
    if (d.startText != null) cfgStore.put(d.cfgId + '-s', d.startText);
    cfgRevAdd(sw, d);   // and as a revision in the config history (only stored when it changed)
    if (old && old !== d.cfgId) { cfgStore.drop(old); cfgStore.drop(old + '-s'); }
  }
  delete d.cfgText; delete d.startText;
}
/** saved state: 'same' | 'diff' | 'unknown' | '' (nothing collected) */
function cfgState(sw) {
  const c = sw.data?.cfgDiff; if (!sw.data?.cfgId && !c) return '';
  return !c || !c.checked ? 'unknown' : c.same ? 'same' : 'diff';
}
const unsavedSw = (sid = site().id) => siteSw(sid).filter(s => cfgState(s) === 'diff');
function cfgBadge(sw) {
  const st = cfgState(sw);
  return st === 'diff' ? '<span class="badge crit" title="The running-config differs from the startup-config – changes are lost at the next reboot">NOT SAVED</span>'
    : st === 'same' ? '<span class="badge ok" title="running-config = startup-config">saved</span>' : st === 'unknown' ? '<span class="badge" title="The saved configuration could not be compared">not checked</span>' : '';
}
const saveCmd = sw => XCLI[sw.vendor] ? XCLI[sw.vendor].save : sw.vendor === 'cisco' ? 'copy running-config startup-config' : sw.vendor === 'fortinet' ? '(FortiSwitch saves automatically)' : sw.vendor === 'comware' ? 'save force' : 'write memory';
function cfgPanelHtml(sw) {
  const d = sw.data, i = d.cfgInfo || {}, c = d.cfgDiff, st = cfgState(sw);
  const row = (k, v) => v ? `<div>${k}</div><div>${v}</div>` : '';
  const list = a => (a || []).map(x => `<span class="mono">${esc(x)}</span>`).join(', ');
  const onoff = (v, okOn) => v == null ? '' : v ? `<span style="color:${okOn ? 'var(--green)' : 'var(--amber)'}">on</span>` : `<span style="color:${okOn ? 'var(--amber)' : 'var(--green)'}">off</span>`;
  return `${st === 'diff' ? `<div style="border:1px solid var(--red);border-radius:8px;padding:8px 10px;margin-bottom:8px">
      <b style="color:var(--red)">Running-config is not saved.</b> ${c.flag ? 'The switch marks unsaved changes with "*" in its prompt.' : `${c.nRun} line(s) only in the running-config, ${c.nStart} only in the startup-config.`}
      The running changes are lost at the next reboot. Save on the switch with <span class="mono">${esc(saveCmd(sw))}</span> <span class="muted">(NETCOLLECT never does this itself)</span>.
      ${c.flag ? '' : '<div style="margin-top:6px"><button class="btn sm" data-cfgdiff>Show differences</button></div>'}</div>`
    : st === 'same' ? `<div class="muted" style="margin-bottom:6px">✓ ${c.flag ? 'The configuration is saved (no "*" in the prompt).' : 'Running-config and startup-config are the same.'}</div>`
    : st === 'unknown' ? `<div class="muted" style="margin-bottom:6px">Saved configuration not compared${c?.reason ? ': ' + esc(c.reason) : ' (collected by an older version – collect again)'}.</div>` : ''}
    <div class="kv">
      ${row('Collected', d.cfgAt ? esc(new Date(d.cfgAt).toLocaleString()) + (d.cfgLines ? ` · ${d.cfgLines} lines` : '') : '')}
      ${row('Contact', esc(i.contact || ''))}${row('Time zone', esc(i.timezone || ''))}
      ${row('NTP', list(i.ntp))}${row('DNS', list(i.dns) + (i.domain ? ` <span class="muted">${esc(i.domain)}</span>` : ''))}
      ${row('Syslog', list(i.syslog))}${row('AAA', list(i.aaa))}
      ${row('SNMP', (i.snmp || []).join(', '))}${row('Local users', i.users ? String(i.users) : '')}
      ${row('SSH', onoff(i.ssh, true))}${row('Telnet', onoff(i.telnet, false))}${row('Web UI', onoff(i.web, false))}
      ${row('VLANs', i.vlans ? String(i.vlans) : '')}${row('Banner', i.banner ? 'yes' : '')}${row('Mgmt VLAN', esc(i.mgmtVlan || ''))}
    </div>
    ${d.cfgRev && !d.cfgRev.first ? `<div style="margin-top:8px">${d.cfgRev.changed ? `<span class="flag warn">changed at the last collect</span> <span class="hd-add">+${d.cfgRev.added}</span> <span class="hd-del">−${d.cfgRev.removed}</span>` : '<span class="flag ok">unchanged since the previous collect</span>'}</div>` : ''}
    ${d.cfgId ? `<div class="row" style="margin-top:8px;gap:6px"><button class="btn sm" data-cfgview>View running-config</button>${APP ? '<button class="btn sm" data-cfghist title="Every collected revision of this configuration and what changed">History…</button>' : ''}<button class="btn sm" data-cfgdl>Download</button>${d.cfgDiff?.checked && !d.cfgDiff.flag ? '<button class="btn sm" data-cfgstart>View startup-config</button>' : ''}</div>` : ''}`;
}
function bindCfgPanel(root, sw) {
  root.querySelector('[data-cfgview]')?.addEventListener('click', () => showConfig(sw));
  root.querySelector('[data-cfgdl]')?.addEventListener('click', () => downloadConfig(sw));
  root.querySelector('[data-cfghist]')?.addEventListener('click', () => cfgHistDialog(sw));
  root.querySelector('[data-cfgstart]')?.addEventListener('click', () => showConfig(sw, true));
  root.querySelector('[data-cfgdiff]')?.addEventListener('click', () => showCfgDiff(sw));
}
// passwords, keys and communities are hidden unless "Show secrets" is ticked: after the keyword, skip the
// encryption-type words (7, 5, plaintext, sha1 …) and the ProVision account word (manager / operator), mask the value
const SEC_KW = /^(password|secret|shared-secret|encrypted-password|simple-password|authentication-password|privacy-password|localized-key|authentication-sha|privacy-aes|key|community|psk|pre-shared-key|passphrase|auth-key|authentication-key|key-string|priv|auth|md5|ciphertext|plaintext)$/i;
const SEC_TYPE = /^(\d{1,3}|ascii-text|hexadecimal|plaintext|ciphertext|sha\d*|md5|encrypted|hidden|aes(-?\d+)?|des|3des|hmac-\S+|level|0x)$/i;
function maskLine(l) {
  const lead = l.match(/^\s*/)[0]; const t = l.trim().split(/\s+/);
  if (!t[0] || /^(description|name|alias|banner|#|!|;)/i.test(t[0]) || /^(interface|vlan)$/i.test(t[0])) return l;
  // Cisco: snmp-server host <ip> [traps|informs] [version 1|2c|3 auth|noauth|priv] <community> …
  if (/^snmp-server$/i.test(t[0]) && /^host$/i.test(t[1] || '') && !/\bcommunity\b/i.test(l)) {
    let j = 3; while (/^(traps|informs|vrf)$/i.test(t[j] || '')) j += /^vrf$/i.test(t[j]) ? 2 : 1;
    if (/^version$/i.test(t[j] || '')) j += /^3$/.test(t[j + 1] || '') ? 3 : 2;
    if (t[j]) { t[j] = '********'; return lead + t.join(' '); }
  }
  // Extreme EXOS: 'create account admin "x" encrypted "<hash>"', 'configure snmpv3 add community "x" name "x"' - the name repeats the community
  if (/^(create|configure)$/i.test(t[0]) && /^account$/i.test(t[1] || '') && t.length > 4) return lead + t.slice(0, 4).join(' ') + ' ********';
  if (/^configure snmpv3 add community /i.test(l.trim())) return lead + 'configure snmpv3 add community ********' + (l.match(/ user .*$/i) || [''])[0];
  let hit = false;
  for (let i = 0; i < t.length; i++) {
    const w = t[i].replace(/"/g, '');
    if (!SEC_KW.test(w)) continue;
    if (/^(auth|priv)$/i.test(w) && !SEC_TYPE.test(t[i + 1] || '')) continue;      // only snmpv3 "auth sha <pw>"
    let j = i + 1;
    if (/^password$/i.test(w) && /^(manager|operator|port-access)$/i.test(t[j] || '')) { j++; while (j < t.length && !SEC_TYPE.test(t[j])) j++; }
    while (j < t.length && SEC_TYPE.test(t[j]) && j < t.length - 1) j++;
    if (j >= t.length || (SEC_KW.test(t[j]) && j < t.length - 1)) continue;
    if (/^"/.test(t[j]) && !/^".*"$/.test(t[j])) { let k = j; while (k < t.length - 1 && !/"$/.test(t[k])) k++; t.splice(j, k - j + 1, '********'); }   // "quoted value"
    else t[j] = '********';
    hit = true; i = j;
  }
  return hit ? lead + t.join(' ') : l;
}
const maskCfg = t => t.split('\n').map(maskLine).join('\n');
async function showConfig(sw, startup) {
  const id = sw.data?.cfgId; if (!id) return;
  const text = await cfgStore.get(startup ? id + '-s' : id);
  if (text == null) { toast(`The ${startup ? 'startup' : 'running'}-config of ${esc(sw.hostname)} is not on this PC (collect again).`, { kind: 'err' }); return; }
  let showSecrets = false, q = '';
  const m = modal({ title: `${sw.hostname} – ${startup ? 'startup-config (saved)' : 'running-config (active)'}`, width: 980, body: `
    <div class="row" style="gap:8px;margin-bottom:8px"><input type="search" id="cfgQ" placeholder="Search…" style="width:260px"><span class="muted" id="cfgN"></span>
      <label class="chk" style="margin-left:auto"><input type="checkbox" id="cfgSec"> Show secrets</label></div>
    <pre id="cfgPre" class="mono" style="max-height:62vh;overflow:auto;margin:0;padding:10px;background:var(--bg);border:1px solid var(--line);border-radius:8px;font-size:12px;line-height:1.45;white-space:pre"></pre>`,
    buttons: [{ label: 'Download', onClick: () => { downloadConfig(sw, startup); return false; } }, { label: 'Close', cls: 'primary' }] });
  const pre = m.el.querySelector('#cfgPre');
  const draw = () => {
    const t = showSecrets ? text : maskCfg(text);
    if (!q) { pre.textContent = t; m.el.querySelector('#cfgN').textContent = t.split('\n').length + ' lines'; return; }
    const ql = q.toLowerCase(); let n = 0;
    pre.innerHTML = t.split('\n').map(l => { const hit = l.toLowerCase().includes(ql); if (hit) n++; return hit ? `<mark>${esc(l)}</mark>` : esc(l); }).join('\n');
    m.el.querySelector('#cfgN').textContent = n + ' matching line(s)';
    pre.querySelector('mark')?.scrollIntoView({ block: 'center' });
  };
  m.el.querySelector('#cfgQ').oninput = e => { q = e.target.value.trim(); draw(); };
  m.el.querySelector('#cfgSec').onchange = e => { showSecrets = e.target.checked; draw(); };
  draw();
}
async function downloadConfig(sw, startup) {
  const id = sw.data?.cfgId; if (!id) return;
  const text = await cfgStore.get(startup ? id + '-s' : id); if (text == null) { toast('Not on this PC – collect again.', { kind: 'err' }); return; }
  const day = (sw.data.cfgAt || new Date().toISOString()).slice(0, 10);
  download(`${(sw.hostname || sw.ip || 'switch').replace(/[^\w.\-]+/g, '_')}_${startup ? 'startup' : 'running'}-config_${day}.txt`, text);
  toast('Downloaded as a normal (unencrypted) text file – it contains the switch configuration with its secrets.');
}
/** once after the ignore rules change: compare the stored running/startup-config again,
    so a switch flagged only because of ignored lines (e.g. certificate chains) is cleared without a new collect */
async function recheckCfgDiffs() {
  let n = 0;
  for (const sw of P.switches) {
    const d = sw.data, c = d?.cfgDiff;
    if (!c?.checked || c.same || !d.cfgId || (c.rules || 1) >= Parser.CFG_RULES) continue;
    const run = await cfgStore.get(d.cfgId), start = await cfgStore.get(d.cfgId + '-s');
    if (run == null || start == null) continue;
    d.cfgDiff = { ...Parser.cfgCompare(run.split('\n'), start.split('\n')), rules: Parser.CFG_RULES }; n++;
  }
  if (n) { render(); save(true); }
}
function showCfgDiff(sw) {
  const c = sw.data?.cfgDiff; if (!c?.checked || c.flag) return;
  const lines = [...c.onlyRun.map(l => ['+', l]), ...c.onlyStart.map(l => ['−', l])];
  modal({ title: `${sw.hostname} – running-config vs startup-config`, width: 900, body: `
    <p style="margin-top:0"><b style="color:var(--green)">+</b> only in the running-config (active now, lost at reboot) · <b style="color:var(--red)">−</b> only in the startup-config (comes back at reboot).
    Indented lines show their block as <span class="mono">block › line</span>.</p>
    <pre class="mono" style="max-height:60vh;overflow:auto;margin:0;padding:10px;background:var(--bg);border:1px solid var(--line);border-radius:8px;font-size:12px">${lines.map(([k, l]) => `<span style="color:${k === '+' ? 'var(--green)' : 'var(--red)'}">${k} ${esc(maskCfg(l))}</span>`).join('\n') || 'no differences'}${c.nRun + c.nStart > lines.length ? `\n… ${c.nRun + c.nStart - lines.length} more` : ''}</pre>
    <p class="muted">Save on the switch with <span class="mono">${esc(saveCmd(sw))}</span> once the running changes are wanted. NETCOLLECT only reads – it never saves or changes anything.</p>` });
}
