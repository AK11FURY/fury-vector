// Runs the interface tests of tests/ui.test.mjs inside the Mac program, then the tests of what only the Mac host does.
// On a Mac: bash mac/build.sh test && node --test mac/test.mjs
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const here = import.meta.dirname, dir = mkdtempSync(join(tmpdir(), 'fury-mac-')), shots = join(here, 'dist/shots');
let app, id = 0;
const waiting = new Map();
const send = (ask) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); app.stdin.write(JSON.stringify({ id, ...ask }) + '\n'); });
const run = (js) => send({ js });
const shot = (name) => send({ shot: join(shots, name + '.png') });

const source = readFileSync(join(here, '../tests/ui.test.mjs'), 'utf8');
const helpers = source.slice(source.indexOf('const helpers ='), source.indexOf('before(async'));
// The one test that moves a real mouse through Edge's own interface cannot run here.
const shared = source.slice(source.indexOf("test('the start screen leaves")).split(/^(?=test\(|const POINTER)/m).filter((t) => !t.includes('Input.dispatchMouseEvent')).join('');

// Safari cannot write to the private storage the shared tests save to, so they get a real folder through the Mac host.
before(async () => {
  mkdirSync(shots, { recursive: true });
  app = spawn(join(here, 'dist/test/FURY Vector.app/Contents/MacOS/FURY Vector'), { env: { ...process.env, FURY_TEST_DIR: dir }, stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((ok, no) => {
    waiting.set(0, { ok, no }); app.on('exit', (c) => no(new Error('the program ended: ' + c)));
    createInterface({ input: app.stdout }).on('line', (l) => { const m = JSON.parse(l), w = waiting.get(m.id); waiting.delete(m.id); 'error' in m ? w.no(new Error(m.error)) : w.ok(m.value); });
  });
  await run(`(${new Function(helpers + 'return helpers')()})(); await furyReady(); const pick = showDirectoryPicker, out = async () => { const d = await pick(); return Object.assign(d, { getDirectoryHandle: out }); }; navigator.storage.getDirectory = out; if (document.documentElement.lang === 'ar') $('btnLang').click();`);
}, { timeout: 60000 });
after(() => app.stdin.end());

test('what this Mac offers', async () => { console.log(await run(`return [navigator.userAgent, 'secure ' + isSecureContext, 'cores ' + navigator.hardwareConcurrency, 'closedBy ' + ('closedBy' in HTMLDialogElement.prototype)].join(' | ')`)); await shot('1-splash'); });

new Function('test', 'assert', 'run', 'skip', shared)(test, assert, run, false);

test('fonts, and text as outlines in both directions', { timeout: 30000 }, async () => {
  const r = await run(`
    const ask = async (s, font, bold = false) => (await (await fetch('/api/text', { method: 'POST', body: JSON.stringify({ s, font, bold }) })).json());
    const box = (loops) => { const all = loops.flatMap((l) => [l.start, ...l.segs.map((s) => s.slice(-2))]), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]); return [loops.length, Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; };
    return { fonts: await (await fetch('/api/fonts')).json(), o: box(await ask('o', 'Helvetica Neue')), bold: box(await ask('o', 'Helvetica Neue', true)), ar: box(await ask('سلام', 'Geeza Pro')), other: box(await ask('سلام', 'Helvetica Neue')), two: box(await ask('o\\no', 'Helvetica Neue')), none: await ask(' ', 'Helvetica Neue'), long: (await fetch('/api/text', { method: 'POST', body: JSON.stringify({ s: 'x'.repeat(2001), font: 'Arial', bold: false }) })).status };`);
  console.log(JSON.stringify({ ...r, fonts: r.fonts.length }));
  assert.ok(r.fonts.includes('Helvetica Neue') && r.fonts.length > 50);
  assert.equal(r.o[0], 2, 'a ring and its hole'); assert.ok(r.o[1] >= 0 && r.o[3] > 20 && r.o[4] < 110, 'below the top of the line, y down');
  assert.ok(r.bold[2] - r.bold[1] > r.o[2] - r.o[1], 'bold is wider');
  for (const a of [r.ar, r.other]) assert.ok(a[1] < -50 && a[2] <= 5, 'Arabic grows to the left from 0');
  assert.equal(r.two[0], 4); assert.ok(r.two[4] > r.o[4] + 90); assert.deepEqual(r.none, []); assert.equal(r.long, 422);
});

test('a TIFF is opened from the panel, and Save, Quick save and a batch write real files without overwriting', { timeout: 90000 }, async () => {
  const png = await run(`const f = await image('x.png', 140); return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(f); });`);
  writeFileSync(join(dir, 'pick.png'), Buffer.from(png, 'base64'));
  execFileSync('sips', ['-s', 'format', 'tiff', join(dir, 'pick.png'), '--out', join(dir, 'pick.tiff')]);
  const decoded = await run(`const b = await (await fetch('/api/decode', { method: 'POST', body: await (await (await showOpenFilePicker({ multiple: false }))[0].getFile()) })).blob(), i = await createImageBitmap(b); return [i.width, i.height];`);
  assert.deepEqual(decoded, [140, 140]);
  // The earlier tests replaced the pickers of the page; a fresh page has the real ones again.
  const loaded = new Promise((ok) => waiting.set(0, { ok })); await run(`setTimeout(() => location.reload(), 0)`); await loaded;
  await run(`(${new Function(helpers + 'return helpers')()})(); await furyReady(); $('splash').click(); $('btnOpen').click(); await ready(140); $('btnExport').click(); key('f:svg').click(); key('save').click(); await until('saved', () => /Saved/.test($('toast').textContent));`);
  assert.match(readFileSync(join(dir, 'pick.svg'), 'utf8'), /<svg[\s\S]*<path/);
  await run(`$('toast').textContent = ''; key('quick').click(); await until('quick', () => /Saved/.test($('toast').textContent)); $('toast').textContent = ''; key('quick').click(); await until('again', () => /Saved/.test($('toast').textContent)); $('exportWin').close();`);
  for (const f of ['png', 'pdf', 'eps', 'ai', 'dxf', 'emf', 'jpg']) await run(`$('toast').textContent = ''; $('btnExport').click(); key('f:${f}').click(); key('quick').click(); await until('${f}', () => /Saved/.test($('toast').textContent)); $('exportWin').close();`);
  await run(`$('btnExport').click(); key('f:svg').click(); $('exportWin').close(); $('btnBatch').click(); $('bAdd').click(); await until('added', () => $('bList').children.length); $('bFolder').click(); await until('folder', () => !$('bRun').disabled); $('bRun').click(); await until('finished', () => /^OK/m.test($('bLog').textContent) && $('bRun').textContent === 'Start'); $('bClose').click();`);
  const files = readdirSync(dir).sort(); console.log(files.join(', '));
  for (const f of ['pick (1).svg', 'pick (2).svg', 'pick (3).svg', 'pick.pdf', 'pick.eps', 'pick.ai', 'pick.dxf', 'pick.emf', 'pick.jpg', 'pick (1).png']) assert.ok(files.includes(f), f);
  assert.match(execFileSync('sips', ['-g', 'pixelWidth', join(dir, 'pick (1).png')], { encoding: 'utf8' }), /140/);
});

test('a picture dropped on the icon, the clipboard, and real Command keys', { timeout: 60000 }, async () => {
  copyFileSync(join(dir, 'pick.tiff'), join(dir, 'dropped شعار.tiff'));
  await send({ open: join(dir, 'dropped شعار.tiff') });
  await run(`await until('opened', () => $('fileName').textContent.startsWith('dropped')); await ready(140);`);
  const count = `parseInt($('stats').textContent.split('·')[1])`;
  await run(`$('view').focus();`);
  await send({ command: 'a', code: 0 });
  await send({ command: 'd', code: 2 }); await run(`await until('duplicated', () => ${count} === 6);`);
  await send({ command: 'z', code: 6 }); await run(`await until('undone', () => ${count} === 3);`);
  execFileSync('osascript', ['-e', `set the clipboard to (read (POSIX file "${join(dir, 'pick.png')}") as «class PNGf»)`]);
  await send({ command: 'v', code: 9 }); await run(`await until('pasted', () => $('fileName').textContent.startsWith('clipboard')); await ready(140);`);
});

test('pictures of the window', { timeout: 60000 }, async () => {
  await run(`$('btnHome').click(); await new Promise((r) => setTimeout(r, 400));`); await shot('2-start-en');
  await run(`$('btnBack').click(); await new Promise((r) => setTimeout(r, 400));`); await shot('3-drawing-en');
  await run(`$('btnExport').click(); await new Promise((r) => setTimeout(r, 400));`); await shot('4-export-en');
  await run(`$('exportWin').close(); $('btnSettings').click(); await new Promise((r) => setTimeout(r, 400));`); await shot('5-settings-en');
  await run(`$('settingsWin').close(); $('btnLang').click(); $('btnTheme').click(); $('btnZoom').click(); await new Promise((r) => setTimeout(r, 400));`); await shot('6-menu-ar-light');
  await run(`$('menu').hidePopover(); $('btnHome').click(); await new Promise((r) => setTimeout(r, 400));`); await shot('7-start-ar-light');
});
