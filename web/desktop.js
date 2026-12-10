/* ============================== NETCOLLECT Desktop (Tauri) ============================== */
// Loaded last. In the desktop app downloads go through a native "Save as" dialog instead of the browser's download.
if (APP && APP.desktop) {
  const toB64 = async blob => {
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  };
  download = async function (name, content, type = 'text/plain') {
    try {
      const blob = content instanceof Blob ? content : new Blob([content], { type });
      const r = await api('/api/savefile', { name, base64: await toB64(blob) });
      if (r.ok) toast(`Saved <span class="mono">${esc(r.path)}</span>`);
    } catch (e) { toast('Could not save: ' + esc(e.message), { err: true }); }
  };
  // the tray menu's "Exit" uses the same checks as the Quit button (unsaved layout, running job)
  window.__ncQuit = () => { const b = document.getElementById('btnQuit'); if (b) b.click(); else api('/api/quit', {}); };
}
