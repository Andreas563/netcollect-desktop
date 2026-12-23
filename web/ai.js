/* ============================== AI report ==============================
   The chosen AI service (Claude, OpenAI, Grok or GitHub Copilot, see PROVIDERS in ai.rs) writes recommendations for one
   site, short or long, with the user's own key. The page only makes a list of codes, counts and
   device types with made-up ids (SW1, SW2…); ai.rs decides what is sent, shows it first and holds the API key. The real
   names are put back here. The answer is untrusted text: it goes through esc() and never becomes a command or a change.
   Kept per site in site.ai: { at, long, service, model, report, names: { SW1: hostname }, checks: { code: meaning }, tokens } */
const AI = { st: null, run: null };   // run: what the running report belongs to { site, long, names, checks, id }
const AI_INS = [ // findings of analyze() have no code: title -> code of ai.rs, '' = not a point for the report
  [/disagree on the root bridge/i, 'rootdisagree'], [/^Root bridge .* not in the inventory/i, 'rootunknown'], [/elected on default priority/i, 'rootdefault'], [/No secondary root/i, 'nosecondroot'],
  [/same or lower priority than the root/i, 'rootties'], [/Mixed spanning-tree protocols|Different spanning-tree modes/i, 'stpmixed'], [/MST region mismatch/i, 'mstmismatch'],
  [/High topology-change count|Topology-change trail/i, 'tchigh'], [/Recent topology change/i, 'tcrecent'], [/used by more than one device/i, 'dupname'], [/virtual IP$/i, 'viavip'], [/^Duplicate IP/i, 'dupip'],
  [/gateway redundancy/i, 'fhrp'], [/gateway on 2\+ switches/i, 'gwnored'], [/OSPF neighbour/i, 'ospf'], [/BGP peer/i, 'bgp'], [/spanning tree is switched off/i, 'stpoff'], [/classic 802\.1D timers/i, 'stpslow'],
  [/boundary\/inconsistent/i, 'stpinconsistent'], [/STP diameter/i, 'diameter'], [/from one side only/i, 'onesided'], [/interface\(s\) need attention/i, 'ifaces'], [/NTP is not synchronised/i, 'ntpsync'],
  [/BPDU filter/i, 'bpdufilter'], [/seen via LLDP but not collected/i, 'notcollected'],
  [/^Root bridge: |blocking port|Layer 3 switch|router\(s\) \/ firewall|different default gateways|no ping reply|No collected data|No switches in this site/i, '']];
const aiCode = it => { if (!it.ins) return it.id.replace(/^[^:]*:/, ''); const x = AI_INS.find(([re]) => re.test(it.ins.title)); return x ? x[1] : null; };
const AI_LVL = { urgent: 'urgent', rec: 'recommended', nice: 'nice to have' }, AI_ORDER = Object.keys(AI_LVL);

