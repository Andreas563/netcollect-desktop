// The page in a real browser: the whole install wizard, and the same numbers whatever way you take through the program.
const { chromium } = require('playwright-core'); const fs = require('fs'), path = require('path');
const { app, sleep, test, runAll, assert, OUT } = require('./lib'); const { campus, clone } = require('./sim');
const SAMPLES = process.env.NC_SAMPLES || path.join(__dirname, '../../web/samples');
const chrome = process.env.NC_CHROME || fs.readdirSync('/ms-playwright').filter(x => /^chromium-/.test(x)).map(x => `/ms-playwright/${x}/chrome-linux/chrome`)[0];
let B, port = 27920, net = 60;
async function open(dir) {
  const A = await app(port++, dir), p = await (await B.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errs = []; p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400))); p.on('console', m => { if (/Content Security Policy/i.test(m.text())) errs.push(m.text().slice(0, 300)); }); await p.goto(A.url); await p.waitForFunction(() => typeof P !== 'undefined' && (APP?.ready !== false || APP.loadFailed)); await sleep(500);
  const shut = async () => { for (let i = 0; i < 5 && await p.$('.modal-bg'); i++) { const l = p.locator('.modal-bg button', { hasText: 'Decide later' }); if (await l.count()) await l.first().click(); else await p.keyboard.press('Escape'); await sleep(200); } };
  return { A, p, errs, shut, end: async (but = /^$/) => { await p.context().close(); A.stop(); assert.deepStrictEqual(errs.filter(e => !but.test(e)), [], 'JavaScript errors'); } };
}
const files = ['cisco', 'provision', 'cx-if', 'comware', 'comware5', 'forti', 'cisco-if', 'l3-ios', 'l3-nxos', 'juniper', 'extreme', 'voss', 'ciscosb', 'nxos'].map(x => path.join(SAMPLES, x + '.txt'));
/** what the user sees on every page, without times that count by themselves */
const snapshot = async (p, shut) => { const r = {}; for (const t of ['topology', 'switches', 'lldp', 'insights', 'baseline', 'alerts', 'history', 'report', 'aireport', 'stp', 'l3', 'export']) { await p.evaluate(t => go(t), t); await sleep(350); await shut(); r[t] = await p.evaluate(() => (document.querySelector('#nav').innerText + '\n' + document.querySelector('#main').innerText).replace(/\d+ (s|sec|min|h) ago|just now/g, 'T').replace(/\b\d\d?:\d\d(:\d\d)?\b/g, 'T')); } r.counts = JSON.stringify(await p.evaluate(() => sugCounts())); r.report = await p.evaluate(() => suggestionsMarkdown().replace(/Generated:.*/, '')); return r; };
const same = (a, b, what) => { for (const k of Object.keys(a)) if (a[k] !== b[k]) { const x = a[k].split('\n'), y = b[k].split('\n'), i = x.findIndex((l, i) => l !== y[i]); assert.fail(`${what}: "${k}" differs at line ${i + 1}: "${x[i]}" / "${y[i]}"`); } };

