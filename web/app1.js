/* ============================== core / model ============================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => newUuid();   // every site, device and cable gets a UUID
const { normPort, normMac, shortName, isIp } = Parser;
const VENDORS = { cisco: 'Cisco', aruba: 'Aruba (ProVision)', arubacx: 'Aruba AOS-CX', fortinet: 'FortiSwitch', comware: 'H3C / HPE Comware', ciscosb: 'Cisco Small Business', juniper: 'Juniper Junos', extreme: 'Extreme EXOS', voss: 'Extreme Fabric Engine', unknown: 'Unknown' };
const VCOLOR = { cisco: '#1ba0d7', aruba: '#ff8300', arubacx: '#01a982', fortinet: '#d0453f', comware: '#7b5cd6', ciscosb: '#5f8fb8', juniper: '#5f8a1f', extreme: '#b0489c', voss: '#8a5a9e', unknown: '#6b7785', '': '#6b7785' };
const ROLES = ['core', 'distribution', 'access', 'other'];
const STORE = 'stp-topology-project-v1';
const APP = window.__APP__ || null;   // set when served by STP-Topology.exe
const NODE_W = 184, NODE_H = 56;
const fmtMB = b => b == null ? '–' : b / 1048576 >= 1000 ? (b / 1073741824).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' GB' : (b / 1048576).toLocaleString('en-US', { maximumFractionDigits: b < 10485760 ? 1 : 0 }) + ' MB';
const setting = (k, def) => { P.settings ||= {}; return P.settings[k] ?? def; };
function vlanRange(list) {
  const all = []; let other = [];
  for (const x of list || []) for (const p of String(x).split(',')) { const m = p.trim().match(/^(\d+)(?:-(\d+))?$/); if (!m) { if (p.trim()) other.push(p.trim()); continue; } const a = +m[1], b = m[2] ? +m[2] : a; for (let i = a; i <= b && i - a < 4096; i++) all.push(i); }
  const u = [...new Set(all)].sort((a, b) => a - b); const out = [];
  for (let i = 0; i < u.length; i++) { let j = i; while (j + 1 < u.length && u[j + 1] === u[j] + 1) j++; out.push(j > i ? `${u[i]}-${u[j]}` : `${u[i]}`); i = j; }
  return out.concat(other).join(',');
}
const ifList = sw => Object.values(sw?.data?.ifs || {});
const ifBad = sw => ifList(sw).filter(o => o.sev);
const NODE_COLS = [['ip', 'IP address', true], ['model', 'Model number', true], ['modelName', 'Model name', true], ['vendor', 'Vendor', false], ['role', 'Role', false],
  ['stpPrio', 'STP priority', true], ['stpTc', 'STP topology changes', true], ['fw', 'Firmware version', false], ['serial', 'Serial number', false],
  ['uptime', 'Uptime', false], ['ping', 'Ping time', false], ['clock', 'Clock deviation', false], ['collected', 'Last collected', false], ['notes', 'Notes', false]];
const PING = {}; // ip -> { ms (-1 = no reply), t }
const col = k => { const c = setting('nodeCols', {}); return c[k] ?? NODE_COLS.find(x => x[0] === k)[2]; };
/** text lines shown in a device box – chosen with the Columns button */
function nodeLines(S, I) {
  const kindTxt = S.kind === 'firewall' ? 'Firewall' : S.kind === 'router' ? 'Router / gateway' : S.kind === 'ap' ? 'Access point' : '';
  const d = S.data || {};
  const lines = [S.hostname];
  const l2 = [col('ip') && S.ip, kindTxt && S.kind !== 'switch' && kindTxt, col('model') && S.model, col('modelName') && modelName(S) && modelName(S) !== S.model && modelName(S),
    col('vendor') && VENDORS[S.vendor], col('role') && S.role && S.role !== 'other' && S.role].filter(Boolean);
  lines.push(l2.join(' · ') || (S.stub ? 'not collected' : ''));
  if (I && (col('stpPrio') || col('stpTc'))) lines.push([col('stpPrio') && `prio ${I.bridgePrio ?? '?'}`, col('stpTc') && `TC ${fmtK(I.tcCount)}${I.tcLastSec != null ? ' · ' + fmtAgo(I.tcLastSec) + ' ago' : ''}`].filter(Boolean).join(' · '));
  else if (!I && S.data && (!S.kind || S.kind === 'switch')) lines.push('no STP data');
  if (col('fw') && d.version) lines.push('FW ' + d.version);
  if (col('serial') && d.serial) lines.push('S/N ' + d.serial);
  if (col('uptime') && d.uptime) lines.push('up ' + d.uptime);
  if (col('ping') && S.ip && PING[S.ip]) lines.push(PING[S.ip].ms >= 0 ? `ping ${PING[S.ip].ms} ms` : 'no ping reply');
  if (col('clock') && d.time?.driftSec != null) lines.push(`clock ${d.time.driftSec > 0 ? '+' : d.time.driftSec < 0 ? '−' : '±'}${fmtSec(d.time.driftSec).trim()}`);
  if (col('collected') && S.importedAt) lines.push('collected ' + new Date(S.importedAt).toLocaleString());
  if ((col('notes') || (S.kind && S.kind !== 'switch')) && S.notes) lines.push(S.notes);
  return lines.filter((l, i) => i === 0 || l);
}
const nodeH = S => schemOn() ? SCHEM_H : apCompact(S) ? 36 : boxTop(S) + 26 + stackHead(S) + (nodeLines(S, inst(S)).length - 1) * 14 + fpBox(S)[1];
// width grows with the text so names are never cut off
function nodeW(S) {
  if (schemOn()) return schemW(S);
  if (apCompact(S)) return 36;
  const L = nodeLines(S, inst(S));
  const st = S.data?.stack, mc = S.data?.mclag; const headW = st || mc ? 210 : 0;
  // wide enough for the text, the stack header and the tags (right of the icon, or on the top edge)
  return Math.max(132, headW, fpBox(S)[0], Math.round(Math.max(L[0].length * 7.9, ...L.slice(1).map(l => l.length * 6.0)) + 26), fpBox(S)[1] ? tagsWidth(S) + 170 : ICON_W + 2 * (tagsWidth(S) + 8));
}

const fmtN = n => n == null ? '–' : Number(n).toLocaleString('en-US');
const fmtK = n => n == null ? '–' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
function fmtAgo(sec) {
  if (sec == null) return '–';
  if (sec < 90) return Math.round(sec) + ' s';
  if (sec < 5400) return Math.round(sec / 60) + ' min';
  if (sec < 172800) return (sec / 3600).toFixed(sec < 36000 ? 1 : 0) + ' h';
  return Math.round(sec / 86400) + ' d';
}

function newSite(name) { const id = uid(); return { id, name, bg: null, view: { x: 60, y: 80, k: 1 }, inst: '', subnets: '', notes: '', loginKey: 'site-' + id }; }
/** everything that belongs to the site that was shown is forgotten when another site is opened: selections,
   panels, typed passwords - sites are completely separate */
function siteChanged() {
  ui.sel = null; ui.multi?.clear(); ui.linkMode = false; ui.bgEdit = false; ui.linkFrom = null;
  ui.stpSel = null; ui.stpRing = null; ui.stpTrail = null; ui.pcl = null;
  if (typeof CRED !== 'undefined') { CRED.pw = ''; CRED.enable = ''; CRED.community = ''; }
  TICK = null;
}
function newProject() { const s = newSite('Site 1'); return { version: 1, name: 'My network', activeSiteId: s.id, sites: [s], switches: [], links: [] }; }

