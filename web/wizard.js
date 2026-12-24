/* ============================== Install wizard: one page for everything that is sent to switches ==============================
   One view: tick what to do (pending changes from Devices / Suggestions, add VLANs, custom commands, clear statistics,
   update firmware), pick the switches, read and (if you like) edit the exact commands per switch, then review once and
   approve (tick + type the number of switches). The job log (between the options and the
   switches, folded until a run starts) shows live what the program sends and reads.

   The run, per switch (edge switches first):
     1 · configuration (pending changes + VLANs + custom commands, one change, kind "config" in change.rs):
         connect → pre-check (the switch must still be as collected) → save → arm rollback → apply → log in again →
         post-check (every change in place, no VLAN lost on ports that were not part of it, LLDP neighbours and the
         spanning-tree root unchanged) → cancel the rollback and save
     2 · clear statistics (kind "resetstats": counters only, exactly the backend's own list)
     3 · firmware (read-only check of every switch, the program generates the commands, you approve them, then it runs)
   The backend keeps its own guards on every line (deny list, access-change lock, rollback timer); switches managed by a
   FortiGate are never changed. */

const WIZ_PARTS = [['pending', 'Pending changes'], ['vlans', 'Add VLANs'], ['custom', 'Custom commands'], ['stats', 'Clear statistics'], ['fw', 'Update firmware']];
function wizSt() {
  ui.wiz ||= { do: { pending: true, vlans: false, custom: false, stats: false, fw: false }, vlans: [{ id: '', name: '' }], aps: false,
    custom: { all: '' }, edit: {}, sel: {}, excl: {}, rollback: 10, saveAfter: true, batch: 1, continueOnFail: false, open: {}, run: null, log: [], logOpen: false, logAt: null, rank: null };
  return ui.wiz;
}
const wizRunning = () => wizSt().run?.state === 'running';
const wizRedraw = () => { if (ui.tab === 'push') keepScroll(renderMain); };
function wizLog(m) {
  const st = wizSt();
  st.log.push(`${new Date().toLocaleTimeString()}  ${m}`);
  if (st.log.length > 4000) st.log.splice(0, st.log.length - 4000);
  const el = $('#wzLog'); if (el) { const end = el.scrollHeight - el.scrollTop - el.clientHeight < 40; el.textContent = st.log.join('\n'); if (end) el.scrollTop = el.scrollHeight; }
}