test('same numbers and reports after other pages, another site and a restart', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  const badge = () => p.evaluate(() => (document.querySelector('#nav [data-tab=switches]').innerText + JSON.stringify(sugCounts())).replace(/\s+/g, ' ')); const first = await badge();
  const a = await snapshot(p, shut); assert.strictEqual(await badge(), first, 'the badge changed by looking around'); same(a, await snapshot(p, shut), 'second look');
  await p.evaluate(() => { const s = newSite('Other'); P.sites.push(s); P.activeSiteId = s.id; render(); }); await sleep(300); await shut(); await p.evaluate(() => { P.activeSiteId = P.sites[0].id; render(); }); same(a, await snapshot(p, shut), 'after another site');
  await p.evaluate(() => { P.sites = P.sites.filter(s => s.name !== 'Other'); save(true); }); await sleep(1500); await p.reload(); await sleep(1200); await shut(); assert.strictEqual(await badge(), first, 'the badge after a restart'); same(a, await snapshot(p, shut), 'after a restart'); await end();
});
test('no page shows undefined, NaN or [object Object]', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  for (const [t, x] of Object.entries(await snapshot(p, shut))) { const m = x.match(/.{0,40}(\bundefined\b|\bNaN\b|\[object Object\]).{0,20}/); assert(!m, `${t}: ${m?.[0]}`); } await end();
});
test('text from a switch never becomes part of the page, and no inline script can run', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  await p.evaluate(() => {   // every text that comes from a switch, except the keys the program finds things by
    window.bad = {}; new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1) for (const e of [n, ...n.querySelectorAll('xss-x')]) if (e.matches('xss-x')) bad[e.getAttribute('k') + ' in ' + (e.parentElement?.closest('[id]')?.id || '?')] = 1; }).observe(document, { childList: true, subtree: true });
    const skip = /^(id|siteId|sw|src|kind|vendor|key|sev|cfgText|startText|t|at|importedAt|collected|x|y|ip|loginKey|instances)$/;
    const mark = (o, d) => { if (o && d < 10) for (const k of Object.keys(o)) { if (skip.test(k)) continue; if (typeof o[k] === 'string') o[k] += `'"></title><xss-x k="${k}"></xss-x>`; else if (typeof o[k] === 'object') mark(o[k], d + 1); } };
    site().baseline = blFromSite(); for (const r of BL_RULES) site().baseline.on[r.k] = true; mark(P.switches, 0); mark(P.links, 0); for (const s of P.switches) for (const i of Object.values(s.instances || {})) mark(i, 0);
  });
  for (const t of ['topology', 'switches', 'lldp', 'insights', 'baseline', 'alerts', 'history', 'stp', 'l3', 'interfaces', 'collect', 'ping', 'export', 'push']) { await p.evaluate(t => go(t), t); await sleep(150); }
  await p.evaluate(async () => { go('topology'); for (const [type, l] of [['sw', P.switches], ['link', P.links.slice(0, 15)]]) for (const x of l) { ui.sel = { type, id: x.id }; renderMain(); await new Promise(r => setTimeout(r, 30)); } });
  const advice = await p.evaluate(() => { let c = 0; for (const S of P.switches) for (const n of S.data?.lldp || []) for (const end of ['edge', 'not-collected', 'no-tc-data']) { const d = document.createElement('div'); d.innerHTML = tcAdvice({ sw: S, port: n.key, end }, { id: '0' }).txt; document.body.append(d); d.remove(); c++; } return c; }); assert(advice > 5, 'topology change advice looked at');
  assert.deepStrictEqual(Object.keys(await p.evaluate(() => bad)), []);
  await p.context().pages()[0].evaluate(() => { window.ran = 0; document.body.insertAdjacentHTML('beforeend', '<img src="x" onerror="window.ran=1">'); }); await sleep(300);
  assert.strictEqual(await p.evaluate(() => window.ran), 0, 'the page policy stops an inline handler'); await end(/inline event handler/);
});
test('every button and link that names an action has one', async () => {
  const { p, shut, end } = await open(), names = new Set(); const look = async () => { for (const n of await p.evaluate(() => { const l = [...document.querySelectorAll('[data-do]')].map(e => e.dataset.do.split(':')[0]); return l.filter(n => !Object.hasOwn(DO, n)).map(n => '!' + n).concat(l, document.querySelector('[onclick]') ? ['!onclick'] : []); })) names.add(n); };
  for (const t of ['topology', 'switches', 'insights', 'export', 'collect', 'settings']) { await p.evaluate(t => go(t), t); await sleep(150); await look(); }
  await p.evaluate(() => go('topology')); await sleep(200); await p.locator('[data-do=demo]').first().click(); await sleep(500); await shut(); assert(await p.evaluate(() => P.switches.length) > 0, 'the example is loaded');
  for (const t of ['topology', 'switches', 'insights', 'baseline', 'stp', 'export', 'collect', 'settings']) { await p.evaluate(t => go(t), t); await sleep(150); await look(); }
  assert.deepStrictEqual([...names].filter(n => n[0] === '!'), []); assert(names.size > 4, [...names].join()); await end();
});
test('a project that cannot be read is never saved over, and a backup brings it back', async () => {
  const one = await open(), { dir } = one.A; await sleep(1000); for (const n of fs.readdirSync(path.join(dir, 'data', 'backups'))) fs.unlinkSync(path.join(dir, 'data', 'backups', n));   // the one of the empty start project
  await one.p.evaluate(() => { P.sites[0].name = 'Before'; P.settings = { ...P.settings, username: 'kept' }; save(true); }); await sleep(1500); await one.end();
  const f = path.join(dir, 'data', 'project.json'), broken = Buffer.from(fs.readFileSync(f)); broken.fill(7, broken.length - 40); fs.writeFileSync(f, broken); const bk = path.join(dir, 'data', 'backups'); assert(fs.readdirSync(bk).length, 'a backup was made');
  const { p, end } = await open(dir); assert.match(await p.innerText('.toast'), /could not be opened/); await p.evaluate(() => { P.sites[0].name = 'Empty'; save(true); }); await sleep(1500);
  assert(broken.equals(fs.readFileSync(f)), 'the damaged file is left as it is'); await p.locator('.toast button').click(); await p.waitForSelector('[data-bk]'); if (OUT) await p.screenshot({ path: `${OUT}/backups.png` });
  await p.locator('[data-bk]').first().click(); await sleep(500); if (OUT) await p.screenshot({ path: `${OUT}/backup-open.png` }); await p.locator('.modal-bg button', { hasText: 'Replace' }).first().click(); await sleep(1800);
  assert.strictEqual(await p.evaluate(() => P.sites[0].name), 'Before'); await p.reload(); await sleep(1200); assert.strictEqual(await p.evaluate(() => P.sites[0].name + P.settings.username), 'Beforekept', 'saved again, with the settings'); await end();
});
test('baseline: filled in from the site, compared per switch, only safe values are kept, fixes go to the install wizard', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut(); await p.evaluate(() => go('baseline')); await sleep(300);
  await p.click('#blFill'); await sleep(500); let r = await p.evaluate(() => ({ b: site().baseline, per: blAll().per })); assert(r.b.ntp.length && r.per.ntp.bad > 0, JSON.stringify(r));
  await p.fill('[data-blv=ntp]', '10.9.9.9; "x"\\nreload, 10.9.9.8'); await p.press('[data-blv=ntp]', 'Tab'); await sleep(200); assert.deepStrictEqual(await p.evaluate(() => site().baseline.ntp), ['10.9.9.9', '10.9.9.8']);
  await p.fill('[data-blv=vlans]', '10 USERS\n5000 no\n77 New net\n78 a"; reload'); await p.press('[data-blv=vlans]', 'Tab'); await sleep(200); assert.strictEqual(await p.evaluate(() => site().baseline.vlans), '10 USERS\n77 New net');
  const c = await p.evaluate(() => { const x = blAll().rows.find(x => x.sw.vendor === 'cisco' && x.res.length), l = k => x.res.find(y => y.r.k === k).lines; for (const y of blAll().rows) if (y.sw.vendor === 'unknown' && y.bad) throw Error('an unknown vendor is not judged'); return { ntp: l('ntp'), vlans: l('vlans'), id: x.sw.id }; });
  assert.deepStrictEqual(c.ntp, ['ntp server 10.9.9.9', 'ntp server 10.9.9.8']); assert.deepStrictEqual(c.vlans.slice(-3), ['vlan 77', ' name New_net', 'exit']);
  await p.evaluate(id => { for (const k of Object.keys(site().baseline.on)) site().baseline.on[k] = ['ntp', 'vlans'].includes(k); ui.blOpen = { [id]: true }; renderMain(); }, c.id); if (OUT) await p.screenshot({ path: `${OUT}/baseline.png`, fullPage: true });
  await p.click(`[data-blfix="${c.id}"]`); await p.locator('.modal-bg .btn.primary').click(); await sleep(300); assert.strictEqual(await p.evaluate(id => pendAll().filter(x => x.swId === id && /^Baseline/.test(x.label)).length, c.id), 2);
  await p.evaluate(() => { const s = newSite('Two'); P.sites.push(s); render(); }); await p.click('#blCopy'); await p.locator('.modal-bg input').check(); await p.locator('.modal-bg .btn.primary').click(); assert.deepStrictEqual(await p.evaluate(() => P.sites[1].baseline), await p.evaluate(() => P.sites[0].baseline)); await end();
});
test('clean-up: only old files go, after a look and a yes, and the daily one is off until it is ticked', async () => {
  const { A, p, end } = await open(), d = path.join(A.dir, 'data'), old = new Date(Date.now() - 200 * 864e5), run = n => path.join(d, 'collected', 'Site', n);
  for (const n of ['2020-01-01_100000', '2020-02-01_100000', '2020-03-01_100000']) { fs.mkdirSync(run(n), { recursive: true }); fs.writeFileSync(path.join(run(n), 'sw.txt'), 'x'); fs.utimesSync(path.join(run(n), 'sw.txt'), old, old); fs.utimesSync(run(n), old, old); }
  const lg = path.join(d, 'logs', 'app-20200101.log'); fs.writeFileSync(lg, 'x'); fs.utimesSync(lg, old, old); const left = () => fs.readdirSync(path.join(d, 'collected', 'Site'));
  await p.evaluate(() => go('settings')); await p.click('[data-do=cleanOld]'); await sleep(500); assert.match(await p.innerText('#coInfo'), /2 collection\(s\), 0 scan\(s\) and 1 log/); assert.strictEqual(await p.isChecked('#coAuto'), false); assert.strictEqual(left().length, 3);
  await p.fill('#coDays', '300'); await sleep(900); assert.match(await p.innerText('#coInfo'), /Nothing/); await p.fill('#coDays', '90'); await sleep(900); if (OUT) await p.screenshot({ path: `${OUT}/clean.png` });
  await p.locator('.modal-bg .btn', { hasText: 'Delete now' }).click(); await p.locator('.modal-bg').last().locator('.btn', { hasText: 'Cancel' }).click(); assert.strictEqual(left().length, 3, 'cancel deletes nothing');
  await p.locator('.modal-bg .btn', { hasText: 'Delete now' }).click(); await p.locator('.modal-bg').last().locator('.btn.danger').click(); await sleep(600); assert.deepStrictEqual(left(), ['2020-03-01_100000']); assert(!fs.existsSync(lg)); assert(fs.existsSync(path.join(d, 'project.json')));
  await p.click('[data-do=cleanOld]'); await sleep(400); await p.click('#coAuto'); await p.locator('.modal-bg').last().locator('.btn.primary').click(); await sleep(300); assert.deepStrictEqual(await A.api('/api/cleanup/old', {}), { auto: true, days: 90 });
  await assert.rejects(A.api('/api/cleanup/old', { days: 1, apply: true }), /at least 7/); await end();
});
test('customer report: a valid PDF without secrets or commands, addresses can be left out, the page is as before', async () => {
  const { A, p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut(); const dl = path.join(A.dir, 'data', 'downloads'); await p.evaluate(() => { site().baseline = blFromSite(); go('export'); });
  const make = async addr => { await p.click('#btnReport'); for (const c of await p.locator('[data-rp]:not([disabled])').all()) await c.check(); await p.fill('#rpBy', 'Test (æøå) \\ co'); await p.setChecked('#rpAddr', addr); if (OUT) await p.screenshot({ path: `${OUT}/customer-report.png` }); await p.click('#rpSave'); for (let i = 0; i < 50 && !fs.existsSync(dl); i++) await sleep(200); await sleep(500); const f = path.join(dl, fs.readdirSync(dl)[0]), b = fs.readFileSync(f); if (OUT) fs.copyFileSync(f, `${OUT}/report-${addr}.pdf`); fs.rmSync(dl, { recursive: true }); return b.toString('latin1'); };
  const a = await make(true), at = +a.match(/startxref\n(\d+)/)[1]; assert(a.startsWith('%PDF-1.4') && a.slice(at, at + 4) === 'xref');
  a.slice(at).match(/^\d{10} 00000 n/gm).forEach((x, i) => assert(a.slice(+x.slice(0, 10)).startsWith(`${i + 1} 0 obj`), 'object ' + (i + 1)));
  assert(a.includes('/DCTDecode') && a.includes('Baseline check') && a.includes('Test \\(\\346\\370\\345\\) \\\\ co') && /10\.10\.0\.\d/.test(a)); assert(!/configure terminal|system-view|snmp-server|\bsecret\b|key cipher/i.test(a), 'no commands');
  const b = await make(false); assert(!b.includes('/DCTDecode')); assert.deepStrictEqual(b.split('\n').filter(l => / Tj ET$/.test(l) && /\(.*\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b.*\)/.test(l) && !/Release|NX-OS|EXOS|Junos/.test(l)), []);
  assert.deepStrictEqual(await p.evaluate(() => [ui.tab, P.settings.theme ?? null]), ['report', null]); await end();
});
/** stands in for api.anthropic.com: keeps the requests and answers as a stream */
function fakeAI(p) {
  const got = [], F = { got, status: 200, delay: 0, answer: null };
  const srv = require('http').createServer((q, a) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', async () => {
    got.push({ url: q.url, headers: q.headers, raw: b, body: JSON.parse(b) }); await sleep(F.delay);
    if (F.status !== 200) { a.writeHead(F.status, { 'content-type': 'application/json' }); return a.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'no' } })); }
    if (F.status === 200 && F.redirect) { a.writeHead(307, { location: F.redirect }); return a.end(); }
    a.writeHead(200, { 'content-type': 'text/event-stream' }); const ev = o => a.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`), text = JSON.stringify(F.answer);
    if (q.url === '/v1/responses') { // OpenAI and Grok
      ev({ type: 'response.created', response: { status: 'in_progress' } }); ev({ type: 'response.output_text.delta', delta: text });
      ev({ type: 'response.completed', response: { status: 'completed', model: JSON.parse(b).model, output: [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 10, output_tokens: 500 } } }); return a.end();
    }
    ev({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    for (let i = 0; i < text.length; i += 400) ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 400) } });
    ev({ type: 'content_block_stop', index: 0 }); ev({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 500 } }); ev({ type: 'message_stop' }); a.end(); }); });
  F.ready = new Promise(ok => srv.listen(p, '127.0.0.1', ok)); F.stop = () => srv.close(); return F;
}
test('AI report: only the shown summary is sent, without names, addresses or the key on the page', async () => {
  const F = fakeAI(27899); await F.ready; process.env.NC_AI_TEST_HOST = 'http://127.0.0.1:27899'; const { A, p, shut, end } = await open(); delete process.env.NC_AI_TEST_HOST;
  const KEY = 'sk-ant-api03-e2e-test-key-000000', noCode = []; p.on('console', m => { if (/no code for/.test(m.text())) noCode.push(m.text()); });
  await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut(); await p.evaluate(() => { site().name = 'Acme Hospital'; go('export'); }); await p.click('#btnReport'); await p.click('.subnav [data-tab=aireport]');
  // without a key there is only the key field, and the program refuses to send
  await p.fill('#aiKey', 'nonsense'); await p.click('#aiKeySave'); await p.waitForSelector('.toast.err'); await assert.rejects(A.api('/api/ai', { action: 'run', provider: 'claude', input: {}, sha: '' }));
  await p.evaluate(k => { const d = new DataTransfer(); d.setData('text/plain', ' ' + k + '\n'); document.querySelector('#aiKey').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, KEY); await p.waitForSelector('#aiPreview'); assert.strictEqual((await A.api('/api/ai')).provider, 'claude', 'the service is seen from the key'); if (OUT) await p.screenshot({ path: `${OUT}/ai-form.png` });
  const host = await p.evaluate(() => siteSw().find(x => x.data?.version && x.ip).hostname); await p.check('[name=aiLen][value="1"]'); await p.fill('#aiNote', `Acme Hospital, core ${host} on 10.9.8.7, only at night`);
  await p.click('#aiPreview'); const text = await p.locator('#aiText').innerText(); assert.strictEqual(F.got.length, 0, 'the preview sends nothing'); if (OUT) await p.screenshot({ path: `${OUT}/ai-preview.png` });
  const rec = (priority, title, checks) => ({ area: 'security', priority, title, why: 'Because of <img src=x onerror=alert(1)> SW2.', steps: ['Turn it off on SW1.', 'Check the login.'], risk: 'You can lose access.', effort: 'small', checks, devices: ['SW1', 'SW2'] });
  F.answer = { overall: 'poor', summary: 'SW1 needs attention.', strengths: ['Spanning tree runs.'], recommendations: [rec('low', 'Check the firmware', []), rec('high', 'Turn off Telnet', [text.match(/"check":"(\w+)"/)[1], 'made-up'])], next_steps: ['Start with SW1.'], gaps: ['Backups were not measured.'] };
  F.delay = 1500; await p.locator('.modal-bg .btn.primary').click(); await p.waitForSelector('#aiBusy'); await p.waitForSelector('#aiReport', { timeout: 15000 }); if (OUT) await p.screenshot({ path: `${OUT}/ai-report.png`, fullPage: true });
  const { url, headers, raw, body } = F.got[0]; assert.strictEqual(F.got.length, 1); assert(url.startsWith('/v1/messages')); assert(headers.authorization === 'Bearer ' + KEY || headers['x-api-key'] === KEY); assert.strictEqual(body.model, 'claude-opus-5-6'); assert(/LONG report/.test(raw));
  const sent = body.messages[0].content, said = typeof sent === 'string' ? sent : sent.map(x => x.text).join(''); assert.strictEqual(said.replace(/\s+/g, ' ').trim(), text.replace(/\s+/g, ' ').trim(), 'what was shown is what was sent');
  const priv = await p.evaluate(() => siteSw().flatMap(x => [x.hostname, x.ip, x.data?.serial]).filter(x => x && String(x).length > 3).map(String)); assert(priv.length > 20);
  const data = said.slice(said.indexOf('The site:')).toLowerCase(); for (const x of [...priv, 'Acme', '10.9.8.7']) assert(!data.includes(x.toLowerCase()), `${x} was sent`); assert(data.includes('only at night')); assert(!/snmp-server|configure terminal|password-hash|\$1\$/.test(data));
  assert.deepStrictEqual(noCode, [], 'findings without a code');
  const rep = await p.locator('#aiReport').innerText(), names = await p.evaluate(() => [site().ai.names.SW1, site().ai.names.SW2]); assert(rep.includes(names[0] + ' needs attention') && rep.includes('<img src=x') && !rep.includes('made-up') && rep.indexOf('Turn off Telnet') < rep.indexOf('Check the firmware') && /general advice, not measured/.test(rep) && /found in this network/.test(rep) && rep.includes('Claude Opus 5.6'));
  assert.strictEqual(await p.locator('#aiReport img').count(), 0); assert(!(await p.content()).includes(KEY) && !JSON.stringify(await A.api('/api/ai')).includes(KEY) && !A.log().includes(KEY)); assert(!fs.readFileSync(path.join(A.dir, 'local', 'ai.json')).includes(KEY.slice(0, 12)), 'the key is sealed on disk');
  await p.click('#aiPdf'); const dl = path.join(A.dir, 'data', 'downloads'); for (let i = 0; i < 40 && !fs.existsSync(dl); i++) await sleep(200); await sleep(500); const f = path.join(dl, fs.readdirSync(dl)[0]), pdf = fs.readFileSync(f, 'latin1'); assert(pdf.startsWith('%PDF-1.4') && pdf.includes('Turn off Telnet') && !pdf.includes(KEY)); if (OUT) fs.copyFileSync(f, `${OUT}/ai-report.pdf`);
  // a refused key, a changed text and a cancelled report leave the old report alone
  const again = async () => { await p.click('#aiNewBtn'); await p.click('#aiPreview'); await p.locator('.modal-bg .btn.primary').click(); }; F.status = 401; F.delay = 0; await again(); await p.waitForFunction(() => [...document.querySelectorAll('.toast.err')].some(x => /refused the key/.test(x.innerText)));
  F.status = 200; F.delay = 4000; await again(); await p.click('#aiCancel'); await sleep(500); assert.strictEqual((await A.api('/api/ai')).phase, 'idle'); assert(await p.locator('#aiReport').isVisible());
  const n = F.got.length; await assert.rejects(A.api('/api/ai', { action: 'run', provider: 'claude', sha: '0'.repeat(64), input: { long: false, vlans: 0, devices: [{ id: 'SW1', type: '', model: '', software: '', spanning_tree: '', root_bridge: false, read: true }], findings: [] } }), /changed/); assert.strictEqual(F.got.length, n);
  await p.click('#aiNewBtn'); await p.click('#aiKeyDel'); await p.locator('.modal-bg .btn', { hasText: 'Remove' }).click(); await p.waitForSelector('#aiKeyCard'); assert.strictEqual(await p.locator('#aiPreview').count(), 0); assert((await A.api('/api/ai')).providers.every(x => !x.hasKey)); F.stop(); await end();
});
test('AI report: OpenAI, Grok and Copilot get the same text, and each only its own key', async () => {
  const F = fakeAI(27898), H = 'http://127.0.0.1:27898', bin = fs.mkdtempSync(path.join(require('os').tmpdir(), 'nc-cop-')), PATH0 = process.env.PATH; await F.ready;
  // stands in for GitHub's program: writes down how it was started and answers with words around the JSON
  fs.writeFileSync(path.join(bin, 'copilot'), `#!/usr/bin/env node