let P;
try { P = APP ? null : JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { P = null; }
if (!P || !Array.isArray(P.sites) || !P.sites.length) P = newProject();

const ui = { tab: 'topology', sel: null, linkFrom: null, bgEdit: false, colorBy: (P.settings && P.settings.colorBy) || 'stp', showPorts: !(P.settings && P.settings.showPorts === false), showEnd: false, panelOpen: true,
  sort: {}, filter: '', insFilter: 'all' };

let saveTimer = null;
// Saving in the program: the whole project is written as one file. With many collected switches that is tens of MB,
// so only one save runs at a time (a change during a save is saved right after it), and while a collect or scan is
// running saves are at most every 5 s. Saving never stacks up copies of the project in memory.
const SAVE = { busy: false, again: false, last: 0 };
function jobRunning() { try { return !!(JOB.snap && JOB.snap.state === 'running'); } catch (e) { return false; } }
function saveNow() {
  if (SAVE.busy) { SAVE.again = true; return; }
  SAVE.busy = true; SAVE.again = false;
  let body;
  try { body = JSON.stringify(projectForSave()); }
  catch (e) { SAVE.busy = false; setSaveState('Save failed: ' + e.message, true); return; }
  fetch('/api/state', { method: 'POST', headers: { 'X-STP-Token': APP.token, 'Content-Type': 'application/json' }, body })
    .then(r => { if (!r.ok) throw new Error(r.statusText); setSaveState('Saved to data folder'); })
    .catch(e => setSaveState('Save failed: ' + e.message, true))
    .finally(() => { body = null; SAVE.busy = false; SAVE.last = Date.now(); if (SAVE.again) save(); });
}
function save(now) {
  clearTimeout(saveTimer);
  try { histCommit(); } catch (e) { console.error(e); }
  if (APP) {
    if (!APP.ready) return;
    setSaveState('Saving…');
    const wait = now ? 0 : jobRunning() ? Math.max(700, 5000 - (Date.now() - SAVE.last)) : 700;
    saveTimer = setTimeout(saveNow, wait);
    return;
  }
  const doit = () => {
    try { localStorage.setItem(STORE, JSON.stringify(projectForSave())); setSaveState('Saved in this browser'); }
    catch (e) { setSaveState('Not saved – too large for browser storage, use Save project', true); }
  };
  if (now) doit(); else { setSaveState('Saving…'); saveTimer = setTimeout(doit, 400); }
}
function setSaveState(t, bad) {
  const el = $('#saveState'); if (!el) return;
  // layout changes are saved by hand - say so instead of "Saved"
  const lay = !bad && typeof layoutDirty === 'function' && P.sites.some(layoutDirty);
  el.textContent = lay ? '● Layout not saved' : t;
  el.style.color = bad ? 'var(--red)' : lay ? 'var(--amber)' : '';
  el.style.fontWeight = lay ? '650' : '';
}

const site = () => P.sites.find(s => s.id === P.activeSiteId) || P.sites[0];
const siteSw = (sid = site().id) => P.switches.filter(s => s.siteId === sid);
const allLinks = (sid = site().id) => P.links.filter(l => l.siteId === sid);
const siteLinks = (sid = site().id) => allLinks(sid).filter(l => l.src !== 'l3');   // physical cables only
// id -> device index, rebuilt when the device list changes (hundreds of APs made the linear search slow)
const SWI = { arr: null, len: -1, map: null };
function swById(id) {
  if (SWI.arr !== P.switches || SWI.len !== P.switches.length) { SWI.arr = P.switches; SWI.len = P.switches.length; SWI.map = new Map(P.switches.map(s => [s.id, s])); }
  const s = SWI.map.get(id);
  if (s && s.id === id) return s;
  const f = P.switches.find(x => x.id === id); if (f) SWI.map.set(id, f); return f;
}
/* values that are the same for one synchronous redraw: cleared again right after it */
let TICK = null;
function tickMemo(key, fn) {
  if (!TICK) { TICK = new Map(); Promise.resolve().then(() => { TICK = null; }); }
  if (TICK.has(key)) return TICK.get(key);
  const v = fn(); TICK.set(key, v); return v;
}

/* ---------- STP helpers ---------- */
function siteInstances(sid = site().id) {
  const set = new Set();
  for (const s of siteSw(sid)) { for (const k of Object.keys(s.data?.stp?.instances || {})) set.add(k); for (const k of Object.keys(s.data?.region?.instances || {})) set.add(k); }
  const arr = [...set].sort((a, b) => (a.startsWith('MST') ? 0 : 1) - (b.startsWith('MST') ? 0 : 1) || parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, '')));
  return arr;
}
function curInst() { return tickMemo('curInst|' + P.activeSiteId, curInstNow); }
function curInstNow() {
  const s = site(); const all = siteInstances();
  if (s.inst && all.includes(s.inst)) return s.inst;
  return all.includes('MST0') ? 'MST0' : all.includes('VLAN1') ? 'VLAN1' : all[0] || 'MST0';
}
function inst(sw, id = curInst()) {
  const I = sw?.data?.stp?.instances; if (!I) return null;
  return I[id] || null;
}
/** the LAG / trunk a physical port belongs to (Trk10, lag20 …), or '' */
function lagOf(sw, port) {
  const l = sw?.data?.ports?.[normPort(port)]?.lag || sw?.data?.ifs?.[normPort(port)]?.lag || '';
  return /^cisco/.test(sw?.vendor || '') ? l.replace(/^lag(?=\d)/, 'Po') : l;   // Cisco: spanning tree lists the channel as Po1
}
/** STP runs on the trunk, not on its member ports: a cable on port 49 of Trk10 has the STP state of Trk10 */
function stpPort(sw, port, id) { const I = inst(sw, id); if (!I) return null; const k = normPort(port); if (I.ports[k]) return I.ports[k]; const lg = lagOf(sw, port); return lg ? I.ports[normPort(lg)] || null : null; }
function lldpOn(sw, port) { return (sw.data?.lldp || []).find(n => n.key === normPort(port)) || null; }
// during one relink every device's MACs are worked out once (they were rebuilt for every LLDP entry of every switch)
let MAC_MEMO = null;
function swMacs(sw) {
  if (MAC_MEMO) { let m = MAC_MEMO.get(sw); if (!m) { m = swMacsCalc(sw); MAC_MEMO.set(sw, m); } return m; }
  return swMacsCalc(sw);
}
function swMacsCalc(sw) {
  const m = new Set();
  if (sw.data?.baseMac) m.add(sw.data.baseMac);
  for (const I of Object.values(sw.data?.stp?.instances || {})) if (I.bridgeMac) m.add(I.bridgeMac);
  if (sw.mac) m.add(normMac(sw.mac));
  for (const x of sw.altMacs || []) m.add(x);   // MACs other switches see for it via LLDP
  return m;
}
/** the device an LLDP/CDP neighbour entry points to - by MAC and interfaces only, never by name or IP (names and
   management IPs can be wrong or reused):
   1. the chassis MAC is one of the device's MACs (base MAC, STP bridge MAC, MAC learned for it)
   2. the cable seen from the other end: the device's own LLDP has an entry with our MAC (or, without MACs, our
      interface names) where its local port is the neighbour port here and its remote port is our local port
   3. a device that was created from this same LLDP chassis id earlier (LLDP-discovered, not collected) */
function findSwitchFor(sid, n, exceptId) {
  const mac = n.chassisMac || normMac(n.chassis);
  const list = siteSw(sid).filter(s => s.id !== exceptId);
  const me = exceptId ? swById(exceptId) : null, P2 = x => normPort(x || '');
  const myMacs = me ? swMacs(me) : new Set();
  const portsCross = m => {
    const theirLocal = P2(m.local), ourLocal = P2(n.local);
    return !!theirLocal && !!ourLocal && (theirLocal === P2(n.portId) || theirLocal === P2(n.portDesc)) && (P2(m.portId) === ourLocal || P2(m.portDesc) === ourLocal);
  };
  const byMac = mac && list.find(s => swMacs(s).has(mac));
  if (byMac) return byMac;
  if (me && n.local) {
    const withMac = list.find(t => (t.data?.lldp || []).some(m => { const mm = m.chassisMac || normMac(m.chassis); return mm && myMacs.has(mm) && portsCross(m); }));
    if (withMac) { if (mac && !swMacs(withMac).has(mac)) { withMac.altMacs = [...new Set([...(withMac.altMacs || []), mac])]; MAC_MEMO?.delete(withMac); } return withMac; }
    // the interfaces alone, when exactly one collected device fits: the neighbour sends no MAC, or one no device
    // is known by yet (its LLDP chassis MAC is then remembered for that device, so it is not added a second time)
    if (!mac || !siteSw(sid).some(s => swMacs(s).has(mac))) {
      const c = list.filter(t => (t.data?.lldp || []).some(portsCross));
      if (c.length === 1) { if (mac) { c[0].altMacs = [...new Set([...(c[0].altMacs || []), mac])]; MAC_MEMO?.delete(c[0]); } return c[0]; }
    }
  }
  const cid = String(n.chassis || '').trim().toLowerCase();
  return (cid && list.find(s => !s.data && s.lldpChassis === cid)) || null;
}
function looksLikeSwitchNeighbor(sw, n) {
  if (n.isSwitch) return true;
  for (const I of Object.values(sw.data?.stp?.instances || {})) {
    const p = I.ports[n.key];
    if (p && !p.edge && ((p.bpduRx || 0) > 0 || ['Root', 'Alternate', 'Backup'].includes(p.role))) return true;
  }
  return false;
}

/* ---------- links ---------- */
function linkKey(a, pa, b, pb) { const x = a + '|' + normPort(pa), y = b + '|' + normPort(pb); return x < y ? x + '#' + y : y + '#' + x; }
function findLink(sid, aId, aPort, bId) {
  return P.links.find(l => l.siteId === sid && l.src !== 'l3' && ((l.a.sw === aId && normPort(l.a.port) === normPort(aPort) && (!bId || l.b.sw === bId)) ||
    (l.b.sw === aId && normPort(l.b.port) === normPort(aPort) && (!bId || l.a.sw === bId))));
}
function upsertLink(sid, aId, aPort, bId, bPort, src) {
  let l = findLink(sid, aId, aPort, bId) || (bPort && findLink(sid, bId, bPort, aId));
  if (!l) {
    // a link between the pair with an unknown port on one side?
    l = P.links.find(x => x.siteId === sid && ((x.a.sw === aId && x.b.sw === bId && (!x.a.port || normPort(x.a.port) === normPort(aPort))) || (x.b.sw === aId && x.a.sw === bId && (!x.b.port || normPort(x.b.port) === normPort(aPort)))));
  }
  if (l) {
    const [me, other] = l.a.sw === aId ? [l.a, l.b] : [l.b, l.a];
    if (!me.port) me.port = aPort;
    if (bPort && (!other.port || other.guess)) { other.port = bPort; other.guess = src === 'guess'; }
    return l;
  }
  l = { id: uid(), siteId: sid, a: { sw: aId, port: aPort }, b: { sw: bId, port: bPort || '', guess: src === 'guess' }, bend: null, src, label: '', media: '' };
  P.links.push(l);
  return l;
}
function relink(sid = site().id) {
  FS_IDX = fsIndex(sid); MAC_MEMO = new WeakMap();
  // a switch that was collected or imported after a neighbour reported it is no longer unknown
  for (let i = PENDING.length - 1; i >= 0; i--) { const x = PENDING[i], mac = x.sid === sid && normMac(x.chassis); if (mac && siteSw(sid).some(s => s.data && swMacs(s).has(mac))) PENDING.splice(i, 1); }
  try { return relinkInner(sid); } finally { FS_IDX = null; MAC_MEMO = null; for (const x of siteSw(sid)) delete x._apN; }
}
function relinkInner(sid) {
  const sws = siteSw(sid).filter(s => s.data);
  for (const sw of sws) {
    for (const n of sw.data.lldp || []) {
      let t = findSwitchFor(sid, n, sw.id);
      if (t && n.sysName && !/\.\.\.$/.test(n.sysName) && /\.\.\.$/.test(t.hostname)) t.hostname = n.sysName;   // full name now known
      if (t && n.mgmt && !t.ip) t.ip = n.mgmt;
      if (!t && isRemoved(sid, neighborKeys(n))) continue;
      if (!t) {
        const kind = classifyNeighbor(sw, n, sid);
        if (kind === 'switch' && (n.sysName || n.chassis)) {
          const st = P.sites.find(x => x.id === sid); const key = rogueKey(n);
          if ((st.rogueIgnored || []).includes(key)) continue;
          const accepted = (st.rogueAccepted || []).includes(key);
          // a switch that the subnet scan did not find: ask whether to collect it too (or ignore it).
          // One the scan did find is collected anyway, so it is not asked about.
          if (!accepted && n.mgmt && typeof JOB !== 'undefined' && JOB.scan?.siteId === sid && JOB.scan.items.some(x => x.ip === n.mgmt)) continue;
          if (!accepted) {
            if (!PENDING.some(x => x.sid === sid && x.key === key) && !ROGUE_LATER.has(sid + '|' + key)) PENDING.push({ sid, key, name: n.sysName || n.chassis, ip: n.mgmt || '', from: sw.hostname, port: n.local, platform: n.platform || '', chassis: n.chassis || '' });
            continue;
          }
          t = createStub(sid, n, sw); if (accepted) t.rogue = true;
        } else if (kind === 'firewall' || kind === 'router') t = createDevice(sid, n, sw, kind);
        else if (kind === 'ap' && setting('showAPs', true)) t = createDevice(sid, n, sw, 'ap');
      }
      if (!t) continue;
      // prefer the neighbour's own view of the port
      let remote = '';
      const backs = (t.data?.lldp || []).filter(m => { const x = findSwitchFor(sid, m, t.id); return x && x.id === sw.id; });
      if (backs.length === 1) remote = backs[0].local;
      else if (backs.length > 1) { const hit = backs.find(m => normPort(m.portId) === normPort(n.local) || normPort(m.portDesc) === normPort(n.local)); remote = hit ? hit.local : ''; }
      let guess = false;
      if (!remote) { remote = (n.portId && !normMac(n.portId)) ? n.portId : (n.portDesc || ''); guess = !t.data; }
      upsertLink(sid, sw.id, n.local, t.id, remote, guess ? 'guess' : 'lldp');
    }
  }
  dropGatewayGuesses(sid);
  // dedupe: identical endpoints
  const seen = new Set();
  P.links = P.links.filter(l => { if (l.siteId !== sid) return true; const k = (l.src === 'l3' ? 'l3:' : '') + linkKey(l.a.sw, l.a.port, l.b.sw, l.b.port); if (seen.has(k)) return false; seen.add(k); return true; });
}
/* free spot for a new device near (x,y). A grid index of the site's devices (with their sizes) is kept for the
   duration of one relink, so adding hundreds of access points stays fast instead of checking every device each time. */
