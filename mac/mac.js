// Runs before the page. Gives it, through main.swift, what the page expects from Windows and Edge.
(() => {
  const host = (cmd, args = {}) => webkit.messageHandlers.host.postMessage({ cmd, ...args });
  const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  const pngOf = (text) => new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type: 'image/png' });

  /* ---------- /api/ ---------- */
  const web = window.fetch;
  window.fetch = async (url, o) => {
    if (!String(url).startsWith('/api/')) return web(url, o);
    const q = new URL(url, location.href), cmd = q.pathname.slice(5), args = { name: q.searchParams.get('name') || '' };
    try {
      if (cmd === 'text') Object.assign(args, JSON.parse(o.body)); else if (o?.body) args.data = await base64(o.body);
      const r = await host(cmd, args);
      return new Response(cmd === 'decode' ? pngOf(r) : JSON.stringify(r));
    } catch (e) { return new Response(e.message, { status: 422 }); }
  };

  /* ---------- files and folders ---------- */
  const fileOf = async ({ id, name }) => { const r = await web('picked/' + id); if (!r.ok) throw new Error(name); return new File([await r.blob()], name); };
  const fileHandle = ({ id, name }) => ({ name, getFile: () => fileOf({ id, name }), createWritable: async () => { let data; return { write: async (blob) => { data = blob; }, close: async () => host('write', { id, data: await base64(data) }) }; } });
  const folderHandle = ({ id, name }) => ({ name, getFileHandle: async (file, { create } = {}) => {
    const f = await host('inFolder', { id, name: file });
    if (f.there === 'folder') throw new DOMException(file, 'TypeMismatchError');
    if (!f.there && !create) throw new DOMException(file, 'NotFoundError');
    return fileHandle(f);
  } });
  const some = (list) => { if (!list.length) throw new DOMException('cancelled', 'AbortError'); return list; };
  window.showOpenFilePicker = async ({ multiple }) => some(await host('pickFiles', { multiple: !!multiple })).map(fileHandle);
  window.showSaveFilePicker = async ({ suggestedName }) => fileHandle(some(await host('pickSave', { name: suggestedName }))[0]);
  window.showDirectoryPicker = async () => folderHandle(some(await host('pickFolder'))[0]);
  // The page is loaded before app.js has set everything up; the words appear last.
  window.furyReady = async () => { while (!document.getElementById('btnLang')?.textContent) await new Promise((r) => setTimeout(r, 20)); };
  // Files dropped on the program icon go the way of files dropped on the window.
  window.furyOpen = async (list) => { await furyReady(); const files = await Promise.all(list.map(fileOf)); dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files, types: ['Files'] } })); };

  /* ---------- clipboard ---------- */
  const read = async () => { const r = await host('paste'); return r ? [{ types: ['image/png'], getType: async () => pngOf(r) }] : []; };
  Object.defineProperty(navigator, 'clipboard', { value: { read }, configurable: true });
  addEventListener('keydown', async (e) => {
    if (!e.metaKey || e.code !== 'KeyV' || e.target.matches('input, textarea, select') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    const [item] = await read();
    if (item) dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files: [new File([await item.getType()], 'clipboard.png', { type: 'image/png' })], types: ['Files'] } }));
  });

  /* ---------- Mac habits ---------- */
  for (const kind of [MouseEvent, KeyboardEvent]) { // the Command key does what Ctrl does on Windows
    const { get } = Object.getOwnPropertyDescriptor(kind.prototype, 'ctrlKey');
    Object.defineProperty(kind.prototype, 'ctrlKey', { get() { return get.call(this) || this.metaKey; } });
  }
  if (!localStorage.getItem('textStyle')) localStorage.setItem('textStyle', '{"font":"Helvetica Neue"}');
  if (!('closedBy' in HTMLDialogElement.prototype)) addEventListener('click', (e) => { // a click beside a window closes it
    if (!e.target.matches?.('dialog[closedby=any]')) return;
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
  });
  const theme = () => host('theme', { name: document.documentElement.dataset.theme }); // the title bar follows the page
  // shortcut: dragging the result out of the window needs a native file promise; hidden until someone asks for it.
  const look = `.drag { display: none !important; }
    #menu { background: var(--raise); }
    select { appearance: none; padding-inline-end: 30px; background: var(--raise) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 16' fill='none' stroke='%23908b94' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m3 6 3-3 3 3M3 10l3 3 3-3'/%3E%3C/svg%3E") right 9px center / 12px no-repeat; }
    [dir=rtl] select { background-position: left 9px center; }`;
  addEventListener('DOMContentLoaded', () => {
    document.head.append(Object.assign(document.createElement('style'), { textContent: look }));
    new MutationObserver(theme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
    theme();
    // Older Safari engines measure an enlarged element as if it were not enlarged; Edge and newer ones give its place on the screen.
    const probe = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:fixed;width:10px;zoom:2' })), real = Element.prototype.getBoundingClientRect;
    const old = real.call(probe).width < 15;
    probe.remove();
    if (old) Element.prototype.getBoundingClientRect = function () {
      let k = 1;
      for (let e = this; e; e = e.parentElement) k *= +getComputedStyle(e).zoom || 1;
      const r = real.call(this);
      return new DOMRect(r.x * k, r.y * k, r.width * k, r.height * k);
    };
  });
})();
