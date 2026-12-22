// draw.io export: plain-data checks (no app, no network data). Run by web/test.js.
const assert = require('assert');
const { drawioXml, dioIcon, dioPanel } = require('./drawio.js');

// stencil choice per vendor / type
assert(/shape=mxgraph\.cisco19\.rect;prIcon=l3_switch;/.test(dioIcon({ vendor: 'cisco', kind: 'switch', l3: true })[0]), 'Cisco L3 switch');
assert(/prIcon=l2_switch;/.test(dioIcon({ vendor: 'cisco', kind: 'switch' })[0]), 'Cisco L2 switch');
assert(/prIcon=router;/.test(dioIcon({ vendor: 'cisco', kind: 'router' })[0]), 'Cisco router');
assert(/mxgraph\.cisco19\.wireless_access_point2;/.test(dioIcon({ vendor: 'cisco', kind: 'ap' })[0]), 'Cisco AP');
for (const k of ['switch', 'firewall', 'ap', 'router']) {
  const [st, , , src] = dioIcon({ vendor: 'fortinet', kind: k });
  assert.strictEqual(src, 'Fortinet', 'Fortinet ' + k); assert(/image=data:image\/svg\+xml,[A-Za-z0-9+/=]+;/.test(st), 'Fortinet image ' + k);
}
assert.strictEqual(dioIcon({ vendor: 'aruba', kind: 'switch' })[3], 'tile');
assert(/prIcon=workgroup_switch;/.test(dioIcon({ vendor: 'ciscosb', kind: 'switch' })[0]), 'Cisco Small Business');
for (const v of ['juniper', 'extreme', 'voss', 'comware']) assert.strictEqual(dioIcon({ vendor: v, kind: 'switch' })[3], 'tile', v);
assert.strictEqual(dioIcon({ vendor: 'cisco', kind: 'switch', stub: true })[3], 'tile', 'not collected = dashed tile');
assert(!/;base64,/.test(dioIcon({ vendor: 'arubacx' })[0]), 'no ";" inside a style value');
assert.strictEqual(dioPanel({ kind: 'switch', sku: 'JL260A' }).style.split(';')[0], 'shape=mxgraph.rack.hpe_aruba.switches.jl260a_aruba_2930f_48g_4sfp_switch');
assert(dioPanel({ sku: 'Aruba JL658A' }), 'SKU inside a longer model text');
assert.strictEqual(dioPanel({ kind: 'switch', sku: 'WS-C2960X-48' }), null);
assert.strictEqual(dioPanel({ kind: 'ap', sku: 'JL260A' }), null);

// a small site
const page = {
  name: 'HQ', title: 'Demo · HQ', subtitle: 'Spanning tree MST0',
  nodes: [
    { id: 'core', x: 0, y: 0, name: 'core-1', lines: ['core-1', '10.0.0.1 · JL658A'], vendor: 'arubacx', kind: 'switch', l3: true, root: true, sku: 'JL658A', badge: 'ROOT BRIDGE' },
    { id: 'acc', x: -200, y: 170, name: 'acc-<1>', lines: ['acc-<1>', '10.0.0.2'], vendor: 'cisco', kind: 'switch' },
    { id: 'fsw', x: 200, y: 170, name: 'fsw & 2', lines: ['fsw & 2'], vendor: 'fortinet', kind: 'switch' },
    { id: 'ap1', x: 200, y: 330, name: 'ap-1', lines: ['ap-1'], vendor: 'aruba', kind: 'ap', stub: true },
  ],
  links: [
    { id: 'l1', a: 'core', b: 'acc', aPort: '1/1/1', bPort: 'Gi1/0/49', aRole: 'D', bRole: 'R', state: 'fwd' },
    { id: 'l2', a: 'core', b: 'fsw', aPort: '1/1/2', bPort: 'port49', aRole: 'D', bRole: 'A', state: 'blocked', via: [100, 60], label: 'SM fibre' },
    { id: 'l3', a: 'fsw', b: 'ap1', aPort: 'port5', bPort: '', state: 'none' },
    { id: 'lx', a: 'fsw', b: 'missing', state: 'fwd' },
  ],
  groups: [{ name: 'Floor 1', ids: ['acc', 'fsw'] }],
  bg: { img: 'data:image/png;base64,iVBORw0KGgo=', x: -300, y: -100, w: 800, h: 600, opacity: 0.4 },
};
const xml = drawioXml([page, { ...page, name: 'Branch', bg: null }], {});
assert(xml.startsWith('<?xml') && /<mxfile [^>]*pages="2"/.test(xml), 'mxfile with 2 pages');
assert.strictEqual((xml.match(/<diagram /g) || []).length, 2);
// every edge points at device cells that exist, the broken one is left out
for (const d of xml.split('<diagram ').slice(1)) { const all = [...d.matchAll(/<mxCell id="([^"]+)"/g)].map(m => m[1]); assert.strictEqual(new Set(all).size, all.length, 'cell ids are unique'); }
const ids = new Set([...xml.matchAll(/<mxCell id="([^"]+)"/g)].map(m => m[1]));
for (const m of xml.matchAll(/(?:source|target|parent)="([^"]+)"/g)) assert(ids.has(m[1]), 'reference to a missing cell ' + m[1]);
assert.strictEqual((xml.match(/ edge="1" parent="cab"/g) || []).length, 6, '3 cables per page');
// labels are escaped once for HTML and once for XML
assert(xml.includes('&lt;b&gt;acc-&amp;lt;1&amp;gt;&lt;/b&gt;'), 'hostname escaped');
assert(xml.includes('fsw &amp;amp; 2'));
assert(!/style="[^"]*;base64,/.test(xml), 'no ";base64," inside a style');
assert(xml.includes('dashed=1;dashPattern=8 6;'), 'blocked cable dashed');
assert(xml.includes('<Array as="points"><mxPoint'), 'bent cable keeps its bend');
assert(xml.includes('mxgraph.rack.hpe_aruba.switches.jl658a_'), 'Aruba front panel');
assert(xml.includes('value="Site map" style="locked=1;"'), 'site map layer is locked');
assert.strictEqual((xml.match(/value="Site map"/g) || []).length, 1, 'no map layer on the page without a map');
// geometry: nothing on a page starts left of / above the margin
for (const m of xml.matchAll(/<mxGeometry x="(-?[\d.]+)" y="(-?[\d.]+)" width/g)) if (!/relative/.test(m[0])) assert(+m[1] >= 0 && +m[2] >= 0, 'negative position ' + m[0]);
// options off
const bare = drawioXml([page], { panels: false, ports: false, roles: false, legend: false, map: false });
assert(!bare.includes('hpe_aruba') && !bare.includes('Gi1/0/49') && !bare.includes('Site map') && !bare.includes('Title &amp; legend'));
console.log('ok - draw.io export (stencils, escaping, cables, layers, options)');