let FS_IDX = null;
function fsIndex(sid) {
  if (FS_IDX && FS_IDX.sid === sid) return FS_IDX;
  const idx = { sid, cells: new Map(), cw: 240, ch: 140 };
  for (const o of siteSw(sid)) fsAdd(idx, o);
  return idx;
}
function fsAdd(idx, o, w) {
  const e = { o, hw: (w ?? nodeW(o)) / 2 }; const k = Math.floor(o.x / idx.cw) + ',' + Math.floor(o.y / idx.ch);
  (idx.cells.get(k) || idx.cells.set(k, []).get(k)).push(e);
}
function freeSpot(sid, x, y, ignoreId) {
  const idx = fsIndex(sid);
  const ok = (px, py) => {
    const cx = Math.floor(px / idx.cw), cy = Math.floor(py / idx.ch);
    for (let i = cx - 2; i <= cx + 2; i++) for (let j = cy - 1; j <= cy + 1; j++) for (const e of idx.cells.get(i + ',' + j) || []) {
      if (e.o.id === ignoreId) continue;
      if (Math.abs(e.o.x - px) <= e.hw + NODE_W / 2 + 30 && Math.abs(e.o.y - py) <= NODE_H + 40) return false;
    }
    return true;
  };
  if (ok(x, y)) return { x, y };
  for (let r = 1; r < 40; r++) for (let a = 0; a < 8 * r; a++) {
    const ang = a / (8 * r) * Math.PI * 2; const px = Math.round(x + Math.cos(ang) * r * 120), py = Math.round(y + Math.sin(ang) * r * 80);
    if (ok(px, py)) return { x: px, y: py };
  }
  return { x, y };
}
const PENDING = [];
const ROGUE_LATER = new Set();   // “Decide later”: not asked again until the program is restarted   // unknown out-of-scope switches waiting for the user's decision
const rogueKey = n => shortName((n.sysName || '').replace(/\.\.\.$/, '')) || n.chassisMac || normMac(n.chassis) || n.chassis || '';
function ipToInt(ip) { const p = String(ip).split('.').map(Number); return p.length === 4 && p.every(x => x >= 0 && x <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null; }
function ipInScope(spec, ip) {
  const v = ipToInt(ip); if (v == null) return false;
  for (const t of String(spec).split(/[\s,;]+/).filter(Boolean)) {
    let m;
    if ((m = t.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/))) { const b = +m[2], n = ipToInt(m[1]); if (n == null) continue; const mask = b === 0 ? 0 : (0xFFFFFFFF << (32 - b)) >>> 0; if (((v & mask) >>> 0) === ((n & mask) >>> 0)) return true; }
    else if ((m = t.match(/^(\d+\.\d+\.\d+\.)(\d+)-(\d+)$/))) { const last = +ip.split('.')[3]; if (ip.startsWith(m[1]) && last >= +m[2] && last <= +m[3]) return true; }
    else if (t === ip) return true;
  }
  return false;
}
const FW_RX = /fortigate|\bFGT|\bFG-?\d|palo ?alto|\bPA-\d{3}|\bASA\b|firepower|check ?point|sonicwall|sophos|pfsense|opnsense|\bSRX\d|watchguard|meraki mx|stormshield|barracuda|firewall/i;
const RTR_RX = /\brouter\b|\bISR\d|\bASR\d|mikrotik|edgerouter|juniper mx|\bC8\d{2}\b|vyos/i;
function defaultGateways(sid) { return new Set(siteSw(sid).map(s => s.data?.l3?.defaultGw).filter(Boolean)); }
/** switch | firewall | router | null (endpoint) */
const AP_RX = /\bAP\b|^AP[-_ ]|[-_]AP[-_]?\d|access ?point|\bwlan\b|\bIAP\b|aruba ?(ap|iap|instant)|instant on|unifi|meraki ?mr|\bAIR-|C91\d\dAX|fortiap|\bFAP-?\d|ruckus|\bbond0\b|\bwifi\b/i;
function classifyNeighbor(sw, n, sid) {
  const txt = [n.sysName, n.platform, n.portDesc].join(' ');
  if (FW_RX.test(txt) && !/fortiswitch|fortiap|\bFS-?\d|\bFAP/i.test(txt)) return 'firewall';
  const mv = macVendor(n.chassisMac || n.chassis);
  if (mv?.type === 'firewall' && !looksLikeSwitchNeighbor(sw, n)) return 'firewall';
  const c0 = n.caps || '';
  if (!looksLikeSwitchNeighbor(sw, n) && (/\b(W|WLAN|WLAN Access Point)\b/i.test(c0) || (/^[A-Z]+$/.test(c0) && c0.includes('W')) || AP_RX.test(txt + ' ' + (n.portId || '')))) return 'ap';
  if (looksLikeSwitchNeighbor(sw, n)) return 'switch';
  const caps = n.caps || '';
  if (RTR_RX.test(txt) || (/\b(R|Router)\b/i.test(caps) && !/\b(B|Bridge)\b/i.test(caps)) || (/^[A-Z]+$/.test(caps) && caps.includes('R') && !caps.includes('B'))) return 'router';
  return null;
}
function createDevice(sid, n, near, kind) {
  const ip = n.mgmt || '';
  const ex = ip && siteSw(sid).find(s => s.ip === ip);
  if (ex) { if (!ex.data && (!ex.kind || ex.kind === 'switch')) ex.kind = kind; return ex; }
  let pos;
  if (kind === 'ap' && near) {
    const k = (near._apN = (near._apN ?? siteSw(sid).filter(x => x.kind === 'ap' && neighborsOf(x.id, sid).some(nb => nb.other.sw === near.id)).length)), cols = 8;
    near._apN++;
    pos = { x: Math.round(near.x + ((k % cols) - (cols - 1) / 2) * 62), y: Math.round(near.y + 130 + Math.floor(k / cols) * 58) };
  } else pos = freeSpot(sid, (near?.x || 0), (near?.y || 0) + (kind === 'ap' ? 170 : -170));
  const mv = macVendor(n.chassisMac || n.chassis);
  const d = { id: uid(), siteId: sid, lldpChassis: String(n.chassis || '').trim().toLowerCase(), hostname: n.sysName || (mv && !mv.random ? mv.name + ' ' : '') + (n.chassis || ip), ip, vendor: ouiToVendor(mv), model: (n.platform || '').split(',')[0].slice(0, 60), role: 'other', kind, auto: true,
    mac: n.chassisMac || '', x: pos.x, y: pos.y, notes: kind === 'ap' ? `on ${near?.hostname || ''} port ${n.local}` : (kind === 'firewall' ? 'Firewall' : 'Router') + ' seen via LLDP from ' + (near?.hostname || '') };
  P.switches.push(d);
  if (FS_IDX && FS_IDX.sid === sid) fsAdd(FS_IDX, d);
  return d;
}
/** gateway guessing (".1" / default gateway nodes and dotted L3 lines) was removed - clean up what older versions added */
function dropGatewayGuesses(sid) {
  P.links = P.links.filter(l => !(l.siteId === sid && l.src === 'l3'));
  const linked = new Set(P.links.flatMap(l => [l.a.sw, l.b.sw]));
  P.switches = P.switches.filter(s => !(s.siteId === sid && !s.data && /^Gateway \d/.test(s.hostname || '') && !linked.has(s.id)));
}
function linkGateways_removed(sid) {
  const users = {};
  for (const s of siteSw(sid)) { const g = s.data?.l3?.defaultGw; if (g) (users[g] ||= []).push(s); }
  for (const [gip, list] of Object.entries(users)) {
    let node = siteSw(sid).find(s => s.ip === gip);
    if (!node && isRemoved(sid, ['ip:' + gip])) continue;
    if (!node) {
      const near = list.slice().sort((a, b) => (inst(a)?.rootCost ?? 1e12) - (inst(b)?.rootCost ?? 1e12))[0];
      const pos = freeSpot(sid, near.x, near.y - 190);
      node = { id: uid(), siteId: sid, hostname: 'Gateway ' + gip, ip: gip, vendor: '', model: '', role: 'other', kind: /\.1$/.test(gip) ? 'router' : 'router', x: pos.x, y: pos.y, notes: '' };
      P.switches.push(node);
    }
    if (node.kind && node.kind !== 'switch') node.notes = `Default gateway of ${list.length} switch(es)`;
    const physical = siteLinks(sid).some(l => l.a.sw === node.id || l.b.sw === node.id);
    const l3 = P.links.filter(l => l.siteId === sid && l.src === 'l3' && (l.a.sw === node.id || l.b.sw === node.id));
    if (physical) { P.links = P.links.filter(l => !l3.includes(l)); continue; }
    if (!l3.length) {
      const near = list.slice().sort((a, b) => (inst(a)?.rootCost ?? 1e12) - (inst(b)?.rootCost ?? 1e12))[0];
      P.links.push({ id: uid(), siteId: sid, a: { sw: near.id, port: '' }, b: { sw: node.id, port: '' }, bend: null, src: 'l3', label: 'default gateway', media: '' });
    }
  }
}
function createStub(sid, n, near) {
  const pos = freeSpot(sid, (near?.x || 0), (near?.y || 0) + 170);
  const mv = macVendor(n.chassisMac || n.chassis);
  const s = { id: uid(), siteId: sid, hostname: n.sysName || (mv && !mv.random ? mv.name + ' ' : '') + (n.chassis || ''), ip: n.mgmt || '', vendor: ouiToVendor(mv), model: '', role: 'other', stub: true,
    mac: n.chassisMac || '', lldpChassis: String(n.chassis || '').trim().toLowerCase(), x: pos.x, y: pos.y, notes: 'Seen via LLDP from ' + (near?.hostname || '') };
  P.switches.push(s);
  return s;
}