const fs = require('fs'), d = ${JSON.stringify(bin)}; fs.writeFileSync(d + '/got.json', JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), files: fs.readdirSync('.'), text: fs.readFileSync(0, 'utf8') }));
if (fs.existsSync(d + '/fail')) { console.error('Error: Authentication token found but could not be validated.'); process.exit(1); }
console.log('Here it is:\\n\`\`\`json\\n' + fs.readFileSync(d + '/answer.json', 'utf8') + '\\n\`\`\`');\n`, { mode: 0o755 });
  Object.assign(process.env, { NC_AI_TEST_HOST: H, PATH: bin + ':' + PATH0, OPENAI_API_KEY: 'from-the-pc', GH_TOKEN: 'from-the-pc' }); const { A, p, shut, end } = await open(); for (const k of ['NC_AI_TEST_HOST', 'OPENAI_API_KEY', 'GH_TOKEN']) delete process.env[k]; process.env.PATH = PATH0;
  const KEYS = { openai: 'sk-proj-e2e-openai-key-0000', grok: 'xai-e2e-grok-key-000000000', copilot: 'github_pat_e2e_copilot_0000' }, MODEL = { openai: 'gpt-6.2-sol', grok: 'grok-4.7' }, texts = [];
  await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut(); await p.evaluate(() => go('aireport'));
  await p.waitForSelector('[data-ai]'); assert.strictEqual(await p.locator('[data-ai]').count(), 4); if (OUT) await p.screenshot({ path: `${OUT}/ai-choose.png` });
  F.answer = { overall: 'fair', summary: 'SW1 is fine.', strengths: [], recommendations: [{ area: 'security', priority: 'high', title: 'Use SSH only', why: 'x', steps: [], risk: '', effort: 'small', checks: [], devices: ['SW1'] }], next_steps: [], gaps: [] }; fs.writeFileSync(path.join(bin, 'answer.json'), JSON.stringify(F.answer));
  const seen = k => p.waitForFunction(m => (site().ai || {}).service === m && document.querySelector('#aiReport'), k, { timeout: 20000 }).catch(async e => { throw Error(`${k}: ${JSON.stringify(await A.api('/api/ai'))}\n${e.message}`); });
  for (const [k, name] of [['openai', 'OpenAI'], ['grok', 'Grok'], ['copilot', 'GitHub Copilot']]) {
    if (k !== 'openai') await p.click('#aiNewBtn');
    await p.click(`[data-ai=${k}]`); await p.waitForFunction(n => document.querySelector('#aiKeyCard h3')?.innerText.includes(n), name); assert.strictEqual(await p.locator('#aiPreview').count(), 0, 'nothing works without the key of this service');
    await assert.rejects(A.api('/api/ai', { action: 'key', provider: k, key: 'sk-ant-api03-key-of-another-service' })); if (OUT) await p.screenshot({ path: `${OUT}/ai-key-${k}.png` });
    if (k === 'grok') { await p.context().grantPermissions(['clipboard-read', 'clipboard-write']); await p.evaluate(x => navigator.clipboard.writeText(x), KEYS[k]); await p.click('#aiKeyPaste'); } else { await p.fill('#aiKey', KEYS[k]); await p.click('#aiKeySave'); } await p.click('#aiPreview'); await p.waitForSelector('#aiText'); texts.push(await p.locator('#aiText').innerText()); if (OUT) await p.screenshot({ path: `${OUT}/ai-preview-${k}.png` });
    await p.locator('.modal-bg .btn.primary').click(); await seen(name); assert((await p.locator('#aiReport').innerText()).includes('Use SSH only'));
  }
  assert(texts[0].length > 200 && texts.every(t => t === texts[0])); assert.strictEqual(F.got.length, 2, 'Copilot does not use the other addresses');
  const flat = t => t.replace(/\s+/g, ' ').trim(); ['openai', 'grok'].forEach((k, i) => { const g = F.got[i], b = g.body; assert.strictEqual(g.url, '/v1/responses'); assert.strictEqual(g.headers.authorization, 'Bearer ' + KEYS[k]); assert.strictEqual(b.model, MODEL[k]); assert.strictEqual(b.store, false); assert.strictEqual(flat(b.input[1].content), flat(texts[0])); assert(b.text.format.strict && !b.tools); });
  const c = JSON.parse(fs.readFileSync(path.join(bin, 'got.json'))), all = JSON.stringify(c); assert.strictEqual(c.env.COPILOT_GITHUB_TOKEN, KEYS.copilot); assert(c.args.includes('--available-tools=') && !c.args.join().includes('github_pat_')); assert.deepStrictEqual(c.files, []); assert(!all.includes('from-the-pc') && c.env.HOME !== process.env.HOME && flat(c.text).includes(flat(texts[0])));
  assert(!fs.existsSync(path.dirname(c.cwd)), 'the folder of Copilot is deleted'); for (const k in KEYS) for (const j in KEYS) if (k !== j) assert(!(j === 'copilot' ? all : F.got.find(g => g.body.model === MODEL[j]).raw + JSON.stringify(F.got.find(g => g.body.model === MODEL[j]).headers)).includes(KEYS[k]), `${j} got the key of ${k}`);
  const page = await p.content(), st = JSON.stringify(await A.api('/api/ai')), disk = fs.readFileSync(path.join(A.dir, 'local', 'ai.json'), 'latin1'); for (const x of Object.values(KEYS)) assert(![page, st, disk, A.log()].some(t => t.includes(x)), 'a key is only in the vault');
  // a refused token, a redirect and another model
  const send = async () => { await p.click('#aiNewBtn'); await p.click('#aiPreview'); await p.locator('.modal-bg .btn.primary').click(); }, err = re => p.waitForFunction(r => [...document.querySelectorAll('.toast.err')].some(x => new RegExp(r).test(x.innerText)), re);
  fs.writeFileSync(path.join(bin, 'fail'), ''); await send(); await err('did not accept the token, or');
  await p.click('#aiNewBtn'); await p.click('[data-ai=grok]'); await p.waitForFunction(() => /Grok key saved/.test(document.querySelector('#aiKeyNew')?.closest('p').innerText)); await p.click('#aiModelSet'); await p.fill('#aiModelIn', 'grok-next'); await p.locator('.modal-bg .btn.primary').click(); await p.waitForFunction(() => /grok-next/.test(document.querySelector('#aiKeyNew')?.closest('p').innerText));
  F.redirect = H + '/elsewhere'; await p.click('#aiPreview'); await p.locator('.modal-bg .btn.primary').click(); await err('answered 307'); assert.strictEqual(F.got.length, 3); assert.strictEqual(F.got[2].body.model, 'grok-next', 'and the redirect was not followed');
  F.stop(); await end(); fs.rmSync(bin, { recursive: true, force: true });
});
test('importing the same files again changes nothing', async () => {
  const { p, shut, end } = await open(); const imp = async () => { await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut(); return p.evaluate(() => [P.switches.length, P.links.length, JSON.stringify(sugCounts())].join(' / ')); }; const a = await imp(); assert.strictEqual(await imp(), a); await end();
});

test('topology: the toolbar stays on one line when a device panel opens, Collect all and Export keep their text', async () => {
  const { p, end } = await open(); await p.evaluate(() => { loadDemo(); render(); go('topology'); });
  for (const width of [1920, 1860, 1680, 1440]) for (const dirty of [false, true]) {
    await p.setViewportSize({ width, height: 900 });
    const r = await p.evaluate(dirty => {
      ui.sel = { type: 'sw', id: siteSw()[0].id }; renderTopology($('#main')); updateLayoutBar(new Set(dirty ? [site().id] : []));
      const ys = [...document.querySelectorAll('.toolbar>.tb-group')].filter(e => e.offsetWidth).map(e => { const b = e.getBoundingClientRect(); return (b.top + b.bottom) / 2; });
      return { panel: $('#panel').offsetWidth, bar: !!$('#tbSaveLayout'), collect: !!$('#tbCollectAll'), off: Math.max(...ys) - Math.min(...ys), find: $('#tbFind').offsetWidth,
        text: [...document.querySelectorAll('.toolbar>.tb-group .btn>span')].filter(e => e.offsetWidth).map(e => e.innerText) };
    }, dirty);
    assert(r.panel > 500 && r.bar === dirty && r.collect, JSON.stringify(r)); for (const t of ['Collect all', 'Map', 'Export']) assert(r.text.includes(t), `${width} px: ${t} has no text`);
    if (dirty && width === 1440) continue; // 880 px with the layout buttons too: two lines are fine
    assert(r.off < 6, `${width} px${dirty ? ' with layout buttons' : ''}: the toolbar wraps ${JSON.stringify(r)}`); assert(r.find >= 80, 'the search field is too narrow');
  } await end();
});
test('topology: cables are thicker the faster they are, in both layouts', async () => {
  const { p, end } = await open();
  const r = await p.evaluate(() => {
    loadDemo(); render(); const by = h => siteSw().find(s => s.hostname === h), sp = (h, port, speed) => { const d = by(h).data; (d.ifs ||= {})[normPort(port)] = { port, speed, link: 'up' }; };
    sp('ACC-A1', '49', '100'); sp('ACC-A2', '49', '1000FDx'); sp('CORE-01', '1/1/49', '10G'); drawTopo();
    const find = (h, port) => siteLinks().find(l => [l.a, l.b].some(e => e.sw === by(h).id && normPort(e.port) === normPort(port)));
    const line = (h, port) => { const e = document.querySelector(`#glinks [data-link="${find(h, port).id}"] .ln`); return [+e.getAttribute('stroke-width'), e.getAttribute('stroke')]; };
    return { a: line('ACC-A1', '49'), b: line('ACC-A2', '49'), c: line('CORE-01', '1/1/49'), none: line('CORE-01', '1/1/51'), schem: [['ACC-A1', '49'], ['ACC-A2', '49'], ['CORE-01', '1/1/49']].map(x => schemCableW(find(...x).id)), legend: document.querySelector('#legend').innerText };
  });
  assert(r.a[0] < r.b[0] && r.b[0] < r.c[0] && r.schem[0] < r.schem[1] && r.schem[1] < r.schem[2], JSON.stringify(r)); assert.strictEqual(new Set([r.a[1], r.b[1], r.c[1]]).size, 3, 'colours'); assert.strictEqual(r.none[0], 2.2); assert.match(r.legend, /100M\s+1G\s+10G/); await end();
});
test('topology: a touchpad pinch zooms the drawing around the fingers, never the page', async () => {
  const { p, end } = await open(); await p.evaluate(() => { loadDemo(); render(); }); await sleep(400);
  const cdp = await p.context().newCDPSession(p), r = await p.evaluate(() => { const r = document.querySelector('#svg').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 3), y: Math.round(r.y + r.height / 3) }; });
  const look = () => p.evaluate(({ x, y }) => ({ k: site().view.k, w: toWorld({ clientX: x, clientY: y }), page: visualViewport.scale, dpr: devicePixelRatio }), r);
  const pinch = async f => { await cdp.send('Input.synthesizePinchGesture', { x: r.x, y: r.y, scaleFactor: f, relativeSpeed: 400, gestureSourceType: 'mouse' }); await sleep(300); };
  const a = await look(); await pinch(1.5); const b = await look(); await pinch(0.5); const c = await look();
  assert(b.k > a.k * 1.2, `spread: ${a.k} -> ${b.k}`); assert(c.k < b.k * 0.8, `pinch: ${b.k} -> ${c.k}`); assert(Math.hypot(b.w.x - a.w.x, b.w.y - a.w.y) < 2, 'the point under the fingers stays'); for (const x of [b, c]) assert(x.page === 1 && x.dpr === a.dpr, 'the page itself was zoomed');
  await p.evaluate(() => go('switches')); await sleep(300); await pinch(2); assert.strictEqual(await p.evaluate(() => visualViewport.scale), 1, 'another page was zoomed'); await end();
});
test('topology: a right click opens only the menu, a left click opens the panel', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  await p.evaluate(() => { ui.pingWin = false; ui.sel = null; ui.multi.clear(); go('topology'); }); await sleep(500); await shut();
  const ids = await p.evaluate(() => siteSw().map(s => s.id)), cable = await p.evaluate(() => { const [a, b] = siteSw(), l = { id: uid(), siteId: a.siteId, a: { sw: a.id, port: '1' }, b: { sw: b.id, port: '1' }, src: 'manual' }; P.links.push(l); drawTopo(); fit(); return l.id; }); await sleep(300);
  const click = async (sel, button) => { const at = await p.evaluate(sel => { for (const el of document.querySelectorAll('#svg ' + sel)) { const r = el.getBoundingClientRect(); for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) { const x = r.left + r.width * i / 20, y = r.top + r.height * j / 20; if (document.elementFromPoint(x, y)?.closest(sel)) return [x, y]; } } }, sel); assert(at, 'not visible: ' + sel); await p.mouse.click(...at, { button }); await sleep(300); };
  const state = () => p.evaluate(() => ({ menu: !!document.querySelector('#ctxMenu'), panel: !document.querySelector('#panel').classList.contains('closed'), sel: ui.sel?.id || ui.sel?.type || null, multi: ui.multi.size }));
  const node = i => `[data-node="${ids[i]}"]`, link = `[data-link="${cable}"]`;
  await click(node(0), 'right'); assert.deepStrictEqual(await state(), { menu: true, panel: false, sel: null, multi: 0 }, 'right click on a device'); await p.evaluate(() => hideCtx());
  await click(link, 'right'); assert.deepStrictEqual(await state(), { menu: true, panel: false, sel: null, multi: 0 }, 'right click on a cable'); await p.evaluate(() => hideCtx());
  await click(node(0), 'left'); assert.deepStrictEqual(await state(), { menu: false, panel: true, sel: ids[0], multi: 0 }, 'left click on a device');
  await click(node(1), 'right'); assert.deepStrictEqual(await state(), { menu: true, panel: true, sel: ids[0], multi: 0 }, 'an open panel stays on its device'); await p.evaluate(() => hideCtx());
  await p.evaluate(ids => { selectIds(ids.slice(0, 2)); drawTopo(); renderPanel(); fit(); }, ids); await sleep(300);
  await click(node(0), 'right'); assert.deepStrictEqual(await state(), { menu: true, panel: true, sel: 'multi', multi: 2 }, 'marked devices stay marked'); await p.evaluate(() => hideCtx());
  await click(node(2), 'right'); assert.deepStrictEqual(await state(), { menu: true, panel: false, sel: null, multi: 0 }, 'right click beside the marked devices'); await end();
});

