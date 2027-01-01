// Trading Journal sync engine. No app code in here, so it can be tested on its own.
// Rules: the newest edit wins, a deleted trade stays deleted (a "tombstone" is stored in the cloud),
// nothing is ever removed just because it is missing, and no keys or passwords are ever synced.

const ms = v => { const t = Date.parse(v); return isNaN(t) ? 0 : t; };

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") { const o = {}; Object.keys(v).sort().forEach(k => { o[k] = sortKeys(v[k]); }); return o; }
  return v;
}
// What a trade "says", ignoring the picture data itself (only which pictures are uploaded counts) and the edit stamp.
// A trade row must never carry a nested "data" copy of itself (old app versions wrote one, with base64 pictures inside).
export const dropNested = e => { if (e && typeof e === "object" && !Array.isArray(e) && "data" in e) { const { data, ...rest } = e; return rest; } return e; };
export const isTradeLike = e => !!(e && e.instrument && e.dateTime && !String(e.id).startsWith("__"));
export function contentOf(e) {
  const { screenshots, updatedAt, data: _nested, ...rest } = e || {};
  rest.__shots = (screenshots || []).map(x => (x && x.path) ? [x.label, x.path, x.ph || null] : null);
  return JSON.stringify(sortKeys(rest));
}
// Per picture slot: if the cloud has an uploaded picture we do not already hold, take the cloud's (it gets downloaded later).
function keepScreens(localE, cloudE) {
  const ls = (localE && localE.screenshots) || [], cs = (cloudE && cloudE.screenshots) || [];
  const n = Math.max(ls.length, cs.length), out = [];
  for (let i = 0; i < n; i++) {
    const l = ls[i], c = cs[i];
    if (c && c.path) out.push((l && l.data && l.ph === c.ph) ? { ...l, path: c.path, ph: c.ph } : { label: c.label, data: null, path: c.path, ph: c.ph });
    else if (l && l.data && !l.path) out.push(l);                       // only on this device so far: keep it
    else out.push(c ? { label: c.label, data: null } : (l ? { label: l.label, data: null } : { label: "", data: null }));   // removed elsewhere
  }
  return out;
}