/* ---------- import ---------- */
function importText(text, fileName, opts = {}) {
  TICK = null;
  if (text && text.length > 64 * 1024 * 1024) throw new Error(`${fileName} is ${Math.round(text.length / 1048576)} MB – too large to import (max 64 MB per switch)`);
  const d = Parser.parse(text, fileName);
  let sid = opts.siteId && P.sites.some(s => s.id === opts.siteId) ? opts.siteId : site().id;
  if (opts.useHeaderSite && d.siteHint) {
    let s = P.sites.find(x => x.name.toLowerCase() === d.siteHint.toLowerCase());
    if (!s) { s = newSite(d.siteHint); P.sites.push(s); }
    sid = s.id;
  }
  // same device = same serial number, collected IP, base MAC, MAC seen via LLDP, management IP or name
  let sw = findDeviceForImport(sid, d);
  const isNew = !sw;
  if (!sw) {
    const ex = siteSw(sid); const pos = ex.length ? freeSpot(sid, Math.max(...ex.map(o => o.x)) + 240, Math.min(...ex.map(o => o.y))) : { x: 120, y: 120 };
    const id = newUuid();
    sw = { id, uuid: id, siteId: sid, hostname: d.hostname, ip: '', vendor: '', model: '', role: guessRole(d.hostname), x: pos.x, y: pos.y, notes: '' };
    P.switches.push(sw);
  }
  sw.hostname = d.hostname || sw.hostname;
  sw.ip = sw.ip || (isIp(d.target) ? d.target : '') || d.mgmtIp || '';
  const sn = normSerial(d.serial); if (sn) sw.serial = sn;
  if (d.baseMac) sw.mac = d.baseMac;
  sw.uuid ||= newUuid();
  unremove(sid, sw);
  if (d.mgmtIp && sw.stub && !sw.ipManual) sw.ip = d.mgmtIp;
  sw.vendor = d.vendor !== 'unknown' ? d.vendor : (sw.vendor || 'unknown');
  sw.model = d.model || sw.model || '';
  if (sw.stub) { sw.stub = false; if (sw.role === 'other') sw.role = guessRole(sw.hostname); }
  cfgKeep(sw, d);
  sw.data = d;
  sw.importedAt = new Date().toISOString();
  if (!opts.noRelink) relink(sid);
  try { scanLearn(sw); } catch (e) { }
  const merged = opts.noRelink ? 0 : dedupeDevices(sid);
  if (merged && !P.switches.includes(sw)) sw = siteSw(sid).find(s => s.data === d) || sw;
  if (!opts.noRelink) try { learnModelNames(); } catch (e) { }
  return { sw, isNew: isNew && !merged, d, sid };
}
function guessRole(h) {
  h = String(h || '').toLowerCase();
  if (/core|cor-|-cs|spine/.test(h)) return 'core';
  if (/dist|agg|-ds|leaf/.test(h)) return 'distribution';
  if (/acc|-as|edge|sw/.test(h)) return 'access';
  return 'other';
}
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',' || c === ';') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const hdr = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/^﻿/, ''));
  return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(hdr.map((h, i) => [h, (r[i] || '').trim()])));
}
/** an IP typed by the user is kept: scans, LLDP and imports never replace it (clearing the field makes it automatic again) */
function setIpByHand(sw, ip) {
  ip = String(ip || '').trim();
  if (ip && !isIp(ip) && !/^[A-Za-z0-9][A-Za-z0-9.\-]*$/.test(ip)) { toast('Not a valid IP address or host name.', { err: true }); return false; }
  const old = sw.ip; sw.ip = ip; sw.ipManual = !!ip;
  if (old && old !== ip) { const st = P.sites.find(x => x.id === sw.siteId); if (st?.collectStatus?.[old]) delete st.collectStatus[old]; }
  return true;
}
function importHostsCsv(text) {
  const rows = parseCsv(text); let added = 0, updated = 0;
  for (const r of rows) {
    const ip = r.ip || r.address || r.host || ''; if (!ip) continue;
    let sid = site().id;
    if (r.site) { let s = P.sites.find(x => x.name.toLowerCase() === r.site.toLowerCase()); if (!s) { s = newSite(r.site); P.sites.push(s); } sid = s.id; }
    const name = r.hostname || r.name || r.sysname || ip;
    let sw = siteSw(sid).find(s => s.ip === ip) || siteSw(sid).find(s => shortName(s.hostname) === shortName(name));
    if (sw && sw.ipManual && sw.ip && sw.ip !== ip) continue;   // you set this device's IP by hand – a scan of its old address does not change it
    let v = (r.vendor || '').toLowerCase(); if (/^(h3c|hpe? comware|comware\d?)$/.test(v)) v = 'comware'; else v = { junos: 'juniper', exos: 'extreme', 'switch engine': 'extreme', 'fabric engine': 'voss', vsp: 'voss', nxos: 'cisco', 'nx-os': 'cisco', nexus: 'cisco', 'cisco small business': 'ciscosb', 'cisco business': 'ciscosb', cbs: 'ciscosb' }[v] || v;
    if (sw) { sw.ip = ip; if (v && (!sw.vendor || sw.vendor === 'unknown')) sw.vendor = v; if (sw.hostname === sw.ip && name !== ip) sw.hostname = name; if (r.mac && !sw.mac) sw.mac = r.mac; if (sw.stub && r.vendor) sw.stub = false; updated++; }
    else {
      const n = siteSw(sid).length; const pos = freeSpot(sid, 120 + (n % 6) * 220, 120 + Math.floor(n / 6) * 140);
      P.switches.push({ id: uid(), siteId: sid, hostname: name, ip, vendor: VENDORS[v] ? v : '', model: r.model || '', role: guessRole(name), mac: r.mac || '',
        x: pos.x, y: pos.y, notes: r.sysdescr ? r.sysdescr.slice(0, 160) : '' });
      added++;
    }
  }
  return { added, updated };
}

