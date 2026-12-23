/* ============================== A small PDF writer ==============================
   Writes A4 pages with text (Helvetica, which every PDF reader has), lines, boxes, tables and JPEG pictures. No library and
   no print dialog: the file is made here and saved like every other export. Positions are in points from the top left.
   Text can only hold Western European characters (WinAnsi); others become "?", arrows "->". */
const PDF_W = [ // widths of the characters 32–126, in 1/1000 of the font size: normal, bold
  [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
  [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]];
const PDF_WX = { 'æ': 889, 'Æ': 1000, 'ø': 611, 'Ø': 778, 'ß': 611, '—': 1000, '…': 1000, '•': 350, '·': 278, '°': 400, '’': 222, '‘': 222, '™': 1000 };
const PDF_CP = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153 };
const pdfClean = s => String(s ?? '').normalize('NFC').replace(/[→⇒]/g, '->').replace(/[\u00a0\t\r\n]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufe0f]/g, '')
  .replace(/[^\u0020-\u007e\u00a1-\u00ff]/gu, c => PDF_CP[c] ? c : '?');
function pdfTextW(s, size, bold) {
  let w = 0; for (const c of s) { const n = c.charCodeAt(0); w += PDF_W[bold ? 1 : 0][n - 32] ?? PDF_WX[c] ?? PDF_W[bold ? 1 : 0][c.normalize('NFD').charCodeAt(0) - 32] ?? 556; }
  return w * size / 1000;
}
/** words of a text in lines that fit; a word that is too long is cut */
function pdfWrap(s, size, bold, width) {
  const out = []; let cur = '';
  for (let w of pdfClean(s).split(' ')) {
    const t = cur ? cur + ' ' + w : w;
    if (pdfTextW(t, size, bold) <= width) { cur = t; continue; }
    if (cur) out.push(cur);
    while (pdfTextW(w, size, bold) > width && w.length > 1) { let n = w.length - 1; while (n > 1 && pdfTextW(w.slice(0, n), size, bold) > width) n--; out.push(w.slice(0, n)); w = w.slice(n); }
    cur = w;
  }
  out.push(cur); return out;
}
class Pdf {
  constructor({ title = '', author = '', foot = '' } = {}) { Object.assign(this, { title, author, foot, pages: [], images: [], M: 48 }); }
  page(land) { this.cur = { w: land ? 841.89 : 595.28, h: land ? 595.28 : 841.89, s: [], im: new Set() }; this.pages.push(this.cur); this.y = this.M; return this; }
  get w() { return this.cur.w - 2 * this.M; }
  get bottom() { return this.cur.h - this.M - 14; }
  static n(x) { return (+x.toFixed(2)).toString(); }
  static col(c, op) { return [1, 3, 5].map(i => Pdf.n(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ') + ' ' + op; }
  text(x, y, s, { size = 9.5, bold = false, color = '#1d2733' } = {}) {
    let b = ''; for (const c of pdfClean(s)) { const n = PDF_CP[c] || c.charCodeAt(0); b += n > 126 ? '\\' + n.toString(8).padStart(3, '0') : '\\()'.includes(c) ? '\\' + c : c; }
    this.cur.s.push(`BT ${Pdf.col(color, 'rg')} /F${bold ? 2 : 1} ${size} Tf ${Pdf.n(x)} ${Pdf.n(this.cur.h - y)} Td (${b}) Tj ET`); return this;
  }
  box(x, y, w, h, fill) { this.cur.s.push(`${Pdf.col(fill, 'rg')} ${Pdf.n(x)} ${Pdf.n(this.cur.h - y - h)} ${Pdf.n(w)} ${Pdf.n(h)} re f`); return this; }
  line(x1, y1, x2, y2, color = '#d5dce4', width = 0.6) { this.cur.s.push(`${Pdf.col(color, 'RG')} ${width} w ${Pdf.n(x1)} ${Pdf.n(this.cur.h - y1)} m ${Pdf.n(x2)} ${Pdf.n(this.cur.h - y2)} l S`); return this; }
  /** jpeg: Uint8Array of w × h pixels */
  image(jpeg, pw, ph, x, y, w, h) { this.images.push({ jpeg, pw, ph }); const i = this.images.length; this.cur.im.add(i); this.cur.s.push(`q ${Pdf.n(w)} 0 0 ${Pdf.n(h)} ${Pdf.n(x)} ${Pdf.n(this.cur.h - y - h)} cm /I${i} Do Q`); return this; }
  /** a new page when less than h is left */
  need(h) { if (this.y + h > this.bottom) this.page(this.cur.w > this.cur.h); return this; }
  heading(s, size = 15) { this.need(size + 74); this.y += this.y > this.M ? 14 : 0; this.text(this.M, this.y + size, s, { size, bold: true }); this.y += size + 10; return this; }
  para(s, o = {}) { const size = o.size || 9.5; for (const l of pdfWrap(s, size, o.bold, this.w)) { this.need(size + 5); this.text(this.M, this.y + size, l, { size, ...o }); this.y += size * 1.45; } this.y += 5; return this; }
  /** cols: [{ t: heading, w: share of the width, color?: value => colour }]; the heading comes again on every page */
  table(cols, rows, { size = 8.5 } = {}) {
    const sum = cols.reduce((a, c) => a + c.w, 0), lh = size * 1.35, pad = 4;
    const xs = []; let x = this.M; for (const c of cols) { const w = c.w / sum * this.w; xs.push([x + pad, w - 2 * pad]); x += w; }
    const head = () => { this.box(this.M, this.y, this.w, lh + 7, '#e8edf3'); cols.forEach((c, i) => this.text(xs[i][0], this.y + size + 4, c.t, { size, bold: true })); this.y += lh + 7; };
    this.need(3 * lh + 20); head();
    for (const r of rows) {
      let cells = cols.map((c, i) => pdfWrap(r[i], size, false, xs[i][1]));
      while (cells.some(c => c.length)) { // a row that is higher than the page goes on on the next one
        let n = Math.max(...cells.map(c => c.length)); if (this.y + n * lh + 6 > this.bottom && n * lh < 200) { this.page(this.cur.w > this.cur.h); head(); }
        n = Math.min(n, Math.max(1, Math.floor((this.bottom - this.y - 6) / lh)));
        cells.forEach((c, i) => c.slice(0, n).forEach((l, j) => this.text(xs[i][0], this.y + 3 + size + j * lh, l, { size, color: cols[i].color?.(r[i]) })));
        this.y += n * lh + 6; this.line(this.M, this.y, this.M + this.w, this.y);
        cells = cells.map(c => c.slice(n)); if (cells.some(c => c.length)) { this.page(this.cur.w > this.cur.h); head(); }
      }
    }
    this.y += 8; return this;
  }
  /** the file as bytes */
  bytes() {
    const all = this.pages.length; const keep = this.cur;
    this.pages.forEach((p, i) => { this.cur = p; const y = p.h - 28, no = `${i + 1} / ${all}`; this.text(this.M, y, this.foot, { size: 7.5, color: '#6b7885' }); this.text(p.w - this.M - pdfTextW(no, 7.5), y, no, { size: 7.5, color: '#6b7885' }); }); this.cur = keep;
    const enc = new TextEncoder(), parts = [], at = []; let len = 0;
    const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };   // everything but pictures is plain ASCII
    const obj = (n, dict, stream) => { at[n] = len; put(`${n} 0 obj\n${dict}\n`); if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); } put('endobj\n'); };
    const u16 = s => '<FEFF' + [...Array(s.length).keys()].map(i => s.charCodeAt(i).toString(16).padStart(4, '0')).join('') + '>';
    const im0 = 6, pg0 = im0 + this.images.length, d = new Date(), z = n => String(n).padStart(2, '0');
    put('%PDF-1.4\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${all} /Kids [${this.pages.map((_, i) => `${pg0 + 2 * i} 0 R`).join(' ')}] >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    obj(5, `<< /Title ${u16(this.title)} /Author ${u16(this.author)} /Producer (NETCOLLECT) /CreationDate (D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}) >>`);
    this.images.forEach((m, i) => obj(im0 + i, `<< /Type /XObject /Subtype /Image /Width ${m.pw} /Height ${m.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${m.jpeg.length} >>`, m.jpeg));
    this.pages.forEach((p, i) => { const s = enc.encode(p.s.join('\n'));
      obj(pg0 + 2 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w} ${p.h}] /Contents ${pg0 + 2 * i + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${p.im.size ? ` /XObject << ${[...p.im].map(k => `/I${k} ${im0 + k - 1} 0 R`).join(' ')} >>` : ''} >> >>`);
      obj(pg0 + 2 * i + 1, `<< /Length ${s.length} >>`, s); });
    const n = pg0 + 2 * all, x = len;
    put(`xref\n0 ${n}\n0000000000 65535 f \n${at.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${n} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${x}\n%%EOF\n`);
    const out = new Uint8Array(len); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
  }
}

