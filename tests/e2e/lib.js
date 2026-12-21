// starts the program (nc-devserver) with an empty data folder, and a very small test runner
const { spawn } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BIN = process.env.NC_BIN || '/t/nc-devserver', PAGE = process.env.NC_PAGE || '/t/index.html', OUT = process.env.NC_OUT || '';
async function app(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-')), url = `http://127.0.0.1:${port}/`; let log = '', token = '';
  const p = spawn(BIN, [PAGE, String(port), dir]); for (const s of [p.stdout, p.stderr]) s.on('data', d => { log += d; });
  for (let i = 0; !token; i++) { if (i > 75) throw Error('the program did not start:\n' + log); await sleep(200); try { token = (await (await fetch(url)).text()).match(/"token":"([^"]+)"/)[1]; } catch { } }
  const api = async (u, b) => { const r = await fetch(url.slice(0, -1) + u, { method: b ? 'POST' : 'GET', headers: { 'X-STP-Token': token }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw Error(j.error || r.status); return j; };
  const job = async (id, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const j = await api('/api/job?id=' + id); if (j.state !== 'running' && j.state !== 'queued') return j; } throw Error('job did not finish'); };
  return { url, dir, api, job, log: () => log, stop: () => p.kill('SIGKILL') };
}
const tests = []; const test = (name, fn) => tests.push({ name, fn });
async function runAll(par = 1) {
  const only = process.argv[2]; const q = tests.filter(t => !only || t.name.includes(only)); let bad = 0; const n = q.length;
  await Promise.all(Array.from({ length: par }, async () => { for (let t; (t = q.shift());) { const t0 = Date.now(); try { await t.fn(); console.log(`ok   ${t.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log(`FAIL ${t.name}\n     ${String(e.stack || e).split('\n').slice(0, 6).join('\n     ')}`); } } }));
  console.log(`${n - bad} of ${n} passed`); return bad ? 1 : 0;
}
module.exports = { app, sleep, test, runAll, assert, OUT };