test('topology: the device window shows the card of the Devices page and can be made larger', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  const id = await p.evaluate(() => { ui.pingWin = false; ui.devIfAll = true; const s = siteSw().find(s => s.data?.cfgId && chgOk(s) && Object.keys(s.data.ifs || {}).length); s.role = 'core'; ui.sel = { type: 'sw', id: s.id }; ui.pcl = null; go('topology'); return s.id; }); await sleep(300); await shut();
  const labels = root => p.evaluate(root => [...document.querySelectorAll(root + ' .df>label')].map(x => x.textContent), root);
  const win = await labels('#panel'); for (const l of ['Hostname', 'Mgmt IP', 'Vendor', 'Type', 'Notes']) assert(win.includes(l), l); assert(!win.includes('Role'), 'no role');
  // the running-config is in the right-click menu only, also with every section open
  await p.evaluate(id => { ui.pcl = { id, keys: new Set([...document.querySelectorAll('[data-ptoggle]')].map(x => x.dataset.ptoggle)) }; renderPanel(); }, id);
  assert.doesNotMatch(await p.innerText('#panel'), /(show|view|download) running-config/i); assert.strictEqual(await p.locator('#panel [data-cfgv], #panel [data-cfgd], #panel [data-cfgdl], #panel [data-cfgview]').count(), 0);
  await p.click('#pMore'); assert.doesNotMatch(await p.innerText('#ctxMenu'), /running-config/); await p.evaluate(() => hideCtx());
  const menu = await p.evaluate(id => deviceActions(swById(id)).map(a => a.label), id); for (const l of ['Show running-config', 'Download running-config']) assert(menu.includes(l), l);
  // larger and back: button, Esc, a click beside it. Nothing hangs over the edge
  const size = () => p.evaluate(() => { const e = document.querySelector('#panel'), r = e.getBoundingClientRect(); return { w: r.width, over: e.scrollWidth - e.clientWidth, sel: ui.sel?.id }; });
  const a = await size(); assert(a.over <= 0, 'too wide: ' + JSON.stringify(a)); await p.click('.dwh [data-pbig]'); const b = await size(); assert(b.w > a.w * 1.8 && b.over <= 0, JSON.stringify([a, b]));
  await p.keyboard.press('Escape'); assert.deepStrictEqual(await size(), a); await p.click('.dwh [data-pbig]'); await p.mouse.click(20, 500); assert.deepStrictEqual(await size(), a, 'click beside the window');
  // a field and a port edited here are the same as on the Devices page
  await p.fill('#panel [data-f=notes]', 'rack 4'); await p.press('#panel [data-f=notes]', 'Tab'); const port = p.locator('#panel [data-pe$="|desc"]:enabled').first(); await port.fill('printer'); await port.press('Tab'); await sleep(200);
  assert.deepStrictEqual(await p.evaluate(id => [swById(id).notes, pendFor(swById(id)).length, swById(id).role], id), ['rack 4', 1, 'core']); assert.match(await p.innerText('#panel .dwb'), /1 pending/);
  await p.evaluate(id => { (ui.devOpen ||= new Set()).add(id); ui.devView = 'cards'; go('switches'); }, id); await sleep(200); const card = await labels(`[data-dc="${id}"]`); assert(card.includes('Hostname') && !card.includes('Role')); assert(await p.locator(`[data-dc="${id}"] [data-cfgv]`).count(), 'the Devices page keeps its link'); await end();
});