/** the lines of a text box that are sent: empty lines and notes ('!' and, on FortiSwitch, '#') are left out */
const wizLines = (txt, vendor) => String(txt || '').split(/\r?\n/).map(l => l.replace(/\s+$/, '')).filter(l => l.trim() && !/^\s*!/.test(l) && !(vendor === 'fortinet' && /^\s*#/.test(l)));
/** VLAN commands as configuration-mode lines (the engine enters and leaves configuration mode itself) */
// the change engine enters and leaves config mode itself, so the plan's own wrapper lines are dropped (Comware: system-view ... return)
const wizVlanLines = p => p.vendor === 'fortinet' ? p.cmds.slice() : p.cmds.filter((l, i, a) => !((i === 0 && /^(configure( terminal)?|system-view)$/.test(l)) || (i === a.length - 1 && /^(end|return)$/.test(l))));
/** the custom commands that go to this switch: the block for all switches, then the block for its vendor */
const wizCustom = (st, S) => st.do.custom ? [...wizLines(st.custom.all, S.vendor), ...wizLines(st.custom[S.vendor], S.vendor)] : [];

/** port keys named in configuration lines (interface / edit / tagged / untagged): those ports may change on purpose */
function wizTouched(lines, vendor) {
  const out = new Set();
  const expand = t => { const m = t.match(/^(.*?)(\d+)-(?:\1)?(\d+)$/); if (!m || +m[3] < +m[2] || +m[3] - +m[2] > 200) return [t]; const r = []; for (let i = +m[2]; i <= +m[3]; i++) r.push(m[1] + i); return r; };
  let ctx = '';
  for (const raw of lines) {
    const l = raw.trim();
    if (vendor === 'fortinet') {
      if (/^config\s/.test(l)) ctx = l;
      else if (/^edit\s/.test(l) && /switch (interface|physical-port)/.test(ctx)) out.add(Parser.normPort(l.slice(5).replace(/"/g, '').trim()));
      continue;
    }
    let m = l.match(/^(?:no\s+)?interface\s+(?!range\b)(.+)$/i);
    if (m) { m[1].split(',').forEach(t => expand(t.trim()).forEach(x => out.add(Parser.normPort(x)))); continue; }
    m = l.match(/^(?:no\s+)?(?:tagged|untagged)\s+(.+)$/i) || l.match(/^(?:no\s+)?(?:aaa port-access authenticator|spanning-tree)\s+([A-Za-z]*\d[\w/,\-]*)/i);
    if (m && vendor === 'aruba') m[1].split(',').forEach(t => expand(t.trim()).forEach(x => out.add(Parser.normPort(x))));
  }
  return [...out];
}

/** everything that would be done on one switch with the current choices */
function wizPlan(S, st, vlans, vlErrs) {
  const p = { S, vendor: S.vendor, os: pushOs(S), hostname: S.hostname, ip: S.ip, pend: null, vl: null, vlNote: '', custom: [], stats: false, fw: false,
    gen: [], lines: [], tail: 0, ipAfter: '', hostnameAfter: '', setClock: false, saveOnly: false, edited: false, stale: false, cfgBlock: [], warn: [], info: [], note: [] };
  p.locked = devLocked(S);
  if (p.locked) return p;
  const cfgOk = chgOk(S);
  // pending changes from Devices / Suggestions
  const items = st.do.pending ? pendFor(S) : [];
  if (items.length) {
    if (!cfgOk) p.cfgBlock.push(`pending changes can only be pushed to ${CHG_WHO}`);
    else {
      p.pend = chgPlan(S, items);
      p.cfgBlock.push(...p.pend.block);
      p.warn.push(...p.pend.warn); p.info.push(...p.pend.info);
      Object.assign(p, { ipAfter: p.pend.ipAfter, tail: p.pend.ipAfter ? p.pend.tail || 0 : 0, setClock: !!p.pend.setClock, saveOnly: !!p.pend.saveOnly, hostnameAfter: p.pend.hostnameAfter, hostname: p.pend.hostname });
    }
  }
  // VLANs
  if (st.do.vlans && vlans.length && !vlErrs.length) {
    if (!cfgOk && !PUSH_VENDORS.includes(S.vendor)) p.vlNote = 'VLANs are not added on this device type';
    else if (!cfgOk) p.vlNote = 'collect this switch first';
    else {
      const v = pushPlanFor(S, S.data, vlans, { aps: st.aps, excl: st.excl });
      const real = v.block.filter(b => b !== 'nothing to do');
      if (real.length) p.vlNote = 'cannot add the VLANs: ' + real.join('; ');
      else if (v.create.length || v.ports.length) { p.vl = v; p.vlans = vlans; p.vlOpts = { aps: st.aps, excl: { ...st.excl } }; p.warn.push(...v.warn.map(t => ({ sev: 'warn', t }))); }
      else p.vlNote = 'VLANs: nothing to do – ' + (v.same.length ? `VLAN ${v.same.join(', ')} already exists with this name` : 'every port carries them already');
      p.vlView = v;
    }
  }
  // custom commands
  p.custom = cfgOk ? wizCustom(st, S) : [];
  if (st.do.custom && !cfgOk && wizCustom(st, S).length) p.note.push(`custom commands go to ${CHG_WHO} only`);
  if (p.custom.length) p.warn.push({ sev: 'warn', t: `Custom commands: ${p.custom.length} line(s) sent as written – read them before you approve.` });
  // the configuration lines: VLANs, pending changes, custom commands; a management-IP move always stays last
  const pl = p.pend && !p.pend.block.length ? p.pend.lines : [], cut = pl.length - p.tail;
  p.gen = [...(p.vl ? wizVlanLines(p.vl) : []), ...pl.slice(0, cut), ...p.custom, ...pl.slice(cut)];
  const ed = st.edit[S.id];
  if (ed && cfgOk) {
    p.edited = true;
    p.stale = ed.base !== p.gen.join('\n');
    p.lines = wizLines(ed.text, S.vendor);
    if (p.tail && p.lines.slice(-p.tail).join('\n') !== pl.slice(cut).join('\n')) p.cfgBlock.push(`the last ${p.tail} line(s) move the management IP and must stay at the end, unchanged – reset the commands or move them back`);
    if (p.lines.some(l => l.length > 400)) p.cfgBlock.push('a command line is longer than 400 characters');
  } else p.lines = p.gen;
  // clear statistics, firmware
  p.stats = st.do.stats && resetStatsOk(S);
  if (st.do.stats && !p.stats) p.note.push('clear statistics: Cisco, ArubaOS-Switch and AOS-CX only');
  p.fw = st.do.fw && fwOk(S);
  if (st.do.fw && !p.fw) p.note.push('firmware: ArubaOS-Switch, AOS-CX and Cisco IOS / IOS-XE only');
  p.cfg = !p.cfgBlock.length && (p.lines.length > 0 || p.setClock || p.saveOnly);
  p.can = p.cfg || p.stats || p.fw;
  return p;
}

/* ---------- the page ---------- */
function renderPush(pg) {
  const st = wizSt(), running = wizRunning();
  const { vlans, errs } = pushVlans(st.vlans);
  const all = pushOrder(siteSw().filter(s => (!s.kind || s.kind === 'switch') && (s.data || pendFor(s).length) && !s.stub));
  const plans = all.map(S => wizPlan(S, st, vlans, errs));
  for (const p of plans) if (st.sel[p.S.id] === undefined) st.sel[p.S.id] = !!(p.pend && p.can);
  const sel = plans.filter(p => st.sel[p.S.id] && p.can);
  // the list: the selected switches first, then those with something to do, then the rest - each edge first, as they are pushed (sel keeps
  // the push order). A tick does not move rows, so the next click never lands on another switch; choosing what to do, All / None, a run
  // and opening the page sort again (st.rank = null)
  const rank = p => sel.includes(p) ? 0 : p.can ? 1 : 2;
  if (!st.rank) st.rank = new Map(plans.map(p => [p.S.id, rank(p)]));
  const list = [...plans].sort((a, b) => (st.rank.get(a.S.id) ?? rank(a)) - (st.rank.get(b.S.id) ?? rank(b)));
  const names = sel.map(p => p.S.hostname || p.S.ip), NAMES = 8;
  const nPend = pendSite().length;
  const vendors = [...new Set(all.filter(chgOk).map(s => s.vendor))];
  const R = id => st.run?.sw?.[id];
  const STEP = { queued: 'waiting', connecting: 'connecting', 'pre-check': 'pre-check', save: 'saving', arm: 'arming rollback', apply: 'applying', reconnect: 'logging in again', 'post-check': 'post-check', confirm: 'confirming', stats: 'clearing statistics', cfgok: 'configuration done', fw: 'firmware', done: '✓ done', failed: '✕ failed', skipped: 'skipped', stopped: 'stopped' };
  const chip = (t, c = '') => `<span class="badge ${c}" style="margin:0 4px 2px 0">${t}</span>`;
  const dis = running ? 'disabled' : '';

  const partBody = {
    pending: () => nPend ? `<div class="muted" style="font-size:12.5px">${nPend} change(s) made in <a href="#" data-wzgo="switches">Devices</a> or Suggestions wait for ${new Set(pendSite().map(x => x.swId)).size} switch(es). They are listed per switch below – discard one there.</div>
        <div class="row" style="margin-top:6px"><button class="btn sm ghost danger" id="wzDropAll" ${dis}>Discard all pending changes</button></div>`
      : '<div class="muted" style="font-size:12.5px">No pending changes. Change interfaces, a hostname or the management IP in <a href="#" data-wzgo="switches">Devices</a>, or add a fix from Suggestions.</div>',
    vlans: () => `<table class="t" style="width:auto;margin-top:4px"><thead><tr><th>VLAN ID</th><th>Name</th><th></th></tr></thead><tbody>
        ${st.vlans.map((v, i) => `<tr><td><input type="text" data-wzv="${i}" value="${esc(v.id)}" style="width:80px" placeholder="e.g. 120" ${dis}></td><td><input type="text" data-wzn="${i}" value="${esc(v.name)}" style="width:190px" placeholder="e.g. GUEST-WIFI" ${dis}></td><td>${st.vlans.length > 1 && !running ? `<button class="btn sm ghost" data-wzdel="${i}">✕</button>` : ''}</td></tr>`).join('')}
        </tbody></table>
        ${!running ? '<button class="btn sm" id="wzAddV" style="margin-top:6px">+ VLAN</button>' : ''}
        ${errs.length ? `<div style="color:var(--red);margin-top:6px">${errs.map(esc).join('<br>')}</div>` : ''}
        <div class="muted" style="font-size:12px;margin-top:6px">Created on every selected switch and added to ports that already are trunks to other switches (from the cables / LLDP). Existing VLANs stay; access ports are never turned into trunks; a VLAN that exists with the same name is not sent again.</div>
        <label class="chk" style="margin-top:4px"><input type="checkbox" id="wzAps" ${st.aps ? 'checked' : ''} ${dis}> Also tag on access point ports (only ports that already are trunks)</label>`,
    custom: () => `<div class="muted" style="font-size:12px;margin:2px 0 6px">Configuration-mode lines, sent as written after the other changes (NETCOLLECT enters configuration mode, saves, arms the rollback and checks the switch afterwards). Lines starting with <span class="mono">!</span> are notes. To change the lines for one switch only, use <b>Edit commands</b> on that switch.</div>
        <label style="font-weight:600;font-size:12.5px">All selected switches</label>
        <textarea data-wzc="all" rows="4" spellcheck="false" style="width:100%;font-family:var(--mono);font-size:12px" placeholder="e.g.&#10;ntp server 10.0.0.1&#10;snmp-server location Building A" ${dis}>${esc(st.custom.all || '')}</textarea>
        ${vendors.length > 1 ? vendors.map(v => `<label style="font-weight:600;font-size:12.5px;display:block;margin-top:6px">Only ${esc(VENDORS[v] || v)} switches</label>
          <textarea data-wzc="${v}" rows="2" spellcheck="false" style="width:100%;font-family:var(--mono);font-size:12px" placeholder="${v === 'fortinet' ? 'config system ntp&#10;set ntpsync enable&#10;end' : ''}" ${dis}>${esc(st.custom[v] || '')}</textarea>`).join('') : ''}`,
    stats: () => '<div class="muted" style="font-size:12.5px">Zeroes the interface and spanning-tree counters after the configuration changes, so you get a fresh view to find bad ports and rogue switches. Counters only: no configuration change, nothing is saved. Each switch is read again afterwards (read-only). Cisco IOS / NX-OS, ArubaOS-Switch and AOS-CX.</div>',
    fw: () => `<div class="muted" style="font-size:12.5px;margin-bottom:6px">Runs last. The image goes into the bank / file the switch is <b>not</b> running from. NETCOLLECT first reads each switch (read-only), generates the exact commands, and you approve those before anything is copied. ArubaOS-Switch, AOS-CX and Cisco IOS / IOS-XE.</div>
        <div class="row" style="gap:6px"><button class="btn sm" id="wzFwPick" ${dis}>Choose image…</button><input type="text" id="wzFwPath" placeholder="or paste the full path of the .swi / .bin file" style="flex:1" value="${esc(FW.image?.path || '')}" ${dis}></div>
        <div style="font-size:12px;margin-top:4px" id="wzFwImg">${FW.image ? `<b>${esc(FW.image.label)}</b> · <span class="mono">${esc(FW.image.name)} · ${fwMB(FW.image.size)} · MD5 ${esc(FW.image.md5)}</span>` : '<span class="muted">No image chosen.</span>'}</div>
        <div class="row" style="gap:10px;margin-top:6px;flex-wrap:wrap;align-items:center"><label>Transfer <select id="wzFwM" ${dis}>${[['tftp', 'NETCOLLECT TFTP server'], ['push', 'SCP upload from this PC'], ['ext', 'Your own server']].map(([k, l]) => `<option value="${k}" ${FW.method === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="chk"><input type="checkbox" id="wzFwReboot" ${FW.reboot ? 'checked' : ''} ${dis}> Reboot into it (one at a time)</label>
          <label class="chk"><input type="checkbox" id="wzFwDown" ${FW.allowDowngrade ? 'checked' : ''} ${dis}> Allow downgrade</label>
          <label class="chk"><input type="checkbox" id="wzFwClean" ${FW.cleanInactive ? 'checked' : ''} ${dis}> IOS-XE: install remove inactive</label></div>
        ${FW.method === 'ext' ? `<div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap"><select id="wzFwProto" ${dis}>${[['tftp', 'TFTP'], ['sftp', 'SFTP'], ['ftp', 'FTP'], ['scp', 'SCP']].map(([k, l]) => `<option value="${k}" ${FW.proto === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <input type="text" id="wzFwHost" value="${esc(FW.host)}" placeholder="server IP" style="width:120px;font-family:var(--mono)" ${dis}><input type="text" id="wzFwUser" value="${esc(FW.user)}" placeholder="user (not TFTP)" style="width:120px" ${dis}><input type="text" id="wzFwSrv" value="${esc(FW.path)}" placeholder="file on the server" style="flex:1;font-family:var(--mono)" ${dis}></div>` : ''}
        <div id="wzFwFw" style="margin-top:6px"></div>`,
  };

  const rowParts = p => {
    const S = p.S, out = [];
    if (p.locked) return `<div>${chip('🔒 FortiGate managed', 'warn')} <span class="muted">${esc(p.locked)} Nothing is pushed to it.</span></div>`;
    for (const b of p.cfgBlock) out.push(`<div>${chip('cannot push', 'warn')} ${esc(b)}</div>`);
    if (p.pend) out.push(`<div style="margin-bottom:4px">${chip(`${p.pend.items.length} pending`, 'warn')}<ul style="margin:2px 0 0 18px;padding:0;font-size:12.5px">${p.pend.items.map(it => `<li>${esc(it.type === 'port' ? portBase(S, S.data, it.key).name + ' – ' : '')}${esc(PEND_TXT(it))} ${running ? '' : `<a href="#" data-wzdrop="${it.id}" title="Discard this change" style="color:var(--red)">discard</a>`}</li>`).join('')}</ul></div>`);
    if (p.vlView && (p.vl || p.vlView.skipped.some(x => x.reason === 'unticked by you'))) {
      const v = p.vlView;
      out.push(`<div style="margin-bottom:4px">${chip('VLANs', 'info')}${pushCreateHtml(v)}${v.ports.map(x => `<div title="${esc(x.why)}"><label style="cursor:pointer;font-size:12.5px"><input type="checkbox" data-wzport="${S.id}|${x.key}" checked ${dis} style="vertical-align:middle;width:auto;margin:0 4px 0 0"> <span class="mono">${esc(x.ifName)}</span> → ${esc(x.nb || '')} ${x.kind === 'ap' ? pbadge('AP', 'info') : ''}</label>${pushPortHtml(x)}</div>`).join('')}
        ${v.skipped.length ? `<details style="font-size:12px;margin-left:4px"><summary class="muted">${v.skipped.length} port(s) not changed</summary>${v.skipped.map(x => `<div>${x.reason === 'unticked by you' ? `<label style="cursor:pointer"><input type="checkbox" data-wzport="${S.id}|${x.key}" ${dis} style="vertical-align:middle;width:auto;margin:0 4px 0 0"> ` : ''}<span class="mono">${esc(x.ifName)}</span> → ${esc(x.nb || '')}: <span class="muted">${esc(x.reason)}${x.now ? ` (now: ${esc(x.now)})` : ''}</span>${x.reason === 'unticked by you' ? '</label>' : ''}</div>`).join('')}</details>` : ''}</div>`);
    }
    if (p.vlNote) out.push(`<div class="muted" style="font-size:12px">${esc(p.vlNote)}</div>`);
    if (p.custom.length) out.push(`<div>${chip(`custom · ${p.custom.length} line(s)`, 'info')}</div>`);
    if (p.stats || p.fw) out.push(`<div>${p.stats ? chip('clear statistics', 'info') : ''}${p.fw ? chip(`firmware${FW.image ? ' → ' + esc(FW.image.label) : ''}`, 'info') : ''}</div>`);
    if (p.edited) out.push(`<div>${chip('commands edited', 'warn')}${p.stale ? '<span style="color:var(--amber);font-size:12px">The generated commands changed since you edited them – check them or reset.</span>' : ''}</div>`);
    for (const t of p.note) out.push(`<div class="muted" style="font-size:12px">${esc(t)}</div>`);
    return out.join('') || '<span class="muted">nothing to do</span>';
  };

  const r = st.run;
  pg.innerHTML = `<div class="wz">
      <h2 style="margin-bottom:4px">Install wizard · ${esc(site().name)}</h2>
      <div style="border:1px solid var(--amber);border-radius:10px;padding:8px 12px;margin:6px 0 12px;font-size:13px">
        <b style="color:var(--amber)">This page changes switches.</b> Nothing is sent until you have reviewed every line for every switch, ticked that you read them and typed the number of switches. Each switch: read it again and compare → save → arm an automatic rollback → apply → log in again → check → cancel the rollback and save. Switches managed by a FortiGate are never changed.</div>
      ${!APP ? '<p class="muted">Pushing needs the desktop program.</p>' : ''}
      <div class="card"><h3 style="margin-top:0">1 · What to do</h3>
        ${WIZ_PARTS.map(([k, l]) => `<div class="wz-part ${st.do[k] ? 'on' : ''}"><label class="chk wz-ph"><input type="checkbox" data-wzdo="${k}" ${st.do[k] ? 'checked' : ''} ${dis}> <b>${l}</b>${k === 'pending' && nPend ? ` <span class="badge warn">${nPend}</span>` : ''}</label>
          ${st.do[k] ? `<div class="wz-pb">${partBody[k]()}</div>` : ''}</div>`).join('')}
      </div>
      <div class="card" style="margin-top:12px"><h3 style="margin-top:0">2 · Options</h3>
        <div class="row" style="gap:14px;flex-wrap:wrap;align-items:center">
          <label>Automatic rollback <select id="wzRb" ${dis}>${[0, 5, 10, 15, 20, 30].map(m => `<option value="${m}" ${+st.rollback === m ? 'selected' : ''}>${m ? m + ' min' : 'off (not recommended)'}</option>`).join('')}</select></label>
          <label class="chk"><input type="checkbox" id="wzSave" ${st.saveAfter ? 'checked' : ''} ${dis}> Save the configuration after a successful check</label>
          <label>Push <input type="number" id="wzBatch" min="1" max="99" value="${Math.max(1, +st.batch || 1)}" style="width:52px" ${dis}> switch(es) at a time</label>
          <label class="chk"><input type="checkbox" id="wzCont" ${st.continueOnFail ? 'checked' : ''} ${dis}> Continue to the next switch if one fails</label></div>
        <div class="muted" style="font-size:12px;margin-top:4px">IOS / ProVision reload with the configuration saved just before the change, AOS-CX restores its checkpoint, FortiSwitch reverts to the saved configuration, NX-OS rolls back a checkpoint while connected. A switch that fails is rolled back on its own; with “continue” off no new switch is started after a failure.</div>
      </div>
      <details class="card wz-log" id="wzLogBox" ${st.logOpen ? 'open' : ''}><summary><h3>Job log</h3>${running ? '<span class="badge ok">running</span>' : r ? `<span class="badge ${r.fail ? 'warn' : 'ok'}">${esc(r.state)}</span>` : ''}<span class="muted">${st.log.length ? '' : 'opens by itself when an install starts'}</span></summary>
        <div class="row" style="margin:8px 0"><span class="muted" style="font-size:12px;flex:1">Every command sent to a switch and every check, live. The full audit log of each change is under Change logs.</span><button class="btn sm ghost" id="wzLogCopy" title="Copy the log">Copy</button><button class="btn sm ghost" id="wzLogClr" ${running ? 'disabled' : ''}>Clear</button></div>
        <pre class="cli" id="wzLog">${esc(st.log.join('\n'))}</pre>
      </details>
      <h3 class="tch">3 · Switches <span class="muted" style="font-weight:400">(selected first, then edge first)</span></h3>
      <div class="row pbar" style="gap:8px;flex-wrap:wrap;align-items:center">
        ${running ? '<button class="btn danger" id="wzStop">Stop (let running switches finish)</button>' : `<button class="btn primary" id="wzGo" ${sel.length && APP ? '' : 'disabled'}>Review and push ${sel.length} switch${sel.length === 1 ? '' : 'es'}…</button>`}
        <button class="btn ghost" id="wzLogs">Change logs</button>
        ${APP ? `<button class="btn ghost" id="wzPing" title="A separate window that pings every switch of the site in the background until you close it">Ping window${PINGRUN.st?.running ? ' <span class="badge ok">running</span>' : ''}</button>` : ''}
        <span style="flex:1"></span>
        ${!running ? '<button class="btn sm" id="wzAll">Select all that can be pushed</button><button class="btn sm ghost" id="wzNone">None</button>' : ''}
        <span class="muted">${sel.length} selected</span>
        ${sel.length ? `<div class="wz-names" title="${esc(names.join(', '))}"><b>${running ? 'Selected' : 'Will be changed'}:</b> ${names.slice(0, NAMES).map(n => `<span class="badge info">${esc(n)}</span>`).join(' ')}${names.length > NAMES ? ` <span class="muted">+ ${names.length - NAMES} more</span>` : ''}</div>` : ''}</div>
      <div class="tbl-wrap pushwrap"><table class="t pushtbl"><thead><tr><th></th><th>#</th><th>Switch</th><th>Changes</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((p, i) => { const S = p.S, q = R(S.id);
        return `<tr class="${sel.includes(p) ? '' : 'wz-off'}"${q?.state === 'failed' ? ' style="background:color-mix(in srgb,var(--red) 9%,transparent)"' : q?.state === 'done' ? ' style="background:color-mix(in srgb,var(--green) 7%,transparent)"' : ''}>
          <td><input type="checkbox" style="width:auto" data-wzsel="${S.id}" ${st.sel[S.id] && p.can ? 'checked' : ''} ${!p.can || running ? 'disabled' : ''}></td><td>${i + 1}</td>
          <td class="wz-sw">${swLink(S)}<div class="mono muted" style="font-size:12px">${esc(S.ip || '')}</div><div class="muted" style="font-size:12px">${esc(p.os === 'nxos' ? 'Cisco NX-OS' : VENDORS[S.vendor] || S.vendor || '')}</div></td>
          <td class="wz-what">${rowParts(p)}${p.warn.filter(w => w.sev === 'crit').map(w => `<div style="color:var(--red);font-size:12px">⚠ ${esc(w.t)}</div>`).join('')}</td>
          <td style="font-size:12px;min-width:110px">${q ? `<b>${esc(STEP[q.state] || q.state)}</b>${q.msg ? `<div class="muted">${esc(q.msg)}</div>` : ''}` : ''}</td>
          <td class="wz-act">${chgOk(S) ? `<button class="btn sm ${st.open[S.id] ? 'on' : 'ghost'}" data-wzcmd="${S.id}">Edit commands</button>` : ''}${S.ip ? ` <button class="btn sm ghost" data-wzssh="${S.id}" title="Open an SSH session to this switch – for troubleshooting">SSH</button>` : ''}${APP && S.ip ? ` <button class="btn sm ghost" data-wzcol="${S.id}" title="Collect this switch again (read-only)">⟳</button>` : ''}</td></tr>
          ${st.open[S.id] && chgOk(S) ? `<tr><td></td><td colspan="5"><div class="wz-ed">
            <div class="row" style="gap:8px;align-items:center;margin-bottom:4px"><b>Configuration lines for ${esc(S.hostname)}</b><span class="muted" style="font-size:12px">sent inside configuration mode, in this order · lines starting with ! are notes</span><span style="flex:1"></span>
              <button class="btn sm ghost" data-wzreset="${S.id}" ${p.edited && !running ? '' : 'disabled'}>Reset to generated</button></div>
            <textarea data-wzedit="${S.id}" rows="${Math.min(24, Math.max(6, p.lines.length + 2))}" spellcheck="false" style="width:100%;font-family:var(--mono);font-size:12px" ${dis}>${esc(st.edit[S.id]?.text ?? p.gen.join('\n'))}</textarea>
            <div class="muted" style="font-size:12px">Add your own lines or change the generated ones. Edited commands are sent as written: the program still checks that the switch is reachable afterwards, that ports you did not name keep their VLANs and that LLDP neighbours and the spanning-tree root are unchanged – otherwise it rolls back.${p.tail ? ` Keep the last ${p.tail} line(s) (management IP) at the end.` : ''}</div>
          </div></td></tr>` : ''}`; }).join('') || '<tr><td colspan="6" class="muted">No collected switches in this site.</td></tr>'}
      </tbody></table></div>
      ${r && r.state !== 'running' && r.changed?.length ? `<div class="row" style="margin-top:10px"><button class="btn" id="wzRecollect">Collect the ${r.changed.length} changed switch(es) again</button></div>` : ''}
    </div>`;

  const re = () => keepScroll(renderMain), reSort = () => { st.rank = null; re(); };
  const reKeep = () => setTimeout(() => {   // redraw after the focus moved, then put the focus back
    const a = document.activeElement, inPg = a && pg.contains(a);
    const key = inPg ? ['wzv', 'wzn'].find(k => a.dataset && a.dataset[k] != null) : null;
    const s = key ? `[data-${key}="${a.dataset[key]}"]` : inPg && a.id ? '#' + a.id : null;
    reSort();
    const n = s && $(s, $('#main')); if (n) n.focus();
  }, 0);
  $$('[data-wzgo]', pg).forEach(a => a.onclick = e => { e.preventDefault(); go(a.dataset.wzgo); });
  $$('[data-wzdo]', pg).forEach(c => c.onchange = () => { st.do[c.dataset.wzdo] = c.checked; reSort(); });
  $$('[data-wzv]', pg).forEach(i => { i.oninput = () => { st.vlans[+i.dataset.wzv].id = i.value.trim(); }; i.onchange = reKeep; });
  $$('[data-wzn]', pg).forEach(i => { i.oninput = () => { st.vlans[+i.dataset.wzn].name = i.value.trim(); }; i.onchange = reKeep; });
  $$('[data-wzdel]', pg).forEach(b => b.onclick = () => { st.vlans.splice(+b.dataset.wzdel, 1); reSort(); });
  if ($('#wzAddV', pg)) $('#wzAddV', pg).onclick = () => { st.vlans.push({ id: '', name: '' }); re(); const f = $(`[data-wzv="${st.vlans.length - 1}"]`, $('#main')); if (f) f.focus(); };
  if ($('#wzAps', pg)) $('#wzAps', pg).onchange = e => { st.aps = e.target.checked; reSort(); };
  $$('[data-wzc]', pg).forEach(t => { t.oninput = () => { st.custom[t.dataset.wzc] = t.value; }; t.onchange = reKeep; });
  if ($('#wzDropAll', pg)) $('#wzDropAll', pg).onclick = async () => { const items = pendSite(); if (await confirmBox('Discard pending changes', `Discard all ${items.length} pending change(s) of this site? Nothing was sent to the switches.`, 'Discard', true)) { pendDrop(items.map(x => x.id)); reSort(); } };
  $$('[data-wzdrop]', pg).forEach(a => a.onclick = e => { e.preventDefault(); pendDrop([a.dataset.wzdrop]); re(); });
  if ($('#wzRb', pg)) $('#wzRb', pg).onchange = e => { st.rollback = +e.target.value; };
  if ($('#wzSave', pg)) $('#wzSave', pg).onchange = e => { st.saveAfter = e.target.checked; };
  if ($('#wzBatch', pg)) $('#wzBatch', pg).onchange = e => { st.batch = Math.max(1, Math.min(99, Math.round(+e.target.value) || 1)); e.target.value = st.batch; };
  if ($('#wzCont', pg)) $('#wzCont', pg).onchange = e => { st.continueOnFail = e.target.checked; };
  $$('[data-wzsel]', pg).forEach(c => c.onchange = () => { st.sel[c.dataset.wzsel] = c.checked; re(); });
  $$('[data-wzport]', pg).forEach(c => c.onchange = () => { if (c.checked) delete st.excl[c.dataset.wzport]; else st.excl[c.dataset.wzport] = true; re(); });
  $$('[data-wzcmd]', pg).forEach(b => b.onclick = () => { st.open[b.dataset.wzcmd] = !st.open[b.dataset.wzcmd]; re(); });
  $$('[data-wzedit]', pg).forEach(t => {
    const id = t.dataset.wzedit, p = plans.find(x => x.S.id === id);
    t.oninput = () => { const gen = p.gen.join('\n'); if (t.value === gen && !st.edit[id]) return; if (t.value.trim() === gen.trim() && (!st.edit[id] || st.edit[id].base === gen)) delete st.edit[id]; else st.edit[id] = { text: t.value, base: st.edit[id]?.base ?? gen }; };
    t.onchange = () => re();
  });
  $$('[data-wzreset]', pg).forEach(b => b.onclick = () => { delete st.edit[b.dataset.wzreset]; re(); });
  $$('[data-wzssh]', pg).forEach(b => b.onclick = () => { const sw = swById(b.dataset.wzssh); if (sw) openSsh(sw); });
  $$('[data-wzcol]', pg).forEach(b => b.onclick = () => { const sw = swById(b.dataset.wzcol); if (!sw) return; const keep = P.activeSiteId; P.activeSiteId = sw.siteId; startCollect([sw]); P.activeSiteId = keep; });
  if ($('#wzAll', pg)) $('#wzAll', pg).onclick = () => { for (const p of plans) if (p.can) st.sel[p.S.id] = true; reSort(); };
  if ($('#wzNone', pg)) $('#wzNone', pg).onclick = () => { for (const p of plans) st.sel[p.S.id] = false; reSort(); };
  if ($('#wzLogs', pg)) $('#wzLogs', pg).onclick = () => dataFilesDialog('changes');
  if ($('#wzPing', pg)) $('#wzPing', pg).onclick = () => openPingWindow().then(() => { if (ui.tab === 'push') re(); });
  if ($('#wzGo', pg)) $('#wzGo', pg).onclick = () => wizReview(sel, vlans);
  if ($('#wzStop', pg)) $('#wzStop', pg).onclick = () => { st.run.stop = true; wizLog('Stop requested – no new switch or step is started; running switches finish.'); };
  if ($('#wzRecollect', pg)) $('#wzRecollect', pg).onclick = () => { const l = st.run.changed.map(swById).filter(Boolean); startCollect(l); go('collect'); };
  $('#wzLogCopy', pg).onclick = () => { navigator.clipboard?.writeText(st.log.join('\n')).then(() => toast('Log copied.')).catch(() => { }); };
  $('#wzLogClr', pg).onclick = () => { st.log = []; st.logAt = null; re(); };
  // firmware options
  const fwRead = () => { FW.method = $('#wzFwM', pg)?.value || FW.method; FW.reboot = !!$('#wzFwReboot', pg)?.checked; FW.allowDowngrade = !!$('#wzFwDown', pg)?.checked; FW.cleanInactive = !!$('#wzFwClean', pg)?.checked;
    if ($('#wzFwProto', pg)) { FW.proto = $('#wzFwProto', pg).value; FW.host = $('#wzFwHost', pg).value.trim(); FW.user = $('#wzFwUser', pg).value.trim(); FW.path = $('#wzFwSrv', pg).value.trim(); } };
  if ($('#wzFwM', pg)) {
    ['#wzFwReboot', '#wzFwDown', '#wzFwClean', '#wzFwProto', '#wzFwHost', '#wzFwUser', '#wzFwSrv'].forEach(s => { if ($(s, pg)) $(s, pg).onchange = fwRead; });
    $('#wzFwM', pg).onchange = () => { fwRead(); re(); };
    const img = async (call) => { $('#wzFwImg', pg).innerHTML = '<span class="muted">Reading the file (MD5 / SHA-256)…</span>'; try { const r = await call(); if (!r.cancelled) FW.image = r.image; } catch (e) { FW.image = null; toast(esc(e.message), { err: true }); } re(); };
    $('#wzFwPick', pg).onclick = () => img(() => api('/api/fw/pick', {}));
    $('#wzFwPath', pg).onchange = e => { const v = e.target.value.trim(); if (v && v !== FW.image?.path) img(() => api('/api/fw/inspect', { path: v })); };
    fwFirewall($('#wzFwFw', pg));
  }
  bindGoto(pg);
  // the header row stays under the button bar while the page scrolls; a table that is wider than its panel (a column dragged wide) scrolls inside it
  const setBar = () => {
    const bar = $('.pbar', pg), wrap = $('.pushwrap', pg), tbl = $('.pushtbl', pg); if (!bar || !tbl) return;
    wrap.classList.toggle('wide', tbl.offsetWidth > wrap.clientWidth + 1);
    tbl.style.setProperty('--pbar', (bar.offsetHeight || 0) + 'px');
  };
  setBar(); setTimeout(setBar, 0);
  new ResizeObserver(setBar).observe($('.wz', pg));
  // the job log: folded or open as the user left it, at the newest line unless the user scrolled up
  const box = $('#wzLogBox', pg), lg = $('#wzLog', pg), toPlace = () => { lg.scrollTop = st.logAt ?? lg.scrollHeight; };
  toPlace();
  lg.onscroll = () => { if (box.open) st.logAt = lg.scrollHeight - lg.scrollTop - lg.clientHeight < 40 ? null : lg.scrollTop; };
  $('summary', box).onclick = () => { st.logOpen = !box.open; };   // at the click: 'toggle' comes later, and a redraw in between would undo it
  box.ontoggle = toPlace;
}

/* ---------- review + approve: one window for every switch and every part ---------- */
function wizLogin() { return { username: site().loginUser ?? (defaultCred(site())?.user || ''), password: CRED.pw, enable: CRED.enable, loginKey: siteLoginKey(site()), legacy: appSettings().legacy }; }
function wizReview(plans, vlans) {
  const st = wizSt(), n = plans.length, rb = +st.rollback;
  if (!n) return;
  const cfg = plans.filter(p => p.cfg), stats = plans.filter(p => p.stats), fw = plans.filter(p => p.fw);
  const acc = cfg.map(p => ({ p, lines: accessLines(p) })).filter(x => x.lines.length);
  if (acc.length && !rb) { toast('Changes to logins or management access need the rollback timer – it restores access if the change locks you out. Set the rollback to 5 minutes or more.', { err: true }); return; }
  if (cfg.some(p => p.ipAfter) && !rb) { toast('A management-IP change needs the rollback timer – set it to 5 minutes or more.', { err: true }); return; }
  if (fw.length && !FW.image) { toast('Choose the firmware image first (1 · What to do → Update firmware).', { err: true }); return; }
  if (fw.length && FW.method === 'ext' && (!isIp(FW.host) || !FW.path)) { toast('Enter the IP of your server and the path of the file on it.', { err: true }); return; }
  const login = wizLogin();
  const hasLogin = CRED.pw || defaultCred()?.hasPassword || plans.every(p => credFor(p.S.ip)?.hasPassword);
  const crit = cfg.reduce((a, p) => a + p.warn.filter(w => w.sev === 'crit').length, 0);
  const stale = plans.filter(p => p.edited && p.stale);
  modal({ title: `Review – ${n} switch${n > 1 ? 'es' : ''}`, width: 1000, body: `
    ${!hasLogin ? '<p style="color:var(--red)">Enter the username and password on the Collect page first (or save a login per switch).</p>' : ''}
    <p style="margin-top:0">${[cfg.length ? `configuration on <b>${cfg.length}</b>` : '', stats.length ? `clear statistics on <b>${stats.length}</b>` : '', fw.length ? `firmware on <b>${fw.length}</b>` : ''].filter(Boolean).join(' · ')}.
      ${cfg.length ? `Rollback ${rb ? rb + ' min' : '<b style="color:var(--red)">off</b>'} · save after success: ${st.saveAfter ? 'yes' : 'no'} · ${+st.batch > 1 ? `<b>${Math.min(+st.batch, cfg.length)} switches at a time</b>` : 'one at a time'} · ` : ''}order: ${plans.map(p => esc(p.S.hostname)).join(' → ')}${n > 1 ? (st.continueOnFail ? ' (continues if one fails)' : ' (stops at the first problem)') : ''}.</p>
    ${stale.length ? `<div class="ins warn" style="padding:8px 10px"><b>Edited commands are older than the generated ones</b> on ${stale.map(p => esc(p.S.hostname)).join(', ')} – what you chose changed after you edited them. They are sent as you edited them.</div>` : ''}
    ${acc.length ? `<div class="ins crit" style="padding:8px 10px"><b>Login and management access changes</b> – a mistake in these lines can lock everybody out of the switch. Make sure you have console or out-of-band access; the rollback timer restores the old configuration if the change is not confirmed.
      ${acc.map(x => `<div class="mono" style="font-size:12px;margin-top:4px">${esc(x.p.S.hostname)}: ${x.lines.map(esc).join(' · ')}</div>`).join('')}
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="wzAccess"> Allow login and management access changes (AAA, users, passwords, VTY / console, SSH)</label></div>` : ''}
    ${crit ? `<div class="ins crit" style="padding:8px 10px"><b>${crit} change(s) may interrupt traffic</b> – read the red notes below before you approve.</div>` : ''}
    ${plans.map(p => `<h4 style="margin:14px 0 4px">${esc(p.S.hostname)} <span class="mono muted">${esc(p.S.ip)}</span> <span class="muted">${esc(RESET_OS_NAME[p.os] || VENDORS[p.vendor] || p.vendor)}</span>${p.edited ? ' <span class="badge warn">edited</span>' : ''}</h4>
      ${p.cfg ? `${warnHtml({ block: [], warn: p.warn, info: p.info })}<pre class="cli" style="max-height:none;white-space:pre-wrap">${pushScriptHtml(chgScript(p, rb, st.saveAfter))}</pre>` : ''}
      ${p.stats ? `<div style="font-size:12px;margin:6px 0 2px"><b>Then: clear statistics</b></div><pre class="cli" style="max-height:none;white-space:pre-wrap">${resetScriptHtml(resetScript(p.S))}</pre>` : ''}
      ${p.fw ? `<div style="font-size:12px;margin:6px 0 2px"><b>Last: firmware</b> ${esc(FW.image.label)} · ${FW.method === 'tftp' ? 'NETCOLLECT TFTP server' : FW.method === 'push' ? 'SCP upload' : 'your ' + esc(FW.proto.toUpperCase()) + ' server'} · ${FW.reboot ? 'with reboot' : 'staged only'} – <span class="muted">the switch is read first (read-only); the generated commands are shown for your approval before anything is copied.</span></div>` : ''}`).join('')}
    ${pingWinOfferHtml('wzPingNow')}
    <label class="chk" style="margin-top:8px"><input type="checkbox" id="wzRead"> I have read the commands${crit ? ' and the warnings' : ''} for all ${n} switch${n > 1 ? 'es' : ''}</label>
    <div style="margin-top:8px">Type <b>${n}</b> (the number of switches) to approve: <input type="text" id="wzN" style="width:60px"></div>`,
    buttons: [{ label: 'Cancel' }, { label: `Push to ${n} switch${n > 1 ? 'es' : ''}`, cls: 'danger', onClick: bg => {
      if (!hasLogin) { toast('No login.', { err: true }); return false; }
      if (!$('#wzRead', bg).checked || $('#wzN', bg).value.trim() !== String(n)) { toast(`Tick the box and type ${n}.`, { err: true }); return false; }
      if (acc.length && !$('#wzAccess', bg).checked) { toast('Tick "Allow login and management access changes" or remove those lines.', { err: true }); return false; }
      pingWinOfferTake('wzPingNow', bg);
      wizRun(plans, login, acc.length > 0);
    } }] });
}

/* ---------- the run ---------- */
async function wizRun(plans, login, allowAccess) {
  const st = wizSt(), rb = +st.rollback;
  st.run = { state: 'running', sw: {}, stop: false, changed: [], fail: 0 };
  for (const p of plans) st.run.sw[p.S.id] = { state: 'queued', msg: '' };
  if (st.log.length) st.log.push('');
  st.logOpen = true; st.logAt = null; st.rank = null;
  wizLog(`=== Install wizard · ${site().name} · ${plans.length} switch(es) ===`);
  wizRedraw();
  // the unfolded job log comes into view; the second redraw keeps that position (the first one still holds on to the old position for a while)
  const box = $('#wzLogBox'); if (box) { box.scrollIntoView({ block: 'start' }); wizRedraw(); }
  const failed = new Set();
  let stopAll = false;
  // 1 · configuration
  const cfg = plans.filter(p => p.cfg);
  if (cfg.length) {
    let r;
    try {
      r = await api('/api/change/approve', { kind: 'config', siteId: site().id, siteName: site().name, dryRun: false, confirm: String(cfg.length), rollbackMin: rb, saveAfter: st.saveAfter, allowAccess, ...login,
        summary: cfg.map(p => `${p.S.hostname}: ${[p.pend ? p.pend.items.map(PEND_TXT).join('; ') : '', p.vl ? 'VLAN ' + p.vlans.map(v => v.id).join(',') : '', p.custom.length ? `${p.custom.length} custom line(s)` : '', p.edited ? 'edited' : ''].filter(Boolean).join('; ')}`).join(' | ').slice(0, 2000),
        switches: cfg.map(p => ({ id: p.S.id, ip: p.ip, hostname: p.hostname, vendor: p.vendor, commands: p.lines, hostnameAfter: p.hostnameAfter, ipAfter: p.ipAfter, tail: p.ipAfter ? p.tail : 0, setClock: !!p.setClock, saveOnly: !!p.saveOnly })) });
    } catch (e) {
      wizLog('NOT STARTED: ' + e.message);
      for (const p of plans) { st.run.sw[p.S.id] = { state: 'skipped', msg: 'not started' }; }
      st.run.state = 'failed'; st.run.fail = 1; wizRedraw(); return;
    }
    wizLog(`Configuration approved – audit log: ${r.dir}`);
    const nPar = Math.max(1, Math.min(Math.round(+st.batch) || 1, cfg.length));
    if (nPar > 1) wizLog(`Up to ${nPar} switches at a time, started edge first.`);
    let idx = 0;
    const worker = async () => {
      while (!st.run.stop && !stopAll) {
        const p = cfg[idx++]; if (!p) return;
        const res = await wizOne(r.id, p, rb);
        if (res !== 'done') { failed.add(p.S.id); if (!st.continueOnFail) stopAll = true; }
      }
    };
    await Promise.all(Array.from({ length: nPar }, worker));
    try { await api('/api/change/finish', { id: r.id }); } catch (e) { }
  }
  // 2 · clear statistics
  const stats = plans.filter(p => p.stats && !failed.has(p.S.id));
  if (stats.length && !stopAll && !st.run.stop) await wizStats(stats, login, failed);
  // 3 · firmware (read-only check, then your approval of the generated commands)
  const fw = plans.filter(p => p.fw && !failed.has(p.S.id));
  if (fw.length && !stopAll && !st.run.stop) {
    wizLog(`Firmware: reading ${fw.length} switch(es) read-only – approve the generated commands in the window that opens.`);
    for (const p of fw) { const q = st.run.sw[p.S.id]; if (q.state === 'queued') { q.state = 'fw'; q.msg = 'firmware check – see the window'; } }
    FW.onLog = l => wizLog('firmware › ' + l);
    FW.onDone = res => { wizLog(`Firmware: ${res}`); for (const p of fw) { const q = st.run.sw[p.S.id]; if (q.state === 'fw') { q.state = 'done'; q.msg = 'firmware: ' + res; } } wizRedraw(); };
    fwCheck(fw.map(p => p.S));
  }
  for (const p of plans) {
    const q = st.run.sw[p.S.id];
    if (q.state === 'queued') { q.state = st.run.stop ? 'stopped' : 'skipped'; q.msg = st.run.stop ? 'not started – you stopped the run' : 'not started – the run stopped after a failure'; }
    else if (q.state === 'cfgok') { q.state = 'done'; }
  }
  st.run.fail = failed.size;
  st.run.state = failed.size ? 'finished with errors' : 'finished';
  wizLog(`Finished: ${plans.length - failed.size} of ${plans.length} switch(es) OK${failed.size ? `, ${failed.size} failed` : ''}.`);
  toast(`Install wizard: ${plans.length - failed.size} of ${plans.length} switch(es) OK${failed.size ? `, ${failed.size} failed` : ''}.`, failed.size ? { err: true } : {});
  wizRedraw();
}

/** one switch, the configuration part. Returns 'done' | 'failed' */
async function wizOne(id, p, rb) {
  const st = wizSt(), S = p.S, R = st.run.sw[S.id], H = S.hostname;
  const set = (state, msg = '') => { R.state = state; R.msg = msg; wizRedraw(); };
  const fail = msg => { set('failed', msg); wizLog(`${H}: FAILED – ${msg}`); return 'failed'; };
  const step = (s, extra = {}) => api('/api/change/step', { id, sw: S.id, step: s, ...extra });
  const read = async () => Parser.parse((await step('show', { cmds: PUSH_PRE[S.vendor] })).text, H + '.txt');
  const close = () => step('disconnect').catch(() => { });
  let armedNote = '', checkpoint = false, armedOnly = false;
  const disarm = async () => { if (!armedOnly) return; armedOnly = false; try { await step('disarm'); wizLog(`${H}: rollback cancelled again – nothing was changed`); } catch (e) { wizLog(`${H}: COULD NOT CANCEL THE ROLLBACK – ${e.message}`); } };
  try {
    set('connecting'); wizLog(`${H}: connecting to ${S.ip}`);
    const c = await step('connect'); wizLog(`${H}: logged in (${c.os})`);
    if (c.os !== p.os) { await close(); return fail(`the switch runs ${c.os}, the commands were made for ${p.os} – nothing was changed`); }
    set('pre-check'); const before = await read();
    // the switch must still be as collected: pending changes start from the collected value, the VLAN plan is the same
    if (p.pend) {
      const drift = p.pend.checks.filter(x => x.field !== 'ip' && !pendSame(chgNow(S, before, x), x.from));
      if (drift.length) { await step('note', { note: 'pre-check: differs from the collected data: ' + drift.map(x => `${x.name || ''} ${x.field} now ${JSON.stringify(chgNow(S, before, x))}, expected ${JSON.stringify(x.from)}`).join('; ') }); await close(); return fail(`the switch changed since it was collected (${drift.map(x => `${x.name ? x.name + ' ' : ''}${PORT_LABEL[x.field] || x.field}`).join(', ')}). Collect it again and review again. Nothing was changed.`); }
    }
    if (p.vl) {
      const again = pushPlanFor(S, before, p.vlans, p.vlOpts), real = again.block.filter(b => b !== 'nothing to do');
      if (real.length) { await close(); return fail('pre-check: ' + real.join('; ')); }
      if (again.cmds.join('\n') !== p.vl.cmds.join('\n')) { await step('note', { note: 'pre-check: the VLAN plan differs. Now it would be:\n' + again.cmds.join('\n') }); await close(); return fail('the switch has changed since it was collected – the VLAN commands would now be different. Collect it again and review again. Nothing was changed.'); }
    }
    const cd = before.cfgDiff;
    if (cd?.checked && !cd.same) {
      const lines = [...(cd.onlyRun || []).map(l => '+ ' + l), ...(cd.onlyStart || []).map(l => '− ' + l)].slice(0, 60);
      const ok = await pushAsk('Unsaved changes on ' + H, `<p style="margin-top:0">The running-config of <b>${esc(H)}</b> differs from its saved startup-config. Saving before the change would make these permanent:</p><pre class="cli">${esc(lines.join('\n'))}</pre><p>Continue and save them, or stop here? Nothing has been changed yet.</p>`, 'Save them and continue');
      if (!ok) { await close(); return fail('stopped: unsaved changes on the switch'); }
      wizLog(`${H}: unsaved changes accepted`);
    }
    await step('precheck-ok', { note: `${(before.lldp || []).length} LLDP neighbours; the switch is as collected` });
    wizLog(`${H}: pre-check OK – ${(before.lldp || []).length} LLDP neighbour(s)`);
    set('save'); await step('save'); wizLog(`${H}: configuration saved`);
    if (rb) { set('arm'); const a = await step('arm'); armedNote = a.note; checkpoint = !a.auto; armedOnly = !!a.auto; wizLog(`${H}: ${a.note}`); }
    set('apply'); armedOnly = false;
    const ap = await step('apply');
    for (const l of ap.lines || []) wizLog(`${H}#  ${l.cmd}${l.out && l.out.trim() ? '  →  ' + l.out.trim().split('\n').join(' | ') : ''}`);
    st.run.changed.push(S.id);
    if (ap.clockError) wizLog(`${H}: the clock was NOT set – ${ap.clockError} (the configuration change is not affected)`);
    if (!ap.ok) {
      if (checkpoint) { try { await step('revert'); wizLog(`${H}: rolled back to the checkpoint`); } catch (e) { wizLog(`${H}: ROLLBACK FAILED – ${e.message}`); } }
      await close();
      return fail(`a command was refused or the connection was lost: ${ap.error}. ${rb && !checkpoint ? armedNote.replace(/ \(.*\)$/, '') + ' – the switch rolls back by itself.' : rb ? '' : 'No rollback was armed: check the switch.'}`);
    }
    await close();
    set('reconnect'); wizLog(`${H}: change applied – logging in again${p.ipAfter ? ' on ' + p.ipAfter : ''}`);
    let reached = false, lastErr = '';
    for (let i = 0; i < 6 && !reached; i++) { await new Promise(r => setTimeout(r, i ? 10000 : 3000)); try { await step('connect'); reached = true; } catch (e) { lastErr = e.message; wizLog(`${H}: reconnect ${i + 1}/6 failed – ${e.message}`); } }
    if (!reached) return fail(`the switch cannot be reached after the change (${lastErr}). ${rb && !checkpoint ? armedNote + ' – it rolls back by itself; check it then.' : 'Check it via console / out-of-band.'}`);
    set('post-check');
    let after = await read(), problems = wizVerify(p, before, after);
    if (problems.some(x => x.lldp)) { wizLog(`${H}: LLDP neighbour(s) missing – waiting 30 s and checking again`); await new Promise(r => setTimeout(r, 30000)); after = await read(); problems = wizVerify(p, before, after); }
    if (problems.length) {
      for (const x of problems) wizLog(`${H}: CHECK FAILED – ${x.t}`);
      await step('note', { note: 'post-check failed:\n' + problems.map(x => x.t).join('\n') });
      if (checkpoint) { try { await step('revert'); wizLog(`${H}: rolled back to the checkpoint`); } catch (e) { wizLog(`${H}: ROLLBACK FAILED – ${e.message}`); } }
      await close();
      return fail(`post-check failed (${problems.map(x => x.t).join('; ')}). ${rb && !checkpoint ? 'The rollback is NOT cancelled – ' + armedNote.replace(/ \(.*\)$/, '') + '.' : ''}`);
    }
    await step('verified', { note: `${p.edited ? 'edited commands' : 'every change in place'}; LLDP neighbours and spanning-tree root unchanged` });
    wizLog(`${H}: post-check OK`);
    set('confirm'); const cf = await step('confirm'); wizLog(`${H}: ${cf.notes.join(', ') || 'confirmed'}`);
    await close();
    // keep the result in the app: the ports that changed, VLANs, hostname / IP, and the pending changes that are done
    try {
      S.data.ports ||= {};
      const keys = new Set([...(p.pend?.checks || []).map(x => x.key).filter(Boolean), ...wizTouched(p.lines, p.vendor)]);
      for (const k of keys) if (after.ports?.[k]) S.data.ports[k] = after.ports[k];
      if (after.ifs) for (const k of keys) if (after.ifs[k] && S.data.ifs?.[k]) Object.assign(S.data.ifs[k], { desc: after.ifs[k].desc, untagged: after.ifs[k].untagged, tagged: after.ifs[k].tagged, dot1x: after.ifs[k].dot1x });
      if (p.vl) pushApplyToData(S, after, p.vl, p.vlans);
      S.data.vlanDefs = { ...(S.data.vlanDefs || {}), ...(after.vlanDefs || {}) };
      // the configuration was saved before the change (and again after it with "save after"): the saved state as read now
      if (after.cfgDiff?.checked && (p.saveOnly || st.saveAfter)) S.data.cfgDiff = after.cfgDiff;
      if (p.hostnameAfter && (!p.edited || String(after.cfgHostname || after.hostname || '').toLowerCase() === p.hostnameAfter.toLowerCase())) { S.hostname = p.hostnameAfter; S.data.hostname = p.hostnameAfter; }
      if (p.ipAfter) { setIpByHand(S, p.ipAfter); if (typeof loadCreds === 'function') Promise.resolve().then(loadCreds).catch(() => { }); }
      S.importedAt = new Date().toISOString(); alPushed(S);
      if (p.pend) {
        // edited: only the pending changes that are really on the switch now are done
        const done = p.edited ? p.pend.items.filter(it => { const c = p.pend.checks.find(x => x.key === it.key && x.field === it.field) || p.pend.checks.find(x => !x.key && x.field === it.type); return it.type === 'script' || it.type === 'clock' || it.type === 'save' || (c ? (c.field === 'ip' ? true : pendSame(chgNow(S, after, c), c.to)) : false); }) : p.pend.items;
        pendDrop(done.map(x => x.id));
      }
      delete st.edit[S.id];
      save();
    } catch (e) { console.error(e); }
    R.state = 'cfgok'; R.msg = 'configuration changed and verified' + (cf.notes.length ? ' · ' + cf.notes.join(', ') : '');
    wizRedraw();
    wizLog(`${H}: configuration DONE`);
    return 'done';
  } catch (e) {
    await disarm(); await close();
    return fail(e.message + (armedNote && !checkpoint ? ` – ${armedNote.replace(/ \(.*\)$/, '')}, the switch rolls back by itself if the change was not confirmed` : ''));
  }
}

/** after the change: the pending changes and VLANs are in place (unless the commands were edited), and nothing else broke */
function wizVerify(p, before, after) {
  const touched = wizTouched(p.edited ? p.lines : p.custom, p.vendor);
  const out = chgVerify({ S: p.S, checks: [...(p.edited ? [] : p.pend?.checks || []), ...touched.map(k => ({ key: k, field: 'touch' }))] }, before, after);
  if (p.vl && !p.edited) {
    const defs = after.vlanDefs || {};
    for (const c of p.vl.create) if (!(c.id in defs)) out.push({ t: `VLAN ${c.id} does not exist after the change` });
    for (const x of p.vl.ports) {
      const c = after.ports?.[x.key];
      for (const v of x.vlans) if (!(c && (p.vendor === 'aruba' ? (c.tagged || []).map(String).includes(String(v)) : (!c.allowed || vlanSpecHas(c.allowed, v))))) out.push({ t: `${x.ifName} does not carry VLAN ${v}` });
    }
  }
  return out;
}

/** clear statistics on the switches whose configuration part went well (or had none) */
async function wizStats(plans, login, failed) {
  const st = wizSt();
  let r;
  try {
    r = await api('/api/change/approve', { kind: 'resetstats', siteId: site().id, siteName: site().name, dryRun: false, confirm: String(plans.length), rollbackMin: 0, saveAfter: false, ...login,
      summary: 'Reset statistics (clear interface + spanning-tree counters)',
      switches: plans.map(p => ({ id: p.S.id, ip: p.S.ip, hostname: p.S.hostname, vendor: p.S.vendor, commands: resetCmds(p.S) })) });
  } catch (e) { wizLog('Clear statistics NOT STARTED: ' + e.message); plans.forEach(p => failed.add(p.S.id)); return; }
  wizLog(`Clear statistics approved – audit log: ${r.dir}`);
  for (const p of plans) {
    if (st.run.stop || (failed.size && !st.continueOnFail)) break;
    const S = p.S, H = S.hostname || S.ip, R = st.run.sw[S.id];
    const step = (s, extra = {}) => api('/api/change/step', { id: r.id, sw: S.id, step: s, ...extra });
    R.state = 'stats'; R.msg = ''; wizRedraw();
    try {
      wizLog(`${H}: connecting to ${S.ip} (clear statistics)`);
      const c = await step('connect');
      const res = await step('clearstats');
      for (const l of res.lines || []) wizLog(`${H}#  ${l.cmd}${l.out && l.out.trim() ? '  →  ' + l.out.trim().split('\n').join(' | ') : '  (ok)'}`);
      if (res.ok) {
        const cmds = RESET_CHECK[c.os] || [];
        if (cmds.length) {
          try { const after = Parser.parse((await step('show', { cmds })).text, H + '.txt'); for (const l of resetCheckSummary(after)) wizLog(`${H}:   ${l}`); resetApplyCheck(S, after); save(); }
          catch (e) { wizLog(`${H}: check after reset failed (the reset itself worked): ${e.message}`); }
        }
      }
      await step('disconnect').catch(() => { });
      if (res.ok) { R.state = 'cfgok'; R.msg = [R.msg, 'statistics cleared'].filter(Boolean).join(' · '); wizLog(`${H}: statistics cleared`); }
      else { failed.add(S.id); R.state = 'failed'; R.msg = 'clear statistics: ' + (res.error || 'a command was refused'); wizLog(`${H}: FAILED – ${R.msg}`); }
    } catch (e) { failed.add(S.id); R.state = 'failed'; R.msg = 'clear statistics: ' + e.message; wizLog(`${H}: FAILED – ${R.msg}`); await step('disconnect').catch(() => { }); }
    wizRedraw();
  }
  try { await api('/api/change/finish', { id: r.id }); } catch (e) { }
}
