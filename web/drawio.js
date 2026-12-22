/* ============================== draw.io export ==============================
   The topology as a draw.io / diagrams.net file (.drawio, uncompressed XML) that opens in draw.io desktop,
   app.diagrams.net, Confluence/Jira draw.io and Visio-like editors that read draw.io.
   Stencils per vendor:
     Cisco     – draw.io's built-in "Cisco 19" shapes (mxgraph.cisco19.*): L2 / L3 switch, router, firewall, access point
     Fortinet  – Fortinet's own icons (FortiSwitch, FortiGate, FortiAP), embedded as SVG (web/drawio-stencils.js)
     Aruba     – vendor-coloured device tiles, plus the real front panel of the model from draw.io's built-in
                 "Rack / HPE Aruba / Switches" library when the part number is known (JL260A, J9772A …)
     other     – the same tiles in grey; not-collected (LLDP-only) devices are dashed
   Layers: Site map · Groups & stacks · Cables · Devices · Title & legend – each can be hidden or locked in draw.io.
   drawioXml() only needs plain data (see dioPage), so node can test it: web/test-drawio.js */
const DIO_STENCILS = typeof DRAWIO_STENCILS !== 'undefined' ? DRAWIO_STENCILS : require('./drawio-stencils.js');
const DIO_K = 1.15;   // the drawing is spread a little, labels in draw.io are larger than in the app

const dioX = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#xa;');
const dioH = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dioB64 = s => typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : Buffer.from(s, 'utf8').toString('base64');
// draw.io style values cannot contain ';' – images are written as data:<mime>,<base64> (without ";base64")
const dioImg = url => String(url || '').replace(/^data:([\w/+.-]+);base64,/, 'data:$1,');

const DIO_VCOL = { aruba: '#FF8300', arubacx: '#01A982', cisco: '#049FD9', fortinet: '#DA291C', comware: '#7B5CD6', ciscosb: '#5F8FB8', juniper: '#5F8A1F', extreme: '#B0489C', voss: '#8A5A9E', unknown: '#6B7785', '': '#6B7785' };
const DIO_LINK = { fwd: '#2A8C81', blocked: '#D64541', down: '#8796A5', none: '#6B7785' };
const DIO_ROLE = { R: '#D99A2B', D: '#2A8C81', A: '#D64541', B: '#D64541' };