/* ---------- topology math ---------- */
function rootInfo(sid = site().id, id = curInst()) {
  const sws = siteSw(sid);
  const counts = {};
  for (const s of sws) { const I = inst(s, id); if (I?.rootMac) counts[I.rootMac] = (counts[I.rootMac] || 0) + 1; }
  const macs = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  const mac = macs[0] || '';
  let sw = sws.find(s => inst(s, id)?.isRoot) || (mac && sws.find(s => swMacs(s).has(mac))) || null;
  let guess = false;
  if (!sw && mac) {
    // switch with lowest root cost: if its cost equals its root port cost, the neighbour on that port is the root
    const cand = sws.filter(s => inst(s, id)?.rootPort).sort((a, b) => (inst(a, id).rootCost ?? 1e12) - (inst(b, id).rootCost ?? 1e12))[0];
    if (cand) {
      const I = inst(cand, id); const p = I.ports[normPort(I.rootPort)];
      const l = findLink(sid, cand.id, I.rootPort);
      if (l && p && I.rootCost != null && p.cost != null && I.rootCost === p.cost) { sw = swById(l.a.sw === cand.id ? l.b.sw : l.a.sw); guess = true; }
    }
  }
  const any = sws.map(s => inst(s, id)).find(I => I && I.rootMac === mac);
  return { mac, prio: any ? any.rootPrio : null, sw, guess, macs, counts };
}
function neighborsOf(swId, sid = site().id) {
  return siteLinks(sid).filter(l => l.a.sw === swId || l.b.sw === swId).map(l => l.a.sw === swId ? { l, me: l.a, other: l.b } : { l, me: l.b, other: l.a });
}
function depthMap(sid = site().id, id = curInst()) {
  const r = rootInfo(sid, id); const depth = {};
  let start = r.sw;
  if (!start) {
    // start from the switch with lowest root cost
    start = siteSw(sid).filter(s => inst(s, id)).sort((a, b) => (inst(a, id).rootCost ?? 1e12) - (inst(b, id).rootCost ?? 1e12))[0];
  }
  if (!start) return { depth, start: null };
  depth[start.id] = r.sw ? 0 : 1;
  const q = [start.id];
  while (q.length) {
    const cur = q.shift();
    for (const { other } of neighborsOf(cur, sid)) if (depth[other.sw] == null) { depth[other.sw] = depth[cur] + 1; q.push(other.sw); }
  }
  return { depth, start };
}
function upstreamOf(sw, id = curInst()) {
  const I = inst(sw, id); if (!I || !I.rootPort) return null;
  const l = findLink(sw.siteId, sw.id, I.rootPort);
  if (!l) { const n = lldpOn(sw, I.rootPort); return n ? { name: n.sysName || n.chassis, port: I.rootPort } : { name: '', port: I.rootPort }; }
  const o = l.a.sw === sw.id ? l.b : l.a; const t = swById(o.sw);
  return { sw: t, name: t?.hostname, port: I.rootPort, rport: o.port };
}
function tcRate(sw, id = curInst()) {
  const I = inst(sw, id); const up = sw.data?.uptimeSec;
  if (!I || I.tcCount == null || !up) return null;
  return I.tcCount / (up / 86400);
}
function tcSourcePort(sw, id = curInst()) {
  const I = inst(sw, id); if (!I) return null;
  if (I.tcFrom) return { port: I.tcFrom, n: null, how: 'last TC received on' };
  let best = null;
  for (const p of Object.values(I.ports)) if ((p.tcnRx || 0) > 0 && (!best || p.tcnRx > best.tcnRx)) best = p;
  return best ? { port: best.port, n: best.tcnRx, how: 'most TCs received on' } : null;
}
function traceTc(startSw, id = curInst()) {
  const path = []; const seen = new Set(); let cur = startSw;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    const src = tcSourcePort(cur, id);
    if (!src) { path.push({ sw: cur, end: cur.data ? 'no-tc-data' : 'not-collected' }); break; }
    const l = findLink(cur.siteId, cur.id, src.port);
    if (!l) { path.push({ sw: cur, port: src.port, n: src.n, how: src.how, end: 'edge' }); break; }
    const o = swById(l.a.sw === cur.id ? l.b.sw : l.a.sw);
    if (o && o.kind && o.kind !== 'switch') { path.push({ sw: cur, port: src.port, n: src.n, how: src.how, end: 'edge' }); break; }
    path.push({ sw: cur, port: src.port, n: src.n, how: src.how, next: o });
    cur = o;
  }
  if (cur && seen.has(cur.id) && path[path.length - 1]?.next === cur) path.push({ sw: cur, end: 'loop' });
  return path;
}
function hostPortsNotEdge(sw, id = curInst()) {
  const I = inst(sw, id); if (!I) return [];
  const linked = new Set(neighborsOf(sw.id, sw.siteId).filter(x => { const o = swById(x.other.sw); return o && (!o.kind || o.kind === 'switch'); }).map(x => normPort(x.me.port)));
  return Object.values(I.ports).filter(p => {
    if (p.edge || p.role !== 'Designated' || p.state !== 'Forwarding' || linked.has(p.key)) return false;
    if (p.bpduRx != null && p.bpduRx > 0) return false;
    if (/^(lag|trk|po)/i.test(p.port)) return false;
    const n = lldpOn(sw, p.port); if (n && looksLikeSwitchNeighbor(sw, n)) return false;
    return true;
  });
}

/* ---------- vendor fix snippets ---------- */
function fixEdge(vendor, ports) {
  const ps = ports.map(p => p.port || p);
  switch (vendor) {
    case 'arubacx': return ps.map(p => `interface ${p}\n    spanning-tree port-type admin-edge\n    spanning-tree bpdu-guard`).join('\n');
    case 'aruba': return `spanning-tree ${ps.join(',')} admin-edge-port\nspanning-tree ${ps.join(',')} bpdu-protection`;
    case 'cisco': return ps.map(p => `interface ${p}\n spanning-tree portfast\n spanning-tree bpduguard enable`).join('\n');
    case 'fortinet': return 'config switch interface\n' + ps.map(p => `    edit "${p}"\n        set edge-port enabled\n        set stp-bpdu-guard enabled\n    next`).join('\n') + '\nend';
    case 'comware': return 'system-view\n' + ps.map(p => `interface ${p}\n stp edged-port\n stp port bpdu-protection enable\n quit`).join('\n') + '\nreturn';
    default: return xcli(vendor, 'edge', ps);
  }
}
function fixBpduGuard(vendor, ports) {
  const ps = ports.map(p => p.port || p);
  switch (vendor) {
    case 'arubacx': return ps.map(p => `interface ${p}\n    spanning-tree bpdu-guard`).join('\n');
    case 'aruba': return `spanning-tree ${ps.join(',')} bpdu-protection`;
    case 'cisco': return 'spanning-tree portfast edge bpduguard default   ! or per port: spanning-tree bpduguard enable';
    case 'fortinet': return 'config switch interface\n' + ps.map(p => `    edit "${p}"\n        set stp-bpdu-guard enabled\n    next`).join('\n') + '\nend';
    case 'comware': return 'stp bpdu-protection   ! system view: every edge port; or per port: stp port bpdu-protection enable';
    default: return xcli(vendor, 'guard', ps);
  }
}
function fixPriority(vendor, prio, instId = 'MST0') {
  const n = String(instId).replace(/\D/g, '') || '0';
  switch (vendor) {
    case 'arubacx': return /^VLAN/.test(instId) ? `spanning-tree vlan ${n} priority ${prio / 4096}` : (n === '0' ? `spanning-tree priority ${prio / 4096}   ! value x 4096` : `spanning-tree instance ${n} priority ${prio / 4096}`);
    case 'aruba': return n === '0' ? `spanning-tree priority ${prio / 4096}   ! value x 4096` : `spanning-tree instance ${n} priority ${prio / 4096}`;
    case 'cisco': return /^VLAN/.test(instId) ? `spanning-tree vlan ${n} priority ${prio}` : `spanning-tree mst ${n} priority ${prio}`;
    case 'fortinet': return `config switch stp instance\n    edit "${n}"\n        set priority ${prio}\n    next\nend`;
    case 'comware': return /^VLAN/.test(instId) ? `stp vlan ${n} priority ${prio}` : `stp instance ${n} priority ${prio}`;
    default: return xcli(vendor, 'prio', prio, n, /^VLAN/.test(instId)) || `priority ${prio}`;
  }
}

