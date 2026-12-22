/* ============================== back / forward ==============================
   One history for the Back button, the mouse's back button and Alt+Left (forward: the mouse's forward button, Alt+Right).
   A step is a page, or another device on the topology: following a neighbour and going back works like in a browser.
   Only places are remembered (ids, scroll position), in memory: nothing is saved, and going back never undoes a change. */
const BACK = { list: [], i: -1, restore: null };
const BACK_NAMES = { push: 'Install wizard', ifaces: 'Interfaces', creds: 'Credentials', settings: 'Settings' };
const backDev = e => { const s = e.dev && swById(e.dev); return s && s.siteId === e.site ? s : null; };

/** called on every render: remembers where the user is now */
function backNote() {
  const topo = ui.tab === 'topology', sel = topo && ui.sel ? { ...ui.sel } : null;
  const dev = sel?.type === 'sw' && swById(sel.id) ? sel.id : null;
  let e = BACK.list[BACK.i];
  const page = e && e.site === P.activeSiteId && e.tab === ui.tab;
  // closing the panel, or marking a cable, is not a step
  if (!page || (dev && e.dev && e.dev !== dev)) {
    if (page) e.sel = { type: 'sw', id: e.dev };
    e = { site: P.activeSiteId, tab: ui.tab, dev: null, sel: null, pcl: null, y: 0, inner: [] };
    BACK.list.splice(BACK.i + 1, Infinity, e);
    if (BACK.list.length > 60) BACK.list.shift();
    BACK.i = BACK.list.length - 1;
  }
  if (dev) { e.dev = dev; if (ui.pcl?.id === dev) e.pcl = ui.pcl; }
  e.sel = sel;
  backSync();
}
/** the nearest step in that direction that still exists (sites and devices may be deleted meanwhile), or -1 */
function backFind(dir) {
  const cur = BACK.list[BACK.i]; if (!cur) return -1;
  for (let j = BACK.i + dir; j >= 0 && j < BACK.list.length; j += dir) {
    const e = BACK.list[j], page = e.site === cur.site && e.tab === cur.tab;
    if (!P.sites.some(s => s.id === e.site)) continue;
    if (page && (e.dev === cur.dev || (e.dev && !backDev(e)))) continue;
    return j;
  }
  return -1;
}
function backTitle() {
  const e = BACK.list[backFind(-1)]; if (!e) return 'Back (Alt+Left)';
  const other = e.site !== P.activeSiteId ? ` · ${P.sites.find(s => s.id === e.site).name}` : '';
  const page = BACK_NAMES[e.tab] || [...DEV_SUBS().slice(1), ...TABS].find(t => t[0] === e.tab)?.[1] || e.tab;
  return `Back to ${backDev(e)?.hostname || page}${other} (Alt+Left)`;
}
const backBtn = () => `<button class="btn ghost sm" id="navBack" aria-label="Back" title="${esc(backTitle())}" ${backFind(-1) < 0 ? 'disabled' : ''}>${icon('back')}<span>Back</span></button>`;
function backSync() { const b = $('#navBack'); if (b) { b.disabled = backFind(-1) < 0; b.title = backTitle(); } }

function backGo(dir) {
  if ($('.modal-bg')) return;           // an open dialog is answered first
  document.activeElement?.blur?.();     // a field being edited is stored first - that may ask something
  if ($('.modal-bg')) return;
  const j = backFind(dir); if (j < 0) return;
  const e = BACK.list[j]; BACK.i = j;
  hideCtx();
  if (e.site !== P.activeSiteId) { P.activeSiteId = e.site; siteChanged(); save(); }
  ui.tab = e.tab;
  if (e.tab === 'topology') {
    const s = e.sel, ok = s && (s.type === 'sw' ? backDev(e) : s.type === 'link' ? P.links.some(l => l.id === s.id) : ui.multi.size);
    ui.sel = ok ? { ...s } : null; ui.linkMode = false; ui.linkFrom = null;
    if (s?.type !== 'multi') ui.multi.clear();
    if (ok && s.type === 'sw' && e.pcl) ui.pcl = e.pcl;
  }
  const y = e.y;   // rendering scrolls, and scrolling is noted in e
  BACK.restore = { y, inner: [...e.inner] };
  try { render(); } finally { BACK.restore = null; }
  if (e.tab !== 'topology') return;
  const p = $('#panel'); if (p) p.scrollTop = y;
  const s = ui.sel?.type === 'sw' && swById(ui.sel.id), r = $('#svg')?.getBoundingClientRect(), v = site().view;
  if (s && r) { const sx = s.x * v.k + v.x, sy = s.y * v.k + v.y; if (sx < 0 || sy < 0 || sx > r.width || sy > r.height) centerOn(s); }
}

document.addEventListener('scroll', ev => {
  const t = ev.target, e = BACK.list[BACK.i]; if (!e || !t.matches || !t.closest('#main')) return;
  if (t.matches('.view, #panel')) e.y = t.scrollTop;
  else { const i = $$('.tbl-wrap, #cLog', $('#main')).indexOf(t); if (i >= 0) e.inner[i] = t.scrollTop; }
}, true);
document.addEventListener('click', e => { if (e.target.closest('#navBack')) backGo(-1); });
document.addEventListener('keydown', e => {
  const dir = { ArrowLeft: -1, BrowserBack: -1, ArrowRight: 1, BrowserForward: 1 }[e.key];
  if (!dir || (e.key.startsWith('Arrow') && (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey))) return;
  e.preventDefault(); e.stopPropagation(); if (!e.repeat) backGo(dir);
}, true);
// mouse buttons 4 and 5: handled here only, so the web view never leaves the page and nothing below is clicked
for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick']) document.addEventListener(t, e => {
  if (e.button !== 3 && e.button !== 4) return;
  e.preventDefault(); e.stopPropagation(); if (t === 'mouseup') backGo(e.button === 3 ? -1 : 1);
}, true);
