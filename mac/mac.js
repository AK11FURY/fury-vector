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
  // Files dropped on the program icon go the way of files dropped on the window.
  window.furyOpen = async (list) => { const files = await Promise.all(list.map(fileOf)); dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files, types: ['Files'] } })); };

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
  // shortcut: dragging the result out of the window needs a native file promise; hidden until someone asks for it.
  addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '.drag { display: none !important; }' })));
})();