/* ---------- analysis ---------- */
function analyze(sid = site().id, id = curInst()) {
  const out = [];
  const add = (sev, title, detail, extra = {}) => out.push({ sev, title, detail, ...extra });
  const sws = siteSw(sid); const withData = sws.filter(s => s.data); const withStp = withData.filter(s => inst(s, id));
  if (!sws.length) { add('info', 'No switches in this site yet', 'Import collected SecureCRT logs, a scan CSV or add switches by hand.'); return out; }
  if (!withData.length) { add('info', 'No collected data yet', 'Run a SecureCRT collector script and drop the output files on the Import tab to get spanning-tree and LLDP analysis.'); }
  const R = rootInfo(sid, id);
  // root agreement
  if (R.macs.length > 1) {
    add('crit', `Switches disagree on the root bridge (${R.macs.length} different roots in ${id})`,
      'Within one STP domain every switch should report the same CIST root. Different roots point to a split domain, an MST region boundary with a different protocol, BPDU filtering on an uplink, or a switch not participating in STP.',
      { who: withStp.filter(s => inst(s, id).rootMac !== R.mac).map(s => s.id), list: R.macs.map(m => `${m}  (${R.counts[m]} switch${R.counts[m] > 1 ? 'es' : ''})`).join('\n') });
  }
  if (R.mac) {
    if (R.sw) add(R.guess ? 'info' : 'ok', `Root bridge: ${R.sw.hostname}${R.guess ? ' (derived)' : ''}`, `Priority ${R.prio ?? '?'}, MAC ${R.mac}.${R.guess ? ' Derived from root-port costs; collect from it to confirm.' : ''}`, { who: [R.sw.id] });
    else add('warn', `Root bridge ${R.mac} is not in the inventory`, `Priority ${R.prio ?? '?'}. Follow the root ports upward (Spanning-Tree tab) and collect from that switch so the whole tree is visible.`);
    if (R.prio === 32768 || (R.prio != null && R.prio >= 32768)) {
      add('crit', 'Root bridge elected on default priority', `The root has priority ${R.prio}, so it won by lowest MAC address. Any new switch with a lower MAC can take over the root role and reconverge the network. Set an explicit low priority on the intended core switch and a slightly higher one on the backup core.`,
        { fix: fixPriority(R.sw?.vendor || 'arubacx', 0, id) + '\n! backup root:\n' + fixPriority(R.sw?.vendor || 'arubacx', 4096, id), who: R.sw ? [R.sw.id] : [] });
    }
    const nonRoot = withStp.filter(s => !inst(s, id).isRoot && !(R.sw && s.id === R.sw.id));
    const prios = nonRoot.map(s => inst(s, id).bridgePrio).filter(v => v != null);
    if (nonRoot.length >= 2 && prios.length && Math.min(...prios) >= 32768) add('warn', 'No secondary root configured', 'All other switches use the default priority 32768. If the root fails, the next root is chosen by MAC address. Give the backup core a priority one step above the root (e.g. 4096).', { fix: fixPriority('arubacx', 4096, id) });
    const ties = nonRoot.filter(s => inst(s, id).bridgePrio != null && R.prio != null && inst(s, id).bridgePrio <= R.prio);
    if (ties.length) add('warn', 'Switches with the same or lower priority than the root', 'These only lose the root election by MAC address.', { who: ties.map(s => s.id) });
  }
  // protocol / region
  const protos = new Set(withData.map(s => String(s.data.stp.protocol || '').toLowerCase().replace(/-operation/, '')).filter(Boolean));
  if (protos.size > 1) add('warn', 'Mixed spanning-tree protocols', `Protocols seen: ${[...protos].join(', ')}. Mixing MSTP with RPVST+/PVST creates region boundaries and relies on interop (PVST simulation). Standardise on one protocol per domain.`);
  const mst = withData.filter(s => /mst/i.test(s.data.stp.protocol || '') && (s.data.region?.region || s.data.region?.digest));
  const regs = {};
  for (const s of mst) { const k = `${s.data.region.region || '?'} / rev ${s.data.region.revision ?? '?'}${s.data.region.digest ? ' / ' + s.data.region.digest.slice(0, 12) : ''}`; (regs[k] ||= []).push(s.id); }
  if (Object.keys(regs).length > 1) add('crit', 'MST region mismatch', 'MSTP switches only form one region when name, revision and VLAN-to-instance mapping (digest) match. Mismatches create region boundaries where only the CIST runs.', { list: Object.entries(regs).map(([k, v]) => `${k}: ${v.length} switch(es) – ${v.map(i => swById(i).hostname).join(', ')}`).join('\n') });
  else if (Object.keys(regs).length === 1 && mst.length > 1) add('ok', 'MST region consistent', `All ${mst.length} MSTP switches report ${Object.keys(regs)[0]}.`);
  // topology changes
  const tcs = withStp.filter(s => inst(s, id).tcCount != null);
  if (tcs.length) {
    const total = tcs.reduce((a, s) => a + inst(s, id).tcCount, 0);
    const recent = tcs.filter(s => inst(s, id).tcLastSec != null).sort((a, b) => inst(a, id).tcLastSec - inst(b, id).tcLastSec)[0];
    const hi = tcs.filter(s => inst(s, id).tcCount >= 1000).sort((a, b) => inst(b, id).tcCount - inst(a, id).tcCount);
    if (hi.length) {
      const top = hi[0]; const I = inst(top, id); const rate = tcRate(top, id);
      add(I.tcCount >= 10000 ? 'crit' : 'warn', `High topology-change count: ${fmtN(I.tcCount)} on ${top.hostname}`,
        `Every topology change flushes MAC tables (short flooding, possible packet loss, high CPU). ${hi.length} switch(es) have more than 1,000 TCs${rate ? `; ${top.hostname} averages ${fmtN(Math.round(rate))} per day` : ''}. Last change ${fmtAgo(I.tcLastSec)} ago. Typical cause: host/AP ports that are not edge ports, flapping links or a device sending TCNs.`,
        { who: hi.map(s => s.id) });
    } else add('ok', 'Topology changes look normal', `${fmtN(total)} TCs across ${tcs.length} switches.`);
    if (recent && inst(recent, id).tcLastSec < 3600) add('warn', `Recent topology change: ${fmtAgo(inst(recent, id).tcLastSec)} ago on ${recent.hostname}`, 'A topology change happened within the last hour of the collection.', { who: [recent.id] });
    // trace
    const start = R.sw && R.sw.data ? R.sw : (hi[0] || tcs.sort((a, b) => inst(b, id).tcCount - inst(a, id).tcCount)[0]);
    const path = traceTc(start, id);
    if (path.length && path.some(p => p.port)) {
      const last = path[path.length - 1];
      let concl;
      if (last.end === 'edge') { const n = lldpOn(last.sw, last.port); const d = stpPort(last.sw, last.port, id)?.desc; concl = `Most likely source: ${last.sw.hostname} port ${last.port}${d ? ` ("${d}")` : ''}${n ? ` – LLDP neighbour ${n.sysName || n.chassis}` : ''}. Check that port's log for link flaps and make it an edge port if it faces a host.`; }
      else if (last.end === 'not-collected') concl = `The trail continues into ${last.sw.hostname}, which has not been collected yet. Collect from it next to follow the TCs further.`;
      else if (last.end === 'no-tc-data') concl = `The trail reaches ${last.sw.hostname}, which has no per-port TC counters (e.g. Cisco without detail output). Check 'show spanning-tree detail' there.`;
      else concl = 'The trail loops; TCs arrive from several directions.';
      add('warn', 'Topology-change trail', concl, { list: path.filter(p => p.port).map(p => `${p.sw.hostname}: ${p.how} ${p.port}${p.n != null ? ` (${fmtN(p.n)} TCN-Rx)` : ''}${p.next ? '  →  ' + p.next.hostname : ''}`).join('\n'), who: path.map(p => p.sw.id) });
    }
  }
  // devices that may be the same one (same name, but not merged because the hardware differs or is unknown)
  { const by = {}; for (const x of siteSw().filter(x => x.kind !== 'ap' && shortName(x.hostname) && !isIp(x.hostname))) (by[shortName(x.hostname)] ||= []).push(x);
    const twice = Object.values(by).filter(l => l.length > 1);
    if (twice.length) add('warn', `${twice.length} name(s) used by more than one device`, 'These devices have the same hostname. If they are the same switch (e.g. one LLDP-discovered and one collected), delete the extra one or select both in the drawing, right-click and choose Merge; if they are different switches, give them unique hostnames.', { who: twice.flat().map(x => x.id), list: twice.map(l => `${l[0].hostname}: ${l.map(x => (x.ip || 'no IP') + (x.data ? ' (collected)' : x.stub ? ' (LLDP discovered)' : '')).join(', ')}`).join('\n') });
  }
  // running-config not saved
  { const us = siteSw(sid).filter(s => typeof cfgState === 'function' && cfgState(s) === 'diff');
    if (us.length) add('crit', `${us.length} switch(es) with unsaved configuration`, 'The running-config (active, in memory) differs from the startup-config (used after a reboot). The changes are lost if the switch restarts. Check the differences on the device panel, then save on the switch – NETCOLLECT itself never writes anything.',
      { who: us.map(s => s.id), list: us.map(s => s.data.cfgDiff.flag ? `${s.hostname}: the prompt shows "*" (unsaved changes)` : `${s.hostname}: ${s.data.cfgDiff.nRun} new / ${s.data.cfgDiff.nStart} removed line(s)`).join('\n'), fix: us.map(s => `! ${s.hostname}\n${saveCmd(s)}`).join('\n') });
  }
  // layer 3
  { const L3 = l3Model();
    if (L3.viaVip.length) add('warn', `${L3.viaVip.length} switch(es) collected through a VRRP/HSRP virtual IP`, 'The virtual IP moves to the other switch on fail-over, so the next collect can reach a different switch under the same name. Set each switch\'s own IP on the Collect page.', { who: L3.viaVip.map(S => S.id), list: L3.viaVip.map(S => S.hostname + '  ' + S.ip).join('\n') });
    for (const d of L3.dupIps) add('crit', `Duplicate IP ${d.ip}${d.vrf ? ' (VRF ' + d.vrf + ')' : ''} on ${d.owners.length} switches`, 'The same IP address is configured on more than one switch – traffic to it goes to whichever answers ARP first. Unless it is the virtual IP of VRRP/HSRP/active-gateway, change one of them.', { who: d.owners.map(o => o.S.id), list: d.owners.map(o => `${o.S.hostname}  ${o.x.name}`).join('\n') });
    // gateway redundancy that is broken: mixed HSRP/VRRP, two active, different virtual IPs, HSRP version mismatch, a group on one switch only
    const fi = L3.issues.filter(i => !/without VRRP|^Duplicate IP/.test(i.t));
    for (const sev of ['crit', 'warn']) { const l = fi.filter(i => i.sev === sev); if (l.length) add(sev, `${l.length} gateway redundancy ${sev === 'crit' ? 'problem' : 'warning'}${l.length > 1 ? 's' : ''} (HSRP / VRRP)`, sev === 'crit' ? 'Mixed HSRP and VRRP on one subnet, two switches active for the same virtual IP, different virtual IPs or HSRP versions in one group: hosts can lose their default gateway or traffic is split. See the Layer 3 page.' : 'A redundancy group exists on only one of the switches that share the subnet, or no switch is active for it. See the Layer 3 page.', { who: [...new Set(l.flatMap(i => i.sn.gws.map(g => g.S.id)))], list: l.map(i => `${i.sn.net}${i.sn.vlan ? ' (VLAN ' + i.sn.vlan + ')' : ''}: ${i.t}`).join('\n') }); }
    const nf = L3.subnets.filter(s => s.noFhrp);
    if (nf.length) add('warn', `${nf.length} subnet(s) have a gateway on 2+ switches without VRRP / HSRP / active-gateway`, 'Several switches have an IP in the same subnet but no shared virtual gateway is configured. Hosts use only one of them as default gateway, so that switch is a single point of failure – or the IPs are left-overs.', { who: [...new Set(nf.flatMap(s => s.gws.map(g => g.S.id)))], list: nf.map(s => `${s.net.padEnd(18)} ${s.gws.map(g => g.S.hostname + ' ' + g.ip).join(', ')}`).join('\n') });
    if (L3.ospfBad.length) add('warn', `${L3.ospfBad.length} OSPF neighbour(s) not FULL`, 'An OSPF adjacency that stays in INIT / EXSTART / EXCHANGE usually means an MTU mismatch, wrong area / timers / authentication, or a one-way link.', { who: [...new Set(L3.ospfBad.map(x => x.S.id))], list: L3.ospfBad.map(x => `${x.S.hostname}: ${x.n.id} via ${x.n.iface || x.n.addr} – ${x.n.state}`).join('\n') });
    if (L3.bgpBad.length) add('warn', `${L3.bgpBad.length} BGP peer(s) not established`, 'A BGP session in Idle / Active / Connect is not exchanging routes. Check reachability of the peer, the AS numbers and authentication.', { who: [...new Set(L3.bgpBad.map(x => x.S.id))], list: L3.bgpBad.map(x => `${x.S.hostname}: ${x.n.ip} AS ${x.n.as} – ${x.n.state}`).join('\n') });
  }
  // spanning-tree modes
  { const SM = stpModeSummary();
    if (SM.mixed) {
      const minority = SM.modes.filter(m => m !== SM.main && m !== 'off').flatMap(m => SM.by[m]);
      add('warn', `Different spanning-tree modes in this site: ${SM.modes.filter(m => m !== 'off').map(m => `${m} ${SM.by[m].length}`).join(', ')}`,
        `Most switches run ${SM.main}. The others only work with them through boundaries (MSTP ↔ RSTP/PVST share only the CIST / VLAN 1), so roots, blocked ports and convergence can differ per VLAN. ${SM.edges.length} cable(s) connect switches with different modes – see the Spanning-Tree page. Change the odd ones to ${SM.main} unless it is planned (in a maintenance window – the switch restarts spanning tree).`,
        { who: minority.map(x => x.id), list: SM.modes.filter(m => m !== 'off').map(m => `${m.padEnd(12)} ${SM.by[m].map(x => x.hostname).join(', ')}`).join('\n'),
          fix: [...new Set(minority.map(x => x.vendor))].map(v => fixStpMode(v, SM.main) ? `! ${VENDORS[v] || v}: ${minority.filter(x => x.vendor === v).map(x => x.hostname).join(', ')}\n${fixStpMode(v, SM.main)}` : '').filter(Boolean).join('\n\n') });
    }
    for (const x of SM.by.off || []) add('crit', `${x.hostname}: spanning tree is switched off`, 'Nothing prevents a loop on this switch. A single wrong patch cable can take down the network.', { who: [x.id], fix: { arubacx: 'configure terminal\nspanning-tree\nend', aruba: 'configure\nspanning-tree\nexit', cisco: 'configure terminal\nspanning-tree mode ' + (SM.main === 'MSTP' ? 'mst' : 'rapid-pvst') + '\nend', comware: 'system-view\nstp global enable   ! Comware 5: stp enable\nreturn' }[x.vendor] || xcli(x.vendor, 'stpOn') });
    const slow = [...(SM.by.STP || []), ...(SM.by['PVST+'] || [])];
    if (slow.length) add('warn', `${slow.length} switch(es) run classic 802.1D timers (${[...new Set(slow.map(x => stpModeOf(x).mode))].join(', ')})`, 'Classic STP / PVST+ needs 30–50 s to converge after a change and slows down its rapid neighbours on the same links. Use MSTP or Rapid-PVST+.', { who: slow.map(x => x.id), list: slow.map(x => x.hostname).join('\n') });
  }
  // collected over telnet (SSH failed): the login crosses the network unencrypted
  const viaTelnet = siteSw().filter(x => x.data?.via === 'telnet');
  for (const x of viaTelnet) add('warn', `${x.hostname}: collected with telnet – SSH did not work`,
    'SSH could not connect to this switch, so it was collected with telnet: the username, password and output crossed the network unencrypted. Enable SSH on the switch (and turn telnet off when SSH works), then collect again without the telnet fallback.',
    { who: [x.id], fix: ({ arubacx: 'configure terminal\nssh server vrf mgmt   ! or: ssh server vrf default\nno telnet server   ! only after SSH works\nend', aruba: 'configure\ncrypto key generate ssh rsa bits 2048\nip ssh\nno telnet-server   ! only after SSH works\nexit', cisco: 'configure terminal\nip domain name <your.domain>\ncrypto key generate rsa modulus 2048\nip ssh version 2\nline vty 0 15\n transport input ssh   ! only after SSH works\nend', fortinet: 'config system interface\n    edit "<mgmt-interface>"\n        set allowaccess ping https ssh\n    next\nend', comware: 'system-view\npublic-key local create rsa\nssh server enable\nline vty 0 63   ! Comware 5: user-interface vty 0 15\n authentication-mode scheme\n protocol inbound ssh   ! only after SSH works\n quit\nundo telnet server enable   ! only after SSH works\nreturn' })[x.vendor] || '' });
  // host ports not edge
  for (const s of withStp) {
    const ps = hostPortsNotEdge(s, id);
    if (ps.length) add('warn', `${s.hostname}: ${ps.length} host-facing port(s) not configured as edge`,
      'Forwarding designated ports with no BPDUs received and no switch neighbour. Each link up/down on these ports causes a topology change for the whole tree. Configure them as edge ports with BPDU guard (APs on trunk ports included).',
      { who: [s.id], list: ps.map(p => `${String(p.port ?? "").padEnd(10)} ${p.desc || ''}${lldpOn(s, p.port) ? '  [' + (lldpOn(s, p.port).sysName || lldpOn(s, p.port).chassis) + ']' : ''}`).join('\n'), fix: fixEdge(s.vendor, ps) });
    const I = inst(s, id);
    const edgeNoGuard = Object.values(I.ports).filter(p => p.edge && p.state === 'Forwarding' && p.bpduGuard === false);
    if (edgeNoGuard.length >= 1) add('info', `${s.hostname}: ${edgeNoGuard.length} edge port(s) without BPDU guard`, 'An edge port that receives a BPDU silently becomes a normal STP port. BPDU guard (or loop-protect) shuts the port instead, protecting against someone plugging in a switch.', { who: [s.id], list: edgeNoGuard.map(p => p.port).join(', '), fix: fixBpduGuard(s.vendor, edgeNoGuard) });
    const blocked = Object.values(I.ports).filter(p => ['Alternate', 'Backup'].includes(p.role) || ['Blocking', 'Broken'].includes(p.state) && p.role !== 'Disabled');
    if (blocked.length) add('info', `${s.hostname}: ${blocked.length} blocking port(s)`, 'Expected on redundant links. Verify that the blocked link is the one you intend to be the backup path.', { who: [s.id], list: blocked.map(p => `${p.port} ${p.role}/${p.state}${p.desc ? ' – ' + p.desc : ''}`).join('\n') });
    const weird = Object.values(I.ports).filter(p => p.state === 'Broken' || p.role === 'Inconsistent' || p.bound);
    if (weird.length) add('warn', `${s.hostname}: boundary/inconsistent ports`, 'Ports at a region or protocol boundary, or blocked by a guard (root/loop/PVID inconsistency).', { who: [s.id], list: weird.map(p => `${p.port} ${p.role}/${p.state} ${p.type}`).join('\n') });
    // description vs LLDP
    const mism = [];
    for (const n of s.data.lldp || []) {
      const p = s.data.ports?.[n.key]; if (!p || !p.desc || !n.sysName) continue;
      const tok = (p.desc.match(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+){2,}/) || [])[0];
      if (tok && !p.desc.toLowerCase().includes(shortName(n.sysName)) && !shortName(n.sysName).includes(tok.toLowerCase())) mism.push(`${n.local}: description "${p.desc}" but LLDP sees ${n.sysName}`);
    }
    if (mism.length) add('info', `${s.hostname}: port descriptions that do not match LLDP`, 'Documentation drift – the cable may have moved.', { who: [s.id], list: mism.join('\n') });
  }
  // depth
  const { depth } = depthMap(sid, id); const maxD = Math.max(0, ...Object.values(depth));
  if (maxD > 7) add('warn', `STP diameter ${maxD} hops`, 'With default timers (max-age 20) the recommended diameter is 7. Flatten the design or tune timers.');
  // one-sided LLDP
  const one = [];
  for (const l of siteLinks(sid)) { const A = swById(l.a.sw), B = swById(l.b.sw); if (!A?.data || !B?.data) continue; if (!lldpOn(A, l.a.port) || !lldpOn(B, l.b.port)) one.push(`${A.hostname} ${l.a.port} ↔ ${B.hostname} ${l.b.port}`); }
  if (one.length) add('info', 'Links seen by LLDP from one side only', 'LLDP may be disabled or filtered on one end, or the link was drawn by hand.', { list: one.join('\n') });
  const l3 = withData.filter(s => s.data.l3?.isL3);
  if (l3.length) add('info', `${l3.length} Layer 3 switch(es)`, 'These switches route between VLANs or have routes besides the default route. Check the Layer 3 section in the side panel for interfaces and routes.',
    { who: l3.map(s => s.id), list: l3.map(s => `${s.hostname}: ${s.data.l3.ifs.length} IP interface(s), ${s.data.l3.routes.filter(r => !['connected', 'local'].includes(r.proto)).length} route(s) besides connected${s.data.l3.routing ? ', ip routing on' : ''}`).join('\n') });
  const gw = {}; for (const s of withData) { const g = s.data.l3?.defaultGw; if (g) (gw[g] ||= []).push(s.hostname); }
  if (Object.keys(gw).length > 1) add('info', 'Switches use different default gateways', 'Normal across management subnets; within one subnet it usually points to a configuration mistake.', { list: Object.entries(gw).map(([g, l]) => `${g}: ${l.join(', ')}`).join('\n') });
  const fw = sws.filter(s => s.kind === 'firewall' || s.kind === 'router');
  if (fw.length) add('info', `${fw.length} router(s) / firewall(s) in the drawing`, 'Found as LLDP neighbours (capabilities or model name). Change the type in the side panel if a guess is wrong.', { who: fw.map(s => s.id) });
  for (const s of withData) {
    const bad = ifBad(s); if (!bad.length) continue;
    const crit = bad.filter(o => o.sev === 'crit');
    add(crit.length ? 'crit' : 'warn', `${s.hostname}: ${bad.length} interface(s) need attention`, 'Errors, CRC, drops, duplex or optical levels outside normal range. Counters are since boot or last clear – check whether they are still increasing before replacing anything.',
      { who: [s.id], ifRows: bad.map(o => ({ port: o.port, desc: o.desc, sev: o.sev, flags: o.flags })), list: bad.map(o => `${String(o.port).padEnd(10)} ${o.desc ? '(' + o.desc + ') ' : ''}- ${o.flags.map(f => f.t).join('; ')}`).join('\n') });
  }
  // time, NTP, BPDU filter, reachability
  for (const s of withData) {
    const t = s.data.time; const isSw = !s.kind || s.kind === 'switch';
    const dr = typeof driftInfo === 'function' ? driftInfo(s) : null;
    if (dr?.bad) add('crit', `${s.hostname}: clock is ${fmtSec(dr.sec).trim()} ${dr.sec > 0 ? 'ahead' : 'behind'}`, `The device clock differs from this PC by more than 2 minutes. Log timestamps, certificates, 802.1X/RADIUS and scheduled jobs depend on correct time.${dr.hours ? ' The difference is whole hours – the time zone or summer-time rule is probably missing.' : ' Check that NTP is configured and reachable.'}`, { who: [s.id], list: `Device: ${t.device}\nPC:     ${new Date(t.pcTime).toLocaleString()}` });
    if (t && isSw && s.data.ports && Object.keys(s.data.ports).length && !(t.ntp?.servers?.length)) add('warn', `${s.hostname}: no NTP server configured`, 'Without NTP the clock drifts and logs cannot be correlated between devices.', { who: [s.id] });
    else if (t?.ntp?.synced === false) add('warn', `${s.hostname}: NTP is not synchronised`, 'NTP servers are configured, but the device reports that its clock is not synchronised. Check reachability of the NTP servers (ACLs, VRF/management interface, source address).', { who: [s.id], list: (t.ntp.servers || []).join('\n') });
    const filt = Object.values(s.data.ports || {}).filter(p => p.bpduFilter);
    if (filt.length) add('warn', `${s.hostname}: ${filt.length} port(s) with BPDU filter`, 'BPDU filter stops the port from sending and processing BPDUs. A loop through such a port is not detected by spanning tree. Prefer BPDU guard on edge ports.', { who: [s.id], list: filt.map(p => p.name).join(', ') });
  }
  for (const s of sws) if (s.ip && PING[s.ip] && PING[s.ip].ms < 0) add('warn', `${s.hostname}: no ping reply`, `${s.ip} did not answer ICMP echo at ${new Date(PING[s.ip].t).toLocaleTimeString()}. The device may be down, or ICMP is filtered.`, { who: [s.id] });
  const stubs = sws.filter(s => s.stub);
  if (stubs.length) add('info', `${stubs.length} neighbour switch(es) seen via LLDP but not collected`, 'Add their management IPs (Switches tab or LLDP tab) and include them in the next collection run.', { who: stubs.map(s => s.id) });
  const order = { crit: 0, warn: 1, info: 2, ok: 3 };
  return out.sort((a, b) => order[a.sev] - order[b.sev]);
}