// ── Screenshots (private Supabase Storage bucket "screenshots") ──────────────────
export function hashData(d) {
  if (!d) return "";
  let h = 2166136261 >>> 0; const n = d.length, step = Math.max(1, Math.floor(n / 4000));
  for (let i = 0; i < n; i += step) { h ^= d.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return n + "-" + h.toString(36);
}
async function shrink(dataUrl) {                                   // browser only; elsewhere the picture is sent as is
  try {
    if (typeof document === "undefined" || typeof Image === "undefined") return dataUrl;
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
    const max = 1600, sc = Math.min(1, max / Math.max(img.width, img.height));
    if (sc === 1 && dataUrl.length < 400000) return dataUrl;
    const c = document.createElement("canvas"); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const out = c.toDataURL("image/jpeg", 0.8);
    return out.length < dataUrl.length ? out : dataUrl;
  } catch (e) { return dataUrl; }
}
export const shrinkImage = shrink;
async function storageCall(ctx, method, path, opts = {}) {
  const token = await bearer(ctx);
  const res = await fetch(`${ctx.url}/storage/v1/object/${path}`, { method, ...opts, headers: { apikey: ctx.anon, Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (!res.ok) { const t = await res.text(); const err = new Error(`Supabase storage ${method}: ${t}`); err.status = res.status; throw err; }
  return res;
}
function toB64(buf) {
  if (typeof Buffer !== "undefined") return Buffer.from(buf).toString("base64");
  let bin = ""; const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(bin);
}
// Remove picture files from the cloud folder (best effort; a missing file is not an error).
export async function removeFiles(ctx, paths, summary) {
  if (!paths.length) return;
  try { await storageCall(ctx, "DELETE", "screenshots", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }) }); }
  catch (err) { if (summary) summary.warnings.push("Some old screenshot files could not be cleaned up."); }
}
// Upload pictures this device holds that the cloud does not. Returns the entries (changed ones get a new stamp) and a count.
export async function uploadScreens(ctx, entries, nowIso, summary) {
  let up = 0, failed = false;
  const out = [];
  const gone = [];
  entries = entries.map(e => {                                   // pictures removed on this device: delete the cloud file too
    const ss = e.screenshots || [];
    if (!ss.some(x => x && x.rm)) return e;
    ss.forEach(x => { if (x && x.rm) gone.push(x.rm); });
    return { ...e, screenshots: ss.map(x => (x && x.rm) ? { label: x.label, data: null } : x) };
  });
  await removeFiles(ctx, gone, summary);
  for (const e of entries) {
    const ss = e.screenshots || [];
    if (failed || !ss.some(x => x && x.data && x.dh !== hashData(x.data))) { out.push(e); continue; }
    let changed = false;
    const next = [];
    for (let i = 0; i < ss.length; i++) {
      const x = ss[i];
      if (!x || !x.data || failed || x.dh === hashData(x.data) && x.path) { next.push(x); continue; }
      try {
        const small = await shrink(x.data);
        const blob = await (await fetch(small)).blob();
        const path = `${e.id}/${i}.jpg`;
        await storageCall(ctx, "POST", `screenshots/${path}`, { headers: { "Content-Type": blob.type || "image/jpeg", "x-upsert": "true" }, body: blob });
        const h = hashData(x.data);
        next.push({ ...x, path, ph: h, dh: h }); changed = true; up++;
      } catch (err) {
        failed = true; next.push(x);
        summary.warnings.push(/not found|Bucket|404|row-level|403/i.test(err.message) ? "Screenshot storage is not set up in Supabase yet, so pictures were not synced." : "Screenshots could not be synced: " + err.message.slice(0, 120));
      }
    }
    out.push(changed ? { ...e, screenshots: next, updatedAt: nowIso || new Date().toISOString() } : e);
  }
  summary.shotsUp = up; return out;
}
// Download pictures the cloud has that this device lacks (at most `cap` per sync).
export async function downloadScreens(ctx, entries, summary, cap = 30) {
  let n = 0, failed = false;
  const out = [];
  for (const e of entries) {
    const ss = e.screenshots || [];
    if (failed || n >= cap || !ss.some(x => x && x.path && !x.data)) { out.push(e); continue; }
    const next = [];
    for (const x of ss) {
      if (!x || !x.path || x.data || failed || n >= cap) { next.push(x); continue; }
      try {
        const res = await storageCall(ctx, "GET", `authenticated/screenshots/${x.path}`);
        const type = (res.headers.get("content-type") || "image/jpeg").split(";")[0];
        const data = `data:${type};base64,${toB64(await res.arrayBuffer())}`;
        next.push({ ...x, data, dh: hashData(data) }); n++;
      } catch (err) { failed = true; next.push(x); summary.warnings.push("Some screenshots could not be downloaded yet."); }
    }
    out.push({ ...e, screenshots: next });
  }
  summary.shotsDown = n; return out;
}

// ── Trades ───────────────────────────────────────────────────────────────────
// local: array of entries. cloudRows: [{id, data, updated_at}]. cloudTombs: [{id, deleted_at}].
// localDeleted: [{id, at}] (deleted here, not yet told to the cloud).
export function planTrades(local, cloudRows, cloudTombs, localDeleted, nowIso, opts) {
  const partial = !!(opts && opts.partial), localBase = (opts && opts.localBase) || 0, known = new Set(((opts && opts.known) || []).map(String));   // partial: cloudRows holds only what changed since the last sync
  const now = nowIso || new Date().toISOString();
  const L = new Map(local.map(e => [String(e.id), e]));
  const C = new Map();
  (cloudRows || []).forEach(r => {
    const d0 = r.data && typeof r.data === "object" ? { ...r.data, id: r.id } : r;
    const d = dropNested(d0);
    if (!d || !d.instrument || !d.dateTime) return;              // skip malformed rows
    C.set(String(r.id), { data: d, t: ms(d.updatedAt) || ms(r.updated_at) });
  });
  const tomb = new Map();                                       // id -> ms
  (cloudTombs || []).forEach(t => tomb.set(String(t.id), ms(t.deleted_at)));
  const ld = new Map((localDeleted || []).map(d => [String(d.id), ms(d.at)]));

  const out = { next: [], push: [], cloudDelete: [], tombPush: [], tombClear: [], localRemoved: [], pulled: 0, pushed: 0, same: 0, fromCloudWins: 0 };
  const ids = new Set([...L.keys(), ...C.keys()]);
  ids.forEach(id => {
    const le = L.get(id), ce = C.get(id);
    const tCloudTomb = tomb.get(id) || 0, tLocalDel = ld.get(id) || 0;
    const tDel = Math.max(tCloudTomb, tLocalDel);
    const tl = le ? ms(le.updatedAt) : 0;
    if (le && ce) {
      const newest = Math.max(tl, ce.t);
      if (tDel && tDel >= newest) {                              // deleted after its last edit: stays deleted
        out.localRemoved.push(id); out.cloudDelete.push(id);
        if (!tCloudTomb || tLocalDel > tCloudTomb) out.tombPush.push({ id, at: new Date(tDel).toISOString() });
        return;
      }
      if (tDel) out.tombClear.push(id);                          // edited after the delete: the trade is back
      if (contentOf(le) === contentOf(ce.data)) {                // same content: only the stamps differ
        out.same++;
        out.next.push(tl >= ce.t ? le : { ...le, updatedAt: new Date(ce.t).toISOString() });
        if (!le.updatedAt) { /* legacy local copy: adopt the cloud time, nothing to push */ }
        return;
      }
      if (tl > ce.t) { const e = le; out.next.push(e); out.push.push(e); out.pushed++; }
      else {                                                     // cloud is newer, or the local copy has no stamp (old behaviour: cloud wins)
        const merged = { ...le, ...ce.data, screenshots: keepScreens(le, ce.data), updatedAt: new Date(ce.t || Date.now()).toISOString() };
        out.next.push(merged); out.pulled++; out.fromCloudWins++;
      }
    } else if (le) {                                             // only here
      if (tCloudTomb && tCloudTomb >= tl) { out.localRemoved.push(id); return; }         // deleted on another device after our last edit
      if (!isTradeLike(le)) { out.next.push(le); return; }                                // not a real trade (old leftover): keep it here, never send it
      if (partial && known.has(id) && le.updatedAt && tl <= localBase) { out.same++; out.next.push(le); return; }   // unchanged since the last sync and the cloud did not change it
      if (tCloudTomb) out.tombClear.push(id);
      const e = le.updatedAt ? le : { ...le, updatedAt: now };
      out.next.push(e); out.push.push(e); out.pushed++;
    } else if (ce) {                                             // only in the cloud
      if (tDel && tDel >= ce.t) {                                // deleted after its last edit: tidy the cloud copy
        out.cloudDelete.push(id);
        if (tLocalDel && tLocalDel > tCloudTomb) out.tombPush.push({ id, at: new Date(tLocalDel).toISOString() });
        return;
      }
      if (tDel) out.tombClear.push(id);
      out.next.push({ ...ce.data, screenshots: ce.data.screenshots || [], updatedAt: ce.data.updatedAt || new Date(ce.t).toISOString() });
      out.pulled++;
    }
  });
  if (partial) {                                                 // trades deleted here whose cloud copy did not change: the loop above never saw them
    ld.forEach((t, id) => { if (!L.has(id) && !C.has(id)) { out.cloudDelete.push(id); out.tombPush.push({ id, at: new Date(t || Date.now()).toISOString() }); } });
  }
  return out;
}

// ── Settings ─────────────────────────────────────────────────────────────────
export const SECRET_RE = /key|token|secret|password|supabase|session|syncstate/i;
export function syncableSettings(s) {
  const o = {};
  Object.keys(s || {}).forEach(k => {
    if (SECRET_RE.test(k)) return;
    const v = s[k];
    if (typeof v === "string" && v.length > 20000) return;       // big plan text stays on the device
    o[k] = v;
  });
  return o;
}
// action: "push" (ours is newer or the cloud has none), "pull" (cloud is newer), "none"
export function planSettings(localSettings, cloudRow, force) {
  const lt = ms(localSettings && localSettings.settingsUpdatedAt);
  if (!cloudRow || !cloudRow.data) return { action: "push" };
  if (force === "pull") return { action: "pull", data: cloudRow.data, t: ms(cloudRow.data.settingsUpdatedAt) || ms(cloudRow.updated_at) };
  if (force) return { action: "push" };
  // A device that has never exchanged settings with the cloud takes the cloud's: a fresh phone must never overwrite real settings.
  if (!(localSettings && localSettings.syncState && localSettings.syncState.seen)) {
    const ls = localSettings || {};
    const hasReal = (Array.isArray(ls.propAccounts) && ls.propAccounts.length) || Object.keys(ls.customPipValues || {}).length || Object.keys(ls.chartUrls || {}).length;
    if (!hasReal) return { action: "pull", data: cloudRow.data, t: ms(cloudRow.data.settingsUpdatedAt) || ms(cloudRow.updated_at) };
    return { action: "none", conflict: true };          // both sides have settings and this device never compared: ask, do not guess
  }
  const ct = ms(cloudRow.data.settingsUpdatedAt) || ms(cloudRow.updated_at);
  if (lt > ct) return { action: "push" };
  if (ct > lt) return { action: "pull", data: cloudRow.data, t: ct };
  return { action: "none" };
}
export function applyCloudSettings(localSettings, cloudData) {
  const merged = { ...localSettings };
  Object.keys(cloudData || {}).forEach(k => { if (!SECRET_RE.test(k)) merged[k] = cloudData[k]; });   // never let the cloud overwrite keys
  return merged;
}

// ── Supabase calls ───────────────────────────────────────────────────────────
// ctx: { url, anon, session|null, onSession(session|null) }
export async function signIn(url, anon, email, password) {
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: anon }, body: JSON.stringify({ email, password }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error_description || j.msg || j.message || `Sign in failed (${res.status})`);
  return toSession(j, email);
}
function toSession(j, email) {
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000, email: email || (j.user && j.user.email) || "" };
}
async function bearer(ctx) {
  const s = ctx.session;
  if (!s) return ctx.anon;                                       // not signed in: the old public-key way, until the table is locked
  if (s.expires_at - Date.now() > 60000) return s.access_token;
  const res = await fetch(`${ctx.url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: ctx.anon }, body: JSON.stringify({ refresh_token: s.refresh_token }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { ctx.session = null; if (ctx.onSession) ctx.onSession(null); throw new Error("Signed out. Please sign in again in Settings, Cloud Sync."); }
  ctx.session = toSession(j, s.email);
  if (ctx.onSession) ctx.onSession(ctx.session);
  return ctx.session.access_token;
}
export async function rest(ctx, path, opts = {}) {
  const token = await bearer(ctx);
  const res = await fetch(`${ctx.url}/rest/v1/${path}`, {
    ...opts, headers: { "Content-Type": "application/json", apikey: ctx.anon, Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  });
  if (!res.ok) {
    const txt = await res.text();
    const err = new Error(`Supabase ${opts.method || "GET"} /${path.split("?")[0]}: ${txt}`);
    err.status = res.status; throw err;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

export function stripScreens(e) {
  const { screenshots, data: _nested, ...rest } = e;
  return { ...rest, screenshots: (screenshots || []).map(s => ({ label: s.label, data: null, path: s.path || null, ph: s.ph || null })) };
}
const upsertHdr = { Prefer: "resolution=merge-duplicates,return=minimal" };
export const MAX_ROW_CHARS = 150000;   // a trade row is a few KB; anything bigger has pictures or a copy of itself inside
export async function pushTrades(ctx, entries) {
  const skipped = [];
  const rows = [];
  entries.forEach(e => {
    if (!isTradeLike(e)) { skipped.push(String(e && e.id)); return; }
    const row = { id: e.id, data: stripScreens(e), updated_at: e.updatedAt || new Date().toISOString() };
    if (JSON.stringify(row).length > MAX_ROW_CHARS) { skipped.push(String(e.id)); return; }
    rows.push(row);
  });
  for (let i = 0; i < rows.length; i += 50) await rest(ctx, "trades", { method: "POST", headers: upsertHdr, body: JSON.stringify(rows.slice(i, i + 50)) });
  return skipped;
}
export async function deleteTrades(ctx, ids) {
  for (let i = 0; i < ids.length; i += 40) {
    const list = ids.slice(i, i + 40).map(x => encodeURIComponent(String(x))).join(",");
    await rest(ctx, `trades?id=in.(${list})`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  }
}
export async function pushTombs(ctx, tombs) {
  if (!tombs.length) return;
  await rest(ctx, "deleted_items", { method: "POST", headers: upsertHdr, body: JSON.stringify(tombs.map(t => ({ id: String(t.id), deleted_at: t.at }))) });
}
export async function clearTombs(ctx, ids) {
  for (let i = 0; i < ids.length; i += 40) {
    const list = ids.slice(i, i + 40).map(x => encodeURIComponent(String(x))).join(",");
    await rest(ctx, `deleted_items?id=in.(${list})`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  }
}

// One full sync. Returns what changed locally and a short summary.
// `readLocal()` is called AFTER the cloud has been read, so edits made while waiting are included.
// One-time "make this device match the cloud": cloud trades and settings win everywhere. The only thing this device contributes is
// screenshots for trades the cloud already has. Trades that exist only on this device are dropped (take a Backup first).
export async function adoptCloud(ctx, { readLocal, nowIso }) {
  const summary = { pushed: 0, pulled: 0, deleted: 0, settings: "none", warnings: [], adopted: true, dropped: 0 };
  const now = nowIso || new Date().toISOString();
  let legacy = false, cloudRows;
  try { cloudRows = await rest(ctx, "trades?select=id,data,updated_at,synced_at&order=synced_at.asc"); }
  catch (e) { if (!isMissingColumn(e)) throw e; legacy = true; cloudRows = await rest(ctx, "trades?select=id,data,updated_at&order=updated_at.asc"); }
  let settingsRow = null;
  try { const r = await rest(ctx, "journal_settings?id=eq.main&select=data,updated_at"); settingsRow = r[0] || null; } catch (e) { summary.warnings.push("Settings could not be read from the cloud."); }
  const { entries: local } = readLocal();
  const L = new Map(local.map(e => [String(e.id), e]));
  const base = cloudRows.map(r => {
    const c = dropNested(Object.assign({}, r.data, { updatedAt: (r.data && r.data.updatedAt) || r.updated_at }));
    const l = L.get(String(r.id));
    if (!l) return c;
    const cs = c.screenshots || [], ls = l.screenshots || [], n = Math.max(cs.length, ls.length), out = [];
    for (let i = 0; i < n; i++) {
      const x = cs[i], y = ls[i];
      if (x && x.path) out.push(x);
      else if (y && y.data) out.push({ label: y.label, data: y.data });         // this device's picture, to be uploaded
      else out.push(x || { label: (y && y.label) || "", data: null });
    }
    return Object.assign({}, c, { screenshots: out });
  });
  summary.dropped = local.filter(e => !cloudRows.some(r => String(r.id) === String(e.id))).length;
  let next = base;
  if (ctx.screenshots !== false) {
    const before = new Map(base.map(e => [String(e.id), e]));
    next = await uploadScreens(ctx, base, now, summary);
    const changed = next.filter(e => e !== before.get(String(e.id)));          // only these gained picture paths
    if (changed.length) { await pushTrades(ctx, changed); summary.pushed = changed.length; }
    next = await downloadScreens(ctx, next, summary);
  }
  summary.pulled = next.length;
  let nextSettings = null;
  if (settingsRow && settingsRow.data) { nextSettings = applyCloudSettings({}, settingsRow.data); summary.settings = "pulled"; }
  if (!legacy) { const at = newest("", cloudRows); if (at) summary.pull = { at, local: Date.now() - 5000, ids: next.filter(isTradeLike).map(e => String(e.id)), settingsCloud: (settingsRow && settingsRow.data && (settingsRow.data.settingsUpdatedAt || settingsRow.updated_at)) || "" }; }
  return { entries: next, settings: nextSettings, settingsStamp: null, deletedLog: [], summary };
}


// ── Reading the cloud: only what changed since the last good sync ───────────────
// Every row carries a server-set `synced_at` (microsecond precision, set by the database, so device clocks never matter). A device remembers the newest one
// it has seen (ctx.pull.at, kept as the exact text the server sent) and asks only for rows newer than that. A "Full re-check" in Settings downloads everything.
const enc = encodeURIComponent;
const stampOf = r => (r && r.synced_at) || "";
const newest = (cur, rows) => { let m = cur || ""; (rows || []).forEach(r => { const v = stampOf(r); if (v && v > m) m = v; }); return m; };   // same UTC text format, so plain text order is time order
const isMissingColumn = e => /synced_at|42703/.test(String((e && e.message) || ""));
async function readCloud(ctx, summary) {
  const pull = (!ctx.full && !ctx.forceSettings && ctx.pull && ctx.pull.at) ? ctx.pull : null;
  const since = pull ? pull.at : null;
  let legacy = false, rows, tombs = [], tombsOk = true;
  const f = () => (legacy || !since) ? "" : `&synced_at=gt.${enc(since)}`;
  const cols = c => legacy ? c : c + ",synced_at";
  try { rows = await rest(ctx, `trades?select=${cols("id,data,updated_at")}${f()}&order=${legacy ? "updated_at" : "synced_at"}.asc`); }
  catch (e) { if (!isMissingColumn(e)) throw e; legacy = true; rows = await rest(ctx, "trades?select=id,data,updated_at&order=updated_at.asc"); }
  try { tombs = await rest(ctx, `deleted_items?select=${cols("id,deleted_at")}${f()}`); }
  catch (e) { if (e.status === 404 || /PGRST205|does not exist/i.test(e.message)) tombsOk = false; else throw e; }
  let settingsRow = null, settingsOk = true, stub = false;
  const sc = (!legacy && pull && pull.settingsCloud && !ctx.adopt) ? pull.settingsCloud : null;
  try {
    const r = await rest(ctx, `journal_settings?id=eq.main&select=${cols("data,updated_at")}${sc ? f() : ""}`);
    if (r[0]) settingsRow = r[0];
    else if (sc) { settingsRow = { data: { settingsUpdatedAt: sc }, updated_at: sc }; stub = true; }   // unchanged in the cloud: no need to download it again
  } catch (e) { if (e.status === 404 || /PGRST205|does not exist/i.test(e.message)) settingsOk = false; else throw e; }
  if (legacy) summary.lightSync = false;
  const at = legacy ? "" : newest(newest(newest(pull ? pull.at : "", rows), tombs), settingsRow && !stub ? [settingsRow] : []);
  return { pull, legacy, rows, tombs, tombsOk, settingsRow, settingsOk, stub, at };
}
async function realSettingsRow(ctx) { const r = await rest(ctx, "journal_settings?id=eq.main&select=data,updated_at"); return r[0] || null; }

export async function runSync(ctx, { readLocal, nowIso }) {
  if (ctx.adopt) return adoptCloud(ctx, { readLocal, nowIso });
  const summary = { pushed: 0, pulled: 0, deleted: 0, settings: "none", warnings: [], lightSync: true };
  const cycleStart = nowIso ? ms(nowIso) : Date.now();
  const cc = await readCloud(ctx, summary);
  const cloudRows = cc.rows, cloudTombs = cc.tombs, tombsOk = cc.tombsOk, settingsOk = cc.settingsOk;
  let settingsRow = cc.settingsRow;
  summary.partial = !!cc.pull && !cc.legacy; summary.fetchedRows = cloudRows.length;
  if (!tombsOk) summary.warnings.push("The deleted_items table is missing in Supabase, so deletes are not tracked yet.");

  const local0 = readLocal();
  const { settings, deletedLog } = local0;
  let entries = local0.entries.map(dropNested);                  // old copies carried a nested "data" with pictures inside: drop it here too
  if (ctx.screenshots !== false) entries = await uploadScreens(ctx, entries, nowIso, summary);
  const plan = planTrades(entries, cloudRows, cloudTombs, deletedLog, nowIso, { partial: summary.partial, localBase: cc.pull ? (cc.pull.local || 0) : 0, known: cc.pull ? cc.pull.ids : [] });

  // Safety net: never let one sync delete a large share of the local journal.
  let removeLocal = plan.localRemoved;
  if (removeLocal.length > Math.max(10, entries.length * 0.2)) {
    summary.warnings.push(`Sync wanted to remove ${removeLocal.length} trades from this device. That looks wrong, so nothing was removed.`);
    removeLocal = [];
  }
  const keep = new Set(removeLocal);
  let nextEntries = plan.next.filter(e => !keep.has(String(e.id)));
  const resurrect = new Set(plan.localRemoved.filter(id => !keep.has(id)));
  if (resurrect.size) {                                          // removal was refused: keep those trades (and do not delete them in the cloud either)
    entries.forEach(e => { if (resurrect.has(String(e.id)) && !nextEntries.some(n => String(n.id) === String(e.id))) nextEntries.push(e); });
    plan.cloudDelete = plan.cloudDelete.filter(id => !resurrect.has(id));
  }

  if (ctx.screenshots !== false) nextEntries = await downloadScreens(ctx, nextEntries, summary);
  if (plan.push.length) {
    const skipped = await pushTrades(ctx, plan.push);
    if (skipped.length) summary.warnings.push(`${skipped.length} item${skipped.length === 1 ? " was" : "s were"} not sent to the cloud (not a real trade, or too large).`);
  }
  if (plan.cloudDelete.length) {
    await deleteTrades(ctx, plan.cloudDelete);
    if (ctx.screenshots !== false) await removeFiles(ctx, plan.cloudDelete.flatMap(id => [0, 1, 2, 3, 4, 5].map(i => `${id}/${i}.jpg`)), summary);
  }
  if (tombsOk) { await pushTombs(ctx, plan.tombPush); await clearTombs(ctx, plan.tombClear); }
  summary.pushed = plan.push.length; summary.pulled = plan.pulled; summary.deleted = removeLocal.length;

  let nextSettings = null, settingsStamp = null, settingsCloud = (settingsRow && settingsRow.data && (settingsRow.data.settingsUpdatedAt || settingsRow.updated_at)) || (cc.pull && cc.pull.settingsCloud) || "";
  if (settingsOk) {
    let sp = planSettings(settings, settingsRow, ctx.forceSettings);
    if (cc.stub && sp.action !== "none") {                        // the stand-in row is not enough to push over or pull from: read the real one once
      settingsRow = await realSettingsRow(ctx);
      sp = planSettings(settings, settingsRow, ctx.forceSettings);
    }
    summary.settingsInfo = { local: (settings && settings.settingsUpdatedAt) || "", cloud: (settingsRow && settingsRow.data && (settingsRow.data.settingsUpdatedAt || settingsRow.updated_at)) || "", action: sp.action };
    if (sp.action === "push") {
      const stamp = ctx.forceSettings ? (nowIso || new Date().toISOString()) : ((settings && settings.settingsUpdatedAt) || (nowIso || new Date().toISOString()));
      if (settingsRow && settingsRow.data) await rest(ctx, "journal_settings", { method: "POST", headers: upsertHdr, body: JSON.stringify({ id: "prev", data: settingsRow.data, updated_at: nowIso || new Date().toISOString() }) });   // one-step undo copy of what is being replaced
      const data = { ...syncableSettings(settings), settingsUpdatedAt: stamp };
      await rest(ctx, "journal_settings", { method: "POST", headers: upsertHdr, body: JSON.stringify({ id: "main", data, updated_at: stamp }) });
      settingsStamp = stamp; summary.settings = "pushed"; settingsCloud = stamp;
    } else if (sp.conflict) {
      summary.settings = "conflict";
    } else if (sp.action === "pull") {
      nextSettings = applyCloudSettings({}, sp.data); summary.settings = "pulled";   // only the keys the cloud sent, never secrets
    }
  }
  // Every local delete was handled above (cloud copy removed and tombstone sent), so the pending list can be cleared.
  if (!cc.legacy && cc.at) summary.pull = { at: cc.at, local: cycleStart - 5000, settingsCloud, ids: nextEntries.filter(isTradeLike).map(e => String(e.id)) };     // next time: only ask for what changed after this
  return { entries: nextEntries, settings: nextSettings, settingsStamp, deletedLog: tombsOk ? [] : (deletedLog || []), summary };
}

// ── Daily debriefs: one cloud row (journal_settings id "debriefs") holding { "YYYY-MM-DD": debrief }. Newest `_at` per day wins. ──
export function mergeDebriefs(local, cloud, at = v => (v && v._at) || "") {
  const out = {}, changedLocal = []; let push = false;
  const days = new Set([...Object.keys(local || {}), ...Object.keys(cloud || {})]);
  days.forEach(d => {
    const l = (local || {})[d], c = (cloud || {})[d];
    const la = at(l), ca = at(c);
    if (l && !c) { out[d] = l; push = true; }
    else if (c && !l) { out[d] = c; changedLocal.push(d); }
    else if (ca > la) { out[d] = c; changedLocal.push(d); }
    else if (la > ca) { out[d] = l; push = true; }
    else out[d] = l;
  });
  return { merged: out, changedLocal, push };
}
export const extrasAt = v => (v && (v._at || v.at || v.createdAt)) || "";
// rowState (kept per device by the app) remembers, per cloud row, the newest server stamp seen and a fingerprint of what we held after the last sync.
// If neither our copy nor the cloud row changed, nothing but a tiny "did it change?" question is sent.
const fingerprint = v => { const t = JSON.stringify(sortKeys(v || {})); let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return t.length + ":" + h; };
export async function syncDebriefs(ctx, local, rowId = "debriefs", at) {
  const st = ctx.rowState && ctx.rowState[rowId];
  const fp = fingerprint(local);
  if (st && st.fp === fp && st.at && !ctx.full) {                // nothing changed here: did it change in the cloud?
    try {
      const r = await rest(ctx, `journal_settings?id=eq.${rowId}&select=synced_at&synced_at=gt.${enc(st.at)}`);
      if (!r.length) return { merged: local, changedLocal: [], pushed: false, skipped: true };
    } catch (e) { if (e.status === 404 || /PGRST205|does not exist/i.test(e.message)) return null; if (!isMissingColumn(e)) throw e; }
  }
  let row = null;
  try { const r = await rest(ctx, `journal_settings?id=eq.${rowId}&select=data,synced_at`); row = r[0] || null; }
  catch (e) {
    if (e.status === 404 || /PGRST205|does not exist/i.test(e.message)) return null;
    if (!isMissingColumn(e)) throw e;
    const r = await rest(ctx, `journal_settings?id=eq.${rowId}&select=data`); row = r[0] || null;
  }
  const { merged, changedLocal, push } = mergeDebriefs(local, row && row.data, at);
  let stamp = stampOf(row);
  if (push) {
    const r = await rest(ctx, "journal_settings?select=synced_at", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify({ id: rowId, data: merged, updated_at: new Date().toISOString() }) }).catch(async e => {
      if (!isMissingColumn(e)) throw e;
      await rest(ctx, "journal_settings", { method: "POST", headers: upsertHdr, body: JSON.stringify({ id: rowId, data: merged, updated_at: new Date().toISOString() }) }); return [];
    });
    stamp = stampOf(r && r[0]) || stamp;
  }
  if (ctx.rowState) ctx.rowState[rowId] = stamp ? { at: stamp, fp: fingerprint(merged) } : undefined;
  return { merged, changedLocal, pushed: push };
}