test('topology: closing the device window gives the drawing its full width back, also after the window was dragged wider', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  await p.evaluate(() => { ui.pingWin = false; ui.sel = null; go('topology'); }); await sleep(300); await shut();
  const w = () => p.evaluate(() => Math.round(document.querySelector('#cw').getBoundingClientRect().width)), map = () => p.evaluate(() => document.querySelector('#mmView').getAttribute('width'));
  const pick = () => p.evaluate(() => { ui.sel = { type: 'sw', id: siteSw().find(s => s.data).id }; drawTopo(); renderPanel(); }), full = await w(), all = await map(); assert.strictEqual(full, 1440);
  await pick(); const b = await p.locator('#panel .presize').boundingBox(); await p.mouse.move(b.x + 2, 500); await p.mouse.down(); await p.mouse.move(b.x - 150, 500); await p.mouse.up(); assert(Math.abs(await w() - (b.x - 152)) < 4, 'dragged wider');
  for (const close of [() => p.click('#pClose'), () => p.keyboard.press('Escape'), async () => { await p.click('.dwh [data-pbig]'); await p.click('#pClose'); }]) { await p.evaluate(() => document.activeElement?.blur()); await close(); assert.strictEqual(await w(), full, 'grey area left: ' + close); assert.strictEqual(await map(), all, 'the overview map'); await pick(); assert(await w() < full - 600, 'the chosen width is kept'); }
  // a width chosen on a large screen leaves room for the drawing on a small one
  await p.evaluate(() => { P.settings.panelW = 1800; renderPanel(); }); assert(await w() >= 290, 'no room for the drawing: ' + await w()); await end();
});

