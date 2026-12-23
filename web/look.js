/* =====================================================================================
   Themes (incl. fun ones), Settings page, topology layouts, compact access points
   ===================================================================================== */

/* ---------- themes ---------- */
// css: page colours (CSS variables). svg: drawing colours. emoji: device icons replaced by an emoji. mascots: canvas decoration.
const THEMES = {
  midnight: { name: 'Midnight', note: 'The default – calm dark blue-grey', css: {}, svg: {} },
  daylight: { name: 'Daylight', note: 'Light and professional', css: { '--bg': '#f3f5f8', '--panel': '#ffffff', '--panel2': '#eef1f5', '--panel3': '#e4e9ef', '--border': '#d5dce4', '--border2': '#c2ccd7', '--text': '#1d2733', '--muted': '#5c6b7a', '--dim': '#8794a2', '--accent': '#1f8f83', '--accent2': '#17736a', '--grid': '#d9dfe6' },
    svg: { node: '#ffffff', nodeStroke: '#b7c2ce', text: '#1d2733', sub: '#56677a', sub2: '#7a8898', canvas: '#f3f5f8', pl: '#33414f', plStroke: '#f3f5f8', fw: '#fde8ec', router: '#efe9fb', ap: '#e6f1fc', root: '#fff3d6', blockedNode: '#fde9e7' } },
  nord: { name: 'Nord', note: 'Cool arctic blues', css: { '--bg': '#2e3440', '--panel': '#3b4252', '--panel2': '#434c5e', '--panel3': '#4c566a', '--border': '#4c566a', '--border2': '#5e6a80', '--text': '#eceff4', '--muted': '#a9b3c4', '--dim': '#7b879b', '--accent': '#88c0d0', '--accent2': '#5e9fb2', '--grid': '#3b4252' },
    svg: { node: '#3b4252', nodeStroke: '#5e6a80', text: '#eceff4', sub: '#c3cad6', sub2: '#a9b3c4', canvas: '#2e3440', plStroke: '#2e3440' } },
  alien: { name: 'Alien invasion', fun: true, note: 'Neon green on deep space purple', css: { '--bg': '#0b0618', '--panel': '#150c2b', '--panel2': '#1d1238', '--panel3': '#271a48', '--border': '#33215c', '--border2': '#4a3283', '--text': '#e9ffe2', '--muted': '#a6d99a', '--dim': '#7aa86f', '--accent': '#39ff14', '--accent2': '#2bc40f', '--grid': '#22134a' },
    svg: { node: '#170d33', nodeStroke: '#4a3283', text: '#e9ffe2', sub: '#9df58a', sub2: '#7aa86f', canvas: '#0b0618', plStroke: '#0b0618', pl: '#c8ffb8' },
    emoji: { switch: '👾', router: '🛸', firewall: '👽', ap: '📡' }, mascots: ['👽', '🛸', '🪐', '✨', '🌌'], flyer: '🛸' },
  jungle: { name: 'Jungle', fun: true, note: 'Monkeys, parrots and mango', css: { '--bg': '#0c1d12', '--panel': '#11291a', '--panel2': '#173421', '--panel3': '#1e412a', '--border': '#285536', '--border2': '#356c46', '--text': '#f1f7e8', '--muted': '#b7cf9f', '--dim': '#86a072', '--accent': '#ffb703', '--accent2': '#e09a00', '--grid': '#163019' },
    svg: { node: '#132c1c', nodeStroke: '#356c46', text: '#f1f7e8', sub: '#cfe3b5', sub2: '#9db786', canvas: '#0c1d12', plStroke: '#0c1d12', pl: '#ffe8a8' },
    emoji: { switch: '🐢', router: '🦉', firewall: '🦍', ap: '🦜' }, mascots: ['🐒', '🦜', '🌴', '🐍', '🍌'], flyer: '🦜' },
  ocean: { name: 'Deep ocean', fun: true, note: 'Octopus, whales and coral', css: { '--bg': '#031b2e', '--panel': '#06263f', '--panel2': '#0a3150', '--panel3': '#0e3c61', '--border': '#13507d', '--border2': '#1b6699', '--text': '#e2f7ff', '--muted': '#9fd2ea', '--dim': '#6a9db6', '--accent': '#00e5ff', '--accent2': '#00b8cc', '--grid': '#062b47' },
    svg: { node: '#062a45', nodeStroke: '#1b6699', text: '#e2f7ff', sub: '#a9dcf2', sub2: '#7fb3cc', canvas: '#031b2e', plStroke: '#031b2e', pl: '#ffd2c8' },
    emoji: { switch: '🐙', router: '🐳', firewall: '🦈', ap: '🐠' }, mascots: ['🐙', '🐠', '🐳', '🫧', '🐚'], flyer: '🐋' },
  unicorn: { name: 'Unicorn disco', fun: true, note: 'Pink, lilac and rainbows', css: { '--bg': '#231029', '--panel': '#2f1638', '--panel2': '#3a1c46', '--panel3': '#472355', '--border': '#5a2d6b', '--border2': '#74398a', '--text': '#fff0fb', '--muted': '#f0b8e6', '--dim': '#c08ab5', '--accent': '#ff7ad9', '--accent2': '#e05bbd', '--grid': '#33183d' },
    svg: { node: '#311739', nodeStroke: '#74398a', text: '#fff0fb', sub: '#ffc4ee', sub2: '#d39ac7', canvas: '#231029', plStroke: '#231029', pl: '#ffe0f6' },
    emoji: { switch: '🦄', router: '🌈', firewall: '🐉', ap: '🧚' }, mascots: ['🦄', '🌈', '✨', '🍭', '💖'], flyer: '🦄' },
  spacecats: { name: 'Space cats', fun: true, note: 'Cats in rockets, obviously', css: { '--bg': '#0f1030', '--panel': '#17184a', '--panel2': '#1e2058', '--panel3': '#272a6b', '--border': '#33378a', '--border2': '#4146a6', '--text': '#fff8e1', '--muted': '#ffd98a', '--dim': '#c4a866', '--accent': '#ffcc00', '--accent2': '#e0b000', '--grid': '#1a1c50' },
    svg: { node: '#181a4d', nodeStroke: '#4146a6', text: '#fff8e1', sub: '#ffe3a3', sub2: '#cdb57a', canvas: '#0f1030', plStroke: '#0f1030', pl: '#fff1c2' },
    emoji: { switch: '🐱', router: '🚀', firewall: '🐯', ap: '🛰️' }, mascots: ['🐱', '🚀', '🌙', '⭐', '🪐'], flyer: '🚀' },
  retro: { name: 'Retro terminal', fun: true, note: 'Green phosphor, 1983', css: { '--bg': '#020a02', '--panel': '#051205', '--panel2': '#081a08', '--panel3': '#0c240c', '--border': '#134d13', '--border2': '#1d6b1d', '--text': '#5dff5d', '--muted': '#3fbf3f', '--dim': '#2a8a2a', '--accent': '#5dff5d', '--accent2': '#2fd12f', '--amber': '#ffb000', '--sans': 'ui-monospace, Consolas, monospace', '--grid': '#0b200b' },
    svg: { node: '#041004', nodeStroke: '#1d6b1d', text: '#7dff7d', sub: '#3fbf3f', sub2: '#2a8a2a', canvas: '#020a02', plStroke: '#020a02', pl: '#5dff5d', font: 'Consolas,ui-monospace,monospace' },
    mascots: ['▓', '░', '▒'], flyer: '👾' },
};
const SVGDEF = { node: '#1b242e', nodeStroke: '#36475a', text: '#e6edf3', sub: '#8a9aab', sub2: '#6f8193', canvas: '#0e1318', pl: '#b9c6d3', plStroke: '#0e1318', fw: '#3a1f26', router: '#2a2440', ap: '#16283a', root: '#3a3015', blockedNode: '#2c1d1f', font: '"Segoe UI",system-ui,Arial,sans-serif' };
const curTheme = () => THEMES[setting('theme', 'midnight')] || THEMES.midnight;
const TH = () => ({ ...SVGDEF, ...curTheme().svg });
function applyTheme() {
  const t = curTheme(); const root = document.documentElement;
  for (const k of ['--bg', '--panel', '--panel2', '--panel3', '--border', '--border2', '--text', '--muted', '--dim', '--accent', '--accent2', '--amber', '--sans', '--grid']) root.style.removeProperty(k);
  for (const [k, v] of Object.entries(t.css)) root.style.setProperty(k, v);
  document.body.dataset.theme = setting('theme', 'midnight');
  // canvas decoration for the fun themes: a faint repeating pattern of the theme's mascots
  if (t.mascots && setting('mascots', true)) {
    const m = t.mascots; const cells = [[30, 40], [120, 95], [70, 160], [175, 30], [200, 150]];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="200"><g opacity="0.09" font-size="22">${cells.map(([x, y], i) => `<text x="${x}" y="${y}">${m[i % m.length]}</text>`).join('')}</g></svg>`;
    root.style.setProperty('--mascots', `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`);
  } else root.style.setProperty('--mascots', 'none');
  startFlyer();
}
let flyerTimer = null;
function startFlyer() {
  clearInterval(flyerTimer); $('#flyer')?.remove();
  const t = curTheme(); if (!t.flyer || !setting('animations', true)) return;
  const fly = () => {
    if (ui.tab !== 'topology' || document.hidden) return;
    const cw = $('#cw'); if (!cw) return;
    const el = document.createElement('div'); el.id = 'flyer'; el.textContent = t.flyer;
    el.style.top = (15 + Math.random() * 60) + '%';
    cw.appendChild(el); setTimeout(() => el.remove(), 9000);
  };
  setTimeout(fly, 2500); flyerTimer = setInterval(fly, 45000);
}

/* ---------- Settings page ---------- */
function renderSettings(pg) {
  $('#btnSettings')?.classList.add('on');
  const st = APP ? appSettings() : (P.settings ||= {});
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const chk = (id, on, label, hint) => `<label class="chk setrow"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span>${label}${hint ? `<div class="muted" style="font-size:11.5px">${hint}</div>` : ''}</span></label>`;
  const po = APP ? pingOpts() : null;
  const themeCard = ([k, t]) => { const c = { ...SVGDEF, ...t.svg }; const css = { '--accent': '#3fb6a8', ...t.css };
    return `<button class="theme-card ${setting('theme', 'midnight') === k ? 'on' : ''}" data-theme="${k}" style="background:${css['--bg'] || '#0e1318'};border-color:${css['--border2'] || '#36475a'};color:${css['--text'] || '#d8e0e8'}">
      <div class="tc-top"><span class="tc-dot" style="background:${css['--accent']}"></span><span class="tc-dot" style="background:${c.nodeStroke}"></span><span class="tc-dot" style="background:${c.node}"></span>
        <span style="margin-left:auto;font-size:18px">${t.mascots && t.fun ? t.mascots.slice(0, 3).join('') : ''}</span></div>
      <div class="tc-name">${esc(t.name)}</div><div class="tc-note" style="color:${css['--muted'] || '#8a9aab'}">${esc(t.note)}</div></button>`; };
  pg.innerHTML = `<h2>Settings</h2>
    <p class="lead">Settings are saved with the project in the data folder on this PC.</p>
    <div class="card"><h3 style="margin-top:0">Appearance</h3>
      <div class="theme-grid"><div class="muted tg-h">Professional</div>${Object.entries(THEMES).filter(([, t]) => !t.fun).map(themeCard).join('')}
        <div class="muted tg-h">Fun</div>${Object.entries(THEMES).filter(([, t]) => t.fun).map(themeCard).join('')}</div>
      <div style="margin-top:12px;display:flex;gap:22px;flex-wrap:wrap">
        ${chk('stMascots', setting('mascots', true), 'Decorate the drawing background', 'Fun themes only')}
        ${chk('stAnim', setting('animations', true), 'Little visitor flies across the drawing now and then', 'Fun themes only')}
      </div></div>
    <div class="grid2" style="margin-top:14px">
      <div class="card"><h3 style="margin-top:0">Mouse &amp; SSH</h3><div class="form">
        ${APP ? `<label>SSH client</label>${sel('stSsh', [['auto', 'SecureCRT if installed, else Windows OpenSSH'], ['securecrt', 'SecureCRT'], ['openssh', 'Windows OpenSSH console']], st.sshClient)}` : ''}
        <label>Snap devices to grid</label>${sel('stSnap', [[0, 'Off'], [10, '10 px'], [20, '20 px'], [40, '40 px']], setting('snap', 0))}
      </div></div>
      <div class="card"><h3 style="margin-top:0">Drawing</h3><div class="form">
        <label>Default colours</label>${sel('stColor', [['stp', 'STP role'], ['tc', 'Topology changes'], ['vendor', 'Vendor'], ['role', 'Device role']], setting('colorBy', 'stp'))}
        <label>Access points</label>${sel('stApMode', [['icon', 'Small icon (add AP columns to show text)'], ['box', 'Full box like other devices']], setting('apMode', 'icon'))}
      </div>
        ${chk('stAps', setting('showAPs', true), 'Add access points found via LLDP')}
        ${chk('stPorts', setting('showPorts', true), 'Show port numbers on cables')}
        ${chk('stHideBlk', setting('hideBlocked', false), 'Hide STP-blocked cables (show the active tree only)')}
      </div>
      ${APP ? `<div class="card"><h3 style="margin-top:0">Collecting</h3><div class="form">
        <label>Switches at a time</label>${sel('stPar', [[1, '1'], [2, '2'], [4, '4'], [6, '6 (default)'], [8, '8'], [12, '12'], [16, '16']], st.parallel)}
      </div>
        ${chk('stLegacy', st.legacy, 'Allow old SSH algorithms', 'diffie-hellman-group1/14-sha1, ssh-rsa, hmac-sha1/md5 – needed for older switches')}
        ${chk('stSave', st.saveLogin, 'Save logins (encrypted in the local vault)')}
        ${chk('stAuto', st.autoCollect, 'Collect automatically after a scan')}
        ${chk('stUnknown', st.tryUnknown, 'Also try hosts the scan could not identify')}
      </div>
      <div class="card"><h3 style="margin-top:0">Ping defaults</h3><div class="form">
        <label>Seconds between pings</label>${sel('stPgInt', [[0.2, '0.2 s'], [0.5, '0.5 s'], [1, '1 s'], [2, '2 s'], [5, '5 s'], [10, '10 s'], [30, '30 s'], [60, '60 s']], po.interval)}
        <label>Total pings</label>${sel('stPgCnt', [[10, '10'], [100, '100'], [1000, '1 000'], [10000, '10 000'], [0, 'Unlimited']], po.count)}
        <label>Timeout</label>${sel('stPgTo', [[500, '500 ms'], [1000, '1 000 ms'], [2000, '2 000 ms'], [5000, '5 000 ms']], po.timeout)}
      </div></div>
      <div class="card"><h3 style="margin-top:0">About</h3><div class="kv"><div>Version</div><div>${esc(APP.version)}</div><div>Data folder</div><div class="mono" style="word-break:break-all">${esc(APP.dataDir || '')}</div></div>
        <div class="row" style="margin-top:10px;gap:6px"><button class="btn sm" onclick="api('/api/open',{what:'data'})">Open data folder</button><button class="btn sm" onclick="go('creds')">🔑 Credentials</button></div></div>` : ''}
    </div>`;
  const S = (k, v) => { P.settings ||= {}; P.settings[k] = v; save(); };
  $$('[data-theme]', pg).forEach(b => b.onclick = () => { S('theme', b.dataset.theme); applyTheme(); renderSettings(pg); toast(`Theme: ${THEMES[b.dataset.theme].name}`); });
  $('#stMascots').onchange = e => { S('mascots', e.target.checked); applyTheme(); };
  $('#stAnim').onchange = e => { S('animations', e.target.checked); startFlyer(); };
  $('#stSnap').onchange = e => S('snap', +e.target.value);
  $('#stColor').onchange = e => { S('colorBy', e.target.value); ui.colorBy = e.target.value; };
  $('#stApMode').onchange = e => S('apMode', e.target.value);
  $('#stAps').onchange = e => setShowAPs(e.target.checked);
  $('#stPorts').onchange = e => { S('showPorts', e.target.checked); ui.showPorts = e.target.checked; };
  $('#stHideBlk').onchange = e => S('hideBlocked', e.target.checked);
  if (APP) {
    $('#stSsh').onchange = e => { st.sshClient = e.target.value; save(); };
    $('#stPar').onchange = e => { st.parallel = +e.target.value; save(); };
    $('#stLegacy').onchange = e => { st.legacy = e.target.checked; save(); };
    $('#stSave').onchange = e => { st.saveLogin = e.target.checked; save(); };
    $('#stAuto').onchange = e => { st.autoCollect = e.target.checked; save(); };
    $('#stUnknown').onchange = e => { st.tryUnknown = e.target.checked; save(); };
    $('#stPgInt').onchange = e => { po.interval = +e.target.value; save(); };
    $('#stPgCnt').onchange = e => { po.count = +e.target.value; save(); };
    $('#stPgTo').onchange = e => { po.timeout = +e.target.value; save(); };
  }
}

/* ---------- compact access points ---------- */
const AP_COLS = [['apName', 'Name'], ['apIp', 'IP'], ['apModel', 'Model'], ['apPort', 'Switch port'], ['apIfName', 'Port names on AP cables']];
const apCompact = S => S.kind === 'ap' && setting('apMode', 'icon') === 'icon';
function apLabelLines(S) {
  const c = setting('nodeCols', {}); const out = [];
  if (c.apName) out.push(S.hostname);
  if (c.apIp && S.ip) out.push(S.ip);
  if (c.apModel && (S.model || modelName(S))) out.push(modelName(S) || S.model);
  if (c.apPort) { const n = neighborsOf(S.id, S.siteId)[0]; if (n) { const o = swById(n.other.sw); if (o) out.push(`${o.hostname} ${n.other.port || ''}`.trim()); } }
  return out;
}
// device icons stay the same in every theme (fun themes only change colours and decoration)
function deviceGlyph(kind, color) { return nodeIcon(kind, color); }
function apNodeSvg(S, isSel) {
  const th = TH(); const lines = apLabelLines(S);
  const stroke = isSel ? '#3fb6a8' : '#4c9be8';
  return `<g class="nd" data-node="${S.id}" transform="translate(${S.x - 18},${S.y - 18})" style="cursor:${ui.linkMode ? 'crosshair' : 'grab'}">
    <circle class="box" cx="18" cy="18" r="17" fill="${th.ap}" stroke="${stroke}" stroke-width="${isSel ? 2.4 : 1.4}"/>
    <g transform="translate(5,5)">${deviceGlyph('ap', null)}</g>
    ${S.ip && PING[S.ip] ? `<circle cx="31" cy="31" r="4.5" fill="${PING[S.ip].ms >= 0 ? '#3fcf8e' : '#e5574f'}" stroke="${th.canvas}" stroke-width="1.5"/>` : ''}
    ${lines.map((l, i) => `<text x="18" y="${50 + i * 13}" text-anchor="middle" font-size="${i ? 9.5 : 10.5}" fill="${i ? th.sub : th.text}" style="paint-order:stroke;stroke:${th.canvas};stroke-width:3px">${esc(l)}</text>`).join('')}
    <title>${esc(S.hostname)}${S.ip ? '\n' + esc(S.ip) : ''}${S.model ? '\n' + esc(S.model) : ''}${S.notes ? '\n' + esc(S.notes) : ''}</title></g>`;
}

/* ---------- topology layouts: each layout keeps its own positions per site ---------- */
const LAYOUTS = [['schematic', 'Schematic (STP tree, regions)'], ['tree', 'STP tree'], ['ltr', 'Root on the left'], ['radial', 'Radial from root'], ['organic', 'Organic']];
function layoutGaps(sws) { return { gx: Math.max(225, Math.max(...sws.map(nodeW)) + 40), gy: Math.max(165, Math.max(...sws.map(nodeH)) + 100) }; }
function computeTree(sws) {
  const pos = {}; const { depth, start } = depthMap(); const levels = {};
  for (const s of sws) { const d = depth[s.id]; (levels[d == null ? 99 : d] ||= []).push(s); }
  const keys = Object.keys(levels).map(Number).sort((a, b) => a - b); const { gx, gy } = layoutGaps(sws);
  keys.forEach((k, li) => {
    let row = levels[k];
    if (li > 0) { const bary = s => { const ns = neighborsOf(s.id).map(x => pos[x.other.sw]?.x).filter(v => v != null); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 1e9; }; row = row.map(s => [s, bary(s)]).sort((a, b) => a[1] - b[1] || a[0].hostname.localeCompare(b[0].hostname)).map(a => a[0]); }
    else row.sort((a, b) => (a === start ? -1 : b === start ? 1 : a.hostname.localeCompare(b.hostname)));
    const per = k === 99 ? 8 : 12;
    row.forEach((s, i) => { const sub = Math.floor(i / per), j = i % per, cnt = Math.min(per, row.length - sub * per); pos[s.id] = { x: Math.round((j - (cnt - 1) / 2) * gx), y: Math.round((li + sub * 0.55) * gy + (k === 99 ? 60 : 0)) }; });
  });
  return pos;
}
/** root bridge on the left, every hop one column further right */
function computeLtr(sws) {
  const pos = {}; const { depth, start } = depthMap(); const cols = {};
  for (const s of sws) { const d = depth[s.id]; (cols[d == null ? 99 : d] ||= []).push(s); }
  const mw = Math.max(...sws.map(nodeW)), gy = Math.max(...sws.map(nodeH)) + 26;
  const keys = Object.keys(cols).map(Number).sort((a, b) => a - b);
  let colX = 0;
  keys.forEach((k, ci) => {
    let col = cols[k];
    if (ci > 0) { const bary = s => { const ns = neighborsOf(s.id).map(x => pos[x.other.sw]?.y).filter(v => v != null); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 1e9; }; col = col.map(s => [s, bary(s)]).sort((a, b) => a[1] - b[1] || a[0].hostname.localeCompare(b[0].hostname)).map(a => a[0]); }
    else col.sort((a, b) => (a === start ? -1 : b === start ? 1 : a.hostname.localeCompare(b.hostname)));
    const per = 14;   // very tall columns wrap into extra columns next to each other
    const subs = Math.ceil(col.length / per);
    if (k === 99) colX += 80;
    col.forEach((s, i) => { const sub = Math.floor(i / per), j = i % per, cnt = Math.min(per, col.length - sub * per); pos[s.id] = { x: Math.round(colX + sub * (mw + 30)), y: Math.round((j - (cnt - 1) / 2) * gy) }; });
    colX += subs * (mw + 30) + 110;
  });
  return pos;
}
function computeRadial(sws) {
  const pos = {}; if (!sws.length) return pos;
  const { depth, start } = depthMap(); const root = start && sws.includes(start) ? start : sws[0];
  pos[root.id] = { x: 0, y: 0 };
  const byD = {}; for (const s of sws) if (s !== root) { const d = depth[s.id]; (byD[d == null || d === 0 ? 99 : d] ||= []).push(s); }
  const avgW = sws.reduce((a, s) => a + nodeW(s), 0) / sws.length;
  let r = 0; const ang = { [root.id]: -Math.PI / 2 };
  for (const k of Object.keys(byD).map(Number).sort((a, b) => a - b)) {
    const row = byD[k];
    const mean = s => { const a = neighborsOf(s.id).map(x => ang[x.other.sw]).filter(v => v != null); return a.length ? Math.atan2(a.reduce((p, v) => p + Math.sin(v), 0), a.reduce((p, v) => p + Math.cos(v), 0)) : 9; };
    row.sort((a, b) => mean(a) - mean(b) || a.hostname.localeCompare(b.hostname));
    r = Math.max(r + 280, row.length * (avgW + 40) / (2 * Math.PI));
    const a0 = row.length === 1 ? mean(row[0]) % 9 || -Math.PI / 2 : -Math.PI / 2;
    row.forEach((s, j) => { const a = a0 + 2 * Math.PI * j / row.length; ang[s.id] = a; pos[s.id] = { x: Math.round(Math.cos(a) * r), y: Math.round(Math.sin(a) * r * 0.72) }; });
  }
  return pos;
}
function computeLayers(sws) {
  const pos = {}; const { gx, gy } = layoutGaps(sws);
  const rowOf = s => { const k = s.kind || 'switch'; if (k === 'firewall' || k === 'router') return 0; if (k === 'ap') return 5; return { core: 1, distribution: 2, access: 3 }[s.role] ?? 4; };
  const rows = {}; for (const s of sws) (rows[rowOf(s)] ||= []).push(s);
  Object.keys(rows).map(Number).sort((a, b) => a - b).forEach((k, li) => {
    const bary = s => { const ns = neighborsOf(s.id).map(x => pos[x.other.sw]?.x).filter(v => v != null); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 1e9; };
    const row = rows[k].map(s => [s, bary(s)]).sort((a, b) => a[1] - b[1] || a[0].hostname.localeCompare(b[0].hostname)).map(a => a[0]);
    const per = k === 5 ? 16 : 12, step = k === 5 ? 90 : gx;
    row.forEach((s, i) => { const sub = Math.floor(i / per), j = i % per, cnt = Math.min(per, row.length - sub * per); pos[s.id] = { x: Math.round((j - (cnt - 1) / 2) * step), y: Math.round((li + sub * 0.5) * gy) }; });
  });
  return pos;
}
function computeOrganic(sws) {
  const pos = computeTree(sws); const n = sws.length; if (n < 2) return pos;
  const P0 = sws.map(s => ({ id: s.id, x: pos[s.id].x + (Math.random() - 0.5) * 10, y: pos[s.id].y + (Math.random() - 0.5) * 10, w: nodeW(s), h: nodeH(s) }));
  const idx = Object.fromEntries(P0.map((p, i) => [p.id, i]));
  const edges = siteLinks().map(l => [idx[l.a.sw], idx[l.b.sw]]).filter(([a, b]) => a != null && b != null && a !== b);
  // ideal edge length from the typical (median) device width - keeps the drawing compact
  const ws = P0.map(p => p.w).sort((a, b) => a - b), med = ws[Math.floor(ws.length / 2)];
  const k = med * 0.62 + 34; let temp = k * 1.5;
  const iters = n > 300 ? 120 : 300;
  for (let it = 0; it < iters; it++) {
    const dx = new Float64Array(n), dy = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let x = P0[i].x - P0[j].x, y = P0[i].y - P0[j].y; let d = Math.hypot(x, y) || 0.1;
      const near = d < (P0[i].w + P0[j].w) / 2 + 24;   // push apart only as much as needed to avoid overlap
      const f = k * k / d * (near ? 2.5 : 0.55);
      dx[i] += x / d * f; dy[i] += y / d * f; dx[j] -= x / d * f; dy[j] -= y / d * f;
    }
    for (const [a, b] of edges) { const x = P0[a].x - P0[b].x, y = P0[a].y - P0[b].y, d = Math.hypot(x, y) || 0.1, f = d * d / k; dx[a] -= x / d * f; dy[a] -= y / d * f; dx[b] += x / d * f; dy[b] += y / d * f; }
    // gentle pull towards the centre keeps the drawing compact
    let cx = 0, cy = 0; for (const q of P0) { cx += q.x; cy += q.y; } cx /= n; cy /= n;
    for (let i = 0; i < n; i++) { dx[i] -= (P0[i].x - cx) * 0.06; dy[i] -= (P0[i].y - cy) * 0.06; }
    for (let i = 0; i < n; i++) { const d = Math.hypot(dx[i], dy[i]) || 1; P0[i].x += dx[i] / d * Math.min(d, temp); P0[i].y += dy[i] / d * Math.min(d, temp) * 0.8; }
    temp *= 0.985;
  }
  // devices without any cable: a tidy row under the drawing instead of drifting away
  const deg = new Array(n).fill(0); for (const [a, b] of edges) { deg[a]++; deg[b]++; }
  const con = P0.filter((p, i) => deg[i] > 0), lone = P0.filter((p, i) => !deg[i]);
  if (con.length && lone.length) {
    const x0 = Math.min(...con.map(p => p.x)), y1 = Math.max(...con.map(p => p.y + p.h / 2));
    const step = Math.max(...lone.map(p => p.w)) + 30;
    lone.forEach((p, i) => { p.x = x0 + (i % 8) * step; p.y = y1 + 120 + Math.floor(i / 8) * 90; });
  }
  const out = {}; for (const p of P0) out[p.id] = { x: Math.round(p.x), y: Math.round(p.y) };
  return out;
}
function computeGrid(sws) {
  const pos = {}; const { gx, gy } = layoutGaps(sws);
  const ord = { firewall: 0, router: 1, switch: 2, ap: 3 }, rord = { core: 0, distribution: 1, access: 2, other: 3 };
  const list = sws.slice().sort((a, b) => (ord[a.kind || 'switch'] - ord[b.kind || 'switch']) || ((rord[a.role] ?? 4) - (rord[b.role] ?? 4)) || a.hostname.localeCompare(b.hostname));
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.7)));
  list.forEach((s, i) => { pos[s.id] = { x: (i % cols) * gx, y: Math.floor(i / cols) * gy * 0.8 }; });
  return pos;
}
const computeLayout = (mode, sws) => ({ schematic: computeSchematic, ltr: computeLtr, tree: computeTree, radial: computeRadial, organic: computeOrganic })[mode]?.(sws) || {};
const LAYOUT_V = { organic: 2 };   // bump to recalculate a layout type after its algorithm changed
const layoutMode = (s = site()) => { const m = s.layoutMode; return !m || m === 'free' || m === 'grid' || m === 'layers' ? 'tree' : m; };
function rememberLayout(s) {
  s.layouts ||= {}; if (s.layoutMode === 'free' || !s.layoutMode) s.layoutMode = 'tree'; const cur = s.layoutMode;
  s.layouts[cur] = { v: LAYOUT_V[cur] || 1, pos: Object.fromEntries(siteSw(s.id).map(d => [d.id, [d.x, d.y]])), bend: Object.fromEntries(P.links.filter(l => l.siteId === s.id && l.bend).map(l => [l.id, l.bend])) };
}
function switchLayout(mode) {
  const s = site(); if (layoutMode(s) === mode) return;
  const layoutModeBefore = layoutMode(s); rememberLayout(s); s.layoutMode = mode;
  const L0 = s.layouts[mode]; const L = L0 && (L0.v || 1) === (LAYOUT_V[mode] || 1) ? L0 : null; const sws = siteSw();
  const missing = !L || sws.some(d => !L.pos?.[d.id]);
  const calc = missing ? computeLayout(mode, sws) : null;
  for (const d of sws) { const p = L?.pos?.[d.id]; if (p) { d.x = p[0]; d.y = p[1]; } else if (calc?.[d.id]) { d.x = calc[d.id].x; d.y = calc[d.id].y; } }
  for (const l of P.links) if (l.siteId === s.id) l.bend = L?.bend?.[l.id] || null;
  if (calc && !L) tidyLayout(sws, mode, s.layouts[layoutModeBefore]?.pos || {});
  save(); renderTopology($('#main')); fit();
}
function rearrange() {
  const s = site(), mode = layoutMode(s); s.layoutMode = mode;
  const sws = siteSw(); const before = sws.map(d => [d.id, d.x, d.y]);
  const pos = computeLayout(mode, sws);
  for (const d of sws) if (pos[d.id]) { d.x = pos[d.id].x; d.y = pos[d.id].y; }
  for (const l of P.links) if (l.siteId === s.id) l.bend = null;
  tidyLayout(sws, mode, Object.fromEntries(before.map(([i, x, y]) => [i, [x, y]])));
  save(); drawTopo(); fit(); updateLayoutBar();
  toast(`Re-arranged (${LAYOUTS.find(x => x[0] === mode)[1]}).`, { action: 'Undo', onAction: () => { for (const [id, x, y] of before) { const d = swById(id); if (d) { d.x = x; d.y = y; } } save(); drawTopo(); } });
}
function copyLayoutToFree() {
  const s = site(); if ((s.layoutMode || 'free') === 'free') return;
  s.layouts ||= {}; s.layouts.free = { pos: Object.fromEntries(siteSw().map(d => [d.id, [d.x, d.y]])), bend: {} };
  save(); toast('This arrangement is now also your Free layout.');
}

/* ---------- scan results learn the vendor from collected output ---------- */
function scanLearn(sw) {
  if (typeof JOB === 'undefined' || !JOB.scan || !sw?.ip) return;
  for (const x of JOB.scan.items) {
    if (x.ip !== sw.ip && x.ip !== sw.data?.target) continue;
    if (sw.vendor && sw.vendor !== 'unknown' && x.vendor !== sw.vendor) { x.vendor = sw.vendor; x.how = 'identified when collecting'; }
    if (!x.hostname && sw.hostname && !isIp(sw.hostname)) x.hostname = sw.hostname;
    if (sw.data?.version && !x.sysdescr) x.sysdescr = [sw.model, sw.data.version].filter(Boolean).join(' ');
  }
}

/* ---------- find a device on the topology ---------- */
function findMatches(q) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const hit = s => [s.hostname, s.ip, devSerial(s), s.model, modelName(s), devMac(s), s.notes, s.data?.location, ...(s.tags || []).map(t => t.t)].filter(Boolean).join(' ').toLowerCase();
  const list = P.switches.filter(s => hit(s).includes(q));
  return list.sort((a, b) => (a.siteId === site().id ? 0 : 1) - (b.siteId === site().id ? 0 : 1) || (a.hostname.toLowerCase().startsWith(q) ? 0 : 1) - (b.hostname.toLowerCase().startsWith(q) ? 0 : 1) || a.hostname.localeCompare(b.hostname));
}
function findDim(S) { const q = (ui.find || '').trim().toLowerCase(); if (!q) return false; return !findMatches(q).includes(S); }
function gotoDevice(sw) {
  if (!sw) return;
  const other = sw.siteId !== site().id;
  if (other) { P.activeSiteId = sw.siteId; ui.sel = { type: 'sw', id: sw.id }; ui.multi.clear(); render(); }
  ui.sel = { type: 'sw', id: sw.id }; ui.multi.clear();
  const v = site().view; v.k = Math.max(v.k, 0.9);
  drawTopo(); renderPanel(); centerOn(sw);
}
function bindFind() {
  const inp = $('#tbFind'), box = $('#findList'); if (!inp) return;
  let sel = 0, list = [];
  const paint = () => {
    list = findMatches(inp.value).slice(0, 10);
    if (!inp.value.trim()) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = list.length ? list.map((s, i) => `<div class="fi ${i === sel ? 'on' : ''}" data-fi="${i}"><b>${esc(s.hostname)}</b> <span class="muted mono">${esc(s.ip || '')}</span>${s.siteId !== site().id ? ` <span class="badge info">${esc(P.sites.find(x => x.id === s.siteId)?.name || '')}</span>` : ''}<div class="muted" style="font-size:11px">${esc([modelName(s) || s.model, devSerial(s)].filter(Boolean).join(' · '))}</div></div>`).join('')
      : '<div class="muted" style="padding:6px 8px">No device found</div>';
    $$('[data-fi]', box).forEach(d => d.onmousedown = e => { e.preventDefault(); pick(+d.dataset.fi); });
  };
  const pick = i => { const s = list[i]; if (!s) return; box.hidden = true; gotoDevice(s); };
  inp.oninput = () => { ui.find = inp.value; sel = 0; paint(); drawTopo(); };
  inp.onkeydown = e => {
    if (e.key === 'ArrowDown') { sel = Math.min(list.length - 1, sel + 1); paint(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(sel); e.preventDefault(); }
    else if (e.key === 'Escape') { inp.value = ''; ui.find = ''; box.hidden = true; drawTopo(); inp.blur(); }
    e.stopPropagation();
  };
  inp.onfocus = () => { if (inp.value) paint(); };
  inp.onblur = () => setTimeout(() => box.hidden = true, 150);
}

/* ---------- device drawing: icon on top, text below ---------- */
const ICON_W = 54, ICON_H = 38, LABEL_Y = 32;
function shade(hex, f) { const n = parseInt((hex || '#5f6f80').slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255; const t = f < 0 ? 0 : 255, p = Math.abs(f); r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b); return `rgb(${r},${g},${b})`; }
/** tile icon in the style of network diagrams: switch = arrows, L3 switch = arrows in four directions, router = round, firewall = bricks */
function tileIcon(kind, color, l3) {
  const W = ICON_W, H = ICON_H;
  const base = kind === 'firewall' ? '#b8475e' : kind === 'router' ? '#7d5cc4' : kind === 'ap' ? '#3c82c9' : '#2f5f8f';   // switches: one colour for every vendor
  const g = `<linearGradient id="tg${kind}${base.replace(/\W/g, '')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(base, 0.28)}"/><stop offset="1" stop-color="${shade(base, -0.22)}"/></linearGradient>`;
  const fill = `url(#tg${kind}${base.replace(/\W/g, '')})`, w = '#ffffff';
  const arrow = (x1, y1, x2, y2) => { const a = Math.atan2(y2 - y1, x2 - x1), h = 5; return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${w}" stroke-width="2.2" stroke-linecap="round"/><path d="M${x2} ${y2}L${x2 - h * Math.cos(a - 0.55)} ${y2 - h * Math.sin(a - 0.55)}L${x2 - h * Math.cos(a + 0.55)} ${y2 - h * Math.sin(a + 0.55)}Z" fill="${w}"/>`; };
  let body, inner;
  if (kind === 'router') { body = `<ellipse cx="${W / 2}" cy="${H / 2}" rx="${H / 2 + 4}" ry="${H / 2 - 1}" fill="${fill}" stroke="${shade(base, -0.4)}"/>`; inner = arrow(W / 2 - 4, H / 2 - 4, W / 2 - 13, H / 2 - 12) + arrow(W / 2 + 4, H / 2 + 4, W / 2 + 13, H / 2 + 12) + arrow(W / 2 + 13, H / 2 - 12, W / 2 + 4, H / 2 - 4) + arrow(W / 2 - 13, H / 2 + 12, W / 2 - 4, H / 2 + 4); }
  else if (kind === 'firewall') { body = `<rect x="2" y="1" width="${W - 4}" height="${H - 2}" rx="4" fill="${fill}" stroke="${shade(base, -0.4)}"/>`; inner = `<path d="M2 ${H / 3}H${W - 2}M2 ${2 * H / 3}H${W - 2}M${W / 3} 1V${H / 3}M${2 * W / 3} 1V${H / 3}M${W / 6} ${H / 3}V${2 * H / 3}M${W / 2} ${H / 3}V${2 * H / 3}M${5 * W / 6} ${H / 3}V${2 * H / 3}M${W / 3} ${2 * H / 3}V${H - 1}M${2 * W / 3} ${2 * H / 3}V${H - 1}" stroke="${w}" stroke-opacity=".75" stroke-width="1.6"/>`; }
  else if (kind === 'ap') { body = `<rect x="6" y="1" width="${W - 12}" height="${H - 2}" rx="${H / 2}" fill="${fill}" stroke="${shade(base, -0.4)}"/>`; inner = `<circle cx="${W / 2}" cy="${H - 11}" r="2.6" fill="${w}"/><path d="M${W / 2 - 6} ${H - 16}a8 8 0 0 1 12 0M${W / 2 - 11} ${H - 21}a15 15 0 0 1 22 0" stroke="${w}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`; }
  else {
    // switch: the classic network-diagram symbol - arrows in both directions (four directions = Layer 3), one colour for every vendor
    body = `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="5" fill="${fill}" stroke="#1c3550"/><path d="M4 4H${W - 4}" stroke="${w}" stroke-opacity=".25" stroke-width="1.5"/>`;
    inner = l3 ? arrow(W / 2 - 3, H / 2 - 3, W / 2 - 14, H / 2 - 12) + arrow(W / 2 + 3, H / 2 + 3, W / 2 + 14, H / 2 + 12) + arrow(W / 2 + 14, H / 2 - 12, W / 2 + 3, H / 2 - 3) + arrow(W / 2 - 14, H / 2 + 12, W / 2 - 3, H / 2 + 3)
      : arrow(11, 13, W - 11, 13) + arrow(W - 11, H - 12, 11, H - 12);
  }
  return { defs: g, svg: body + inner };
}
function nodeBadge(x, y, text, bg, title) { const w = text.length * 6.6 + 12; return `<g transform="translate(${x},${y})"><rect width="${w}" height="17" rx="8.5" fill="${bg}"/><text x="${w / 2}" y="12.5" text-anchor="middle" font-size="10" font-weight="800" fill="#0e1318">${esc(text)}</text>${title ? `<title>${esc(title)}</title>` : ''}</g>`; }
/* which badges are shown – Columns ▾ › Badges */
const BADGES = [['bTags', 'Type tags (STACK, L3, FIREWALL …)'], ['bCustom', 'Your own tags'], ['bRoot', 'ROOT'], ['bTc', 'Topology-change count'], ['bIf', 'Interface warnings ⚠'], ['bClock', 'Clock warning ⏱'], ['bPing', 'Ping dot'], ['bPorts', 'Port numbers on cables'], ['bRoles', 'STP role letters on cables (R, D, A)'], ['bSchemPorts', 'Uplink ports in Schematic (49 → port 10)']];
BADGES.push(['bFhrp', 'VRRP / HSRP partners (dashed line)']);
BADGES.push(['bUnsaved', 'NOT SAVED (running ≠ startup config)']);
const BADGE_OFF = new Set(['bRoles', 'bSchemPorts']);   // hidden until ticked
const badgeOn = k => { const v = setting('badges', {})[k]; return v === undefined ? !BADGE_OFF.has(k) : v !== false; };
const TAG_COLORS = [['#4fb3e8', 'Blue'], ['#3fcf8e', 'Green'], ['#e3a83f', 'Orange'], ['#e5574f', 'Red'], ['#b79cf0', 'Purple'], ['#e5739f', 'Pink'], ['#c9d1da', 'Grey']];
/** badges next to the icon: stack, type, custom tags */
function nodeTags(S) {
  const kind = S.kind || 'switch', st = S.data?.stack, mc = S.data?.mclag, out = [];
  if (badgeOn('bTags')) {
    if (st) out.push([`STACK ×${st.count}`, '#4fb3e8', `${st.tech}: members ${st.members.join(', ')}`]);
    if (mc) out.push([`STACK · ${mc.type === 'Distributed trunking' ? 'DT' : mc.type}`, '#b79cf0', `${mc.type}${mc.role ? ' · ' + mc.role : ''}${mc.peerIp ? ' · keepalive peer ' + mc.peerIp : ''}${mc.isl ? ' · ISL ' + mc.isl : ''}`]);
    if (kind === 'firewall') out.push(['FIREWALL', '#c2566b']); else if (kind === 'router') out.push(['ROUTER', '#a07be0']);
    if (S.data?.l3?.isL3 && kind === 'switch') out.push(['L3', '#4c9be8', 'Layer 3: routes or IP interfaces besides management']);
  }
  if (badgeOn('bCustom')) for (const t of S.tags || []) out.push([t.t, t.c || '#c9d1da', 'Your tag – right-click the device to remove it']);
  return out;
}
const tagW = t => t.length * 6.6 + 12;
function tagsWidth(S) { return nodeTags(S).reduce((a, [t]) => a + tagW(t) + 4, 0); }
/** stack drawn as several 1U switches on top of each other */
function stackIcon(n, color) {
  const W = ICON_W, rows = Math.min(n, 4), h = 10, gap = 2, total = rows * h + (rows - 1) * gap, y0 = (ICON_H - total) / 2 - 2;
  const base = '#2f5f8f'; let o = '';
  for (let i = 0; i < rows; i++) {
    const y = y0 + i * (h + gap);
    o += `<rect x="1" y="${y}" width="${W - 2}" height="${h}" rx="2" fill="${shade(base, 0.12 - i * 0.06)}" stroke="#4fb3e8" stroke-width="1.2"/>`;
    for (let p = 0; p < 8; p++) o += `<rect x="${14 + p * 4.6}" y="${y + 3}" width="3" height="4" rx=".6" fill="#ffffff" opacity=".75"/>`;
    o += `<text x="7" y="${y + 8}" text-anchor="middle" font-size="7.5" font-weight="800" fill="#ffffff">${i + 1}</text>`;
  }
  if (n > 4) o += `<text x="${W - 3}" y="${ICON_H + 1}" text-anchor="end" font-size="8" fill="#4fb3e8">+${n - 4}</text>`;
  return o;
}
/** one device in the drawing (everything except compact access points) */
function nodeSvg(S, o) {
  const { I, isRoot, isSel, fill, stroke, th, accent, shadow } = o;
  const kind = S.kind || 'switch'; const W = nodeW(S), H = nodeH(S);
  const lines = nodeLines(S, I);
  const x = S.x - W / 2, y = S.y - H / 2, ix = (W - ICON_W) / 2;
  const st = S.data?.stack, mc = S.data?.mclag;
  const noIcon = !!fpBox(S)[1], top = boxTop(S), by = top - (noIcon && stackHead(S) ? 14 : 9);   // by: badges on the top edge, higher where a header line is
  const vcol = null;   // no vendor colours on device icons
  const ic = tileIcon(kind, vcol, !!S.data?.l3?.isL3);
  const iconSvg = st && kind === 'switch' ? stackIcon(st.count, vcol) : ic.svg;
  const right = [];
  if (isRoot && badgeOn('bRoot')) right.push(['ROOT', '#e3a83f', 'Root bridge of ' + (o.instId || 'the instance')]);
  if (badgeOn('bUnsaved') && typeof cfgState === 'function' && cfgState(S) === 'diff') right.push(['NOT SAVED', '#e5574f', 'Running-config differs from the startup-config – changes are lost at reboot (write memory)']);
  if (I?.tcCount >= 1000 && badgeOn('bTc')) right.push([fmtK(I.tcCount), I.tcCount >= 10000 ? '#e5574f' : '#c98a2b', `${fmtN(I.tcCount)} topology changes`]);
  let rx = W + 6; const rightSvg = right.map(([t, c, ti]) => { rx -= t.length * 6.6 + 14; return nodeBadge(rx, by, t, c, ti); }).join('');
  const bad = badgeOn('bIf') ? ifBad(S) : [], dr = badgeOn('bClock') ? driftInfo(S) : null;
  // with a front panel there is no icon: the tags sit on the top edge, after the warning count; the header line already says STACK
  let tx = noIcon ? (bad.length ? String(bad.length).length * 7 + 22 : 8) : ix + ICON_W + 5;
  const tagSvg = nodeTags(S).filter(([t]) => !noIcon || !/^STACK/.test(t)).map(([t, c, ti]) => { const s2 = nodeBadge(tx, noIcon ? by : 4, t, c, ti); tx += tagW(t) + 4; return s2; }).join('');
  // stacks and MC-LAG members get a coloured frame and a header line so they stand out
  const frame = st ? '#4fb3e8' : mc ? '#b79cf0' : null;
  const head = st ? `STACK · ${st.count} members (${st.tech})` : mc ? `STACK · ${mc.type}${mc.role ? ' ' + mc.role : ''}` : '';
  const hy = head ? 15 : 0, fh = fpBox(S)[1];   // fh: height of the front panels at the bottom of the box
  return `<g class="nd" data-node="${S.id}" transform="translate(${x},${y})" style="cursor:${ui.linkMode ? 'crosshair' : 'pointer'}" ${findDim(S) ? 'opacity=".18"' : S.stub ? 'opacity=".85"' : ''}>
    <defs>${ic.defs}</defs>
    ${frame ? `<rect x="-4" y="${top - 4}" width="${W + 8}" height="${H - top + 8}" rx="10" fill="none" stroke="${frame}" stroke-width="2" opacity=".85"/>` : ''}
    ${isSel ? `<rect x="-4" y="${top - 4}" width="${W + 8}" height="${H - top + 8}" rx="10" fill="none" stroke="#3fb6a8" stroke-opacity=".3" stroke-width="3"/>` : ''}
    <rect class="box" x="0" y="${top}" width="${W}" height="${H - top}" rx="7" fill="${fill}" stroke="${frame && !isSel ? frame : stroke}" stroke-width="${isSel || isRoot || frame ? 2 : 1.1}" ${S.stub ? 'stroke-dasharray="5 4"' : ''} ${shadow && !S.stub ? 'filter="url(#ndShadow)"' : ''}/>
    ${accent ? `<rect x="3.5" y="${top + 6 + hy}" width="3" height="${Math.max(8, H - top - 12 - hy)}" rx="1.5" fill="${accent}"/>` : ''}
    ${head ? `<path d="M0 ${top + 7}a7 7 0 0 1 7-7H${W - 7}a7 7 0 0 1 7 7V${top + hy}H0Z" fill="${frame}" opacity=".9"/><text x="${W / 2}" y="${top + 11}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#0e1318">${esc(head)}</text>` : ''}
    ${noIcon ? '' : `<g transform="translate(${ix},0)">${iconSvg}</g>`}
    <text x="${W / 2}" y="${top + 18 + hy}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${th.text}">${esc(lines[0])}</text>
    ${lines.slice(1).map((l, i) => `<text x="${W / 2}" y="${top + 33 + hy + i * 14}" text-anchor="middle" font-size="${i ? 10 : 10.5}" fill="${i ? th.sub2 : th.sub}">${esc(l)}</text>`).join('')}
    ${fpNodeSvg(S, W, H - fh, th)}
    ${tagSvg}${rightSvg}
    ${bad.length ? `<g transform="translate(-8,${by})"><rect width="${String(bad.length).length * 7 + 26}" height="17" rx="8.5" fill="${bad.some(q => q.sev === 'crit') ? '#e5574f' : '#c98a2b'}"/><text x="${(String(bad.length).length * 7 + 26) / 2}" y="12.5" text-anchor="middle" font-size="10" font-weight="800" fill="#0e1318">⚠ ${bad.length}</text><title>${bad.length} interface(s) need attention</title></g>` : ''}
    ${badgeOn('bPing') && S.ip && PING[S.ip] ? `<circle cx="${W - 10}" cy="${H - 10 - fh}" r="4.5" fill="${PING[S.ip].ms >= 0 ? '#3fcf8e' : '#e5574f'}" stroke="${th.canvas}" stroke-width="1.5"><title>${PING[S.ip].ms >= 0 ? 'Ping ' + PING[S.ip].ms + ' ms' : 'No ping reply'} (${new Date(PING[S.ip].t).toLocaleTimeString()})</title></circle>` : ''}
    ${dr?.bad ? `<g transform="translate(-8,${H - 9 - fh - (fh ? 9 : 0)})"><rect width="58" height="17" rx="8.5" fill="#e5574f"/><text x="29" y="12.5" text-anchor="middle" font-size="10" font-weight="800" fill="#0e1318">⏱ CLOCK</text><title>Clock is ${fmtSec(dr.sec).trim()} off</title></g>` : ''}
    <title>${esc(S.hostname)}${S.ip ? '\n' + esc(S.ip) : ''}${st ? `\nStack (${st.tech}): ${st.count} members` : ''}${mc ? `\nStack (${mc.type}${mc.role ? ' ' + mc.role : ''})${mcPeer(S) ? ' with ' + mcPeer(S).hostname : ''}` : ''}${I ? `\nRoot port: ${I.rootPort || (isRoot ? '(root)' : '–')}\nTC: ${fmtN(I.tcCount)}` : ''}</title>
  </g>`;
}
/** top edge of the box inside a device: below the icon, or just below the badges when the front panel replaces the icon */
const boxTop = S => !fpBox(S)[1] ? LABEL_Y : stackHead(S) ? 14 : 9;
const stackHead = S => S.data?.stack || S.data?.mclag ? 15 : 0;
/** MC-LAG / VSX peer of a device in the same site (keepalive IP, management IP or LLDP on the ISL) */
function mcPeer(S) {
  const mc = S.data?.mclag; if (!mc) return null;
  const list = siteSw(S.siteId).filter(x => x !== S);
  if (mc.peerIp) { const p = list.find(x => x.ip === mc.peerIp || x.data?.l3?.ifs?.some(i => i.ip === mc.peerIp) || x.data?.mclag?.peerIp && (x.data.l3?.ifs?.some(i => i.ip === mc.peerIp))); if (p) return p; }
  const cand = list.filter(x => x.data?.mclag && x.data.mclag.type === mc.type);
  const linked = cand.filter(x => neighborsOf(S.id, S.siteId).some(n => n.other.sw === x.id));
  return linked.length === 1 ? linked[0] : cand.length === 1 ? cand[0] : null;
}
/** dashed outline around MC-LAG / VSX pairs */
function pairOutlines(sws) {
  const done = new Set(); let out = '';
  for (const S of sws) {
    if (done.has(S.id) || !S.data?.mclag) continue;
    const P2 = mcPeer(S); if (!P2 || !sws.includes(P2)) continue;
    done.add(S.id); done.add(P2.id);
    const b = [S, P2].map(d => [d.x - nodeW(d) / 2, d.y - nodeH(d) / 2, d.x + nodeW(d) / 2, d.y + nodeH(d) / 2]);
    const x0 = Math.min(b[0][0], b[1][0]) - 16, y0 = Math.min(b[0][1], b[1][1]) - 26, x1 = Math.max(b[0][2], b[1][2]) + 16, y1 = Math.max(b[0][3], b[1][3]) + 14;
    const t = S.data.mclag.type;
    const label = `STACK · ${t === 'Distributed trunking' ? 'distributed trunking' : t}${t === 'vPC' && S.data.mclag.domain ? ' domain ' + S.data.mclag.domain : ''} pair`;
    out += `<g class="pairbox" pointer-events="none"><rect x="${x0}" y="${y0 - 8}" width="${x1 - x0}" height="${y1 - y0 + 8}" rx="14" fill="#b79cf0" fill-opacity=".10" stroke="#b79cf0" stroke-width="2.4"/>
      <rect x="${x0 + 12}" y="${y0 - 18}" width="${label.length * 6.8 + 16}" height="20" rx="10" fill="#b79cf0"/>
      <text x="${x0 + 20}" y="${y0 - 4}" font-size="11" font-weight="800" fill="#0e1318">${esc(label)}</text></g>`;
  }
  return out;
}

/* ---------- interface findings as a readable table ---------- */
function ifFindingTable(rows, max = 50) {
  const one = f => { const [what, ...how] = f.t.split(' – '); return `<div class="fprob ${f.sev}"><span class="fdot"></span><b>${esc(what)}</b>${how.length ? `<span class="muted"> – ${esc(how.join(' – '))}</span>` : ''}</div>`; };
  return `<table class="ftab"><thead><tr><th>Port</th><th>Description</th><th>Problem</th></tr></thead><tbody>${rows.slice(0, max).map(r => `<tr class="${r.sev}"><td class="mono">${esc(r.port)}</td><td>${esc(r.desc || '')}</td><td>${r.flags.map(one).join('')}</td></tr>`).join('')}</tbody></table>${rows.length > max ? `<div class="muted" style="font-size:12px;margin-top:4px">… and ${rows.length - max} more – see the Interfaces tab</div>` : ''}`;
}
/** body of a finding: a table for interface problems, otherwise the preformatted list */
function insBody(x, clipLines) {
  if (x.ifRows?.length) return `<div style="margin-top:6px">${ifFindingTable(x.ifRows, clipLines ? 8 : 50)}</div>`;
  if (!x.list) return '';
  return clipLines ? clip(`<pre style="margin:6px 0 0">${esc(x.list)}</pre>`, clipLines) : `<pre>${esc(x.list)}</pre>`;
}

/* ---------- layout changes are saved by hand ----------
   Moving devices or cable bends, switching layout, re-arranging and map (background) changes stay on screen
   but are only written to the project when you press "Save layout". Everything else saves automatically. */
const LAYOUT_SNAP = {};
function snapLayout(s) {
  LAYOUT_SNAP[s.id] = { mode: s.layoutMode || 'free', layouts: JSON.stringify(s.layouts || {}),
    pos: Object.fromEntries(siteSw(s.id).map(d => [d.id, [d.x, d.y]])),
    bend: Object.fromEntries(P.links.filter(l => l.siteId === s.id).map(l => [l.id, l.bend || null])),
    bg: s.bg ? { ...s.bg } : null };
}
function snapAll() { for (const k of Object.keys(LAYOUT_SNAP)) delete LAYOUT_SNAP[k]; for (const s of P.sites) snapLayout(s); updateLayoutBar(); }
function layoutDirty(s) {
  const sn = LAYOUT_SNAP[s.id]; if (!sn) { snapLayout(s); return false; }
  if ((s.layoutMode || 'free') !== sn.mode) return true;
  for (const d of P.switches) { if (d.siteId !== s.id) continue; const p = sn.pos[d.id]; if (p && (p[0] !== d.x || p[1] !== d.y)) return true; }
  for (const l of P.links) if (l.siteId === s.id && l.id in sn.bend && JSON.stringify(sn.bend[l.id]) !== JSON.stringify(l.bend || null)) return true;
  const a = sn.bg, b = s.bg; if (!!a !== !!b) return true;
  if (a && b && (a.img !== b.img || a.x !== b.x || a.y !== b.y || (a.scale || 1) !== (b.scale || 1) || a.opacity !== b.opacity)) return true;
  return false;
}
/** the project as it is written to disk: unsaved layout changes are replaced by the last saved layout */
function projectForSave() {
  const dirty = new Set(P.sites.filter(layoutDirty).map(s => s.id));
  updateLayoutBar(dirty);
  if (!dirty.size) return P;
  return { ...P,
    sites: P.sites.map(s => { if (!dirty.has(s.id)) return s; const sn = LAYOUT_SNAP[s.id]; return { ...s, layoutMode: sn.mode, layouts: JSON.parse(sn.layouts), bg: sn.bg }; }),
    switches: P.switches.map(d => { if (!dirty.has(d.siteId)) return d; const p = LAYOUT_SNAP[d.siteId].pos[d.id]; return p ? { ...d, x: p[0], y: p[1] } : d; }),
    links: P.links.map(l => { if (!dirty.has(l.siteId)) return l; const sn = LAYOUT_SNAP[l.siteId]; return l.id in sn.bend ? { ...l, bend: sn.bend[l.id] } : l; }) };
}
function updateLayoutBar(dirty) {
  const ss = $('#saveState'); if (ss && ss.style.color !== 'var(--red)') setSaveState('Saved to data folder');
  const el = $('#layoutBar'); if (!el) return;
  dirty ||= new Set(P.sites.filter(layoutDirty).map(s => s.id));
  const here = dirty.has(site().id), others = [...dirty].filter(i => i !== site().id).length;
  el.innerHTML = here ? `<button class="btn sm primary pulse" id="tbSaveLayout" title="Write the positions, layout and map of this site to the project${others ? ` (${others} other site(s) have unsaved layout changes too)` : ''}">Save layout</button><button class="btn sm" id="tbDiscard" title="Go back to the last saved layout">${icon('undo')}<span>Discard</span></button>`
    : others ? `<span class="muted" style="font-size:11.5px">${others} other site(s) have unsaved layout changes</span>` : '';
  if ($('#tbSaveLayout')) $('#tbSaveLayout').onclick = saveLayout;
  if ($('#tbDiscard')) $('#tbDiscard').onclick = discardLayout;
}
function saveLayout() { snapLayout(site()); save(true); updateLayoutBar(); toast('Layout saved.'); }
async function discardLayout() {
  const s = site(), sn = LAYOUT_SNAP[s.id]; if (!sn) return;
  if (!await confirmBox('Discard layout changes', 'Go back to the last saved positions, layout and map of this site?', 'Discard', true)) return;
  s.layoutMode = sn.mode; s.layouts = JSON.parse(sn.layouts); s.bg = sn.bg ? { ...sn.bg } : null;
  for (const d of siteSw(s.id)) { const p = sn.pos[d.id]; if (p) { d.x = p[0]; d.y = p[1]; } }
  for (const l of P.links) if (l.siteId === s.id && l.id in sn.bend) l.bend = sn.bend[l.id];
  ui.bgEdit = false; save(); renderTopology($('#main')); toast('Layout changes discarded.');
}
window.addEventListener('beforeunload', e => { if (P.sites.some(layoutDirty)) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- site tab: right-click menu ---------- */
function cloneSite(s) {
  const ns = JSON.parse(JSON.stringify({ ...s, bg: null })); ns.bg = s.bg ? { ...s.bg } : null;
  ns.id = uid(); ns.name = s.name + ' (copy)'; delete ns.removed; ns.loginKey = 'site-' + ns.id;   // a copy starts without a login
  const map = {};
  for (const d of siteSw(s.id)) { const c = JSON.parse(JSON.stringify(d)); if (c.data) Parser.linkStp(c.data); c.id = newUuid(); c.uuid = c.id; c.siteId = ns.id; map[d.id] = c.id; P.switches.push(c); }
  const lmap = {};
  for (const l of P.links.filter(l => l.siteId === s.id)) { const c = JSON.parse(JSON.stringify(l)); c.id = uid(); lmap[l.id] = c.id; c.siteId = ns.id; c.a.sw = map[c.a.sw]; c.b.sw = map[c.b.sw]; P.links.push(c); }
  for (const L of Object.values(ns.layouts || {})) {
    if (L.pos) L.pos = Object.fromEntries(Object.entries(L.pos).filter(([k]) => map[k]).map(([k, v]) => [map[k], v]));
    if (L.bend) L.bend = Object.fromEntries(Object.entries(L.bend).filter(([k]) => lmap[k]).map(([k, v]) => [lmap[k], v]));
  }
  P.sites.splice(P.sites.indexOf(s) + 1, 0, ns); P.activeSiteId = ns.id; ui.sel = null; ui.multi.clear();
  snapLayout(ns); save(); render(); toast(`Cloned to “${esc(ns.name)}” – ${Object.keys(map).length} device(s). Rename it in Site settings.`);
}
document.addEventListener('contextmenu', e => {
  const t = e.target.closest('[data-site]'); if (!t) return;
  e.preventDefault();
  const s = P.sites.find(x => x.id === t.dataset.site); if (!s) return;
  const open = () => { if (P.activeSiteId !== s.id) { P.activeSiteId = s.id; ui.sel = null; ui.multi.clear(); save(); render(); } };
  showCtx(e.clientX, e.clientY, [
    { key: 'open', label: 'Open', fn: open },
    { key: 'set', label: 'Rename / site settings…', fn: () => { open(); siteSettings(); } },
    { key: 'clone', label: 'Clone site', fn: () => cloneSite(s) },
    { key: 'del', label: 'Delete site…', cls: 'danger', fn: () => { open(); deleteSite(); } },
  ], s.name);
});


/* ---------- MC-LAG / VSX pairs stay side by side ---------- */
function keepPairsTogether(list) {
  const done = new Set();
  for (const S of list) {
    if (done.has(S.id) || !S.data?.mclag) continue;
    const Pp = mcPeer(S); if (!Pp || !list.includes(Pp)) continue;
    done.add(S.id); done.add(Pp.id);
    const [a, b] = [S, Pp].sort((x, y) => (x.data.mclag.role === 'primary' ? -1 : y.data.mclag.role === 'primary' ? 1 : x.hostname.localeCompare(y.hostname)));
    if (schemOn()) { b.x = Math.round(a.x - schemW(a) / 2 + schemW(b) / 2); b.y = a.y + SCHEM_H + 14; }
    else { const cx = (a.x + b.x) / 2, cy = Math.min(a.y, b.y), gap = (nodeW(a) + nodeW(b)) / 2 + 50; a.x = Math.round(cx - gap / 2); b.x = Math.round(cx + gap / 2); a.y = b.y = cy; }
  }
}

/* ---------- nothing overlaps after re-arranging ---------- */
function resolveOverlaps(list, pad = schemOn() ? 6 : 26) {
  // stack pairs move as one block so they stay side by side
  const groups = [], used = new Set();
  const host = apHosts(list), sat = {};
  for (const S of list) if (S.kind === 'ap' && host[S.id] && list.includes(host[S.id])) (sat[host[S.id].id] ||= []).push(S);
  for (const S of list) {
    if (used.has(S.id) || (S.kind === 'ap' && host[S.id] && sat[host[S.id].id])) continue; used.add(S.id);
    if (sat[S.id]) {   // a switch with its access points (and its stack peer) is one block
      const pe = S.data?.mclag ? mcPeer(S) : null; const m = [S, ...sat[S.id]];
      if (pe && list.includes(pe) && !used.has(pe.id)) { used.add(pe.id); m.push(pe, ...(sat[pe.id] || [])); }
      m.forEach(x => used.add(x.id)); groups.push(m); continue;
    }
    if (S.group) { const m = list.filter(x => x.group === S.group); m.forEach(x => used.add(x.id)); groups.push(m); continue; }
    const pe = S.data?.mclag ? mcPeer(S) : null;
    if (pe && list.includes(pe) && !used.has(pe.id)) { used.add(pe.id); groups.push([S, pe]); } else groups.push([S]);
  }
  const ext = s => ({ w: nodeW(s) + (apCompact(s) ? 30 : 0), h: nodeH(s) + (apCompact(s) ? apLabelLines(s).length * 13 : 0) });
  const B = groups.map(m => {
    const x0 = Math.min(...m.map(s => s.x - ext(s).w / 2)), x1 = Math.max(...m.map(s => s.x + ext(s).w / 2));
    const y0 = Math.min(...m.map(s => s.y - ext(s).h / 2)), y1 = Math.max(...m.map(s => s.y + ext(s).h / 2));
    return { m, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0 + pad, h: y1 - y0 + pad, dx: 0, dy: 0 };
  });
  for (let it = 0; it < 3000; it++) {
    let moved = false;
    B.sort((a, b) => a.x - b.x);
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
      const a = B[i], b = B[j]; const dx = b.x - a.x, ox = (a.w + b.w) / 2 - Math.abs(dx);
      if (ox <= 0) break;
      const dy = b.y - a.y, oy = (a.h + b.h) / 2 - Math.abs(dy);
      if (oy <= 0) continue;
      if (ox < oy) { const m = ox / 2 + 1, sg = dx >= 0 ? 1 : -1; a.x -= sg * m; b.x += sg * m; a.dx -= sg * m; b.dx += sg * m; }
      else { const m = oy / 2 + 1, sg = dy >= 0 ? 1 : -1; a.y -= sg * m; b.y += sg * m; a.dy -= sg * m; b.dy += sg * m; }
      moved = true;
    }
    if (!moved) break;
  }
  for (const b of B) for (const s of b.m) { s.x = Math.round(s.x + b.dx); s.y = Math.round(s.y + b.dy); }
}

/* ---------- your own tags ---------- */
function tagDialog(S) {
  modal({ title: `Add a tag to ${S.hostname}`, body: `<div class="form"><label>Tag</label><input type="text" id="tgT" maxlength="24" placeholder="e.g. CORE, UPS, Hall 43" autocomplete="off">
    <label>Colour</label><div class="row" style="gap:6px">${TAG_COLORS.map(([c, n], i) => `<label title="${n}" style="display:flex;align-items:center;gap:3px"><input type="radio" name="tgC" value="${c}" ${i === 0 ? 'checked' : ''}><span style="width:16px;height:16px;border-radius:50%;background:${c};display:inline-block"></span></label>`).join('')}</div>
    <label>Apply to</label><select id="tgWho"><option value="one">${esc(S.hostname)}</option>${ui.multi.size > 1 ? `<option value="sel">All ${ui.multi.size} selected devices</option>` : ''}</select></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Add tag', cls: 'primary', onClick: bg => {
      const t = $('#tgT', bg).value.trim().toUpperCase(); if (!t) { toast('Write a tag first.', { err: true }); return false; }
      const c = ($('input[name=tgC]:checked', bg) || {}).value || '#4fb3e8';
      const list = $('#tgWho', bg).value === 'sel' ? multiList() : [S];
      for (const d of list) { d.tags ||= []; if (!d.tags.some(x => x.t === t)) d.tags.push({ t, c }); }
      save(); drawTopo(); renderPanel(); toast(`Tag “${esc(t)}” added to ${list.length} device(s).`);
    } }] });
  setTimeout(() => $('#tgT')?.focus(), 30);
}
function removeTag(S, t) { S.tags = (S.tags || []).filter(x => x.t !== t); save(); drawTopo(); renderPanel(); }

/* ---------- Schematic view: STP tree from the left, region colours, blocked paths ---------- */
const REGION_COLORS = ['#4c9be8', '#e5739f', '#e3a83f', '#3fcf8e', '#b79cf0', '#5fc4d8', '#d98b4a', '#9fb3c8'];
const schemOn = () => layoutMode() === 'schematic';
const schemHidden = S => schemOn() && S.kind === 'ap';
function regionKey(S) {
  const r = S.data?.region; const p = (S.data?.stp?.protocol || S.data?.stpMode || '').toUpperCase();
  if (r?.name) return `${r.name} · rev ${r.revision ?? '?'}`;
  if (!S.data) return 'not collected';
  return p ? (p.includes('MST') ? 'MSTP (no region name)' : p) : 'no STP data';
}
function regionColors() {
  const keys = [...new Set(siteSw().filter(s => !schemHidden(s)).map(regionKey))].sort((a, b) => (a === 'not collected') - (b === 'not collected') || a.localeCompare(b));
  return Object.fromEntries(keys.map((k, i) => [k, k === 'not collected' ? '#5f6f80' : REGION_COLORS[i % REGION_COLORS.length]]));
}
const schemExtra = S => (S.data?.stack ? ` STACK ×${S.data.stack.count}` : S.data?.mclag ? ` STACK · ${S.data.mclag.type}` : '') + (isRootSw(S) ? ' ROOT' : '');
const schemW = S => Math.max(132, Math.round(Math.max(S.hostname.length * 6.9 + schemExtra(S).length * 5.6, schemSub(S).length * 5.4) + 30));
const SCHEM_H = 30;
function schemSub(S) { return S.data?.location || (S.role && S.role !== 'other' ? S.role : '') || S.ip || (S.kind && S.kind !== 'switch' ? S.kind : ''); }
/** parent of every device in the active STP tree: the neighbour on its root port, otherwise the first hop towards the root */
function stpTree(sws) {
  // the tree is built from the main instance (CIST / MST0) so cables to the cores look the same in every instance;
  // the selected instance only decides which ports are shown as blocked
  const all = siteInstances(); const id = all.includes('MST0') ? 'MST0' : all.includes('CST') ? 'CST' : curInst();
  const parent = {}, ports = {};
  const { start } = depthMap(site().id, id);
  for (const S of sws) {
    const I = inst(S, id) || inst(S); const rp = I?.rootPort; if (!rp || !I || isRootSw(S, id)) continue;
    const isRp = p => samePort(p, rp) || (lagOf(S, p) && samePort(lagOf(S, p), rp));   // root port may be a trunk / LAG (Trk10, lag20) of the cabled port
    const l = siteLinks().find(l => (l.a.sw === S.id && isRp(l.a.port)) || (l.b.sw === S.id && isRp(l.b.port)));
    if (!l) continue;
    const me = l.a.sw === S.id ? l.a : l.b, other = l.a.sw === S.id ? l.b : l.a;
    if (sws.some(x => x.id === other.sw)) { parent[S.id] = other.sw; ports[S.id] = { link: l.id, mine: me.port, theirs: other.port }; }
  }
  // devices without STP data: breadth-first from what is already in the tree
  const inTree = new Set([...(start ? [start.id] : []), ...Object.keys(parent), ...Object.values(parent)]);
  const queue = [...inTree];
  while (queue.length) {
    const c = queue.shift();
    for (const n of neighborsOf(c)) {
      const o = n.other.sw; if (inTree.has(o) || !sws.some(x => x.id === o)) continue;
      parent[o] = c; ports[o] = { link: n.l.id, mine: n.other.port, theirs: n.me.port }; inTree.add(o); queue.push(o);
    }
  }
  return { parent, ports, root: start };
}
const isCoreSw = S => S.role === 'core' || /(^|[^a-z])core([^a-z]|$)/i.test(S.hostname || '');
/** the tree the schematic draws: stack peers fold into one level, and core switches are the first column */
function schemTree(sws) {
  const { parent, ports, root } = stpTree(sws);
  for (const x of sws) { const p = parent[x.id]; if (p && mcPeer(x)?.id === p) { if (parent[p]) { parent[x.id] = parent[p]; const l = siteLinks().find(l => (l.a.sw === x.id && l.b.sw === parent[p]) || (l.b.sw === x.id && l.a.sw === parent[p])); ports[x.id] = l ? { link: l.id, mine: l.a.sw === x.id ? l.a.port : l.b.port, theirs: l.a.sw === x.id ? l.b.port : l.a.port } : { link: null }; } else { delete parent[x.id]; delete ports[x.id]; } } }
  const cores = sws.filter(s => s.kind !== 'ap' && isCoreSw(s)).sort((a, b) => (a === root ? -1 : b === root ? 1 : a.hostname.localeCompare(b.hostname)));
  if (!cores.length) return { parent, ports, root, cores };
  // turn the tree around so it grows from the cores
  const adj = {};
  for (const [c, p] of Object.entries(parent)) { const pi = ports[c] || {}; (adj[c] ||= {})[p] = pi; (adj[p] ||= {})[c] = { link: pi.link, mine: pi.theirs, theirs: pi.mine }; }
  const np = {}, nports = {}, seen = new Set(cores.map(c => c.id)), q = cores.map(c => c.id);
  while (q.length) { const c = q.shift(); for (const o of Object.keys(adj[c] || {})) { if (seen.has(o)) continue; seen.add(o); np[o] = c; nports[o] = adj[o][c]; q.push(o); } }
  for (const [c, p] of Object.entries(parent)) if (!seen.has(c)) { np[c] = p; nports[c] = ports[c]; }
  // only cores are in the first column: a switch the tree could not place (e.g. its uplink goes to a core that is not
  // collected) hangs off the core or placed switch it is cabled to - a working cable first, a core first
  const ids = new Set(sws.map(s => s.id)), placed = new Set(cores.map(c => c.id));
  let grow = true; while (grow) { grow = false; for (const c of Object.keys(np)) if (placed.has(np[c]) && !placed.has(c)) { placed.add(c); grow = true; } }
  const blocked = (S, port) => { const p = stpPort(S, port); return p && (['Alternate', 'Backup'].includes(p.role) || p.state === 'Blocking'); };
  const attach = (S, b) => {   // S hangs off b.o.sw; if S was inside an unplaced branch, that branch is turned around to hang off S
    let prev = S.id, cur = np[S.id], curP = nports[S.id];
    np[S.id] = b.o.sw; nports[S.id] = { link: b.l.id, mine: b.me.port, theirs: b.o.port };
    while (cur) { const nx = np[cur], nxP = nports[cur]; np[cur] = prev; nports[cur] = { link: curP?.link, mine: curP?.theirs, theirs: curP?.mine }; prev = cur; cur = nx; curP = nxP; }
  };
  for (let pass = 0; pass < 100; pass++) {
    let added = false;
    for (const rootsOnly of [true, false]) { if (added) break; for (const S of sws) {
      if (placed.has(S.id) || S.kind === 'ap' || (rootsOnly && np[S.id])) continue;
      const cand = siteLinks().filter(l => (l.a.sw === S.id && placed.has(l.b.sw)) || (l.b.sw === S.id && placed.has(l.a.sw))).map(l => {
        const me = l.a.sw === S.id ? l.a : l.b, o = l.a.sw === S.id ? l.b : l.a;
        return { l, me, o, score: (blocked(S, me.port) ? 10 : 0) + (cores.some(c => c.id === o.sw) ? 0 : 1) };
      }).filter(x => ids.has(x.o.sw)).sort((a, b) => a.score - b.score);
      if (!cand.length) continue;
      attach(S, cand[0]); placed.add(S.id); added = true;
      // its own subtree comes along
      let g2 = true; while (g2) { g2 = false; for (const c of Object.keys(np)) if (placed.has(np[c]) && !placed.has(c)) { placed.add(c); g2 = true; } }
      break;
    } }
    if (!added) break;
  }
  return { parent: np, ports: nports, root, cores };
}
function computeSchematic(sws) {
  const vis = sws.filter(s => s.kind !== 'ap');
  const { parent, root: root0, cores } = schemTree(vis);
  const root = cores.length ? cores[0] : root0;
  const kids = {}; for (const [c, p] of Object.entries(parent)) (kids[p] ||= []).push(c);
  const byId = Object.fromEntries(vis.map(s => [s.id, s]));
  let roots = vis.filter(s => !parent[s.id]).sort((a, b) => (a === root ? -1 : b === root ? 1 : (isCoreSw(b) ? 1 : 0) - (isCoreSw(a) ? 1 : 0) || (kids[b.id]?.length || 0) - (kids[a.id]?.length || 0) || a.hostname.localeCompare(b.hostname)));
  // keep MC-LAG pairs together
  const ord = []; for (const r of roots) { if (ord.includes(r)) continue; ord.push(r); const pe = mcPeer(r); if (pe && roots.includes(pe) && !ord.includes(pe)) ord.push(pe); } roots = ord;
  const colW = Math.max(...vis.map(schemW)) + 46, rowH = SCHEM_H + 10;
  const pos = {}; let row = 0;
  const place = (id, depth, seen) => {
    if (seen.has(id)) return; seen.add(id);
    let ch = (kids[id] || []).map(k => byId[k]).filter(Boolean).sort((a, b) => (kids[b.id]?.length ? 1 : 0) - (kids[a.id]?.length ? 1 : 0) || a.hostname.localeCompare(b.hostname));
    { const o = []; for (const c of ch) { if (o.includes(c)) continue; o.push(c); const pe = mcPeer(c); if (pe && ch.includes(pe) && !o.includes(pe)) o.push(pe); } ch = o; }
    pos[id] = { x: depth * colW + schemW(byId[id]) / 2, y: row * rowH };
    if (!ch.length) { row++; return; }
    for (const c of ch) place(c.id, depth + 1, seen);
  };
  const seen = new Set();
  for (const r of roots) { place(r.id, 0, seen); row += 0.6; }
  // access points are hidden in this view: keep them next to their switch
  for (const s of sws) if (s.kind === 'ap') { const n = neighborsOf(s.id)[0]; const p = n && pos[n.other.sw]; pos[s.id] = p ? { x: p.x + 60, y: p.y + 20 } : { x: 0, y: row * rowH }; }
  return pos;
}
/** cable width by speed, thinner than in the free layout because the rows are close */
const schemCableW = id => { const l = P.links.find(x => x.id === id); return l ? +(cableSpeed(l).w * 0.7).toFixed(1) : 1.6; };
function drawSchematic() {
  const s = site(), id = curInst(), sel = ui.sel, th = TH();
  const sws = siteSw().filter(x => !schemHidden(x));
  const RC = regionColors();
  const { parent, ports } = schemTree(sws);
  const treeLinks = new Set(Object.values(ports).map(p => p.link));
  let L = '', E = '', N = '';
  const box = S => ({ l: S.x - schemW(S) / 2, r: S.x + schemW(S) / 2, t: S.y - SCHEM_H / 2, b: S.y + SCHEM_H / 2 });
  // tree: elbow lines from the parent's right side to the child's left side
  const busX = {};   // one vertical line per parent and column: the children's lines join it instead of running side by side
  for (const [c, p] of Object.entries(parent)) { const C = swById(c), Pp = swById(p); if (!C || !Pp) continue; const k = p + '|' + Math.round(C.x / 40); busX[k] = Math.min(busX[k] ?? 1e9, box(C).l - 16); }
  for (const [c, p] of Object.entries(parent)) {
    const C = swById(c), Pp = swById(p); if (!C || !Pp) continue;
    const a = box(Pp), b = box(C);
    const bx0 = busX[p + '|' + Math.round(C.x / 40)];
    const xm = bx0 > a.r + 4 ? bx0 : b.l - 16 > a.r ? b.l - 16 : (a.r + b.l) / 2;
    const col = C.data ? RC[regionKey(C)] : '#6b7785';
    const pi = ports[c] || {}; const isSel = sel?.type === 'link' && sel.id === pi.link;
    const d = b.l > a.r ? `M${a.r} ${Pp.y}H${xm}V${C.y}H${b.l}` : `M${Pp.x} ${a.b}V${(a.b + b.t) / 2}H${C.x}V${b.t}`;
    L += `<g class="lkg ${isSel ? 'sel' : ''}" data-link="${pi.link}"><path d="${d}" stroke="transparent" stroke-width="10" fill="none"/><path d="${d}" stroke="${isSel ? '#ffffff' : col}" stroke-opacity="${isSel ? 1 : .8}" stroke-width="${Math.max(isSel ? 2.4 : 0, pi.link ? schemCableW(pi.link) : 1.6)}" fill="none"/></g>`;
    if (badgeOn('bSchemPorts') && (pi.mine || pi.theirs) && b.l > a.r) E += `<text x="${b.l - 20}" y="${C.y - 4}" text-anchor="end" font-size="9" fill="${th.sub}" style="paint-order:stroke;stroke:${th.canvas};stroke-width:3px">${esc([pi.mine, pi.theirs].filter(Boolean).join(' → port '))}</text>`;
  }
  // other cables: blocked = red dashed with ✕, others = thin grey dashed
  for (const l of siteLinks()) {
    if (treeLinks.has(l.id)) continue;
    const A = swById(l.a.sw), B = swById(l.b.sw); if (!A || !B || schemHidden(A) || schemHidden(B)) continue;
    const pa = stpPort(A, l.a.port, id), pb = stpPort(B, l.b.port, id);
    const blk = [[A, pa, l.a.port], [B, pb, l.b.port]].find(([, p]) => p && (['Alternate', 'Backup'].includes(p.role) || ['Blocking', 'Broken'].includes(p.state)));
    if (!blk && setting('hideBlocked', false)) continue;
    const a = box(A), b = box(B);
    const ax = A.x <= B.x ? a.r : a.l, bx = A.x <= B.x ? b.l : b.r;
    const cx1 = ax + (A.x <= B.x ? 60 : -60), cx2 = bx + (A.x <= B.x ? -60 : 60);
    const d = `M${ax} ${A.y}C${cx1} ${A.y} ${cx2} ${B.y} ${bx} ${B.y}`;
    const isSel = sel?.type === 'link' && sel.id === l.id;
    if (mcPeer(A)?.id === B.id) continue;   // the inter-switch link of a stack pair is not drawn - the pair frame shows it
    // second uplink into an MC-LAG pair (one LAG to both members): draw it like the first one
    const pairUp = !blk && ((parent[A.id] && mcPeer(swById(parent[A.id]))?.id === B.id) || (parent[B.id] && mcPeer(swById(parent[B.id]))?.id === A.id));
    // any other working cable between a switch and one further right (e.g. the uplink to the second core) is drawn like the tree lines
    const ltr = !blk && !pairUp && (box(A).r < box(B).l || box(B).r < box(A).l);
    if (ltr) {
      const Lf = box(A).r < box(B).l ? A : B, Rt = Lf === A ? B : A, a2 = box(Lf), b2 = box(Rt);
      const xm = b2.l - 26 > a2.r + 6 ? b2.l - 26 : (a2.r + b2.l) / 2; const d2 = `M${a2.r} ${Lf.y + 7}H${xm}V${Rt.y + 7}H${b2.l}`;
      const col2 = Rt.data ? RC[regionKey(Rt)] : '#6b7785';
      L += `<g class="lkg ${isSel ? 'sel' : ''}" data-link="${l.id}"><path d="${d2}" stroke="transparent" stroke-width="10" fill="none"/><path d="${d2}" stroke="${isSel ? '#ffffff' : col2}" stroke-opacity=".8" stroke-width="${schemCableW(l.id)}" fill="none"/><title>${esc(A.hostname)} ${esc(l.a.port || '')} ↔ ${esc(B.hostname)} ${esc(l.b.port || '')}</title></g>`;
      continue;
    }
    if (pairUp) {
      const C = parent[A.id] && mcPeer(swById(parent[A.id]))?.id === B.id ? A : B, Pp = C === A ? B : A;
      const a2 = box(Pp), b2 = box(C); if (b2.l > a2.r) {
        const xm = b2.l - 16; const d2 = `M${a2.r} ${Pp.y}H${xm}V${C.y}H${b2.l}`;
        const col2 = C.data ? RC[regionKey(C)] : '#6b7785';
        L += `<g class="lkg ${isSel ? 'sel' : ''}" data-link="${l.id}"><path d="${d2}" stroke="transparent" stroke-width="10" fill="none"/><path d="${d2}" stroke="${isSel ? '#ffffff' : col2}" stroke-opacity=".8" stroke-width="${schemCableW(l.id)}" fill="none"/><title>MC-LAG uplink ${esc(C.hostname)} → ${esc(Pp.hostname)}</title></g>`;
        continue;
      }
    }
    const col = blk ? '#e5574f' : '#7d8a98';
    L += `<g class="lkg ${isSel ? 'sel' : ''}" data-link="${l.id}"><path d="${d}" stroke="transparent" stroke-width="10" fill="none"/><path d="${d}" stroke="${isSel ? '#ffffff' : col}" stroke-width="${blk ? schemCableW(l.id) : 1.1}" stroke-dasharray="${blk ? `${(4.4 + schemCableW(l.id)).toFixed(1)} 5` : '3 4'}" fill="none" opacity="${blk ? .95 : .6}"/>
      <title>${esc(A.hostname)} ${esc(l.a.port || '')} ↔ ${esc(B.hostname)} ${esc(l.b.port || '')}${blk ? `\nBlocked on ${blk[0].hostname} port ${blk[2]} (${blk[1].role}/${blk[1].state}) – alternate path` : '\nNot part of the active tree for ' + id}</title></g>`;
    if (blk) {
      const [S2, , port] = blk; const bb = box(S2); const ex = S2 === A ? ax : bx, ey = S2.y, dir = (S2 === A ? cx1 : cx2) > ex ? 1 : -1;
      const mx = ex + dir * 16;
      E += `<g><text x="${mx}" y="${ey + 4}" text-anchor="middle" font-size="13" font-weight="900" fill="#e5574f">✕</text><text x="${mx + dir * 10}" y="${ey - 7}" text-anchor="${dir > 0 ? 'start' : 'end'}" font-size="9" font-weight="700" fill="#e5574f" style="paint-order:stroke;stroke:${th.canvas};stroke-width:3px">blocked · ${esc(port)}</text></g>`;
    }
  }
  // cards
  for (const S of sws) {
    const W = schemW(S), x = S.x - W / 2, y = S.y - SCHEM_H / 2;
    const col = S.data ? RC[regionKey(S)] : '#5f6f80';
    const isSel = (sel?.type === 'sw' && sel.id === S.id) || ui.multi.has(S.id) || ui.linkFrom === S.id;
    const isRoot = isRootSw(S, id);
    const bad = ifBad(S), crit = bad.some(q => q.sev === 'crit') || driftInfo(S)?.bad;
    const st = S.data?.stack, mc = S.data?.mclag;
    const name = S.hostname, sub = schemSub(S);
    const tags = nodeTags(S).filter(([t]) => !/^STACK/.test(t));
    N += `<g class="nd" data-node="${S.id}" transform="translate(${x},${y})" style="cursor:pointer" ${findDim(S) ? 'opacity=".18"' : ''}>
      ${st || mc ? `<rect x="3" y="-3" width="${W}" height="${SCHEM_H}" rx="4" fill="${th.node}" stroke="${st ? '#4fb3e8' : '#b79cf0'}" stroke-width="1.2"/>` : ''}
      <rect class="box" width="${W}" height="${SCHEM_H}" rx="4" fill="${isRoot ? th.root : th.node}" stroke="${isSel ? '#ffffff' : col}" stroke-width="${isSel ? 2.4 : isRoot ? 2 : 1.4}" ${S.stub ? 'stroke-dasharray="4 3"' : ''}/>
      <rect width="4" height="${SCHEM_H}" rx="2" fill="${col}"/>
      <text x="10" y="12.5" font-size="10.5" font-weight="700" fill="${th.text}">${esc(name)}${st ? ` <tspan fill="#4fb3e8" font-size="9">STACK ×${st.count}</tspan>` : mc ? ` <tspan fill="#b79cf0" font-size="9">STACK · ${esc(mc.type)}</tspan>` : ''}${isRoot ? ' <tspan fill="#e3a83f" font-size="9">ROOT</tspan>' : ''}</text>
      <text x="10" y="24" font-size="8.8" fill="${th.sub}">${esc(sub)}${tags.length ? '  ' + tags.map(([t]) => '#' + t).join(' ') : ''}</text>
      ${bad.length || crit ? `<circle cx="${W - 6}" cy="6" r="3.6" fill="${crit ? '#e5574f' : '#e3a83f'}"><title>${bad.length} interface(s) need attention</title></circle>` : ''}
      <title>${esc(name)}${S.ip ? '\n' + esc(S.ip) : ''}\nRegion: ${esc(regionKey(S))}${I_txt(S, id)}</title></g>`;
  }
  $('#glinks').innerHTML = L; $('#gend').innerHTML = E; $('#gnodes').innerHTML = N;
  drawMinimap();
  const lg = $('#legend');
  if (lg) lg.innerHTML = `<b style="margin-right:6px">Regions</b>${Object.entries(RC).map(([k, c]) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px"><span style="width:10px;height:10px;border-radius:2px;background:${c}"></span>${esc(k)}</span>`).join('')}
    <span style="margin-left:6px"><span style="color:#e5574f;font-weight:800">✕ - - -</span> blocked / alternate path</span><span style="margin-left:10px;color:#7d8a98">· · · other cable</span>${cableSpeedLegend(siteLinks(), 0.7, '#7d8a98')}<span class="muted" style="margin-left:10px">Instance ${esc(id)}</span>`;
}
function isRootSw(S, id = curInst()) { return rootInfo(S.siteId, id).sw?.id === S.id; }
const samePort = (a, b) => normPort(a) === normPort(b);
function I_txt(S, id) { const I = inst(S, id); return I ? `\nRoot port: ${I.rootPort || '(root)'} · TC ${fmtN(I.tcCount)}` : ''; }


let ALL_INS = [];
document.addEventListener('click', e => { const b = e.target.closest('[data-fix]'); if (b) { e.preventDefault(); e.stopPropagation(); fixDialog(ALL_INS[+b.dataset.fix]); } });
/* ---------- Suggested fix: CLI the engineer can run by hand ----------
   NETCOLLECT never changes a switch - these commands are only shown and copied. */
const VNAME = { cisco: 'Cisco IOS / IOS-XE', aruba: 'Aruba ProVision', arubacx: 'Aruba AOS-CX', fortinet: 'FortiSwitch', comware: 'H3C / HPE Comware', ciscosb: 'Cisco Small Business', juniper: 'Juniper Junos', extreme: 'Extreme EXOS / Switch Engine', voss: 'Extreme Fabric Engine / VOSS' };
function ntpCli(v, ip = '<ntp-server-ip>') {
  return {
    cisco: `configure terminal\n ntp server ${ip}\n clock timezone CET 1 0\n clock summer-time CEST recurring last Sun Mar 2:00 last Sun Oct 3:00\nend\nshow ntp status\nshow clock`,
    aruba: `configure\n timesync ntp\n ntp unicast\n ntp server ${ip} iburst\n ntp enable\n time timezone 60\n time daylight-time-rule western-europe\nexit\nshow ntp status\nshow time`,
    arubacx: `configure terminal\n ntp server ${ip} iburst\n ntp enable\n clock timezone europe/copenhagen\nexit\nshow ntp status\nshow clock`,
    comware: `system-view\n ntp-service enable   ! Comware 5: not needed\n ntp-service unicast-server ${ip}\n clock timezone CET add 01:00:00\n clock summer-time CEST 02:00:00 March last Sunday 03:00:00 October last Sunday 01:00:00\nreturn\ndisplay ntp-service status\ndisplay clock`,
    fortinet: `config system ntp\n    set ntpsync enable\n    set type custom\n    config ntpserver\n        edit 1\n            set server "${ip}"\n        next\n    end\nend`,
  }[v] || xcli(v, 'ntp', [ip]);
}
function portsList(v, ports) { return ports.join(v === 'aruba' ? ',' : ' '); }
function suggestedFix(x) {
  const sw = x.who?.length === 1 ? swById(x.who[0]) : null; const v = sw?.vendor || 'arubacx';
  const t = x.title; const out = []; let m;
  const add = (vendor, txt, note) => { if (txt) out.push({ vendor, txt, note }); };
  if (x.fix) add(sw ? v : 'arubacx', x.fix);
  else if (/no NTP server configured|NTP is not synchronised|clock is .* (ahead|behind)/i.test(t)) {
    const servers = sw?.data?.time?.ntp?.servers || [];
    add(v, ntpCli(v, servers[0] || '<ntp-server-ip>'), servers.length ? 'NTP servers are configured – check that they are reachable from the switch (VRF / management interface / ACL).' : 'Use the NTP server of your network.');
  } else if ((m = t.match(/(\d+) port\(s\) with BPDU filter/)) && sw) {
    const ps = Object.values(sw.data?.ports || {}).filter(p => p.bpduFilter).map(p => p.name || p.port);
    add(v, { cisco: ps.map(p => `interface ${p}\n no spanning-tree bpdufilter enable\n spanning-tree bpduguard enable`).join('\n') + '\nend',
      aruba: `configure\n no spanning-tree ${portsList('aruba', ps)} bpdu-filter\n spanning-tree ${portsList('aruba', ps)} bpdu-protection\nexit`,
      arubacx: `configure terminal\n${ps.map(p => `interface ${p}\n no spanning-tree bpdu-filter\n spanning-tree bpdu-guard\n exit`).join('\n')}\nend`,
      fortinet: ps.map(p => `config switch interface\n    edit "${p}"\n        set stp-bpdu-guard enabled\n    next\nend`).join('\n'),
      comware: `system-view\n${ps.map(p => `interface ${p}\n undo stp port bpdu-filter\n stp port bpdu-protection enable\n quit`).join('\n')}\nreturn` }[v]);
  } else if (/interface\(s\) need attention/.test(t) && sw) {
    const rows = x.ifRows || [];
    const look = rows.map(r => ({ cisco: `show interfaces ${r.port}\nshow interfaces ${r.port} transceiver detail`, aruba: `show interfaces ${r.port}\nshow interfaces transceivers ${r.port} detail`, arubacx: `show interface ${r.port}\nshow interface ${r.port} transceiver detail`, comware: `display interface ${r.port}\ndisplay transceiver diagnosis interface ${r.port}`, fortinet: `diagnose switch physical-ports summary ${r.port}` }[v] || (XCLI[v]?.look(r.port) || []).join('\n'))).join('\n');
    const dup = rows.filter(r => r.flags.some(f => /duplex|late collision/i.test(f.t)));
    let fix = '! 1. Look at the counters again - are they still increasing?\n' + look;
    fix += `\n\n! 2. Reset the counters, wait a day, and check again (optional)\n${{ cisco: rows.map(r => `clear counters ${r.port}`).join('\n'), aruba: 'clear statistics ' + portsList('aruba', rows.map(r => r.port)), arubacx: rows.map(r => `clear interface ${r.port} statistics`).join('\n'), comware: rows.map(r => `reset counters interface ${r.port}`).join('\n'), fortinet: '! FortiSwitch: counters reset on reboot' }[v] || (XCLI[v]?.clear ? [...new Set(rows.map(r => XCLI[v].clear(r.port)))].join('\n') : '! no command known for this vendor')}`;
    if (dup.length && !XCLI[v]) fix += `\n\n! 3. Duplex problems: set both ends to auto (or the same fixed speed/duplex)\n${{ cisco: dup.map(r => `interface ${r.port}\n speed auto\n duplex auto`).join('\n'), aruba: `configure\n${dup.map(r => ` interface ${r.port} speed-duplex auto`).join('\n')}`, arubacx: dup.map(r => `interface ${r.port}\n no speed`).join('\n'), comware: `system-view\n${dup.map(r => `interface ${r.port}\n speed auto\n duplex auto\n quit`).join('\n')}\nreturn`, fortinet: dup.map(r => `config switch physical-port\n    edit "${r.port}"\n        set speed auto\n    next\nend`).join('\n') }[v]}`;
    add(v, fix, 'CRC/input errors are usually physical: patch cable, wall outlet, SFP or fibre cleanliness. Replace the cable first.');
  } else if (/High topology-change count|Recent topology change|Topology-change trail/i.test(t)) {
    const r = sw || rootInfo().sw;
    add(r?.vendor || v, { cisco: 'show spanning-tree detail | include ieee|occurr|from|is exec\nshow spanning-tree mst detail', aruba: 'show spanning-tree detail\nshow spanning-tree topo-change-history', arubacx: 'show spanning-tree mst detail\nshow spanning-tree summary port', comware: 'display stp tc\ndisplay stp history', fortinet: 'diagnose stp instance list' }[r?.vendor || v] || XCLI[r?.vendor || v]?.tc,
      'Follow the port where the last change came from to the switch behind it. Host and AP ports should be edge ports (admin-edge-port / portfast) with BPDU guard.');
  } else if (/MST region mismatch/i.test(t)) {
    const R = rootInfo().sw, reg = R?.data?.region || {};
    const name = reg.name || '<region-name>', rev = reg.revision ?? '<revision>';
    add('cisco', `spanning-tree mst configuration\n name ${name}\n revision ${rev}\n instance 1 vlan <vlans>\nexit`, 'Use the same name, revision and VLAN-to-instance mapping on every switch in the region (taken from the root bridge).');
    add('aruba', `configure\n spanning-tree config-name "${name}"\n spanning-tree config-revision ${rev}\n spanning-tree instance 1 vlan <vlans>\nexit`);
    add('arubacx', `configure terminal\n spanning-tree config-name ${name}\n spanning-tree config-revision ${rev}\n spanning-tree instance 1 vlan <vlans>\nexit`);
    add('comware', `system-view\nstp region-configuration\n region-name ${name}\n revision-level ${rev}\n instance 1 vlan <vlans>\n active region-configuration\n quit\nreturn`);
  } else if (/Mixed spanning-tree protocols/i.test(t)) {
    add('cisco', 'spanning-tree mode mst'); add('aruba', 'configure\n spanning-tree\n spanning-tree protocol-version mstp'); add('arubacx', 'configure terminal\n spanning-tree mode mstp\n spanning-tree'); add('comware', 'system-view\n stp mode mstp\nreturn');
  } else if (/no ping reply/i.test(t)) {
    // no suggested fix: the device did not answer ping - nothing to change on a switch
  } else if (/blocking port\(s\)/i.test(t) && sw) {
    add(v, { cisco: 'show spanning-tree blockedports\nshow spanning-tree mst detail', aruba: 'show spanning-tree detail', arubacx: 'show spanning-tree mst detail', comware: 'display stp brief\ndisplay stp', fortinet: 'diagnose stp instance list' }[v] || XCLI[v]?.tc, 'Blocking ports are normal on redundant links. Check that the blocked port is the one you expect (backup uplink).');
  }
  return out;
}
function fixDialog(x) {
  const list = suggestedFix(x); if (!list.length) return;
  const sw = x.who?.length === 1 ? swById(x.who[0]) : null;
  modal({ title: 'Suggested fix', width: 760, body: `<div class="ins ${x.sev}" style="margin-top:0"><div class="tt">${esc(sw ? insTitle(x, sw) : x.title)}</div>${sw ? `<div class="muted" style="font-size:12px">${esc(sw.hostname)} · ${esc(sw.ip || '')} · ${esc(VNAME[sw.vendor] || sw.vendor || '')}</div>` : ''}</div>
    <p class="muted" style="font-size:12.5px">⚠ NETCOLLECT never changes your switches – it only collects and pings. Review these commands, adjust the placeholders in &lt;…&gt; and run them yourself, preferably in a maintenance window.</p>
    ${list.map((f, i) => `<div style="margin-top:10px"><div class="row" style="gap:8px;align-items:center"><b>${esc(VNAME[f.vendor] || (f.vendor ? f.vendor : 'Commands'))}</b><button class="btn sm" data-copy="${i}" style="margin-left:auto">⧉ Copy</button></div>
      ${f.note ? `<div class="muted" style="font-size:12px;margin:4px 0">${esc(f.note)}</div>` : ''}<pre class="cli" id="fx${i}">${esc(f.txt)}</pre></div>`).join('')}`,
    buttons: [{ label: 'Close', cls: 'primary' }] });
  setTimeout(() => $$('[data-copy]').forEach(b => b.onclick = async () => {
    const txt = list[+b.dataset.copy].txt;
    try { await navigator.clipboard.writeText(txt); } catch (e) { const r = document.createRange(); r.selectNodeContents($('#fx' + b.dataset.copy)); const s2 = getSelection(); s2.removeAllRanges(); s2.addRange(r); document.execCommand('copy'); }
    b.textContent = '✓ Copied'; setTimeout(() => b.textContent = '⧉ Copy', 1500);
  }), 30);
}
const fixBtn = (x, i) => suggestedFix(x).length ? `<button class="btn sm fixbtn" data-fix="${i}">🛠 Suggested fix</button>` : '';


/* ---------- manual groups: devices that move together ---------- */
const groupMembers = S => S.group ? siteSw(S.siteId).filter(x => x.group === S.group) : [S];
const groupName = S => (site().groups || {})[S.group]?.name || 'group';
function groupDialog(list) {
  const st = site(); st.groups ||= {};
  modal({ title: `Group ${list.length} devices`, body: `<p class="muted" style="margin-top:0">Grouped devices move together when you drag one of them, and stay together when you re-arrange. Right-click a device to ungroup.</p>
    <div class="form"><label>Name</label><input type="text" id="grpN" value="Group ${Object.keys(st.groups).length + 1}" maxlength="40"></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Group', cls: 'primary', onClick: bg => {
      const id = uid(); st.groups[id] = { name: $('#grpN', bg).value.trim() || 'Group' };
      for (const d of list) d.group = id;
      save(); drawTopo(); toast(`${list.length} devices grouped.`);
    } }] });
}
function ungroup(S) { const g = S.group; for (const d of siteSw(S.siteId)) if (d.group === g) delete d.group; delete (site().groups || {})[g]; save(); drawTopo(); toast('Group removed.'); }
function groupOutlines(sws) {
  const gs = {}; for (const S of sws) if (S.group) (gs[S.group] ||= []).push(S);
  let out = '';
  for (const [g, m] of Object.entries(gs)) {
    if (m.length < 2) continue;
    const x0 = Math.min(...m.map(s => s.x - nodeW(s) / 2)) - 14, x1 = Math.max(...m.map(s => s.x + nodeW(s) / 2)) + 14;
    const y0 = Math.min(...m.map(s => s.y - nodeH(s) / 2)) - 22, y1 = Math.max(...m.map(s => s.y + nodeH(s) / 2)) + 12;
    const nm = (site().groups || {})[g]?.name || 'Group';
    out += `<g pointer-events="none"><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="12" fill="#c9d1da" fill-opacity=".04" stroke="#c9d1da" stroke-opacity=".55" stroke-width="1.4" stroke-dasharray="2 5" stroke-linecap="round"/><text x="${x0 + 10}" y="${y0 + 13}" font-size="10.5" font-weight="700" fill="#c9d1da" opacity=".85">${esc(nm)}</text></g>`;
  }
  return out;
}
/** after re-arranging, members of a manual group keep their positions relative to each other */
function keepGroupsTogether(list, before) {
  const gs = {}; for (const S of list) if (S.group) (gs[S.group] ||= []).push(S);
  for (const m of Object.values(gs)) {
    if (m.length < 2) continue;
    const anchor = m[0], b0 = before[anchor.id]; if (!b0) continue;
    for (const S of m.slice(1)) { const b = before[S.id]; if (b) { S.x = anchor.x + (b[0] - b0[0]); S.y = anchor.y + (b[1] - b0[1]); } }
  }
}


/* ---------- undo / redo (Ctrl+Z, Ctrl+Y) ----------
   Every change that is saved or drawn by hand becomes one step: moving devices and cable bends, re-arrange,
   layout switch, groups, tags, edits, deletes, cables, sites. The view (zoom/pan) and settings are not steps.
   Steps live in memory only and hold no collected output (that stays shared), so they cost little. */
const HIST = { P: null, cur: null, undo: [], redo: [], max: 100, grave: {}, data: {} };
function histSnap() {
  const img = [];
  const json = JSON.stringify({ name: P.name, activeSiteId: P.activeSiteId, sites: P.sites, switches: P.switches, links: P.links }, function (k, v) {
    if (k === 'data' && this && this.hostname !== undefined && this.id) return undefined;      // collected output is not part of a step
    if (k === 'view' && this && this.id && this.hostname === undefined && this.a === undefined) return undefined; // zoom / pan of a site
    if (k === 'img' && typeof v === 'string' && v.length > 1000) { img.push(v); return '\u0000img' + (img.length - 1); }
    return v;
  });
  return { json, img };
}
function histTrackData() {
  // remember collected output of devices that disappear, so undoing a delete brings the device back complete
  const now = {}; for (const d of P.switches) if (d.data) now[d.id] = d.data;
  for (const id in HIST.data) if (!(id in now)) HIST.grave[id] = HIST.data[id];
  HIST.data = now;
}
function histCommit() {
  if (typeof APP !== 'undefined' && APP && !APP.ready) return;
  if (HIST.P !== P) { HIST.P = P; HIST.cur = histSnap(); HIST.undo = []; HIST.redo = []; HIST.grave = {}; HIST.data = {}; histTrackData(); histButtons(); return; }
  const s = histSnap(); if (s.json === HIST.cur.json) return;
  HIST.undo.push(HIST.cur); if (HIST.undo.length > HIST.max) HIST.undo.shift();
  HIST.cur = s; HIST.redo = []; histTrackData(); histButtons();
}
function histApply(snap) {
  const cur = Object.fromEntries(P.switches.map(d => [d.id, d])), views = Object.fromEntries(P.sites.map(s => [s.id, s.view]));
  const d = JSON.parse(snap.json, (k, v) => typeof v === 'string' && v.startsWith('\u0000img') ? snap.img[+v.slice(4)] : v);
  for (const S of d.switches) { const o = cur[S.id]; const data = o ? o.data : HIST.grave[S.id]; if (data) S.data = data; }
  for (const S of P.switches) if (S.data && !d.switches.some(x => x.id === S.id)) HIST.grave[S.id] = S.data;
  for (const s of d.sites) s.view = views[s.id] || s.view || { x: 0, y: 0, k: 1 };
  P.name = d.name; P.sites = d.sites; P.switches = d.switches; P.links = d.links;
  P.activeSiteId = P.sites.some(s => s.id === d.activeSiteId) ? d.activeSiteId : P.sites[0].id;
  ui.sel = null; ui.multi?.clear(); ui.linkFrom = null;
  HIST.data = {}; for (const S of P.switches) if (S.data) HIST.data[S.id] = S.data;
}
function histStep(from, to, word) {
  if (typeof drag !== 'undefined' && drag) return;
  histCommit();                                   // a change that was not saved yet becomes its own step first
  if (!from.length) { toast(`Nothing to ${word.toLowerCase()}.`); return; }
  to.push(HIST.cur); HIST.cur = from.pop(); histApply(HIST.cur);
  save(); render(); histButtons(); toast(`${word} ✓`);
}
function undo() { histStep(HIST.undo, HIST.redo, 'Undo'); }
function redo() { histStep(HIST.redo, HIST.undo, 'Redo'); }
function histButtons() {
  const u = document.getElementById('btnUndo'), r = document.getElementById('btnRedo');
  if (u) { u.disabled = !HIST.undo.length; u.title = `Undo (Ctrl+Z)${HIST.undo.length ? ` · ${HIST.undo.length} step(s)` : ''}`; }
  if (r) { r.disabled = !HIST.redo.length; r.title = `Redo (Ctrl+Y)${HIST.redo.length ? ` · ${HIST.redo.length} step(s)` : ''}`; }
}
document.getElementById('btnUndo')?.addEventListener('click', () => undo());
document.getElementById('btnRedo')?.addEventListener('click', () => redo());


/* ---------- cleaner drawings: fewer crossing cables, no cable through a device ---------- */
function tidyLayout(sws, mode, before) {
  const t0 = performance.now();
  SZ = Object.fromEntries(sws.map(S => [S.id, [nodeW(S), nodeH(S)]]));
  try { return tidyInner(sws, mode, before, t0); } finally { SZ = null; }
}
function tidyInner(all, mode, before, t0) {
  // access points are satellites: the heavy steps run on switches / firewalls / routers only, then each switch's
  // APs are laid out as a compact grid under it and move with it (hundreds of APs stay fast)
  const sws = all.filter(d => d.kind !== 'ap');
  const st = P.sites.find(x => x.id === sws[0]?.siteId); if (st && mode !== 'schematic' && fpOn()) st.fpWide = true;   // arranged with room for the front panels
  if (mode !== 'schematic') { try { untangle(sws, mode); } catch (e) { console.error(e); } }
  keepPairsTogether(sws); keepGroupsTogether(sws, before || {});
  if (mode === 'schematic') { resolveOverlaps(sws); placeAps(all); return performance.now() - t0; }
  placeAps(all); resolveOverlaps(all);
  try { clearPaths(sws, mode); } catch (e) { console.error(e); }
  placeAps(all); resolveOverlaps(all);
  try { autoBend(sws); } catch (e) { console.error(e); }
  return performance.now() - t0;
}
/** the switch an access point hangs off (first non-AP neighbour) */
function apHosts(list) {
  const ids = new Set(list.map(s => s.id)), host = {};
  for (const l of siteLinks()) {
    const A = swById(l.a.sw), B = swById(l.b.sw); if (!A || !B) continue;
    if (A.kind === 'ap' && B.kind !== 'ap' && ids.has(A.id) && !host[A.id]) host[A.id] = B;
    if (B.kind === 'ap' && A.kind !== 'ap' && ids.has(B.id) && !host[B.id]) host[B.id] = A;
  }
  return host;
}
/** each switch's access points in rows of up to 8 directly under it */
function placeAps(list) {
  const host = apHosts(list), by = {};
  for (const S of list) if (S.kind === 'ap' && host[S.id]) (by[host[S.id].id] ||= []).push(S);
  for (const [hid, aps] of Object.entries(by)) {
    const H = swById(hid); aps.sort((a, b) => String(neighborsOf(a.id)[0]?.other.port || '').localeCompare(String(neighborsOf(b.id)[0]?.other.port || ''), undefined, { numeric: true }));
    const cols = Math.min(8, aps.length), cw = apCompact(aps[0]) ? 62 : 150, rh = apCompact(aps[0]) ? 58 : 70;
    aps.forEach((a, i) => { a.x = Math.round(H.x + ((i % cols) - (cols - 1) / 2) * cw); a.y = Math.round(H.y + nodeH(H) / 2 + 60 + Math.floor(i / cols) * rh); });
  }
}
let SZ = null;   // sizes cached while tidying (nodeW/nodeH measure text)
const nodeBox = (S, m = 0) => { const z = SZ?.[S.id] || [nodeW(S), nodeH(S)]; return { l: S.x - z[0] / 2 - m, r: S.x + z[0] / 2 + m, t: S.y - z[1] / 2 - m, b: S.y + z[1] / 2 + m }; };
function segHitsBox(x1, y1, x2, y2, b) {   // Liang-Barsky
  let t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - b.l], [dx, b.r - x1], [-dy, y1 - b.t], [dy, b.b - y1]]) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return false; continue; }
    const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t1 - t0 > 0.02;
}
function segCross(a, b, c, d) {
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 1;
  // lying on top of each other (parallel and close) is worse than a crossing
  const L1 = Math.hypot(b.x - a.x, b.y - a.y) || 1, L2 = Math.hypot(d.x - c.x, d.y - c.y) || 1;
  if (Math.abs(d1) / L1 < 6 && Math.abs(d2) / L1 < 6) {
    const ux = (b.x - a.x) / L1, uy = (b.y - a.y) / L1, pc = (c.x - a.x) * ux + (c.y - a.y) * uy, pd = (d.x - a.x) * ux + (d.y - a.y) * uy;
    if (Math.min(Math.max(pc, pd), L1) - Math.max(Math.min(pc, pd), 0) > 8) return 3;
  }
  return 0;
}
/** swap devices that sit on the same level (same STP depth) when that gives fewer crossing cables and fewer cables through devices */
function untangle(sws, mode) {
  const ids = new Set(sws.map(s => s.id)), byId = Object.fromEntries(sws.map(s => [s.id, s]));
  const seen = new Set(), E = [];
  for (const l of siteLinks()) { if (!ids.has(l.a.sw) || !ids.has(l.b.sw) || l.a.sw === l.b.sw) continue; const k = [l.a.sw, l.b.sw].sort().join('|'); if (seen.has(k)) continue; seen.add(k); E.push([byId[l.a.sw], byId[l.b.sw]]); }
  if (E.length < 2) return;
  const inc = {}; E.forEach((e, i) => { (inc[e[0].id] ||= []).push(i); (inc[e[1].id] ||= []).push(i); });
  const pairOf = new Set(sws.filter(s => s.group || (s.data?.mclag && mcPeer(s))).map(s => s.id));
  const edgeCost = i => {
    const [A, B] = E[i]; let c = 0;
    for (let j = 0; j < E.length; j++) { if (j === i) continue; const [C, D] = E[j]; if (C === A || C === B || D === A || D === B) continue; c += segCross(A, B, C, D); }
    for (const S of sws) if (S !== A && S !== B && segHitsBox(A.x, A.y, B.x, B.y, nodeBox(S, 4))) c += 8;
    return c;
  };
  const localCost = (a, b) => {
    const es = new Set([...(inc[a.id] || []), ...(inc[b.id] || [])]); let c = 0;
    for (const i of es) c += edgeCost(i);
    for (let j = 0; j < E.length; j++) { if (es.has(j)) continue; const [C, D] = E[j]; for (const S of [a, b]) if (segHitsBox(C.x, C.y, D.x, D.y, nodeBox(S, 4))) c += 8; }
    return c;
  };
  const { depth } = depthMap();
  const lv = {}; for (const s of sws) { if (!inc[s.id] || pairOf.has(s.id)) continue; const k = mode === 'organic' ? 'all' : depth[s.id] ?? 99; (lv[k] ||= []).push(s); }
  const swap = (a, b) => { const x = a.x, y = a.y; a.x = b.x; a.y = b.y; b.x = x; b.y = y; };
  const t0 = performance.now(), budget = sws.length > 200 ? 1500 : 800;
  for (let pass = 0; pass < 6; pass++) {
    let better = false;
    for (const row of Object.values(lv)) {
      if (row.length < 2) continue;
      row.sort((a, b) => mode === 'ltr' ? a.y - b.y : a.x - b.x || a.y - b.y);
      const win = row.length > 40 ? 10 : row.length;
      for (let i = 0; i < row.length; i++) for (let j = i + 1; j < Math.min(row.length, i + 1 + win); j++) {
        if (performance.now() - t0 > budget) return;
        const a = row[i], b = row[j]; const c0 = localCost(a, b); if (!c0) continue;
        swap(a, b); if (localCost(a, b) < c0 - 0.01) better = true; else swap(a, b);
      }
    }
    if (!better) break;
  }
}
/** a device that sits on a cable between two other devices is moved out of the way (with its stack pair / group) */
function clearPaths(sws, mode) {
  const ids = new Set(sws.map(s => s.id)), byId = Object.fromEntries(sws.map(s => [s.id, s]));
  const seen = new Set(), E = [];
  for (const l of siteLinks()) { if (!ids.has(l.a.sw) || !ids.has(l.b.sw) || l.a.sw === l.b.sw) continue; const k = [l.a.sw, l.b.sw].sort().join('|'); if (seen.has(k)) continue; seen.add(k); E.push([byId[l.a.sw], byId[l.b.sw]]); }
  if (!E.length) return;
  const PAD = 6, GAP = 13;
  const blockOf = S => { if (S.group) return sws.filter(x => x.group === S.group); const pe = S.data?.mclag ? mcPeer(S) : null; return pe && ids.has(pe.id) ? [S, pe] : [S]; };
  const score = blk => {   // cables through devices weigh much more than crossings
    const inB = new Set(blk.map(s => s.id)); let h = 0, c = 0;
    for (const [A, B] of E) {
      const mine = inB.has(A.id) || inB.has(B.id);
      if (mine) {
        for (const S of sws) if (S !== A && S !== B && segHitsBox(A.x, A.y, B.x, B.y, nodeBox(S, PAD))) h++;
        for (const [C, D] of E) if (C !== A && C !== B && D !== A && D !== B) c += segCross(A, B, C, D);
      } else for (const S of blk) if (segHitsBox(A.x, A.y, B.x, B.y, nodeBox(S, PAD))) h++;
    }
    return h * 20 + c;
  };
  const free = blk => { const inB = new Set(blk.map(s => s.id)); for (const S of blk) { const a = nodeBox(S, GAP); for (const O of sws) { if (inB.has(O.id)) continue; const b = nodeBox(O, GAP); if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) return false; } } return true; };
  const dirs = mode === 'tree' ? [[1, 0], [-1, 0], [0, .5], [0, -.5], [.7, .35], [-.7, .35], [.7, -.35], [-.7, -.35]] : mode === 'ltr' ? [[0, 1], [0, -1], [.5, 0], [-.5, 0], [.35, .7], [.35, -.7], [-.35, .7], [-.35, -.7]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [.7, .7], [-.7, .7], [.7, -.7], [-.7, -.7]];
  const steps = [30, 60, 95, 135, 180, 240, 310, 400, 500, 620, 780, 960];
  const stuck = new Set(), t0 = performance.now(), budget = sws.length > 200 ? 2500 : 1500;
  for (let it = 0; it < 400 && performance.now() - t0 < budget; it++) {
    // the next device that a cable runs through
    let hit = null;
    for (const [A, B] of E) { if (stuck.has(A.id + '|' + B.id)) continue; for (const O of sws) if (O !== A && O !== B && segHitsBox(A.x, A.y, B.x, B.y, nodeBox(O, PAD))) { hit = [O, A, B]; break; } if (hit) break; }
    if (!hit) break;
    // try moving the device in the way, or else one end of the cable (the one with fewest cables first)
    const deg = S => E.reduce((n, [A, B]) => n + (A === S || B === S ? 1 : 0), 0);
    const cands = [hit[0], ...[hit[1], hit[2]].sort((a, b) => deg(a) - deg(b))];
    let best = null;
    for (const S of cands) {
      const blk = blockOf(S), s0 = score(blk), home = blk.map(b => [b.x, b.y]);
      for (const st of steps) for (const [ux, uy] of dirs) {
        const dx = Math.round(ux * st), dy = Math.round(uy * st);
        blk.forEach((b, i) => { b.x = home[i][0] + dx; b.y = home[i][1] + dy; });
        if (free(blk)) { const gain = s0 - score(blk) - st / 400; if (gain > 0 && (!best || gain > best.gain)) best = { gain, blk, home, dx, dy }; }
      }
      blk.forEach((b, i) => { b.x = home[i][0]; b.y = home[i][1]; });
      if (best && S === hit[0] && best.gain >= 20) break;   // moving the device in the way is preferred
    }
    if (best) best.blk.forEach((b, i) => { b.x = best.home[i][0] + best.dx; b.y = best.home[i][1] + best.dy; });
    else stuck.add(hit[1].id + '|' + hit[2].id);
  }
}
/** last resort: a cable that still runs through another device gets a gentle bend around it */
function autoBend(sws) {
  const ids = new Set(sws.map(s => s.id)); const cnt = {};
  const links = siteLinks().filter(l => ids.has(l.a.sw) && ids.has(l.b.sw));
  for (const l of links) { const k = [l.a.sw, l.b.sw].sort().join('|'); cnt[k] = (cnt[k] || 0) + 1; }
  const boxes = sws.map(S => [S, nodeBox(S, 6)]);
  const hits = (A, B, hx, hy) => {   // quadratic curve through (hx,hy) at t = .5
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, cx = 2 * hx - mx, cy = 2 * hy - my; let n = 0;
    for (let k = 1; k < 24; k++) {
      const t = k / 24, u = 1 - t, x = u * u * A.x + 2 * u * t * cx + t * t * B.x, y = u * u * A.y + 2 * u * t * cy + t * t * B.y;
      for (const [S, b] of boxes) if (S !== A && S !== B && x > b.l && x < b.r && y > b.t && y < b.b) { n++; break; }
    }
    return n;
  };
  for (const l of links) {
    if (cnt[[l.a.sw, l.b.sw].sort().join('|')] > 1) continue;   // parallel cables already have their own curve
    const A = swById(l.a.sw), B = swById(l.b.sw); if (!A || !B) continue;
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    if (!hits(A, B, mx, my)) continue;
    const len = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
    let best = null;
    for (const o of [28, -28, 50, -50, 75, -75, 105, -105, 140, -140, 180, -180]) {
      const h = hits(A, B, mx + nx * o, my + ny * o);
      if (!best || h < best.h) best = { h, o };
      if (!h) break;
    }
    if (best && best.h < hits(A, B, mx, my)) l.bend = { dx: Math.round(nx * best.o), dy: Math.round(ny * best.o) };
  }
}

