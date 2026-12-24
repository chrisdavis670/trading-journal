import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
// Fonts ship inside the app, so nothing is fetched from Google.
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/dm-mono/latin-400.css';
import '@fontsource/dm-mono/latin-500.css';

// In a web browser (phone) there is no desktop storage layer, so provide one backed by IndexedDB (room for many screenshots).
if (typeof window !== 'undefined' && !window.storage) {
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('trading-journal', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const run = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction('kv', mode); const q = fn(t.objectStore('kv'));
    t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error);
  }));
  window.storage = {
    get: async (k) => { try { const v = await run('readonly', st => st.get(k)); return v == null ? null : { value: v }; } catch (e) { const v = localStorage.getItem(k); return v == null ? null : { value: v }; } },
    set: async (k, v) => { try { await run('readwrite', st => st.put(String(v), k)); } catch (e) { localStorage.setItem(k, v); } return true; },
    delete: async (k) => { try { await run('readwrite', st => st.delete(k)); } catch (e) { localStorage.removeItem(k); } return true; },
  };
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Phone / web install: only on a real web address, never inside the desktop app.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !window.electronAPI) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
