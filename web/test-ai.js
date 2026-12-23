// AI report: every finding of the page has a sentence in ai.rs, and names come back in one pass. Run by web/test.js.
const assert = require('assert'), fs = require('fs'), path = require('path'); const rd = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const { AI_INS, aiCode, aiNames, aiRecs } = require('./ai.js');
const rs = rd('../src-tauri/src/core/ai.rs').match(/const CHECKS[\s\S]*?\n\];/)[0], known = new Set([...rs.matchAll(/^ {4}\("([a-z0-9]+)", "/gm)].map(m => m[1]));
assert(known.size > 40);
const sug = [...rd('suggest.js').matchAll(/(?<!\.)\badd\((?:'[a-z]+'|[^,']+'[a-z]+'[^,]*'[a-z]+'), '[^']+', '([a-z0-9]+)'/g)].map(m => m[1]);
assert(sug.length > 25 && sug.includes('vlannames')); assert.strictEqual(sug.length, (rd('suggest.js').match(/(?<!\.)\badd\([^=)]/g) || []).length, 'every suggestion was found');
for (const c of [...sug, ...AI_INS.map(x => x[1]).filter(Boolean)]) assert(known.has(c), `ai.rs has no sentence for "${c}"`);
// every finding of analyze() that Suggestions shows has a code or is left out on purpose
const app = rd('app1.js'), fn = app.slice(app.indexOf('function analyze('), app.indexOf('\nfunction ', app.indexOf('function analyze(') + 10)), skip = eval(rd('suggest.js').match(/SUG_SKIP_INS = (\/.+\/i);/)[1]);
const titles = [...fn.matchAll(/\badd\((?!sev|'ok')[^,]*, (`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')/g)].map(m => m[1].slice(1, -1).replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, 'X').replace(/\\'/g, "'"));
assert(titles.length > 30); for (const t of titles) if (!skip.test(t.replace(/clock is X X/, 'clock is X ahead'))) assert.notStrictEqual(aiCode({ ins: { title: t } }), null, `no code for "${t}"`);
const r = { names: { SW1: 'SW2', SW2: 'core <b>' }, checks: { telnet: 'Telnet is on' }, report: { recommendations: [{ priority: 'low', checks: [], devices: ['SW9', 'constructor'] }, { priority: 'high', checks: ['telnet', 'made-up', 'constructor'], devices: ['SW2'], steps: 'x' }] } };
assert.strictEqual(aiNames(r, 'SW1, SW2 and SW77'), 'SW2, core <b> and SW77');
const l = aiRecs(r); assert.deepStrictEqual([l[0].checks, l[0].devices, l[0].steps, l[1].devices], [['Telnet is on'], ['core <b>'], [], []]);
console.log('ok - AI report: codes, names, answer');