/** vendor-coloured tile (Aruba and devices without an own icon set) – same symbols as the app */
function dioTileSvg(kind, col, l3, stub) {
  const w = '#ffffff', a = (x1, y1, x2, y2) => { const t = Math.atan2(y2 - y1, x2 - x1), h = 6;
    return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${w}" stroke-width="3.2" stroke-linecap="round"/><path d="M${x2} ${y2}L${(x2 - h * Math.cos(t - 0.55)).toFixed(1)} ${(y2 - h * Math.sin(t - 0.55)).toFixed(1)}L${(x2 - h * Math.cos(t + 0.55)).toFixed(1)} ${(y2 - h * Math.sin(t + 0.55)).toFixed(1)}Z" fill="${w}" stroke="${w}" stroke-width="1.5" stroke-linejoin="round"/>`; };
  const grad = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".88"/><stop offset="1" stop-color="${col}"/></linearGradient></defs>`;
  const fill = stub ? '#ffffff' : 'url(#g)', line = stub ? col : 'none', dash = stub ? ' stroke-dasharray="5 4"' : '';
  let body, inner;
  if (kind === 'router') {
    body = `<ellipse cx="32" cy="32" rx="30" ry="22" fill="${fill}" stroke="${line}" stroke-width="2"${dash}/>`;
    inner = a(18, 22, 28, 29) + a(46, 42, 36, 35) + a(40, 28, 49, 21) + a(24, 36, 15, 43);
  } else if (kind === 'firewall') {
    body = `<rect x="3" y="8" width="58" height="48" rx="6" fill="${fill}" stroke="${line}" stroke-width="2"${dash}/>`;
    inner = `<path d="M3 24H61M3 40H61M22 8V24M42 8V24M12 24V40M32 24V40M52 24V40M22 40V56M42 40V56" stroke="${w}" stroke-width="2.6" stroke-opacity=".95"/>`;
  } else if (kind === 'ap') {
    body = `<rect x="3" y="12" width="58" height="40" rx="20" fill="${fill}" stroke="${line}" stroke-width="2"${dash}/>`;
    inner = `<circle cx="32" cy="38" r="4.2" fill="${w}"/><path d="M23 30a13 13 0 0 1 18 0M17 24a21 21 0 0 1 30 0" stroke="${w}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
  } else {
    body = `<rect x="2" y="10" width="60" height="44" rx="7" fill="${fill}" stroke="${line}" stroke-width="2"${dash}/>`;
    inner = a(12, 22, 50, 22) + a(52, 30, 14, 30) + a(12, 38, 50, 38) + a(52, 46, 14, 46);
    if (l3) inner = a(14, 20, 50, 20) + a(50, 44, 14, 44) + a(24, 38, 24, 26) + a(40, 26, 40, 38);
  }
  if (stub) inner = inner.replace(/#ffffff/g, col);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${grad}${body}${inner}</svg>`;
}

// draw.io "Cisco 19" shape styles, as draw.io's own Cisco 19 sidebar creates them
const DIO_C19 = 'sketch=0;html=1;verticalLabelPosition=bottom;verticalAlign=top;aspect=fixed;align=center;pointerEvents=1;fillColor=#FAFAFA;strokeColor=#005073;';
const DIO_C19_RECT = 'points=[[0.015,0.015,0],[0.985,0.015,0],[0.985,0.985,0],[0.015,0.985,0],[0.25,0,0],[0.5,0,0],[0.75,0,0],[1,0.25,0],[1,0.5,0],[1,0.75,0],[0.75,1,0],[0.5,1,0],[0.25,1,0],[0,0.75,0],[0,0.5,0],[0,0.25,0]];';
const DIO_C19_ROUND = 'points=[[0.5,0,0],[1,0.5,0],[0.5,1,0],[0,0.5,0],[0.145,0.145,0],[0.8555,0.145,0],[0.855,0.8555,0],[0.145,0.855,0]];perimeter=ellipsePerimeter;';

/** icon of a device: [style, width, height, source] */
function dioIcon(n) {
  const kind = ['router', 'firewall', 'ap'].includes(n.kind) ? n.kind : 'switch';
  if ((n.vendor === 'cisco' || n.vendor === 'ciscosb') && !n.stub) {
    if (kind === 'router') return [DIO_C19_ROUND + DIO_C19 + 'shape=mxgraph.cisco19.rect;prIcon=router;', 50, 50, 'Cisco 19'];
    if (kind === 'firewall') return [DIO_C19_RECT + DIO_C19 + 'shape=mxgraph.cisco19.rect;prIcon=firewall;', 64, 50, 'Cisco 19'];
    if (kind === 'ap') return ['points=[[0.03,0.36,0],[0.18,0,0],[0.5,0.34,0],[0.82,0,0],[0.97,0.36,0],[1,0.67,0],[0.975,0.975,0],[0.5,1,0],[0.025,0.975,0],[0,0.67,0]];' + DIO_C19 + 'shape=mxgraph.cisco19.wireless_access_point2;', 50, 50, 'Cisco 19'];
    const ic = n.vendor === 'ciscosb' ? 'workgroup_switch' : /^N\d|NEXUS/i.test(n.model || '') ? 'nexus_9300' : n.l3 ? 'l3_switch' : 'l2_switch';
    return [DIO_C19_RECT + DIO_C19 + 'shape=mxgraph.cisco19.rect;prIcon=' + ic + ';', 50, 50, 'Cisco 19'];
  }
  const img = (url, w, h) => `shape=image;html=1;verticalLabelPosition=bottom;verticalAlign=top;labelBackgroundColor=none;imageAspect=0;aspect=fixed;image=${dioImg(url)};`;
  if (n.vendor === 'fortinet' && !n.stub) {
    const f = DIO_STENCILS.forti[kind === 'router' ? 'firewall' : kind];   // FortiGate is the router / gateway too
    if (f) return [img(f), 56, 56, 'Fortinet'];
  }
  const col = DIO_VCOL[n.vendor || ''] || DIO_VCOL.unknown;
  return [img('data:image/svg+xml;base64,' + dioB64(dioTileSvg(kind, col, n.l3, n.stub))) + (n.stub ? 'opacity=80;' : ''), 56, 56, 'tile'];
}
/** front panel of an Aruba / HPE switch from draw.io's built-in rack library, by part number */
function dioPanel(n) {
  if (n.kind && n.kind !== 'switch') return null;
  const sku = String(n.sku || '').trim().toUpperCase().match(/\b(J[L\d]\d{3}[A-Z]|R\d[A-Z]\d{2}[A-Z])\b/)?.[1];
  const p = sku && DIO_STENCILS.arubaPanel[sku]; if (!p) return null;
  const k = Math.min(1.2, 170 / p[1]);
  return { style: `shape=mxgraph.rack.hpe_aruba.switches.${p[0]};html=1;outlineConnect=0;shadow=0;dashed=0;labelBackgroundColor=none;`, w: Math.round(p[1] * k), h: Math.round(p[2] * k), sku };
}

/**
 * pages: [{ name, title, subtitle, nodes, links, groups, bg }]
 *   node:  { id, x, y, name, lines: [text], vendor, kind, l3, stub, root, sku, model, badge }
 *   link:  { id, a, b, aPort, bPort, aRole, bRole, state: fwd|blocked|down|none, label, via: [x, y] | null, width, color (by speed) }
 *   group: { name, ids: [node ids], pair: bool }
 *   bg:    { img (data URL), x, y, w, h, opacity }
 * opts: { panels, ports, roles, legend, map }
 */
function drawioXml(pages, opts = {}) {
  const o = { panels: true, ports: true, roles: true, legend: true, map: true, ...opts };
  let seq = 0; const nid = p => `${p}${++seq}`;
  const diagrams = pages.map((pg, pi) => {
    const cells = [];
    const L = { map: 'map', grp: 'grp', cab: 'cab', dev: 'dev', info: 'info' };
    // ---- device geometry (centre of the icon on the app's position)
    const geo = {};
    for (const n of pg.nodes) {
      const [style, iw, ih, src] = dioIcon(n);
      const panel = o.panels ? dioPanel(n) : null;
      const lines = n.lines || [];
      const labelH = 16 + (lines.length - 1) * 13 + (n.badge ? 14 : 0);
      const labelW = Math.max(String(n.name || '').length * 7.4, ...lines.slice(1).map(l => String(l).length * 5.9), n.badge ? n.badge.length * 6.4 : 0);
      const cx = n.x * DIO_K, cy = n.y * DIO_K;
      geo[n.id] = { n, style, iw, ih, src, panel, cx, cy, x: cx - iw / 2, y: cy - ih / 2, labelH,
        x0: cx - Math.max(iw, labelW, panel ? panel.w : 0) / 2, x1: cx + Math.max(iw, labelW, panel ? panel.w : 0) / 2,
        y0: cy - ih / 2, y1: cy + ih / 2 + 4 + labelH + (panel ? 8 + panel.h : 0) };
    }
    const G = Object.values(geo);
    const box = G.length ? { x0: Math.min(...G.map(g => g.x0)), y0: Math.min(...G.map(g => g.y0)), x1: Math.max(...G.map(g => g.x1)), y1: Math.max(...G.map(g => g.y1)) } : { x0: 0, y0: 0, x1: 400, y1: 300 };
    const bg = o.map && pg.bg?.img ? { ...pg.bg, x: pg.bg.x * DIO_K, y: pg.bg.y * DIO_K, w: pg.bg.w * DIO_K, h: pg.bg.h * DIO_K } : null;
    if (bg) Object.assign(box, { x0: Math.min(box.x0, bg.x), y0: Math.min(box.y0, bg.y), x1: Math.max(box.x1, bg.x + bg.w), y1: Math.max(box.y1, bg.y + bg.h) });
    const top = o.legend ? 90 : 40;   // room for the title
    const dx = 40 - box.x0, dy = top - box.y0;   // everything moves to start at the page corner
    const X = v => Math.round((v + dx) * 10) / 10, Y = v => Math.round((v + dy) * 10) / 10;
    const vertex = (id, parent, value, style, x, y, w, h, extra = '') => cells.push(`<mxCell id="${id}" value="${dioX(value)}" style="${dioX(style)}" vertex="1" parent="${parent}"${extra}><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`);

    // ---- site map
    if (bg) vertex(nid('bg'), L.map, '', `shape=image;html=1;imageAspect=0;aspect=fixed;opacity=${Math.round((bg.opacity ?? 1) * 100)};image=${dioImg(bg.img)};`, X(bg.x), Y(bg.y), Math.round(bg.w), Math.round(bg.h));

    // ---- groups and stack pairs (outlines behind the devices)
    for (const g of pg.groups || []) {
      const m = g.ids.map(id => geo[id]).filter(Boolean); if (m.length < 2) continue;
      const x0 = Math.min(...m.map(q => q.x0)) - 18, x1 = Math.max(...m.map(q => q.x1)) + 18, y0 = Math.min(...m.map(q => q.y0)) - 30, y1 = Math.max(...m.map(q => q.y1)) + 12;
      const st = g.pair ? 'rounded=1;arcSize=8;html=1;fillColor=#F4F0FD;strokeColor=#9B7FE0;strokeWidth=2;' : 'rounded=1;arcSize=6;html=1;fillColor=#F6F8FA;strokeColor=#9AA7B4;dashed=1;dashPattern=3 4;';
      vertex(nid('grp'), L.grp, g.name, st + 'verticalAlign=top;align=left;spacingLeft=10;spacingTop=2;fontStyle=1;fontSize=11;fontColor=' + (g.pair ? '#6A4FC0' : '#5F6F80') + ';container=0;', X(x0), Y(y0), Math.round(x1 - x0), Math.round(y1 - y0));
    }

    // ---- devices
    const icon = {};
    for (const g of G) {
      const n = g.n; const lines = n.lines || [];
      const label = `<b>${dioH(n.name)}</b>` + lines.slice(1).map((l, i) => `<br><font style="font-size:${i ? 9 : 10}px" color="${i ? '#7A8896' : '#4A5866'}">${dioH(l)}</font>`).join('') +
        (n.badge ? `<br><font style="font-size:9px" color="${n.root ? '#B9781A' : '#6A4FC0'}"><b>${dioH(n.badge)}</b></font>` : '');
      const tip = [n.name, ...lines.slice(1), n.badge].filter(Boolean).join('\n');
      const extra = ` tooltip="${dioX(tip)}"`;
      const st = g.style + `fontSize=12;fontColor=#1F2A36;whiteSpace=nowrap;`;
      // every device is a group (icon with its label, and the front panel): it moves as one in draw.io and the cables
      // end at its outline, so they do not run through the name or the panel
      const gid = icon[n.id] = `d-${pi}-${String(n.id).replace(/[^\w-]/g, '')}`;
      const w = Math.round(Math.max(g.iw, g.panel ? g.panel.w : 0, 96)), h = Math.round(g.ih + 4 + g.labelH + (g.panel ? 8 + g.panel.h : 0));
      cells.push(`<mxCell id="${gid}" value="" style="group;html=1;" vertex="1" parent="${L.dev}"${extra}><mxGeometry x="${X(g.cx - w / 2)}" y="${Y(g.y)}" width="${w}" height="${h}" as="geometry"/></mxCell>`);
      vertex(nid('i'), gid, label, st, Math.round((w - g.iw) / 2), 0, g.iw, g.ih, extra);
      if (g.panel) vertex(nid('p'), gid, '', g.panel.style, Math.round((w - g.panel.w) / 2), g.ih + 4 + g.labelH + 8, g.panel.w, g.panel.h, ` tooltip="${dioX(g.panel.sku + ' front panel')}"`);
    }

    // ---- cables
    for (const l of pg.links) {
      if (!icon[l.a] || !icon[l.b]) continue;
      const col = l.color || DIO_LINK[l.state] || DIO_LINK.none;
      const dash = l.state === 'blocked' ? 'dashed=1;dashPattern=8 6;' : l.state === 'down' ? 'dashed=1;dashPattern=2 4;' : '';
      const id = nid('c');
      const pts = l.via ? `<Array as="points"><mxPoint x="${X(l.via[0] * DIO_K)}" y="${Y(l.via[1] * DIO_K)}"/></Array>` : '';
      cells.push(`<mxCell id="${id}" value="${dioX(l.label || '')}" style="${dioX(`endArrow=none;startArrow=none;html=1;rounded=0;${l.via ? 'curved=1;' : ''}strokeWidth=${l.width || 2};strokeColor=${col};${dash}fontSize=9;fontColor=#5F6F80;labelBackgroundColor=#FFFFFF;`)}" edge="1" parent="${L.cab}" source="${icon[l.a]}" target="${icon[l.b]}"${l.tip ? ` tooltip="${dioX(l.tip)}"` : ''}><mxGeometry relative="1" as="geometry">${pts}</mxGeometry></mxCell>`);
      const end = (port, role, pos) => {
        const letter = o.roles ? role : '';
        if (!(o.ports && port) && !letter) return;
        const v = (letter ? `<b><font color="${DIO_ROLE[letter]}">${letter}</font></b>${o.ports && port ? ' ' : ''}` : '') + (o.ports && port ? dioH(port) : '');
        cells.push(`<mxCell id="${nid('pl')}" value="${dioX(v)}" style="edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];fontSize=9;fontFamily=Consolas,monospace;fontColor=#3A4855;labelBackgroundColor=#FFFFFF;" vertex="1" connectable="0" parent="${id}"><mxGeometry x="${pos}" relative="1" as="geometry"><mxPoint as="offset"/></mxGeometry></mxCell>`);
      };
      end(l.aPort, l.aRole, -0.72); end(l.bPort, l.bRole, 0.72);
    }

    // ---- title and legend
    if (o.legend) {
      vertex(nid('t'), L.info, `<b style="font-size:16px">${dioH(pg.title || pg.name)}</b>${pg.subtitle ? `<br><font color="#5F6F80" style="font-size:11px">${dioH(pg.subtitle)}</font>` : ''}`,
        'text;html=1;align=left;verticalAlign=top;whiteSpace=nowrap;fontColor=#1F2A36;', 40, 20, 600, 44);
      const lx = 40, ly = Y(box.y1) + 30;
      const items = [['fwd', 'Forwarding'], ['blocked', 'Blocking (alternate / backup)'], ['down', 'Down / disabled'], ['none', 'No STP data']];
      items.forEach(([k, t], i) => {
        const x = lx + i * 240;
        cells.push(`<mxCell id="${nid('lg')}" value="" style="endArrow=none;html=1;strokeWidth=2;strokeColor=${DIO_LINK[k]};${k === 'blocked' ? 'dashed=1;dashPattern=8 6;' : k === 'down' ? 'dashed=1;dashPattern=2 4;' : ''}" edge="1" parent="${L.info}"><mxGeometry relative="1" as="geometry"><mxPoint x="${x}" y="${ly + 8}" as="sourcePoint"/><mxPoint x="${x + 34}" y="${ly + 8}" as="targetPoint"/></mxGeometry></mxCell>`);
        vertex(nid('lg'), L.info, t, 'text;html=1;align=left;verticalAlign=middle;fontSize=10;fontColor=#3A4855;', x + 40, ly, 190, 16);
      });
      if (o.roles) vertex(nid('lg'), L.info, `Ports: <b><font color="${DIO_ROLE.R}">R</font></b> root · <b><font color="${DIO_ROLE.D}">D</font></b> designated · <b><font color="${DIO_ROLE.A}">A</font></b> alternate · <b><font color="${DIO_ROLE.B}">B</font></b> backup` + (pg.nodes.some(n => n.root) ? ' · ROOT BRIDGE under the name' : ''),
        'text;html=1;align=left;verticalAlign=middle;fontSize=10;fontColor=#3A4855;', lx, ly + 22, 560, 16);
      vertex(nid('lg'), L.info, 'Icons: Cisco 19 (draw.io) · Fortinet icon library · HPE Aruba front panels (draw.io rack library) · dashed = seen via LLDP, not collected · exported by NETCOLLECT',
        'text;html=1;align=left;verticalAlign=middle;fontSize=9;fontColor=#8A97A4;', lx, ly + 42, 760, 14);
    }

    const W = Math.ceil(Math.max(X(box.x1) + 40, 800)), H = Math.ceil(Y(box.y1) + (o.legend ? 100 : 40));
    const layer = (id, name, locked) => `<mxCell id="${id}" value="${dioX(name)}" style="${locked ? 'locked=1;' : ''}" parent="0"/>`;
    const root = `<mxCell id="0"/>${bg ? layer(L.map, 'Site map', true) : ''}${layer(L.grp, 'Groups & stacks')}${layer(L.cab, 'Cables')}${layer(L.dev, 'Devices')}${o.legend ? layer(L.info, 'Title & legend') : ''}`;
    return `<diagram id="nc-${pi + 1}" name="${dioX(pg.name)}"><mxGraphModel dx="${W}" dy="${H}" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${W}" pageHeight="${H}" background="#FFFFFF" math="0" shadow="0"><root>${root}${cells.join('')}</root></mxGraphModel></diagram>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="NETCOLLECT" modified="${new Date().toISOString()}" agent="NETCOLLECT" version="24.0.0" type="device" pages="${pages.length}">${diagrams.join('')}</mxfile>\n`;
}

/* ---------- from the project to plain pages (browser only) ---------- */
function dioInstFor(sid) {
  if (sid === site().id) return curInst();
  const s = P.sites.find(x => x.id === sid), all = siteInstances(sid);
  if (s?.inst && all.includes(s.inst)) return s.inst;
  return all.includes('MST0') ? 'MST0' : all.includes('VLAN1') ? 'VLAN1' : all[0] || 'MST0';
}
function dioPage(sid, o) {
  const s = P.sites.find(x => x.id === sid); const id = dioInstFor(sid); const R = rootInfo(sid, id);
  const sws = siteSw(sid).filter(S => o.aps || S.kind !== 'ap'); const have = new Set(sws.map(S => S.id));
  const nodes = sws.map(S => {
    const I = inst(S, id), st = S.data?.stack, mc = S.data?.mclag, isRoot = R.sw?.id === S.id;
    return { id: S.id, x: S.x || 0, y: S.y || 0, name: S.hostname || S.ip || '?', lines: nodeLines(S, I), vendor: S.vendor || 'unknown', kind: S.kind || 'switch',
      l3: !!S.data?.l3?.isL3, stub: !!S.stub, root: isRoot, sku: S.model || '', model: S.model || '',
      badge: [isRoot && 'ROOT BRIDGE', st && `STACK · ${st.count} members (${st.tech})`, mc && `${mc.type}${mc.role ? ' ' + mc.role : ''}`].filter(Boolean).join(' · ') };
  });
  // cables: the same colours, parallel offsets and bends as the drawing in the app
  const links = allLinks(sid).filter(l => have.has(l.a.sw) && have.has(l.b.sw));
  const par = {}; for (const l of links) (par[[l.a.sw, l.b.sw].sort().join('|')] ||= []).push(l);
  const endDev = d => d && (d.kind === 'ap' || (d.kind && d.kind !== 'switch' && !d.data?.stp));
  const letter = p => ({ Root: 'R', Designated: 'D', Alternate: 'A', Backup: 'B' })[p?.role] || '';
  const out = [];
  for (const l of links) {
    const A = swById(l.a.sw), B = swById(l.b.sw); if (!A || !B) continue;
    if (A.data?.mclag && mcPeer(A)?.id === B.id) continue;   // stack-pair ISL: the pair frame shows it
    const g = par[[l.a.sw, l.b.sw].sort().join('|')], idx = g.indexOf(l), n = g.length;
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
    const off = (idx - (n - 1) / 2) * 30 * (A.id < B.id ? 1 : -1);
    const via = l.bend ? [mx + l.bend.dx, my + l.bend.dy] : n > 1 && off ? [mx - dy / len * off, my + dx / len * off] : null;
    const pa = stpPort(A, l.a.port, id), pb = stpPort(B, l.b.port, id);
    const blocked = [pa, pb].some(p => p && (['Alternate', 'Backup'].includes(p.role) || ['Blocking', 'Broken'].includes(p.state)));
    const down = [pa, pb].some(p => p && (p.state === 'Down' || p.role === 'Disabled'));
    const roles = !(endDev(A) || endDev(B));
    out.push({ id: l.id, a: A.id, b: B.id, aPort: l.a.port, bPort: l.b.port, aRole: roles ? letter(pa) : '', bRole: roles ? letter(pb) : '',
      state: pa || pb ? (blocked ? 'blocked' : down ? 'down' : 'fwd') : 'none', label: l.label || l.media || '', via, width: l.src === 'l3' ? 1.5 : cableSpeed(l).w, color: (pa || pb) && !blocked && !down && cableSpeed(l).mb ? cableSpeed(l).col : null,
      tip: `${A.hostname} ${l.a.port || ''} ↔ ${B.hostname} ${l.b.port || ''}${pa ? `\n${A.hostname}: ${pa.role} / ${pa.state}` : ''}${pb ? `\n${B.hostname}: ${pb.role} / ${pb.state}` : ''}` });
  }
  const groups = [];
  const gs = {}; for (const S of sws) if (S.group) (gs[S.group] ||= []).push(S.id);
  for (const [g, ids] of Object.entries(gs)) groups.push({ name: (s.groups || {})[g]?.name || 'Group', ids });
  const done = new Set();
  for (const S of sws) {
    if (done.has(S.id) || !S.data?.mclag) continue; const Q = mcPeer(S); if (!Q || !have.has(Q.id)) continue;
    done.add(S.id); done.add(Q.id); const t = S.data.mclag.type;
    groups.push({ name: `STACK · ${t}${t === 'vPC' && S.data.mclag.domain ? ' domain ' + S.data.mclag.domain : ''} pair`, ids: [S.id, Q.id], pair: true });
  }
  const bg = s.bg ? { img: s.bg.img, x: s.bg.x, y: s.bg.y, w: s.bg.w * (s.bg.scale || 1), h: s.bg.h * (s.bg.scale || 1), opacity: s.bg.opacity } : null;
  const when = new Date().toLocaleString();
  return { name: s.name, title: `${P.name ? P.name + ' · ' : ''}${s.name}`, nodes, links: out, groups, bg,
    subtitle: `Spanning tree ${id}${R.sw ? ' · root bridge ' + R.sw.hostname : R.mac ? ' · root ' + R.mac : ''} · ${nodes.length} devices · ${out.length} cables · ${when}` };
}
function drawioDialog() {
  const s = site(); const multi = P.sites.filter(x => siteSw(x.id).length).length > 1;
  const sws = siteSw(); const nAruba = sws.filter(S => dioPanel({ kind: S.kind, sku: S.model })).length;
  const chk = (id, label, on, note) => `<label class="chk" style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span style="white-space:normal">${label}${note ? `<br><span class="muted" style="font-size:12px">${note}</span>` : ''}</span></label>`;
  modal({ title: 'Export to draw.io', width: 560, body: `
    <p class="muted" style="margin-top:0">A <b>.drawio</b> file for draw.io / diagrams.net (desktop, web, Confluence). Devices, cables, ports and groups stay editable and movable; every part sits on its own layer.</p>
    ${multi ? `<div class="form"><label>Pages</label><select id="dioAll"><option value="0">This site – ${esc(s.name)}</option><option value="1">All sites – one page per site</option></select></div>` : ''}
    ${chk('dioPanels', 'Front panels for HPE Aruba switches', true, `The real front panel of the model under the icon, from draw.io's HPE Aruba rack library (${nAruba} of ${sws.length} devices in this site have a known model).`)}
    ${chk('dioPorts', 'Port names on the cables', ui.showPorts !== false)}
    ${chk('dioRoles', 'Spanning-tree port roles (R / D / A / B)', true)}
    ${chk('dioAps', 'Access points', true)}
    ${chk('dioLegend', 'Title and legend', true)}
    ${s.bg ? chk('dioMap', 'Site map as background (locked layer)', true) : ''}
    <p class="muted" style="font-size:12px;margin-bottom:0">Icons: Cisco – draw.io's Cisco 19 set · FortiSwitch / FortiGate / FortiAP – Fortinet's icon library · Aruba and others – vendor-coloured tiles. Devices only seen via LLDP are dashed.</p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Export .drawio', cls: 'primary', onClick: bg => {
      const v = id => !!$('#' + id, bg)?.checked;
      const o = { panels: v('dioPanels'), ports: v('dioPorts'), roles: v('dioRoles'), aps: v('dioAps'), legend: v('dioLegend'), map: v('dioMap') };
      const all = $('#dioAll', bg)?.value === '1';
      const ids = all ? P.sites.filter(x => siteSw(x.id).length).map(x => x.id) : [s.id];
      const xml = drawioXml(ids.map(id => dioPage(id, o)), o);
      download(`${safeName(all ? P.name || 'project' : s.name)}-topology.drawio`, xml, 'application/xml');
    } }] });
}

if (typeof module !== 'undefined') module.exports = { drawioXml, dioIcon, dioPanel, dioTileSvg };