/* ---------- demo ---------- */
function loadDemo() {
  const s = newSite('Demo campus'); P.sites.push(s); P.activeSiteId = s.id;
  const mk = (h, v, prio, mac, rootPort, cost, tc, tcLast, ports, lldp, x, y, model) => {
    const ps = {}; for (const p of ports) { const [port, role, state, extra = {}] = p; ps[normPort(port)] = { port, key: normPort(port), role, state, cost: 20000, edge: !!extra.edge, bpduRx: extra.rx ?? (role === 'Root' || role === 'Alternate' ? 900000 : 0), tcnRx: extra.tcn ?? 0, tcnTx: 0, bpduGuard: extra.g ?? false, desc: extra.d || '' }; }
    const isRoot = prio === 0;
    P.switches.push({ id: uid(), siteId: s.id, hostname: h, ip: '10.99.0.' + (P.switches.length + 10), vendor: v, model, role: guessRole(h), x, y, notes: 'Demo data',
      data: { vendor: v, hostname: h, model, uptimeSec: 86400 * 40, stp: { protocol: 'MSTP', enabled: true, instances: { MST0: { id: 'MST0', rootPrio: 0, rootMac: '02:00:00:00:00:01', bridgePrio: prio, bridgeMac: mac, rootPort, rootCost: cost, isRoot, tcCount: tc, tcLastSec: tcLast, tcLast: '', ports: ps } } },
        region: { region: 'DEMO', revision: '1' }, lldp: lldp.map(([l, n, p]) => ({ local: l, key: normPort(l), sysName: n, portId: p, isSwitch: !/AP|CAM/.test(n) })), ports: {} } });
  };
  mk('CORE-01', 'arubacx', 0, '02:00:00:00:00:01', '', 0, 412, 3600 * 5, [['1/1/49', 'Designated', 'Forwarding'], ['1/1/50', 'Designated', 'Forwarding'], ['1/1/51', 'Designated', 'Forwarding', { tcn: 8800 }], ['1/1/52', 'Designated', 'Forwarding']],
    [['1/1/49', 'DIST-A', '1/1/49'], ['1/1/50', 'DIST-B', '1/1/49'], ['1/1/51', 'CORE-02', '1/1/51'], ['1/1/52', 'CORE-02', '1/1/52']], 520, 80, 'JL667A 6300F');
  mk('CORE-02', 'arubacx', 4096, '02:00:00:00:00:02', '1/1/51', 2000, 398, 3600 * 5, [['1/1/49', 'Designated', 'Forwarding'], ['1/1/50', 'Designated', 'Forwarding', { tcn: 8700 }], ['1/1/51', 'Root', 'Forwarding'], ['1/1/52', 'Alternate', 'Blocking']],
    [['1/1/49', 'DIST-A', '1/1/50'], ['1/1/50', 'DIST-B', '1/1/50'], ['1/1/51', 'CORE-01', '1/1/51'], ['1/1/52', 'CORE-01', '1/1/52']], 860, 80, 'JL667A 6300F');
  mk('DIST-A', 'arubacx', 32768, '02:00:00:00:00:0a', '1/1/49', 2000, 401, 3600 * 5, [['1/1/49', 'Root', 'Forwarding'], ['1/1/50', 'Alternate', 'Blocking'], ['1/1/1', 'Designated', 'Forwarding'], ['1/1/2', 'Designated', 'Forwarding']],
    [['1/1/49', 'CORE-01', '1/1/49'], ['1/1/50', 'CORE-02', '1/1/49'], ['1/1/1', 'ACC-A1', '49'], ['1/1/2', 'ACC-A2', '49']], 400, 260, 'JL659A 6300M');
  mk('DIST-B', 'arubacx', 32768, '02:00:00:00:00:0b', '1/1/49', 2000, 8890, 240, [['1/1/49', 'Root', 'Forwarding'], ['1/1/50', 'Alternate', 'Blocking', { tcn: 8650 }], ['1/1/1', 'Designated', 'Forwarding', { tcn: 8700 }], ['1/1/2', 'Designated', 'Forwarding']],
    [['1/1/49', 'CORE-01', '1/1/50'], ['1/1/50', 'CORE-02', '1/1/50'], ['1/1/1', 'ACC-B1', '1/1/1'], ['1/1/2', 'ACC-B2', 'port47']], 980, 260, 'JL659A 6300M');
  mk('ACC-A1', 'aruba', 32768, '02:00:00:00:00:11', '49', 22000, 395, 3600 * 5, [['49', 'Root', 'Forwarding'], ['1', 'Designated', 'Forwarding', { edge: true, g: true, d: 'PC' }], ['2', 'Designated', 'Forwarding', { edge: true, d: 'Printer' }]],
    [['49', 'DIST-A', '1/1/1'], ['3', 'AP-A1-01', 'eth0']], 260, 440, 'JL256A 2930F');
  mk('ACC-A2', 'aruba', 32768, '02:00:00:00:00:12', '49', 22000, 396, 3600 * 5, [['49', 'Root', 'Forwarding'], ['5', 'Designated', 'Forwarding', { edge: true, g: true }]],
    [['49', 'DIST-A', '1/1/2']], 540, 440, 'JL256A 2930F');
  mk('ACC-B1', 'cisco', 32768, '02:00:00:00:00:21', 'Gi1/1/1', 22000, 8950, 230, [['Gi1/1/1', 'Root', 'Forwarding', { tcn: 30 }], ['Gi1/0/7', 'Designated', 'Forwarding', { tcn: 0, d: 'CAM-Gate-7' }], ['Gi1/0/8', 'Designated', 'Forwarding', { edge: true, g: true }]],
    [['Gi1/1/1', 'DIST-B', '1/1/1'], ['Gi1/0/7', 'CAM-Gate-7', 'eth0']], 840, 440, 'C9200L-48P');
  // ACC-B1 has a host port that is not edge → origin of the TCs; tcFrom points there
  P.switches[P.switches.length - 1].data.stp.instances.MST0.tcFrom = 'Gi1/0/7';
  mk('ACC-B2', 'fortinet', 32768, '02:00:00:00:00:22', 'port47', 22000, 402, 3600 * 5, [['port47', 'Root', 'Forwarding'], ['port1', 'Designated', 'Forwarding', { edge: true, g: true }]],
    [['port47', 'DIST-B', '1/1/2']], 1120, 440, 'FS-248E');
  relink(s.id);
  save();
}

function setShowAPs(on) {
  P.settings ||= {}; P.settings.showAPs = on;
  if (!on) {
    const ids = new Set(P.switches.filter(x => x.kind === 'ap' && x.auto).map(x => x.id));
    P.switches = P.switches.filter(x => !ids.has(x.id)); P.links = P.links.filter(l => !ids.has(l.a.sw) && !ids.has(l.b.sw));
  } else for (const s of P.sites) relink(s.id);
  save();
}

/** VLANs mapped to an MST instance (from mst-config / running config), and how many switches have data for it */
function instInfo(id, sid = site().id) {
  const vl = new Set(); let withData = 0, cfg = 0;
  for (const s of siteSw(sid)) { const v = s.data?.region?.instances?.[id]; if (v) { vl.add(v); cfg++; } if (s.data?.stp?.instances?.[id]) withData++; }
  return { vlans: [...vl].join(' / '), withData, cfg };
}
