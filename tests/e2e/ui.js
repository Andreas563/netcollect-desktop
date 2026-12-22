// The page in a real browser: the whole install wizard, and the same numbers whatever way you take through the program.
const { chromium } = require('playwright-core'); const fs = require('fs'), path = require('path');
const { app, sleep, test, runAll, assert, OUT } = require('./lib'); const { campus, clone } = require('./sim');
const SAMPLES = process.env.NC_SAMPLES || path.join(__dirname, '../../web/samples');
const chrome = process.env.NC_CHROME || fs.readdirSync('/ms-playwright').filter(x => /^chromium-/.test(x)).map(x => `/ms-playwright/${x}/chrome-linux/chrome`)[0];
let B, port = 47920, net = 60;
async function open() {
  const A = await app(port++), p = await (await B.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errs = []; p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400))); await p.goto(A.url); await p.waitForFunction(() => typeof P !== 'undefined' && APP?.ready !== false); await sleep(500);
  const shut = async () => { for (let i = 0; i < 5 && await p.$('.modal-bg'); i++) { const l = p.locator('.modal-bg button', { hasText: 'Decide later' }); if (await l.count()) await l.first().click(); else await p.keyboard.press('Escape'); await sleep(200); } };
  return { A, p, errs, shut, end: async () => { await p.context().close(); A.stop(); assert.deepStrictEqual(errs, [], 'JavaScript errors'); } };
}
const files = ['cisco', 'provision', 'cx-if', 'comware', 'comware5', 'forti', 'cisco-if', 'l3-ios', 'l3-nxos', 'juniper', 'extreme', 'voss', 'ciscosb', 'nxos'].map(x => path.join(SAMPLES, x + '.txt'));
/** what the user sees on every page, without times that count by themselves */
const snapshot = async (p, shut) => { const r = {}; for (const t of ['topology', 'switches', 'lldp', 'insights', 'history', 'stp', 'l3', 'export']) { await p.evaluate(t => go(t), t); await sleep(350); await shut(); r[t] = await p.evaluate(() => (document.querySelector('#nav').innerText + '\n' + document.querySelector('#main').innerText).replace(/\d+ (s|sec|min|h) ago|just now/g, 'T').replace(/\b\d\d?:\d\d(:\d\d)?\b/g, 'T')); } r.counts = JSON.stringify(await p.evaluate(() => sugCounts())); r.report = await p.evaluate(() => suggestionsMarkdown().replace(/Generated:.*/, '')); return r; };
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
test('importing the same files again changes nothing', async () => {
  const { p, shut, end } = await open(); const imp = async () => { await p.setInputFiles('#fileLogs', files); await sleep(2000); await shut(); return p.evaluate(() => [P.switches.length, P.links.length, JSON.stringify(sugCounts())].join(' / ')); }; const a = await imp(); assert.strictEqual(await imp(), a); await end();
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
  assert(await p.isDisabled('#navBack'), 'nowhere to go back to at the start');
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

/** the four simulated switches collected by the program and drawn in the page */
async function site(opt) {
  const o = await open(), { A, p, shut } = o, C = campus(`127.0.${++net}`, opt), l = Object.values(C); for (const s of l) await s.listen();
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
test('install wizard: a VLAN on Cisco, AOS-CX, Comware and ArubaOS-Switch', async () => {
  const o = await site({ minute: 6000 }), r = await o.push(); assert.strictEqual(r.state, 'finished', r.log);
  for (const s of o.l) { assert(all77(s.running) && all77(s.saved), s.hostname + '\n' + s.text()); assert(!s.timer && !s.rollbacks, s.hostname + ': rollback'); }
  const n = o.l.map(s => s.log.length), q = await o.p.evaluate(() => { const w = wizSt(); return P.switches.map(s => wizPlan(s, w, [{ id: 77, name: 'TEST77' }], [])).filter(x => x.vl?.cmds?.length && !x.vl.block.length).map(x => x.S.hostname); });
  assert.deepStrictEqual(q, [], 'the page knows that the VLAN is there now'); assert.deepStrictEqual(o.l.map(s => s.log.length), n); await o.done();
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