test('the suggestions number is shown under Devices only, not in the menu', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  const n = await p.evaluate(() => { const c = sugCounts(); return { want: String(c.urgent || c.rec), devices: String(siteSw().length) }; }); assert(+n.want > 0, 'the samples give suggestions');
  const badges = sel => p.evaluate(sel => [...document.querySelectorAll(sel + ' .badge')].map(x => x.textContent), sel);
  for (const t of ['topology', 'switches', 'insights', 'stp']) { await p.evaluate(t => go(t), t); await sleep(200); assert.deepStrictEqual(await badges('#nav [data-tab=switches]'), [n.devices], 'menu on ' + t); }
  await p.click('#nav [data-tab=switches]'); await sleep(200); assert.deepStrictEqual(await badges('.subnav [data-tab=insights]'), [n.want]); await end();
});
test('back: to the same device, place and site, with the button, the mouse and the keyboard', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  const ids = await p.evaluate(() => { ui.pingWin = false; go('topology'); fit(); return siteSw().filter(s => s.data && !s.stub).map(s => s.id); }); await sleep(300); await shut();
  const at = () => p.evaluate(() => [ui.tab, ui.tab === 'topology' ? ui.sel?.id || null : null]), pick = id => p.evaluate(id => { ui.sel = { type: 'sw', id }; drawTopo(); renderPanel(); }, id);
  const mouse = b => p.evaluate(b => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick']) document.querySelector('#main').firstElementChild.dispatchEvent(new (t.startsWith('p') ? PointerEvent : MouseEvent)(t, { button: b, bubbles: true, cancelable: true })); }, b);
  assert(await p.isDisabled('header #navBack'), 'in the top bar, with nowhere to go back to at the start');
  // topology panel -> install wizard -> back, with the panel as it was
  await pick(ids[0]); await p.click('[data-ptoggle=stp]'); await p.click('[data-ptoggle=findings]'); await p.evaluate(() => { document.querySelector('#panel').scrollTop = 120; }); await sleep(100); const y = await p.evaluate(() => document.querySelector('#panel').scrollTop); assert(y > 0);
  await p.evaluate(() => go('push')); assert.match(await p.getAttribute('#navBack', 'title'), new RegExp('^Back to ' + await p.evaluate(id => swById(id).hostname, ids[0])));
  await p.click('#navBack'); await sleep(200); assert.deepStrictEqual(await at(), ['topology', ids[0]]); assert.strictEqual(await p.evaluate(() => document.querySelector('#panel').scrollTop), y, 'the panel is where it was');
  await p.keyboard.press('Alt+ArrowRight'); assert.deepStrictEqual(await at(), ['push', null]); await p.keyboard.press('Alt+ArrowLeft'); assert.deepStrictEqual(await at(), ['topology', ids[0]]);
  // another device is a step of its own; closing the panel is not
  await pick(ids[1]); await p.evaluate(() => { ui.sel = null; drawTopo(); renderPanel(); }); await pick(ids[2]);
  await mouse(3); assert.deepStrictEqual(await at(), ['topology', ids[1]]); await mouse(3); assert.deepStrictEqual(await at(), ['topology', ids[0]]); await mouse(4); assert.deepStrictEqual(await at(), ['topology', ids[1]]);
  // an opened card on Devices, scrolled down
  const last = ids[ids.length - 1]; await p.evaluate(id => { ui.devView = 'cards'; (ui.devOpen ||= new Set()).add(id); go('switches'); document.querySelector(`[data-dc="${id}"]`).scrollIntoView(); }, last); await sleep(200);
  const top = () => p.evaluate(id => Math.round(document.querySelector(`[data-dc="${id}"]`).getBoundingClientRect().top), last), was = await top(); await p.evaluate(() => go('push')); await sleep(200); await p.click('#navBack'); await sleep(500); assert.deepStrictEqual(await at(), ['switches', null]); assert(Math.abs(await top() - was) < 3, `card at ${await top()}, was at ${was}`);
  // an open dialog stays; nothing moves behind it
  await p.evaluate(() => { modal({ title: 'T', body: 'x' }); }); await p.keyboard.press('Alt+ArrowLeft'); await mouse(3); assert.deepStrictEqual(await at(), ['switches', null]); await p.evaluate(() => document.querySelector('.modal-bg').remove());
  // another site, and a device that was deleted meanwhile
  await p.evaluate(() => { const s = newSite('Other'); P.sites.push(s); P.activeSiteId = s.id; siteChanged(); render(); CRED.pw = 'x'; }); await p.keyboard.press('Alt+ArrowLeft'); assert.deepStrictEqual(await p.evaluate(() => [P.activeSiteId === P.sites[0].id, ui.tab, CRED.pw]), [true, 'switches', ''], 'the other site\'s password is forgotten');
  await p.evaluate(id => { P.switches = P.switches.filter(s => s.id !== id); P.links = P.links.filter(l => l.a.sw !== id && l.b.sw !== id); go('stp'); }, ids[1]); await p.keyboard.press('Alt+ArrowLeft'); await p.keyboard.press('Alt+ArrowLeft'); assert.deepStrictEqual(await at(), ['topology', null]); await p.keyboard.press('Alt+ArrowLeft'); assert.deepStrictEqual(await at(), ['topology', ids[0]]);
  await end();
});

test('the right-click menu of the browser opens in text fields only', async () => {
  const { p, shut, end } = await open(); await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut();
  await p.evaluate(() => { ui.pingWin = false; ui.sel = null; go('topology'); fit(); window.CM = []; window.addEventListener('contextmenu', e => CM.push([!!e.target.closest('#ctxMenu'), e.defaultPrevented])); }); await sleep(500); await shut();
  const right = async (x, y) => { await p.evaluate(() => { CM.length = 0; }); await p.mouse.click(x, y, { button: 'right' }); await sleep(200); return p.evaluate(() => CM); };
  const mid = async sel => { const b = await p.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  // low in the window our menu moves up and lies under the pointer; Windows sends contextmenu only then, so click there once more
  const [x, y] = await p.evaluate(() => { const s = siteSw()[0], r = document.querySelector('#svg').getBoundingClientRect(), v = site().view; v.x = 300 - s.x * v.k; v.y = r.height - 60 - s.y * v.k; applyView(); document.querySelectorAll('#legend, #minimap').forEach(e => { e.hidden = true; }); return [r.left + 300, r.top + r.height - 60]; });
  assert.deepStrictEqual(await right(x, y), [[false, true]], 'on a device'); assert(await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('#ctxMenu'), [x, y]), 'the menu is under the pointer');
  assert.deepStrictEqual(await right(x, y), [[true, true]], 'on our own menu'); await p.evaluate(() => hideCtx());
  assert.deepStrictEqual(await right(...await mid('#nav [data-tab=switches]')), [[false, true]], 'on the page tabs');
  await p.evaluate(() => { const i = document.createElement('input'); i.id = 'cmText'; i.style = 'position:fixed;left:400px;top:300px;z-index:9999'; document.body.append(i); });
  assert.deepStrictEqual(await right(...await mid('#cmText')), [[false, false]], 'in a text field'); await end();
});

