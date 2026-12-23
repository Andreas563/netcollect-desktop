/* ============================== Baseline: what every switch of a customer (site) should have ==============================
   The user picks the points and the values once per site; the page then shows which switches differ. It reads the same
   collected data as Suggestions and hands fixes to the install wizard in the same way, so nothing is sent from here.
   A point that cannot be read for a switch is shown as "not checked", never as fine. Kept in site.baseline:
   { on: { key: true }, ntp: [ip…], syslog: […], radius: […], dns: […], stpmode: 'MSTP', vlans: '10 Users\n20 Voice' } */
const BL_CFGV = ['cisco', 'aruba', 'arubacx', 'fortinet', 'comware'];
const BL_RULES = [
  { g: 'Time and logging', k: 'ntp', n: 'NTP servers', list: 1 },
  { g: 'Time and logging', k: 'syslog', n: 'Syslog servers', list: 1 },
  { g: 'Time and logging', k: 'tz', n: 'Time zone is set' },
  { g: 'Spanning tree and access ports', k: 'stpmode', n: 'Spanning-tree mode', opts: ['MSTP', 'RSTP', 'Rapid-PVST+'] },
  { g: 'Spanning tree and access ports', k: 'edge', n: 'Host ports are edge ports', sug: 'edge', acc: 1 },
  { g: 'Spanning tree and access ports', k: 'bpduguard', n: 'BPDU guard on edge ports', sug: 'bpduguard', acc: 1 },
  { g: 'Spanning tree and access ports', k: 'dhcpsnoop', n: 'DHCP snooping on access VLANs', sug: 'dhcpsnoop', acc: 1, v: BL_CFGV },
  { g: 'Security', k: 'snmp', n: 'No default SNMP community', hint: 'public or private', sug: 'snmp', v: ['cisco', 'aruba', 'arubacx', 'comware', 'ciscosb'] },
  { g: 'Security', k: 'snmpv3', n: 'SNMPv3 only' },
  { g: 'Security', k: 'telnet', n: 'Telnet is off' },
  { g: 'Security', k: 'http', n: 'No unencrypted web page', sug: 'http', v: ['cisco', 'aruba'] },
  { g: 'Security', k: 'sshv2', n: 'SSH version 2 only', sug: 'sshv2', v: ['cisco'] },
  { g: 'Security', k: 'pwenc', n: 'Passwords hidden in the config', sug: 'pwenc', v: ['cisco'] },
  { g: 'Security', k: 'banner', n: 'Login banner', sug: 'banner', v: ['cisco', 'aruba', 'comware'] },
  { g: 'Security', k: 'radius', n: 'RADIUS servers', list: 1 },
  { g: 'Management', k: 'dns', n: 'DNS servers', list: 1 },
  { g: 'Management', k: 'lldp', n: 'LLDP is on' },
  { g: 'Management', k: 'location', n: 'Location is set', sug: 'location', v: BL_CFGV },
  { g: 'Management', k: 'saved', n: 'Running-config is saved' },
  { g: 'Management', k: 'vlans', n: 'VLANs on every switch', area: 1 },
];
const BL_START = ['ntp', 'syslog', 'stpmode', 'edge', 'bpduguard', 'snmp', 'telnet', 'saved'];
const blOf = (s = site()) => s.baseline || { on: {} };
/** addresses or names only: they become part of commands */
const blServers = t => [...new Set(String(t || '').split(/[\s,;]+/).filter(x => /^[A-Za-z0-9][\w.:-]*$/.test(x)))];
const blVlans = t => String(t || '').split('\n').map(l => l.trim().match(/^(\d{1,4})(?:\s+([^"'<>\\|&;!#?]+))?$/)).filter(m => m && +m[1] >= 2 && +m[1] <= 4094).map(m => ({ id: String(+m[1]), name: (m[2] || '').trim() }));
/** the points in use: ticked, and with a value where one is needed */
const blActive = b => BL_RULES.filter(r => b.on?.[r.k] && (!r.list || b[r.k]?.length) && (!r.opts || b[r.k]) && (!r.area || blVlans(b[r.k]).length));

function blVlanLines(v, id, name, old) {
  const n = name.replace(/\s+/g, '_');
  return { cisco: [`vlan ${id}`, ...(n ? [` name ${n}`] : []), 'exit'], aruba: [`vlan ${id}`, ...(name ? [`   name ${sugQ(name)}`] : []), '   exit'], arubacx: [`vlan ${id}`, ...(n ? [`    name ${n}`] : []), '    exit'],
    comware: [`vlan ${id}`, ...(name ? [` name ${name}`] : []), ' quit'], fortinet: ['config switch vlan', `    edit ${id}`, ...(name ? [`        set description ${sugQ(name)}`] : []), '    next', 'end'] }[v] || XCLI[v]?.vlan(id, name || 'VLAN' + id, old) || [];
}
const BL_DNS = { cisco: x => `ip name-server ${x}`, arubacx: x => `ip dns server-address ${x}`, comware: x => `dns server ${x}` };

/** one point on one switch: { st: 'ok' | 'bad' | 'na' | 'unknown', txt, lines, warn }. sug = its best-practice suggestions by key */
function blCheck(sw, r, b, sug) {
  const d = sw.data || {}, v = sw.vendor, ci = d.cfgInfo || {}, cfg = sugCfg(sw), has = re => re.test(cfg);
  const ok = txt => ({ st: 'ok', txt }), bad = (txt, lines, warn) => ({ st: 'bad', txt, lines: lines || [], warn }), na = txt => ({ st: 'na', txt }), no = txt => ({ st: 'unknown', txt: txt || 'the running-config is not on this PC' });
  const servers = (have, lines, warn) => { have = have.map(x => String(x).toLowerCase()); const miss = b[r.k].filter(x => !have.includes(x.toLowerCase())); return miss.length ? bad(`missing ${miss.join(', ')}${have.length ? ` (has ${have.join(', ')})` : ''}`, lines(miss), warn) : ok(have.join(', ')); };
  const nxos = typeof pushOs === 'function' && pushOs(sw) === 'nxos';
  if (!v || v === 'unknown') return no('the vendor is not known');
  if (r.v && !r.v.includes(v)) return na('not checked on this vendor');
  switch (r.k) {
    case 'ntp': if (!cfg && !d.time?.ntp?.servers?.length) return no(); return servers((d.time?.ntp?.servers?.length ? d.time.ntp.servers : ci.ntp || []).filter(x => !/^</.test(x)), m => sugNtpLines(v, v === 'fortinet' ? b.ntp : m, sugCwGen(sw)));
    case 'syslog': return cfg ? servers(ci.syslog || [], m => sugSyslogLines(v, m)) : no();
    case 'radius': return cfg ? servers((ci.aaa || []).filter(a => /^RADIUS/.test(a)).map(a => a.split(' ')[1]), () => []) : no();
    case 'dns': return v === 'fortinet' || XCLI[v] ? na('not checked on this vendor') : cfg ? servers(ci.dns || [], m => BL_DNS[v] ? m.map(BL_DNS[v]) : []) : no();
    case 'tz': return !cfg ? no() : ci.timezone ? ok(ci.timezone) : XCLI[v] ? no('not read on this vendor') : bad('no time zone', sug.tz?.lines);
    case 'stpmode': { const m = stpModeOf(sw).mode; return m === '?' ? no('no spanning-tree output') : m === b.stpmode ? ok(m) : bad(m === 'off' ? 'spanning tree is off' : 'runs ' + m); }
    case 'snmpv3': return !cfg ? no() : (ci.snmp || []).includes('v2c') ? bad('SNMP v2c communities are configured') : ['fortinet', ...Object.keys(XCLI)].includes(v) ? no('not read on this vendor') : ok(ci.snmp?.length ? 'v3' : 'SNMP is not configured');
    case 'telnet': return !cfg ? no() : ci.telnet === true ? bad('Telnet is enabled', sug.telnet?.lines, sug.telnet?.warn) : ci.telnet === false || v === 'arubacx' ? ok('off') : v === 'aruba' ? bad('Telnet is on by default', ['no telnet-server'], 'Check that SSH works to this switch before you remove telnet.') : no('the configuration does not say');
    case 'lldp': return ci.lldp === false ? bad('LLDP is off', sug.lldp?.lines) : d.lldp?.length || has(/^\s*(lldp run|lldp|lldp (global )?enable)\s*$/m) ? ok('on') : no('no neighbour seen');
    case 'saved': { const s = cfgState(sw); return s === 'same' ? ok('saved') : s === 'diff' ? { ...bad('unsaved changes'), save: true } : no('could not be compared'); }
    case 'vlans': { const def = d.vlanDefs || {}; if (!Object.keys(def).length) return no('no VLAN list collected');
      const w = blVlans(b.vlans).map(x => ({ ...x, old: def[x.id] })).filter(x => x.old === undefined || (x.name && String(x.old).trim().replace(/_/g, ' ').toLowerCase() !== x.name.replace(/_/g, ' ').toLowerCase()));
      const client = v === 'cisco' && d.vtpMode === 'client';
      return w.length ? bad(w.map(x => x.old === undefined ? `VLAN ${x.id} is missing` : `VLAN ${x.id} is named "${x.old || ''}"`).join(', '), client ? [] : w.flatMap(x => blVlanLines(v, x.id, x.name, x.old)), client ? 'This switch is a VTP client: make the change on the VTP server.' : '') : ok('all there'); }
  }
  // the points that Suggestions checks already
  if (!cfg && !r.acc) return no();
  if (nxos && /^(dhcpsnoop|http|sshv2|pwenc|banner)$/.test(r.k)) return na('not checked on NX-OS');
  if (r.acc) { if (!Object.keys(d.ports || {}).length) return no('no port configuration collected'); if (!sugAccessPorts(sw).length && !sug[r.sug]) return na('no host ports'); if (r.k === 'dhcpsnoop' && !cfg) return no(); }
  const x = sug[r.sug]; return x ? bad(r.k === 'dhcpsnoop' ? 'DHCP snooping is off' : x.title, x.lines, x.warn) : ok('as wanted');
}
/** every switch of the site against its baseline */
function blAll(s = site()) {
  const b = blOf(s), rules = blActive(b), ctx = sugSiteCtx(s.id);
  const sws = siteSw(s.id).filter(x => !x.stub && (!x.kind || x.kind === 'switch'));
  const rows = sws.map(sw => {
    if (!sw.data) return { sw, res: [], bad: 0, unknown: 0 };
    const sug = {}; for (const it of sugBestPractice(sw, ctx)) sug[it.id.slice(sw.id.length + 1)] = it;
    const res = rules.map(r => ({ r, ...blCheck(sw, r, b, sug) }));
    return { sw, res, bad: res.filter(x => x.st === 'bad').length, unknown: res.filter(x => x.st === 'unknown').length };
  });
  const per = {}; for (const r of rules) { const l = rows.flatMap(x => x.res.filter(y => y.r === r)); per[r.k] = { ok: l.filter(x => x.st === 'ok').length, bad: l.filter(x => x.st === 'bad').length, unknown: l.filter(x => x.st === 'unknown').length }; }
  return { b, rules, rows: rows.sort((x, y) => (x.sw.data ? 0 : 1) - (y.sw.data ? 0 : 1) || y.bad - x.bad || x.sw.hostname.localeCompare(y.sw.hostname)), per, done: rows.filter(x => x.sw.data) };
}
/** a proposal from what most switches of the site have today */
function blFromSite(s = site()) {
  const sws = siteSw(s.id).filter(x => x.data && (!x.kind || x.kind === 'switch')), ctx = sugSiteCtx(s.id), b = structuredClone(blOf(s)); b.on ||= {};
  const most = l => { const c = {}; for (const x of l) c[x] = (c[x] || 0) + 1; return Object.keys(c).sort((x, y) => c[y] - c[x]); };
  b.ntp = blServers(ctx.ntp.join(' ')); b.syslog = blServers(ctx.syslog.join(' ')); b.radius = blServers(ctx.radius.join(' ')); b.dns = blServers(most(sws.flatMap(x => x.data.cfgInfo?.dns || [])).slice(0, 2).join(' '));
  const modes = BL_RULES.find(r => r.k === 'stpmode').opts; b.stpmode = most(sws.map(x => stpModeOf(x).mode).filter(m => modes.includes(m)))[0] || '';
  const vl = {}; for (const x of sws) for (const id of Object.keys(x.data.vlanDefs || {})) if (+id > 1) vl[id] = (vl[id] || 0) + 1;
  b.vlans = Object.keys(vl).filter(id => vl[id] > sws.length / 2).map(id => `${id}${ctx.vlanName[id] ? ' ' + ctx.vlanName[id] : ''}`).join('\n');
  if (!Object.values(b.on).some(Boolean)) for (const k of BL_START) b.on[k] = true;
  return b;
}

/* ---------- the page ---------- */
function renderBaseline(pg) {
  const s = site(); sugEnsureCfgs(); ui.blOpen ||= {};
  const { b, rules, rows, per, done } = blAll(s), good = done.filter(x => !x.bad && !x.unknown).length, differ = done.filter(x => x.bad).length;
  const count = r => { const c = per[r.k]; if (!c) return b.on?.[r.k] ? '<span class="muted">fill in a value</span>' : ''; const n = c.ok + c.bad;
    return `${n ? `<span class="badge ${c.bad ? 'warn' : 'ok'}" title="${c.ok} switch(es) as wanted, ${c.bad} differ">${c.ok} of ${n}</span>` : ''}${c.unknown ? ` <span class="badge" title="Could not be read on ${c.unknown} switch(es)">${c.unknown} not checked</span>` : ''}`; };
  const field = r => r.list ? `<input type="text" data-blv="${r.k}" value="${esc((b[r.k] || []).join(', '))}" placeholder="10.0.0.1, 10.0.0.2" aria-label="${r.n}">`
    : r.opts ? `<select data-blv="${r.k}" aria-label="${r.n}"><option value="">choose…</option>${r.opts.map(o => `<option ${o === b[r.k] ? 'selected' : ''}>${o}</option>`).join('')}</select>`
    : r.area ? `<textarea data-blv="${r.k}" rows="${Math.min(8, Math.max(2, String(b[r.k] || '').split('\n').length))}" placeholder="10 Users&#10;20 Voice" aria-label="${r.n}">${esc(b[r.k] || '')}</textarea>` : `<span class="muted">${esc(r.hint || '')}</span>`;
  const rule = r => `<div class="blr"><label class="chk"><input type="checkbox" data-bl="${r.k}" ${b.on?.[r.k] ? 'checked' : ''}><span>${esc(r.n)}</span></label><div>${field(r)}</div><div class="bln">${count(r)}</div></div>`;
  const row = ({ sw, res, bad, unknown }) => {
    const l = res.filter(x => x.st === 'bad'), u = res.filter(x => x.st === 'unknown'), fix = l.filter(x => blCanFix(sw, x)).length;
    return `<details class="igrp" data-blsw="${sw.id}" ${ui.blOpen[sw.id] ? 'open' : ''}><summary><a href="#" data-goto="${sw.id}" title="Show in the drawing">${esc(sw.hostname)}</a><span class="muted" style="font-weight:400;font-size:12px">${esc([sw.ip, VENDORS[sw.vendor] || sw.vendor].filter(Boolean).join(' · '))}</span>
      <span class="cnt">${!sw.data ? '<span class="badge">not collected</span>' : `${bad ? `<span class="badge warn">${bad} differ${bad === 1 ? 's' : ''}</span>` : !unknown ? '<span class="badge ok">as the baseline</span>' : ''}${unknown ? `<span class="badge">${unknown} not checked</span>` : ''}`}</span></summary><div class="ibody">
      ${!sw.data ? '<p class="muted">Collect this switch to check it.</p>' : `${l.length ? `<table class="ptbl"><tr><th>Point</th><th>On this switch</th></tr>${l.map(x => `<tr><td>${esc(x.r.n)}</td><td class="desc">${esc(x.txt)}${x.warn ? `<div class="muted" style="font-size:12px">⚠ ${esc(x.warn)}</div>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nothing differs.</p>'}
      ${u.length ? `<p class="muted" style="font-size:12.5px">Not checked: ${u.map(x => `${esc(x.r.n)} (${esc(x.txt)})`).join(', ')}.</p>` : ''}
      ${l.length ? `<div class="row" style="margin:8px 0 6px"><button class="btn sm" data-blfix="${sw.id}" ${fix ? '' : 'disabled'} title="${esc(fix ? 'Look at the commands and put them on the Push changes list' : sugLocked(sw) || 'These points have no ready commands')}">＋ Add ${fix ? fix + ' ' : ''}fix${fix === 1 ? '' : 'es'} to install wizard</button>${fix && fix < l.length ? `<span class="muted" style="font-size:12px">${l.length - fix} must be changed by hand</span>` : ''}</div>` : ''}`}</div></details>`;
  };
  const groups = [...new Set(BL_RULES.map(r => r.g))];
  pg.innerHTML = `<h2>Baseline · ${esc(s.name)}</h2>
    <p class="lead">Decide once what every switch of this customer should have. NETCOLLECT compares each collected switch with it and shows what differs. Nothing is changed on a switch from this page.</p>
    <div class="row" style="margin-bottom:12px"><button class="btn ${rules.length ? '' : 'primary'}" id="blFill" title="Uses the servers, VLANs and spanning-tree mode that most switches have">Fill in from this site…</button><button class="btn" id="blCopy" ${rules.length && P.sites.length > 1 ? '' : 'disabled'} title="${P.sites.length > 1 ? 'Use the same baseline for another customer' : 'There is only one site'}">Copy to other sites…</button><button class="btn" data-tab="report" ${done.length ? '' : 'disabled'}>Customer report (PDF)…</button></div>
    ${rules.length && done.length ? `<div class="kpis"><div class="kpi"><div class="l">As the baseline</div><div class="v">${good}<span class="muted" style="font-size:13px"> / ${done.length} switches</span></div></div><div class="kpi"><div class="l">Differ</div><div class="v">${differ}</div></div><div class="kpi"><div class="l">Not fully checked</div><div class="v">${done.filter(x => x.unknown).length}</div></div></div>` : ''}
    <details class="igrp" id="blSet" ${ui.blSet === false ? '' : 'open'}><summary>What every switch should have<span class="cnt"><span class="badge">${rules.length} point${rules.length === 1 ? '' : 's'}</span></span></summary><div class="blg">${groups.map(g => `<div class="card"><h3 style="margin-top:0">${esc(g)}</h3>${BL_RULES.filter(r => r.g === g).map(rule).join('')}</div>`).join('')}</div></details>
    <h3>Switches</h3>${!rules.length ? '<p class="muted">Tick at least one point above, or start with <b>Fill in from this site</b>.</p>' : rows.map(row).join('') || '<p class="muted">No switches in this site yet.</p>'}`;
  const change = fn => { s.baseline = structuredClone(blOf(s)); s.baseline.on ||= {}; fn(s.baseline); save(); renderBaseline(pg); };
  $$('[data-bl]', pg).forEach(c => c.onchange = () => change(x => { x.on[c.dataset.bl] = c.checked; }));
  $$('[data-blv]', pg).forEach(c => c.onchange = () => { const r = BL_RULES.find(x => x.k === c.dataset.blv), t = c.value.trim(), val = r.list ? blServers(t) : r.area ? blVlans(t).map(x => `${x.id} ${x.name}`.trim()).join('\n') : t;
    const skipped = r.list ? t.split(/[\s,;]+/).filter(Boolean).length > val.length : r.area && t.split('\n').filter(l => l.trim()).length > blVlans(t).length;
    change(x => { x[r.k] = val; if (val.length) x.on[r.k] = true; }); if (skipped) toast(r.area ? 'Lines that are not "number name" were left out.' : 'Only IP addresses and host names are kept.', { err: true }); });
  $('#blSet', pg).ontoggle = e => { ui.blSet = e.target.open; };
  $$('details[data-blsw]', pg).forEach(d => d.ontoggle = () => { ui.blOpen[d.dataset.blsw] = d.open; });
  $$('[data-blfix]', pg).forEach(e => e.onclick = () => { const x = rows.find(y => y.sw.id === e.dataset.blfix); blFixDialog(x.sw, x.res.filter(y => y.st === 'bad')); });
  $('#blFill', pg).onclick = async () => { await sugLoadCfgs(s.id); if (rules.length && !await confirmBox('Fill in from this site', 'The servers, VLANs and spanning-tree mode are replaced by what most switches have today. Your ticks stay.', 'Fill in')) return; const n = blFromSite(s); change(x => Object.assign(x, n)); };
  $('#blCopy', pg).onclick = () => blCopyDialog(s);
  bindGoto(pg);
}
const blItem = (sw, x) => ({ id: `${sw.id}:bl-${x.r.k}`, lvl: 'rec', cat: 'Baseline', title: `Baseline: ${x.r.n}`, why: x.txt, lines: x.lines, warn: x.warn, save: x.save });
const blCanFix = (sw, x) => sugCanQueue(sw, blItem(sw, x));
const blFixDialog = (sw, l) => sugAddDialog(sw, l.filter(x => blCanFix(sw, x)).map(x => blItem(sw, x)), 'differences from the baseline');
function blCopyDialog(s) {
  const o = P.sites.filter(x => x.id !== s.id);
  modal({ title: 'Copy the baseline', width: 460, body: `<p style="margin-top:0">Copy the baseline of <b>${esc(s.name)}</b> to:</p>${o.map(x => `<label class="chk setrow"><input type="checkbox" value="${esc(x.id)}"><span>${esc(x.name)}${blActive(blOf(x)).length ? ' <span class="badge warn">its own baseline is replaced</span>' : ''}</span></label>`).join('')}`,
    buttons: [{ label: 'Cancel' }, { label: 'Copy', cls: 'primary', onClick: bg => { const l = $$('input:checked', bg).map(c => o.find(x => x.id === c.value)); if (!l.length) return false; for (const x of l) x.baseline = structuredClone(s.baseline); save(); toast(`Copied to ${l.length} site(s).`); } }] });
}
