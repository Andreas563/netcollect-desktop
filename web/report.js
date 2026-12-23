/* ============================== Customer report (PDF) ==============================
   One site as a document for the customer. It holds names, models and findings, never configurations, commands or logins.
   Addresses and serial numbers can be left out. The file is not encrypted: the page says so. */
const REP_PARTS = [['draw', 'Network drawing'], ['dev', 'Devices'], ['find', 'Recommendations'], ['base', 'Baseline check'], ['vlan', 'VLANs and IP networks'], ['cable', 'Cables'], ['chg', 'Configuration changes, last 90 days']];

/** the page behind the Report button; what is typed stays in ui.rep while the page is drawn again */
function renderReport(pg) {
  const s = site(), set = P.settings?.report || {}, hasBl = blActive(blOf(s)).length > 0;
  if (ui.rep?.site !== s.id) ui.rep = { site: s.id, name: s.name, note: '', by: set.by || '', addr: set.addr ?? true, parts: { draw: true, dev: true, find: true, base: true, vlan: true, cable: false, chg: false, ...set.parts } };
  const o = ui.rep, off = k => k === 'base' && !hasBl ? ' <span class="muted">no baseline for this site yet</span>' : k === 'chg' && !APP ? ' <span class="muted">desktop app only</span>' : '';
  pg.innerHTML = `<h2>Customer report · ${esc(s.name)}</h2><p class="lead">One site as a PDF for the customer. It never holds configurations, commands or logins.</p>
    <div class="card" style="max-width:760px">
    <div class="form"><label for="rpName">Customer</label><input type="text" id="rpName" value="${esc(o.name)}" maxlength="80"><label for="rpBy">Prepared by</label><input type="text" id="rpBy" value="${esc(o.by)}" placeholder="Your company" maxlength="80">
      <label for="rpNote">Introduction</label><textarea id="rpNote" rows="3" style="font-family:var(--sans)" placeholder="Optional text on the first page">${esc(o.note)}</textarea></div>
    <h3>Contents</h3><div style="display:grid;grid-template-columns:1fr 1fr;gap:0 16px">${REP_PARTS.map(([k, l]) => `<label class="chk setrow"><input type="checkbox" data-rp="${k}" ${o.parts[k] && !off(k) ? 'checked' : ''} ${off(k) ? 'disabled' : ''}><span>${l}${off(k)}</span></label>`).join('')}</div>
    <h3>Privacy</h3><label class="chk setrow"><input type="checkbox" id="rpAddr" ${o.addr ? 'checked' : ''}><span>Show IP addresses and serial numbers<div class="muted" style="font-size:11.5px">Without them the drawing is left out too, because it shows addresses</div></span></label>
    <div class="row" style="margin-top:12px"><button class="btn primary" id="rpSave">Create PDF</button></div>
    <p class="muted" style="font-size:12px;margin-bottom:0">The report tells where the network is weak and the file is not encrypted, so send it in a safe way.</p></div>`;
  for (const k of ['name', 'by', 'note']) $('#rp' + k[0].toUpperCase() + k.slice(1), pg).oninput = e => { o[k] = e.target.value; };
  $$('[data-rp]', pg).forEach(c => c.onchange = () => { o.parts[c.dataset.rp] = c.checked; }); $('#rpAddr', pg).onchange = e => { o.addr = e.target.checked; };
  $('#rpSave', pg).onclick = () => {
    const parts = { ...o.parts }, by = o.by.trim(); (P.settings ||= {}).report = { parts, by, addr: o.addr }; save();
    reportSave({ parts, by, addr: o.addr, name: o.name.trim() || s.name, note: o.note.trim() }).catch(e => { console.error(e); toast('The report could not be made: ' + esc(e.message), { err: true }); });
  };
}
/** the drawing as JPEG on white paper colours; the page is shown for a moment, as the drawing only exists there */
async function reportDrawing() {
  const tab = ui.tab, th = P.settings?.theme; let x;
  try { (P.settings ||= {}).theme = 'daylight'; applyTheme(); ui.tab = 'topology'; render(); await new Promise(r => setTimeout(r, 60)); x = bbox() ? exportSvgString() : null; }
  finally { if (th === undefined) delete P.settings.theme; else P.settings.theme = th; applyTheme(); ui.tab = tab; render(); }
  if (!x) return null;
  const img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(Error('the drawing could not be made')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(x.svg); });
  const k = Math.min(3, 3600 / Math.max(x.w, x.h)), c = document.createElement('canvas'); c.width = Math.round(x.w * k); c.height = Math.round(x.h * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  const b = atob(c.toDataURL('image/jpeg', 0.88).split(',')[1]); return { jpeg: Uint8Array.from(b, ch => ch.charCodeAt(0)), w: c.width, h: c.height };
}
async function reportSave(o) {
  const s = site(); toast('Making the report…'); await sugLoadCfgs(s.id);
  const draw = o.parts.draw && o.addr ? await reportDrawing() : null;
  let ov = []; if (o.parts.chg && APP) ov = await api('/api/cfgrev', { action: 'overview' });
  const pdf = reportPdf(s, { ...o, draw, ov });
  download(`${safeName(o.name)}-network-report-${new Date().toISOString().slice(0, 10)}.pdf`, new Blob([pdf.bytes()], { type: 'application/pdf' }), 'application/pdf');
}
/** the same finding on several switches is one line: the counts and ports that differ go */
function reportFindings(all) {
  const by = new Map(), add = (it, name) => { const key = it.id.replace(/^[^:]*:/, ''), k = it.lvl + '|' + (key.startsWith('ins:') ? it.title.replace(/\d+/g, 'n') : key); const x = by.get(k); if (x) x.sw.push(name); else by.set(k, { it, sw: [name] }); };
  for (const it of all.siteWide) add(it, 'Whole site');
  for (const [id, l] of all.per) for (const it of l) add(it, swById(id)?.hostname || '');
  const title = x => { let t = x.it.title; if (x.sw.length > 1) t = t.replace(/^\d+ /, '').replace(/ on VLAN \d[\d, –-]*\d/, '').replace(/ on \d+ /, ' on '); t = /^1 /.test(t) ? t.replace('(s) need ', ' needs ').replace(/\(s\)/g, '') : t.replace(/\(s\)/g, 's'); return t[0].toUpperCase() + t.slice(1); };
  return [...by.values()].sort((a, b) => SUG_LVL[a.it.lvl].o - SUG_LVL[b.it.lvl].o || b.sw.length - a.sw.length).map(x => [SUG_LVL[x.it.lvl].n, title(x), x.sw.sort((a, b) => a.localeCompare(b)).join(', ')]);
}
function reportPdf(s, o) {
  const day = d => { const t = new Date(d); return isNaN(t) ? '' : `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  const hide = t => o.addr ? t : String(t ?? '').replace(/\b\d{1,3}(\.\d{1,3}){3}(\/\d+)?\b/g, '[address]'), rows = l => l.map(r => r.map(hide));
  const all = siteSw(s.id).filter(x => !x.stub), sws = all.filter(x => !x.kind || x.kind === 'switch'), other = all.length - sws.length, got = sws.filter(x => x.data);
  const sug = sugAll(s.id), finds = reportFindings(sug), n = l => finds.filter(f => f[0] === SUG_LVL[l].n).length, bl = blAll(s), useBl = o.parts.base && bl.rules.length > 0;
  const pdf = new Pdf({ title: `Network report – ${o.name}`, author: o.by || '', foot: `${o.name} · Network report · ${day(new Date())} · Confidential` });
  const M = pdf.M, lvl = v => ({ [SUG_LVL.urgent.n]: '#b3261e', [SUG_LVL.rec.n]: '#8a5a00' }[v] || '#33414f');

  // first page
  pdf.page(); pdf.box(0, 0, pdf.cur.w, 8, '#1f8f83'); pdf.y = 92;
  pdf.text(M, pdf.y, 'NETWORK REPORT', { size: 10, bold: true, color: '#1f8f83' }); pdf.y += 14;
  for (const l of pdfWrap(o.name, 28, true, pdf.w)) { pdf.text(M, pdf.y + 26, l, { size: 28, bold: true }); pdf.y += 34; }
  pdf.y += 8; pdf.para([day(new Date()), o.by && `Prepared by ${o.by}`].filter(Boolean).join(' · '), { size: 11, color: '#56677a' });
  if (o.note) for (const l of o.note.split('\n')) pdf.para(l, { size: 10.5 });
  pdf.y += 14;
  const k = [['Switches', sws.length], ['Other devices', other], ...(o.parts.find ? [['Urgent', n('urgent')], ['Recommended', n('rec')]] : []), ...(useBl ? [['As the baseline', `${bl.done.filter(x => !x.bad && !x.unknown).length} of ${bl.done.length}`]] : [])], cw = pdf.w / k.length;
  k.forEach(([l, v], i) => { const x = M + i * cw; pdf.box(x, pdf.y, cw - 8, 58, '#eef1f5'); pdf.text(x + 10, pdf.y + 28, String(v), { size: 19, bold: true, color: l.startsWith('Urgent') && v ? '#b3261e' : '#1d2733' }); pdf.text(x + 10, pdf.y + 46, l, { size: 8.5, color: '#56677a' }); });
  pdf.y += 74;
  const last = got.map(x => x.importedAt).filter(Boolean).sort().pop();
  pdf.para(`${got.length} of ${sws.length} switches were read${last ? `, the last one on ${day(last)}` : ''}.${got.length < sws.length ? ' The others are listed under Devices, but could not be checked.' : ''}`, { color: '#56677a' });
  const urgent = finds.filter(f => f[0] === SUG_LVL.urgent.n);
  if (o.parts.find && urgent.length) { pdf.heading('Look at this first', 13); for (const f of urgent.slice(0, 8)) pdf.para('•  ' + hide(f[1]) + (f[2] === 'Whole site' ? '' : ` (${f[2].split(', ').length > 4 ? f[2].split(', ').length + ' switches' : f[2]})`)); if (urgent.length > 8) pdf.para(`…and ${urgent.length - 8} more under Recommendations.`); }

  if (o.draw) { const wide = o.draw.w > o.draw.h; pdf.page(wide); pdf.heading('Network drawing'); const h = pdf.bottom - pdf.y, f = Math.min(pdf.w / o.draw.w, h / o.draw.h), w = o.draw.w * f; pdf.image(o.draw.jpeg, o.draw.w, o.draw.h, M + (pdf.w - w) / 2, pdf.y, w, o.draw.h * f); }
  if (pdf.cur.w > pdf.cur.h || o.draw || o.parts.dev) pdf.page();
  const byName = (a, b) => a.hostname.localeCompare(b.hostname);
  if (o.parts.dev) { pdf.heading('Devices');
    const kind = x => ({ router: 'Router', firewall: 'Firewall', ap: 'Access point' }[x.kind] || VENDORS[x.vendor] || '');
    const list = [...sws.sort(byName), ...all.filter(x => x.kind && x.kind !== 'switch').sort((a, b) => a.kind.localeCompare(b.kind) || byName(a, b))];
    pdf.table([{ t: 'Name', w: 3 }, ...(o.addr ? [{ t: 'IP address', w: 2 }] : []), { t: 'Type', w: 2 }, { t: 'Model', w: 2.6 }, { t: 'Software', w: 1.8 }, ...(o.addr ? [{ t: 'Serial number', w: 2.2 }] : [])],
      rows(list.map(x => [x.hostname, ...(o.addr ? [x.ip || ''] : []), kind(x), modelName(x) || x.model || x.data?.model || '', x.data?.version || '', ...(o.addr ? [x.data?.serial || ''] : [])]))); }
  if (o.parts.find) { pdf.heading('Recommendations'); pdf.para('Best practice for switches, compared with what was read from each switch. Urgent points can stop the network or let someone in.');
    if (finds.length) pdf.table([{ t: 'Priority', w: 1.3, color: lvl }, { t: 'Point', w: 4 }, { t: 'Where', w: 3.2 }], rows(finds)); else pdf.para('No points were found.'); }
  if (useBl) { pdf.heading('Baseline check'); pdf.para('The agreed settings for every switch, and the switches that differ today.');
    pdf.table([{ t: 'Setting', w: 2.6 }, { t: 'Wanted', w: 2.4 }, { t: 'As wanted', w: 1.2 }, { t: 'Differ', w: 3 }], rows(bl.rules.map(r => { const c = bl.per[r.k], v = bl.b[r.k];
      const names = st => bl.done.filter(x => x.res.some(y => y.r === r && y.st === st)).map(x => x.sw.hostname).sort((a, b) => a.localeCompare(b)).join(', ');
      return [r.n, r.list ? v.join(', ') : r.opts ? v : r.area ? blVlans(v).map(x => `${x.id} ${x.name}`.trim()).join(', ') : 'Yes', c.ok + c.bad ? `${c.ok} of ${c.ok + c.bad}` : '-', [names('bad') || (c.ok ? 'None' : ''), c.unknown && `Not checked: ${names('unknown')}`].filter(Boolean).join('. ')]; }))); }
  if (o.parts.vlan) { pdf.heading('VLANs'); const v = {}; for (const x of got) for (const [id, name] of Object.entries(x.data.vlanDefs || {})) { const y = (v[id] ||= { names: new Set(), n: 0 }); y.n++; if (name) y.names.add(String(name)); }
    const l = Object.entries(v).sort((a, b) => a[0] - b[0]).map(([id, y]) => [id, [...y.names].join(', '), String(y.n)]); if (l.length) pdf.table([{ t: 'VLAN', w: 1 }, { t: 'Name', w: 5 }, { t: 'Switches', w: 1 }], rows(l)); else pdf.para('No VLANs were read.');
    const nets = o.addr ? l3Model(s.id).subnets : []; if (nets.length) { pdf.heading('IP networks'); pdf.table([{ t: 'Network', w: 2 }, { t: 'Interface', w: 2 }, { t: 'Gateway on', w: 4 }], nets.map(x => [x.net + (x.vrf ? ` (${x.vrf})` : ''), [...new Set(x.gws.map(g => g.x.name || g.x.port || ''))].join(', '), x.gws.map(g => `${g.S.hostname} ${g.ip}`).join(', ')])); } }
  if (o.parts.cable) { pdf.heading('Cables'); const l = siteLinks(s.id).map(l => [swById(l.a.sw)?.hostname || '', l.a.port || '', swById(l.b.sw)?.hostname || '', l.b.port || '']).sort((a, b) => a[0].localeCompare(b[0])); if (l.length) pdf.table([{ t: 'Device', w: 3 }, { t: 'Port', w: 2 }, { t: 'Device', w: 3 }, { t: 'Port', w: 2 }], rows(l)); else pdf.para('No cables are drawn.'); }
  if (o.parts.chg) { pdf.heading('Configuration changes, last 90 days'); const from = Date.now() - 90 * 86400e3, l = [];
    for (const x of sws) for (const c of (o.ov || []).find(v => v.dev === revKey(x))?.changes || []) if (new Date(c.at) >= from) l.push([day(c.at), x.hostname, `${c.added} lines added, ${c.removed} removed`]);
    if (l.length) pdf.table([{ t: 'Seen on', w: 1.4 }, { t: 'Switch', w: 3 }, { t: 'Change', w: 4 }], rows(l.sort((a, b) => b[0].localeCompare(a[0])))); else pdf.para('No changes were seen.'); }
  return pdf;
}