/** the list for ai.rs; `names` stays here */
function aiInput(s, { long, note }) {
  const all = siteSw(s.id).filter(x => !x.stub), id = new Map(), names = {}, n = { SW: 0, DEV: 0 }, sug = sugAll(s.id), found = new Map();
  for (const x of all) { const k = !x.kind || x.kind === 'switch' ? 'SW' : 'DEV', a = k + ++n[k]; id.set(x.id, a); names[a] = x.hostname; }
  const add = (it, devs) => {
    const c = aiCode(it); if (c === null) console.warn('AI report: no code for "' + it.title + '"'); if (!c) return;
    const f = found.get(c) || { check: c, lvl: it.lvl, devs: new Set() }; found.set(c, f);
    if (AI_ORDER.indexOf(it.lvl) < AI_ORDER.indexOf(f.lvl)) f.lvl = it.lvl; for (const d of devs) if (id.has(d)) f.devs.add(id.get(d));
  };
  for (const it of sug.siteWide) add(it, it.ins?.who || []);
  for (const [sw, l] of sug.per) for (const it of l) add(it, [sw]);
  const kind = x => ({ router: 'Router', firewall: 'Firewall', ap: 'Access point' }[x.kind] || `${VENDORS[x.vendor] || 'Unknown'} switch`);
  const stp = x => { const m = x.data ? String(stpModeOf(x)?.mode || '') : ''; return /\w/.test(m) ? m : 'unknown'; };
  return { names, input: { long, note, vlans: new Set(all.flatMap(x => Object.keys(x.data?.vlanDefs || {}))).size,
    private: [...new Set([s.name, P.name, ...siteSw(s.id).flatMap(x => [x.hostname, shortName(x.hostname), x.ip, x.data?.serial, x.data?.hostname])].filter(Boolean).map(String))],
    devices: all.map(x => ({ id: id.get(x.id), type: kind(x), model: String(modelName(x) || x.model || x.data?.model || ''), software: String(x.data?.version || ''), spanning_tree: stp(x), root_bridge: sug.ctx.root?.id === x.id, read: !!x.data })),
    findings: [...found.values()].sort((a, b) => AI_ORDER.indexOf(a.lvl) - AI_ORDER.indexOf(b.lvl) || b.devs.size - a.devs.size).map(f => ({ check: f.check, urgency: AI_LVL[f.lvl], devices: [...f.devs] })) } };
}
/** the made-up ids in a text become the names again (plain text: the caller escapes it) */
const aiNames = (r, t) => String(t ?? '').replace(/\b(?:SW|DEV)\d{1,4}\b/g, m => Object.hasOwn(r.names, m) ? r.names[m] : m);
/** the stored answer, checked again: it can come from a project file */
function aiRecs(r) {
  const str = l => (Array.isArray(l) ? l : []).filter(x => typeof x === 'string'), P3 = ['high', 'medium', 'low'];
  return (Array.isArray(r.report?.recommendations) ? r.report.recommendations : []).map(x => ({ ...x, priority: P3.includes(x.priority) ? x.priority : 'low', steps: str(x.steps),
    checks: str(x.checks).filter(c => Object.hasOwn(r.checks || {}, c)).map(c => r.checks[c]), devices: str(x.devices).filter(d => Object.hasOwn(r.names, d)).map(d => r.names[d]) })).sort((a, b) => P3.indexOf(a.priority) - P3.indexOf(b.priority));
}
const AI_AREA = { security: 'Security hardening', optimisation: 'Optimisation', best_practice: 'Best practice', lifecycle: 'Lifecycle' };
const AI_ALL = { good: ['Good', 'ok'], fair: ['Fair', 'warn'], poor: ['Poor', 'crit'] }, AI_PRIO = { high: ['High', 'crit'], medium: ['Medium', 'warn'], low: ['Low', 'info'] };
const aiList = l => (Array.isArray(l) ? l : []).filter(x => typeof x === 'string');
const aiModel = r => { const m = String(r.model || ''), x = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(m), s = String(r.service || ''); return x ? `Claude ${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}.${x[3]}` : m.toLowerCase().includes(s.toLowerCase()) ? m : `${s}, ${m}`; };
const aiWhen = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };

/* ---------- the page ---------- */
/** the chosen service, or null */
const aiSvc = () => AI.st?.providers?.find(x => x.id === AI.st.provider) || null;
/** whose key is it? null when its start tells nothing: then the chosen service counts, and ai.rs checks it again */
const aiKeySvc = k => /^sk-ant-/.test(k) ? 'claude' : /^github_pat_/.test(k) ? 'copilot' : /^xai-/.test(k) ? 'grok' : /^sk-/.test(k) ? 'openai' : null;
async function aiStatus() { AI.st = await api('/api/ai'); return AI.st; }
function renderAi(pg) {
  if (!AI.st) { pg.innerHTML = '<h2>AI report</h2><p class="muted">One moment…</p>'; aiStatus().catch(e => { AI.st = { keyProblem: e.message }; }).then(() => { if (ui.tab === 'aireport') renderMain(); }); return; }
  const s = site(), st = AI.st, r = s.ai?.report ? s.ai : null, got = siteSw(s.id).filter(x => x.data && !x.stub).length, o = (ui.ai ||= { long: false, note: '' }), run = AI.run, v = aiSvc(), call = (action, more) => api('/api/ai', { action, provider: v?.id, ...more }).then(x => { AI.st = x; });
  const svcs = `<div class="row" id="aiPick" role="group" aria-label="AI service">${(st.providers || []).map(x => `<button class="btn${x === v ? ' primary' : ''}" data-ai="${esc(x.id)}" aria-pressed="${x === v}">${esc(x.name)}${x.hasKey ? ' ✓' : ''}</button>`).join('')}</div>`;
  const pick = `<div class="card" style="max-width:760px;margin-bottom:12px"><h3>AI service</h3>${svcs}<p class="muted" style="font-size:12px;margin-bottom:0">A tick means that your key is saved. Each key is sent to its own service only.</p></div>`;
  const keyForm = `<div class="card" id="aiKeyCard" style="max-width:760px"><h3>${!v ? 'Paste your API key' : v.hasKey ? `Replace the ${esc(v.name)} key` : `Add your ${esc(v.name)} key`}</h3>
    <p style="margin-top:0">The AI report works only with your own key. Paste it and it is saved: NETCOLLECT sees which service it belongs to.</p>
    <div class="row"><input type="password" id="aiKey" aria-label="API key" autocomplete="off" spellcheck="false" placeholder="Claude, OpenAI, Grok or GitHub Copilot key" style="flex:1"><button class="btn primary" id="aiKeyPaste">${icon('paste')}<span>Paste key</span></button><button class="btn" id="aiKeySave">Save</button>${v?.hasKey ? '<button class="btn" id="aiKeyBack">Cancel</button>' : ''}</div>
    <p class="muted" style="font-size:12px">Kept encrypted in the vault on this PC, never shown again, and sent to its own service only.</p>
    <h3>Where to make a key</h3>${svcs}
    <p class="muted" id="aiKeyHelp" style="margin-bottom:0">${v ? `Make the key at <b>${esc(v.keyPage)}</b>. ${esc(v.keyHelp)} Tip: make a key only for NETCOLLECT${v.id === 'copilot' ? ' and give it an end date' : ' and set a monthly spending limit on it'}.` : 'Choose a service to see where its key is made.'}</p></div>`;
  const form = v && `<div class="card" style="max-width:760px"><h3>${r ? 'Make a new report' : 'Make a report'}</h3>
    <label class="chk setrow"><input type="radio" name="aiLen" value="0" ${o.long ? '' : 'checked'}><span>Short<div class="muted" style="font-size:12px">The most important points, about two pages</div></span></label>
    <label class="chk setrow"><input type="radio" name="aiLen" value="1" ${o.long ? 'checked' : ''}><span>Long<div class="muted" style="font-size:12px">Every area with steps, risks and a phased plan. Takes longer and costs more</div></span></label>
    <label for="aiNote" style="display:block;margin:10px 0 4px">What should the AI take into account? <span class="muted">(optional)</span></label>
    <textarea id="aiNote" rows="2" maxlength="1000" style="font-family:var(--sans);width:100%" placeholder="For example: a hospital, changes only at night, NIS2 applies. Leave the customer's name out.">${esc(o.note)}</textarea>
    <div class="row" style="margin-top:10px"><button class="btn primary" id="aiPreview" ${got ? '' : 'disabled'}>Show what is sent…</button>${got ? '<span class="muted" style="font-size:12px">Nothing is sent yet</span>' : '<span class="muted">Collect the switches of this site first</span>'}</div>
    <p class="muted" style="font-size:12px;margin-bottom:0">${esc(v.name)} key saved in the vault · <a href="#" id="aiKeyNew">Replace</a> · <a href="#" id="aiKeyDel">Remove</a> · Model <b>${esc(v.model)}</b> · <a href="#" id="aiModelSet">Change</a></p></div>`;
  const busy = run && `<div class="card" id="aiBusy" style="max-width:760px"><h3>${esc(run.service)} is writing the ${run.long ? 'long' : 'short'} report${run.site !== s.id ? ` for ${esc(P.sites.find(x => x.id === run.site)?.name || 'another site')}` : ''}</h3>
    <p style="margin-top:0" id="aiBusyTxt">${aiBusyText()}</p><p class="muted" style="font-size:12px">You can use the other pages meanwhile.</p><button class="btn" id="aiCancel">Cancel</button></div>`;
  pg.innerHTML = `<h2>AI report · ${esc(s.name)}</h2><p class="lead">Recommendations for security hardening, optimisation and best practice, written by AI from the findings of this site. Configurations, logins, names and addresses are never sent.</p>
    ${st.keyProblem ? `<div class="ins warn"><div class="tt">The saved AI keys cannot be read</div><div class="dd">${esc(st.keyProblem)}</div></div>` : ''}
    ${busy || (r && !ui.aiNew ? '' : v?.hasKey && !ui.aiKeyEdit ? pick + form : keyForm)}
    ${r ? aiHtml(r) : ''}`;
  const on = (q, fn) => { const e = $(q, pg); if (e) e.onclick = ev => { ev.preventDefault(); fn(); }; }, fail = e => toast(esc(e.message), { err: true });
  const saveKey = k => {
    k = k.trim(); if (!k) return; const id = aiKeySvc(k) || v?.id; if (!id) return fail(Error('It is not clear which service this key belongs to. Choose the service first.'));
    call('key', { provider: id, key: k }).then(() => call('use', { provider: id })).then(() => { ui.aiKeyEdit = false; toast(`The ${esc(aiSvc().name)} key is saved in the vault.`); renderMain(); }, fail);
  };
  on('#aiKeySave', () => saveKey($('#aiKey', pg).value));
  on('#aiKeyPaste', () => navigator.clipboard.readText().then(saveKey, () => { $('#aiKey', pg).focus(); toast('Press Ctrl+V to paste the key.'); }));
  if ($('#aiKey', pg)) { $('#aiKey', pg).onpaste = e => { const k = e.clipboardData?.getData('text').trim(); if (k && aiKeySvc(k)) { e.preventDefault(); saveKey(k); } }; $('#aiKey', pg).onkeydown = e => { if (e.key === 'Enter') saveKey(e.target.value); }; }
  $$('[data-ai]', pg).forEach(e => e.onclick = () => { ui.aiKeyEdit = false; call('use', { provider: e.dataset.ai }).then(renderMain, fail); });
  on('#aiKeyBack', () => { ui.aiKeyEdit = false; renderMain(); });
  on('#aiKeyNew', () => { ui.aiKeyEdit = true; renderMain(); });
  on('#aiKeyDel', async () => { if (await confirmBox('Remove the API key', `Remove the ${v.name} key from this PC? Reports that are already made stay. To stop the key itself, delete it at ${v.name} too.`, 'Remove', true)) call('key', { key: '' }).then(renderMain, fail); });
  on('#aiModelSet', () => modal({ title: `${v.name} model`, body: `<label for="aiModelIn">Model name</label><input id="aiModelIn" value="${esc(v.model)}" spellcheck="false" autocomplete="off" style="width:100%;margin-top:4px"><p class="muted" style="font-size:12px;margin-bottom:0">The standard is <b>${esc(v.standard)}</b>. Services replace their models now and then: type the name of a newer one here if the standard stops working. Leave it empty for the standard.</p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: () => { call('model', { model: $('#aiModelIn').value }).then(renderMain, fail); } }] }));
  $$('[name=aiLen]', pg).forEach(e => e.onchange = () => { o.long = e.value === '1'; });
  if ($('#aiNote', pg)) $('#aiNote', pg).oninput = e => { o.note = e.target.value; };
  on('#aiPreview', () => aiReview(s, { long: o.long, note: o.note }).catch(fail));
  on('#aiCancel', () => { AI.run = null; api('/api/ai', { action: 'cancel' }).then(x => { AI.st = x; }, fail).then(() => renderMain()); });
  on('#aiNewBtn', () => { ui.aiNew = !ui.aiNew; renderMain(); });
  on('#aiPdf', () => { try { download(`${safeName(s.name)}-ai-report-${new Date(r.at).toISOString().slice(0, 10)}.pdf`, new Blob([aiPdf(s, r).bytes()], { type: 'application/pdf' }), 'application/pdf'); } catch (e) { fail(e); } });
  on('#aiDel', async () => { if (await confirmBox('Delete the report', 'Delete this AI report? A new one costs a new request.', 'Delete', true)) { delete s.ai; save(true); renderMain(); } });
}
const aiBusyText = () => { const s = AI.st || {}; return `${s.chars ? 'Writing' : 'Reading the findings and thinking'}… ${s.seconds || 0} s`; };
function aiHtml(r) {
  const t = x => esc(aiNames(r, x)), rep = r.report, recs = aiRecs(r), all = AI_ALL[rep.overall], ul = l => `<ul style="margin:4px 0;padding-left:20px">${l.map(x => `<li>${t(x)}</li>`).join('')}</ul>`;
  const part = (h, l) => aiList(l).length ? `<div class="card" style="margin-top:12px"><h3>${h}</h3>${ul(aiList(l))}</div>` : '';
  const rec = x => { const p = AI_PRIO[x.priority], many = x.devices.length > 6; return `<div class="ins ${p[1]}"><div class="tt" style="flex-wrap:wrap"><span class="badge ${p[1]}">${p[0]}</span><span>${t(x.title)}</span></div>
      <div class="muted" style="font-size:12px;margin-top:3px">${esc(AI_AREA[x.area] || 'Best practice')} · ${{ small: 'small', medium: 'medium', large: 'large' }[x.effort] || 'unknown'} effort · ${x.checks.length ? 'found in this network' : '<b>general advice, not measured here</b>'}</div>
      <p style="margin:8px 0">${t(x.why)}</p>${x.steps.length ? ul(x.steps) : ''}${x.risk ? `<div class="dd"><b>Risk of the change:</b> ${t(x.risk)}</div>` : ''}
      ${x.checks.length ? `<div class="dd"><b>Based on:</b> ${esc(x.checks.join('; '))}</div>` : ''}${x.devices.length ? `<div class="dd"><b>Devices:</b> ${esc(x.devices.slice(0, 6).join(', '))}${many ? ` and ${x.devices.length - 6} more` : ''}</div>` : ''}</div>`; };
  return `<div id="aiReport" style="max-width:980px;margin-top:14px"><div class="row" style="margin-bottom:10px"><b>${r.long ? 'Long' : 'Short'} report</b><span class="muted">${esc(aiWhen(r.at))}</span>
      <span style="margin-left:auto"></span><button class="btn primary sm" id="aiPdf">Save as PDF</button>${AI.run ? '' : `<button class="btn sm" id="aiNewBtn">${ui.aiNew ? 'Hide the form' : 'New report…'}</button>`}<button class="btn sm ghost" id="aiDel">Delete</button></div>
    <div class="ins info"><div class="dd" style="margin:0">Written by AI (${esc(aiModel(r))}) and it can be wrong. Check a point before you act on it. The commands under Suggestions come from NETCOLLECT itself.</div></div>
    <div class="card"><h3>Summary ${all ? `<span class="badge ${all[1]}">${all[0]}</span>` : ''}</h3><p style="margin:0;white-space:pre-line">${t(rep.summary)}</p></div>
    <h3 style="margin:16px 0 8px">Recommendations (${recs.length})</h3>${recs.map(rec).join('')}
    ${part('Next steps', rep.next_steps)}${part('What is already good', rep.strengths)}${part('Not measured, worth checking', rep.gaps)}</div>`;
}
/** shows exactly what leaves the PC; only this text can be sent */
async function aiReview(s, o) {
  await sugLoadCfgs(s.id);
  const svc = aiSvc(), { names, input } = aiInput(s, o), v = await api('/api/ai', { action: 'preview', provider: svc.id, input });
  const map = Object.entries(names).map(([a, n]) => `${a} = ${n}`).join('\n');
  modal({ title: `This is sent to ${svc.company}`, width: 860, body: `<p style="margin-top:0">This text and nothing else about your network. Devices have made-up ids, and the names are put back on this PC.</p>
    <pre id="aiText" class="cli" style="max-height:44vh;overflow:auto;white-space:pre-wrap">${esc(v.text)}</pre>
    <details style="margin-top:8px"><summary>Fixed instructions that go with it</summary><pre class="cli" style="max-height:30vh;overflow:auto;white-space:pre-wrap">${esc(v.rules)}</pre></details>
    <details style="margin-top:4px"><summary>Which device is which (stays on this PC)</summary><pre class="cli" style="max-height:30vh;overflow:auto">${esc(map)}</pre></details>
    <p class="muted" style="font-size:12px;margin-bottom:0">It goes to ${esc(svc.host)}${svc.id === 'copilot' ? ', which adds its own instructions, the date, the type of operating system and the name of an empty temporary folder' : ' over HTTPS'}. Model: ${esc(v.model)}. ${esc(svc.keeps)} Check with the customer if your agreement does not allow that.</p>`,
    buttons: [{ label: 'Cancel' }, { label: `Send to ${svc.name}`, cls: 'primary', onClick: () => {
      const checks = Object.fromEntries([...v.text.matchAll(/"check":"([a-z0-9]+)","meaning":"([^"]+)"/g)].map(m => [m[1], m[2]]));
      api('/api/ai', { action: 'run', provider: svc.id, input, sha: v.sha }).then(x => { AI.run = { site: s.id, service: svc.name, long: o.long, names, checks, id: x.id }; AI.st = { ...AI.st, chars: 0, seconds: 0 }; ui.aiNew = false; if (ui.tab === 'aireport') renderMain(); aiPoll(); }, e => toast(esc(e.message), { err: true }));
    } }] });
}
async function aiPoll() {
  for (let miss = 0; AI.run;) {
    await new Promise(r => setTimeout(r, 1000)); const run = AI.run; if (!run) return;
    let st; try { st = await aiStatus(); miss = 0; } catch (e) { if (++miss < 5) continue; st = { id: run.id, phase: 'error', error: e.message }; }
    if (AI.run !== run) return;
    if (st.id === run.id && st.phase === 'running') { const e = $('#aiBusyTxt'); if (e) e.textContent = aiBusyText(); continue; }
    AI.run = null; const s = P.sites.find(x => x.id === run.site), v = st.id === run.id && st.phase === 'done' ? st.result : null;
    if (v && s) { s.ai = { at: new Date().toISOString(), long: run.long, service: run.service, model: v.model, report: v.report, names: run.names, checks: run.checks, tokens: [v.tokensIn, v.tokensOut] }; save(true); toast(`The AI report for ${esc(s.name)} is ready.`, ui.tab === 'aireport' ? {} : { action: 'Show', ms: 12000, onAction: () => { P.activeSiteId = s.id; go('aireport'); } }); }
    else if (!v) toast(esc(st.error || 'The AI report was stopped.'), { err: true, ms: 9000 });
    if (ui.tab === 'aireport') renderMain();
  }
}
function aiPdf(s, r) {
  const t = x => aiNames(r, x), rep = r.report, recs = aiRecs(r), day = new Date(r.at).toISOString().slice(0, 10), all = AI_ALL[rep.overall];
  const pdf = new Pdf({ title: `Network recommendations – ${s.name}`, foot: `${s.name} · Network recommendations · ${day} · Confidential` }), M = pdf.M, grey = { color: '#56677a' };
  pdf.page(); pdf.box(0, 0, pdf.cur.w, 8, '#1f8f83'); pdf.y = 92; pdf.text(M, pdf.y, 'NETWORK RECOMMENDATIONS', { size: 10, bold: true, color: '#1f8f83' }); pdf.y += 14;
  for (const l of pdfWrap(s.name, 28, true, pdf.w)) { pdf.text(M, pdf.y + 26, l, { size: 28, bold: true }); pdf.y += 34; }
  pdf.y += 8; pdf.para(`${day}${all ? ` · Overall: ${all[0]}` : ''} · ${recs.length} recommendations`, { size: 11, ...grey });
  pdf.para(`Written by AI (${aiModel(r)}) from measured findings. Have an engineer check each point before a change is made.`, grey);
  pdf.heading('Summary'); for (const l of t(rep.summary).split('\n').filter(Boolean)) pdf.para(l, { size: 10.5 });
  pdf.heading('Recommendations');
  recs.forEach((x, i) => { pdf.need(80); pdf.y += 4; pdf.para(`${i + 1}. ${t(x.title)}`, { size: 11.5, bold: true });
    pdf.para(`${AI_PRIO[x.priority][0]} priority · ${AI_AREA[x.area] || 'Best practice'} · ${x.checks.length ? 'found in this network' : 'general advice, not measured'}`, { size: 8.5, color: { high: '#b3261e', medium: '#8a5a00', low: '#33414f' }[x.priority] });
    pdf.para(t(x.why)); for (const y of x.steps) pdf.para('•  ' + t(y)); if (x.risk) pdf.para('Risk of the change: ' + t(x.risk), grey);
    if (x.checks.length) pdf.para('Based on: ' + x.checks.join('; '), { size: 8.5, ...grey }); if (x.devices.length) pdf.para('Devices: ' + x.devices.join(', '), { size: 8.5, ...grey }); });
  for (const [h, l] of [['Next steps', rep.next_steps], ['What is already good', rep.strengths], ['Not measured, worth checking', rep.gaps]]) if (aiList(l).length) { pdf.heading(h); for (const x of aiList(l)) pdf.para('•  ' + t(x)); }
  return pdf;
}
if (typeof module !== 'undefined') module.exports = { AI_INS, aiCode, aiNames, aiRecs };
