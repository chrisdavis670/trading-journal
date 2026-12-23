// Everything that lives in the device's browser storage but belongs to the journal itself:
// daily debriefs, the coaching profile, weekly AI reviews and saved trade reviews.
// Backups, restore points and restores use these helpers. Keys, sessions and screen settings are never included.
const atOf = v => (v && (v._at || v.at || v.createdAt)) || "";

export function extraKeys(storage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && (k === "psychology_profile" || /^(debrief_|wkreview_|sugg_)/.test(k))) out.push(k);
  }
  return out;
}

export function collectExtras(storage) {
  const out = {};
  extraKeys(storage).forEach(k => { try { const v = JSON.parse(storage.getItem(k)); if (v && typeof v === "object") out[k] = v; } catch {} });
  return out;
}

// mode "newer": add what is missing and replace only when the incoming copy is newer.
// mode "replace": make this device's extras exactly match the incoming set.
export function applyExtras(storage, extras, mode = "newer") {
  let added = 0, updated = 0, removed = 0;
  if (!extras || typeof extras !== "object") return { added, updated, removed };
  if (mode === "replace") extraKeys(storage).forEach(k => { if (!(k in extras)) { storage.removeItem(k); removed++; } });
  Object.keys(extras).forEach(k => {
    if (!(k === "psychology_profile" || /^(debrief_|wkreview_|sugg_)/.test(k))) return;
    let cur = null; try { cur = JSON.parse(storage.getItem(k) || "null"); } catch {}
    if (!cur) { storage.setItem(k, JSON.stringify(extras[k])); added++; }
    else if (mode === "replace" || atOf(extras[k]) > atOf(cur)) { storage.setItem(k, JSON.stringify(extras[k])); updated++; }
  });
  return { added, updated, removed };
}

// A backup file is { app, version: 2, exportedAt, entries, extras }. Older files are a plain array or { entries }.
export function parseBackup(text) {
  const p = JSON.parse(text);
  if (Array.isArray(p)) return { entries: p, extras: null };
  if (p && Array.isArray(p.entries)) return { entries: p.entries, extras: p.extras && typeof p.extras === "object" ? p.extras : null };
  return null;
}
export function buildBackup(entries, extras) {
  return { app: "trading-journal", version: 2, exportedAt: new Date().toISOString(), entries, extras };
}

// Trades: bring back anything missing, and any trade whose backup copy is newer.
export function mergeEntries(current, incoming) {
  const byId = new Map(current.map(e => [String(e.id), e]));
  let added = 0, updated = 0; const changed = new Set();
  incoming.forEach(e => {
    if (!e || e.id == null) return;
    const cur = byId.get(String(e.id));
    if (!cur) { byId.set(String(e.id), e); added++; changed.add(String(e.id)); }
    else if ((e.updatedAt || "") > (cur.updatedAt || "")) { byId.set(String(e.id), e); updated++; changed.add(String(e.id)); }
  });
  return { entries: [...byId.values()], added, updated, changed };
}