/** the four simulated switches collected by the program and drawn in the page */
async function site(opt) {
  const o = await open(), { A, p, shut } = o, C = campus(`127.0.${++net}`, opt), l = Object.values(C); opt?.prep?.(l); for (const s of l) await s.listen();
  const j = await A.job((await A.api('/api/collect', { siteId: 's', siteName: 'E2E', username: 'admin', password: 'Sim-pw-1', hosts: l.map(s => ({ ip: s.ip, hostname: '', vendor: '' })) })).id); assert(j.items.every(x => x.status === 'done'), JSON.stringify(j.items));
  await p.setInputFiles('#fileLogs', j.outputs.map(x => ({ name: x.file, mimeType: 'text/plain', buffer: Buffer.from(x.text) }))); await sleep(1500); await shut();
  await p.evaluate(ips => { for (const s of P.switches) s.ip ||= ips[s.hostname]; site().loginUser = 'admin'; CRED.pw = 'Sim-pw-1'; save(true); }, Object.fromEntries(l.map(s => [s.hostname, s.ip])));
  const seen = await p.evaluate(() => P.switches.map(s => [s.hostname, s.vendor, s.ip, (s.data?.lldp || []).length]).sort()); assert.deepStrictEqual(seen, l.map(s => [s.hostname, s.vendor, s.ip, s.trunks.length]).sort());
  /** VLAN 77 on every switch through the wizard's own pages */
  o.push = async (st = {}) => {
    await p.evaluate(st => { ui.pingWin = false; const w = wizSt(); Object.assign(w, { do: { pending: false, vlans: true, custom: false, stats: false, fw: false }, vlans: [{ id: '77', name: 'TEST77' }], batch: 4, rollback: 10 }, st); for (const s of P.switches) w.sel[s.id] = true; go('push'); }, st); await sleep(400);
    await p.locator('button', { hasText: 'Review and push 4' }).click(); await p.check('#wzRead'); await p.fill('#wzN', '4'); await p.locator('.modal-bg button', { hasText: 'Push to 4' }).click();
    await p.waitForFunction(() => wizSt().run && wizSt().run.state !== 'running', null, { timeout: 80000 }); if (OUT) await p.screenshot({ path: `${OUT}/wizard-${net}.png` });
    return p.evaluate(() => ({ state: wizSt().run.state, sw: Object.fromEntries(P.switches.map(s => [s.hostname, wizSt().run.sw[s.id]])), log: wizSt().log.join('\n') }));
  };
  o.C = C; o.l = l; o.done = async () => { l.forEach(s => s.close()); await o.end(); }; return o;
}
const all77 = c => c.vlans.get(77) === 'TEST77' && [...c.ports.values()].every(x => x.vlans.has(77) && x.vlans.has(10) && x.vlans.has(20));
test('alerts: a scheduled collect reports a changed configuration, neighbour and root bridge once, and never what it could not read', async () => {
  const o = await site(), { A, p, C, shut } = o; await A.api('/api/creds', { key: 'sim', username: 'admin', password: 'Sim-pw-1' }); await p.evaluate(() => { site().loginKey = 'sim'; save(true); });
  const id = await p.evaluate(() => site().id), notes = () => A.log().split('\n').filter(l => /^alerts: .*new [1-9]/.test(l));
  const run = async () => { await A.api('/api/schedule/run', { siteId: id }); for (let i = 0; i < 200 && !(await A.api('/api/schedule/pending')).length; i++) await sleep(150); await p.evaluate(() => importPending()); await sleep(300); await shut(); return p.evaluate(() => alOpen(site().id).map(a => ({ type: a.type, sev: a.sev, title: a.title, sw: a.sw.map(x => x.name).sort(), detail: a.detail.join(' '), add: a.add, del: a.del, pushed: !!a.pushed }))); };
  await sleep(1200); assert.deepStrictEqual(await run(), [], 'nothing changed'); assert.strictEqual(await p.locator('.al-pill').count(), 0); assert.deepStrictEqual(notes(), []);
  C.core.running.extra.push('username eve secret 5 $1$HASHHASH', 'ntp server 10.9.9.9'); C.cw.trunks.push({ port: 'Ten-GigabitEthernet1/0/9', vlans: [10], nb: { name: 'ROGUE-SW', ip: '10.6.6.6', mac: '00:11:22:33:66:66', port: '1' } }); C.pv.fault.drop = /^show running-config$/; C.pv.running.extra.push('ntp server 10.9.9.9');
  for (const s of o.l) s.root = C.cw.mac;
  // the change is seen by a manual collect first: the scheduled one still reports it
  const j = await A.job((await A.api('/api/collect', { siteId: id, siteName: 'E2E', username: 'admin', password: 'Sim-pw-1', hosts: [{ ip: C.core.ip, hostname: '', vendor: '' }] })).id); await p.evaluate(x => { importText(x.text, x.file, { siteId: site().id }); save(); alPushed(P.switches.find(s => s.hostname === 'SIM-CW')); }, j.outputs[0]); await sleep(1000);
  const r = await run(), cfg = r.filter(a => a.type === 'cfg'), nb = r.filter(a => a.type === 'nb'), root = r.filter(a => /^New root bridge/.test(a.title));
  assert.deepStrictEqual(cfg.map(a => [a.sw[0], a.add, a.del]), [['SIM-CORE', 2, 0]], JSON.stringify(r)); assert(/username eve/.test(cfg[0].detail) && !/HASHHASH/.test(JSON.stringify(await p.evaluate(() => P.watch))), 'the secret is hidden: ' + cfg[0].detail);
  assert.deepStrictEqual(nb.map(a => [a.sw[0], a.title, a.pushed]), [['SIM-CW', 'New switch: ROGUE-SW', true]], JSON.stringify(nb));
  assert.strictEqual(root.length, 1, JSON.stringify(root)); assert.strictEqual(root[0].sev, 'crit'); assert.match(root[0].title, /SIM-CW/); 
  assert.strictEqual(notes().length, 1); assert(!/SIM|E2E/.test(notes()[0]), 'no names in the notification');
  await p.evaluate(() => go('topology')); await p.click('.al-pill'); await sleep(300); const txt = await p.innerText('#page'); assert.match(txt, /Not compared, because they could not be read:.*SIM-PV/s); if (OUT) await p.screenshot({ path: `${OUT}/alerts.png` });
  await p.locator('[data-alcfg]').first().click(); await sleep(600); assert.match(await p.innerText('#hrDiff'), /ntp server 10\.9\.9\.9/); { const x = await p.innerText('#hrDiff'); assert(!/HASHHASH/.test(x), x); } if (OUT) await p.screenshot({ path: `${OUT}/alerts-lines.png` }); await p.keyboard.press('Escape'); await p.locator('.modal-bg button', { hasText: 'Close' }).click();
  await p.locator('[data-alok]').first().click(); assert.strictEqual(await p.evaluate(() => alCount()), r.length - 1); await p.evaluate(() => undo()); assert.strictEqual(await p.evaluate(() => alCount()), r.length - 1, 'undo leaves alerts alone');
  C.pv.fault = {}; const again = (await run()).filter(a => !r.some(b => b.title === a.title && b.sw[0] === a.sw[0])); assert.deepStrictEqual(again.filter(a => a.type === 'cfg').map(a => a.sw[0]), ['SIM-PV'], 'reported when it can be read again: ' + JSON.stringify(again)); assert(again.every(a => a.sw.join() === 'SIM-PV'), JSON.stringify(again));
  if (await p.locator('#alAllOk').count()) await p.click('#alAllOk'); else await p.evaluate(() => { go('alerts'); document.querySelector('#alAllOk, [data-alok]').click(); }); assert.strictEqual(await p.evaluate(() => alCount()), 0); assert.strictEqual(await p.locator('.al-pill').count(), 0);
  await p.evaluate(() => save(true)); await sleep(1200); await p.reload(); await sleep(1200); assert.strictEqual(await p.evaluate(() => alCount() + '/' + (P.watch.sites[P.activeSiteId].list.length > 3)), '0/true', 'kept after a restart'); await o.done();
});
test('alerts: one alert for a new root bridge that every switch sees, moved ports and lost neighbours, nothing for phones or unread output', async () => {
  const { p, end } = await open(); const r = await p.evaluate(async () => {
    const nb = (local, sysName, x = {}) => ({ local, key: Parser.normPort(local), sysName, chassisMac: x.mac || '', isSwitch: !x.phone, ...x }), inst = (root, up, blk = [], me) => ({ MST0: { rootMac: root, bridgeMac: me || '00:00:00:00:00:99', isRoot: root === me, rootPort: root === me ? '' : up, ports: Object.fromEntries(blk.map(x => [x, { port: x, key: x, role: 'Alternate' }])) } });
    const add = h => { const s = { id: h, uuid: h, siteId: site().id, hostname: h, ip: '', vendor: 'arubacx', x: 0, y: 0 }; P.switches.push(s); return s; }, A = add('A'), B = add('B'), R = '00:00:00:00:00:01', N = '00:00:00:00:00:02';
    const run = async (t, a, b, items = []) => { const n = await alAfter(site().id, { time: t, items }, [[A, a], [B, b]].filter(x => x[1]).map(([sw, d]) => ({ sw, d: sw.data = { hostname: sw.hostname, stp: { protocol: 'mstp', instances: {} }, ...d } }))); return alSite().list.slice(0, n).map(a => `${a.sev} ${a.sw.map(x => x.name).join('+')} ${a.title} ${a.detail.join(' ')}`).sort(); };
    const out = [], lA = [nb('1/1/1', 'X', { mac: '00:00:00:00:01:01' }), nb('1/1/2', 'Y'), nb('1/1/7', 'phone', { phone: true })], sA = inst(R, '1/1/1', ['1/1/2']);
    out.push(await run('2026-01-01T06:00:00', { lldp: lA, stp: { protocol: 'mstp', instances: sA } }, { lldp: [], stp: { protocol: 'mstp', instances: inst(R, '1/1/1') } }));
    out.push(await run('2026-01-02T06:00:00', { lldp: [nb('1/1/1', 'X', { mac: '00:00:00:00:01:ff' }), nb('1/1/3', 'Y'), nb('1/1/8', 'pc', { phone: true })], stp: { protocol: 'mstp', instances: inst(R, '1/1/1', ['1/1/3']) } }, { lldp: [], stp: { protocol: 'mstp', instances: inst(R, '1/1/5') } }));
    out.push(await run('2026-01-03T06:00:00', { lldp: [nb('1/1/3', 'Y')], stp: { protocol: 'mstp', instances: inst(N, '1/1/3') } }, { lldp: [], stp: { protocol: 'mstp', instances: inst(N, '1/1/6') } }));
    out.push(await run('2026-01-04T06:00:00', null, null, [{ status: 'failed', hostname: 'A' }, { status: 'failed', hostname: 'B' }]));
    out.push(await run('2026-01-05T06:00:00', { lldp: [nb('1/1/3', 'Y')], stp: { protocol: 'mstp', enabled: false, instances: {} } }, null)); return out;
  });
  assert.deepStrictEqual(r, [[], ['warn A Other ports are blocked 1/1/2 → 1/1/3 in MST0.', 'warn A Y is on other ports 1/1/2 → 1/1/3', 'warn B The way to the root bridge moved to another port 1/1/1 → 1/1/5 in MST0.'],
    ['crit A+B New root bridge: 00:00:00:00:00:02 Was 00:00:00:00:00:01. In MST0.', 'warn A X is gone Was the switch on port 1/1/1.'], [], ['crit A Spanning tree is switched off Ran MSTP before. Nothing stops a loop on this switch now.']]); await end();
});
test('install wizard: a VLAN on Cisco, AOS-CX, Comware and ArubaOS-Switch', async () => {
  const o = await site({ minute: 6000 }), r = await o.push(); assert.strictEqual(r.state, 'finished', r.log);
  for (const s of o.l) { assert(all77(s.running) && all77(s.saved), s.hostname + '\n' + s.text()); assert(!s.timer && !s.rollbacks, s.hostname + ': rollback'); }
  const n = o.l.map(s => s.log.length), q = await o.p.evaluate(() => { const w = wizSt(); return P.switches.map(s => wizPlan(s, w, [{ id: 77, name: 'TEST77' }], [])).filter(x => x.vl?.cmds?.length && !x.vl.block.length).map(x => x.S.hostname); });
  assert.deepStrictEqual(q, [], 'the page knows that the VLAN is there now'); assert.deepStrictEqual(o.l.map(s => s.log.length), n); await o.done();
});
test('install wizard: the switch table stays inside its panel, the job log is folded until a run starts', async () => {
  // long VLAN lists, as on a real access switch
  const o = await site({ minute: 6000, prep: l => { for (const s of l) { for (let v = 101; v < 260; v += 2) { s.running.vlans.set(v, 'V' + v); for (const t of s.trunks) s.running.ports.get(t.port).vlans.add(v); } s.saved = clone(s.running); } } }), { p } = o;
  await p.evaluate(() => { ui.pingWin = false; const w = wizSt(); Object.assign(w, { do: { pending: false, vlans: true, custom: false, stats: false, fw: false }, vlans: [{ id: '77', name: 'TEST77' }] }); go('push'); });
  const fit = () => p.evaluate(() => { const b = document.querySelector('.pushtbl').parentElement, r = b.getBoundingClientRect(), out = [...b.querySelectorAll('th, td, button, input, .mono')].filter(e => e.getBoundingClientRect().right > r.right + 1).map(e => e.tagName + ' ' + e.textContent.trim().slice(0, 30)); return { out, scrolls: getComputedStyle(b).overflowX === 'auto', page: document.querySelector('#main .view').scrollWidth - document.querySelector('#main .view').clientWidth }; });
  for (const width of [1920, 1440, 1200, 1024, 800]) { await p.setViewportSize({ width, height: 900 }); await p.evaluate(() => document.querySelector('.pbar').scrollIntoView()); await sleep(250); if (OUT) await p.screenshot({ path: `${OUT}/wizard-w${width}.png` }); assert.deepStrictEqual(await fit(), { out: [], scrolls: false, page: 0 }, 'window ' + width); }
  assert(await p.evaluate(() => [...document.querySelectorAll('.wz-what .mono wbr')].length > 50 && [...document.querySelectorAll('.wz-what .mono')].every(e => getComputedStyle(e).overflowWrap === 'normal')), 'VLAN lists break after a comma, not inside a number');
  // a column that was dragged too wide scrolls inside the panel instead of running out of it
  await p.setViewportSize({ width: 1200, height: 900 }); await p.evaluate(() => { const t = document.querySelector('.pushtbl'); ((P.settings ||= {}).colW ||= {})[colKey(t)] = { 3: 1500 }; keepScroll(renderMain); }); await sleep(300);
  const w = await fit(); assert(w.scrolls && w.page === 0, JSON.stringify(w)); await p.evaluate(() => { P.settings.colW = {}; keepScroll(renderMain); }); await sleep(300); assert.strictEqual((await fit()).scrolls, false);
  // the count, the button, the ticks and what is reviewed are the same switches; a port tick does not select its switch
  const names = () => p.evaluate(() => ({ ticked: [...document.querySelectorAll('[data-wzsel]:checked')].map(c => swById(c.dataset.wzsel).hostname), count: [...document.querySelectorAll('.pbar .muted')].pop().textContent, go: document.querySelector('#wzGo').textContent, off: document.querySelector('#wzGo').disabled }));
  assert.deepStrictEqual(await names(), { ticked: [], count: '0 selected', go: 'Review and push 0 switches…', off: true });
  for (const sel of [':checked', ':not(:checked)']) { await p.evaluate(sel => document.querySelector('[data-wzport]' + sel).click(), sel); await sleep(150); } assert.strictEqual((await names()).count, '0 selected', 'a port tick selected a switch');
  await p.locator('[data-wzsel]').nth(1).check(); const one = await names(); assert.strictEqual(one.ticked.length, 1); assert.strictEqual(one.count, '1 selected'); assert.strictEqual(one.go, 'Review and push 1 switch…');
  await p.click('#wzGo'); const review = await p.innerText('.modal-bg'); for (const s of o.l) assert.strictEqual(review.includes(s.hostname), s.hostname === one.ticked[0], s.hostname + ' in the review'); await p.locator('.modal-bg button', { hasText: 'Cancel' }).click();
  // the job log: between 2 and 3, folded, opens with the run, and stays the way the user leaves it
  const log = () => p.evaluate(() => { const b = document.querySelector('#wzLogBox'), y = e => e.getBoundingClientRect().top, h = t => [...document.querySelectorAll('.wz h3')].find(e => e.textContent.startsWith(t)); return { open: b.open, between: y(h('2 ·')) < y(b) && y(b) < y(h('3 ·')) }; });
  assert.deepStrictEqual(await log(), { open: false, between: true }); const run = o.push(); await p.waitForFunction(() => wizRunning()); assert.deepStrictEqual(await log(), { open: true, between: true }, 'open during the run'); await sleep(600);
  assert(await p.evaluate(() => document.querySelector('#wzLogBox').getBoundingClientRect().top >= document.querySelector('#main .view').getBoundingClientRect().top - 1), 'the log is in view'); if (OUT) await p.screenshot({ path: `${OUT}/wizard-log.png` });
  await p.waitForFunction(() => document.querySelector('#wzLog').textContent.includes('connecting to')); const r = await run; assert.strictEqual(r.state, 'finished', r.log); assert.strictEqual((await log()).open, true, 'open after the run');
  await p.click('#wzLogBox > summary'); await p.evaluate(() => keepScroll(renderMain)); assert.strictEqual((await log()).open, false, 'folded by the user'); await o.done();
});
test('install wizard: the selected switches are named and listed first, a tick moves no row, the push stays edge first', async () => {
  const o = await site({ minute: 6000 }), { p } = o;
  await p.evaluate(() => { ui.pingWin = false; Object.assign(wizSt(), { do: { pending: false, vlans: true, custom: false, stats: false, fw: false }, vlans: [{ id: '77', name: 'TEST77' }] }); go('push'); }); await sleep(400);
  const see = () => p.evaluate(() => ({ rows: [...document.querySelectorAll('[data-wzsel]')].map(c => swById(c.dataset.wzsel).hostname), names: [...document.querySelectorAll('.wz-names .badge')].map(e => e.textContent), dim: [...document.querySelectorAll('.wz-off [data-wzsel]')].map(c => swById(c.dataset.wzsel).hostname), head: [...document.querySelectorAll('.pushtbl th')].map(t => t.textContent.trim()) }));
  const again = async () => { await p.evaluate(() => go('topology')); await sleep(200); await p.evaluate(() => go('push')); await sleep(300); };
  const edge = (await see()).rows; assert.strictEqual(edge[3], 'SIM-CORE', 'edge first'); assert.deepStrictEqual((await see()).names, []); assert((await see()).head.includes('Changes'));
  const tick = h => p.evaluate(h => document.querySelector(`[data-wzsel="${P.switches.find(s => s.hostname === h).id}"]`).click(), h);
  await tick('SIM-CORE'); await tick(edge[1]); let s = await see(); assert.deepStrictEqual(s.rows, edge, 'a tick moves no row');
  assert.deepStrictEqual(s.names, [edge[1], 'SIM-CORE'], 'the names, in push order'); assert.deepStrictEqual(s.dim, [edge[0], edge[2]]);
  await again(); s = await see(); assert.deepStrictEqual(s.rows, [edge[1], 'SIM-CORE', edge[0], edge[2]], 'selected first, then edge first');
  await p.setViewportSize({ width: 1200, height: 900 }); await p.evaluate(() => document.querySelector('.pbar').scrollIntoView()); await sleep(300); if (OUT) await p.screenshot({ path: `${OUT}/wizard-order.png` });
  await p.click('#wzGo'); assert((await p.innerText('.modal-bg')).includes(`order: ${edge[1]}`), 'the review is edge first'); await p.locator('.modal-bg button', { hasText: 'Cancel' }).click();
  await p.click('#wzNone'); assert.deepStrictEqual((await see()).rows, edge, 'none selected: edge first'); await p.click('#wzAll'); s = await see(); assert.deepStrictEqual(s.rows, edge); assert.deepStrictEqual(s.names, edge); assert.deepStrictEqual(s.dim, []); await o.done();
});
test('install wizard: one switch refuses the trunk line - it rolls back, the others are done', async () => {
  const o = await site({ minute: 3000 }); o.C.cx.fault.refuse = /^vlan trunk allowed/; const before = o.C.cx.text(), r = await o.push({ continueOnFail: true });
  assert.strictEqual(r.state, 'finished with errors', r.log); assert.strictEqual(r.sw['SIM-CX'].state, 'failed'); assert.match(r.sw['SIM-CX'].msg, /rolls back by itself/);
  for (const s of o.l) if (s !== o.C.cx) assert(all77(s.saved), s.hostname); for (let i = 0; i < 150 && o.C.cx.timer; i++) await sleep(200); assert.strictEqual(o.C.cx.text(), before); await o.done();
});
test('install wizard: the switch was changed since it was collected - nothing is sent', async () => {
  const o = await site({ minute: 3000 }); for (const s of o.l) { s.running.vlans.set(77, 'BY-HAND'); s.running.ports.get(s.trunks[0].port).vlans.add(77); s.saved = clone(s.running); } const before = o.l.map(s => s.text()), r = await o.push({ continueOnFail: true });
  for (const s of o.l) { assert.strictEqual(r.sw[s.hostname].state, 'failed', s.hostname + ' ' + JSON.stringify(r.sw) + '\n' + r.log); assert(!s.log.some(c => /^(write|save|configure|system-view|reload|scheduler|checkpoint)/.test(c)), s.hostname + ': ' + s.log); } assert.deepStrictEqual(o.l.map(s => s.text()), before); await o.done();
});
test('install wizard: an LLDP neighbour disappears after the change - not confirmed, rolls back', async () => {
  const o = await site({ minute: 5000 }); o.C.cw.fault.lldpGone = true; const before = o.C.cw.text(), r = await o.push({ continueOnFail: true });
  assert.strictEqual(r.sw['SIM-CW'].state, 'failed', r.log); assert.match(r.sw['SIM-CW'].msg, /LLDP/); for (let i = 0; i < 200 && (o.C.cw.timer || o.C.cw.down); i++) await sleep(200); assert.strictEqual(o.C.cw.text(), before); assert(!all77(o.C.cw.saved)); await o.done();
});
(async () => { B = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] }); const rc = await runAll(4); await B.close(); process.exit(rc); })().catch(e => { console.error(e); process.exit(2); });