/** dashed purple line between switches that run VRRP / HSRP / active-gateway together, labelled with the protocol and the number of subnets */
function fhrpLines(sws) {
  if (!badgeOn('bFhrp') || schemOn()) return '';
  let M; try { M = tickMemo('l3model|' + P.activeSiteId, () => l3Model()); } catch (e) { return ''; }
  const vis = new Set(sws.map(s => s.id)); let out = '';
  for (const p of M.partners) {
    if (!vis.has(p.a.id) || !vis.has(p.b.id)) continue;
    const A = p.a, B = p.b, mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1;
    const bow = Math.max(40, L * 0.22), cx = mx - dy / L * bow, cy = my + dx / L * bow;   // a gentle arc, so it is not mistaken for a cable
    const txt = [...p.types].map(t => t.replace(/VSX active-gateway|active-gateway/i, 'VSX AG')).join('/') + ' · ' + p.subnets.length;
    out += `<g class="fhrp" pointer-events="visibleStroke"><path d="M${A.x} ${A.y}Q${cx} ${cy} ${B.x} ${B.y}" fill="none" stroke="#b79cf0" stroke-width="2" stroke-dasharray="7 5" stroke-opacity=".85"/>
      <text x="${(mx + cx) / 2}" y="${(my + cy) / 2 - 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#b79cf0" paint-order="stroke" stroke="var(--bg)" stroke-width="3">${esc(txt)}</text>
      <title>${esc(A.hostname)} ↔ ${esc(B.hostname)} – gateway redundancy (${esc([...p.types].join(', '))}):\n${esc(p.subnets.join('\n'))}</title></g>`;
  }
  return out;
}
