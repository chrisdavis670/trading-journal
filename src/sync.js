// Trading Journal sync engine. No app code in here, so it can be tested on its own.
// Rules: the newest edit wins, a deleted trade stays deleted (a "tombstone" is stored in the cloud),
// nothing is ever removed just because it is missing, and no keys or passwords are ever synced.

const ms = v => { const t = Date.parse(v); return isNaN(t) ? 0 : t; };

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") { const o = {}; Object.keys(v).sort().forEach(k => { o[k] = sortKeys(v[k]); }); return o; }
  return v;
}
// What a trade "says", ignoring screenshots (kept on each device) and the edit stamp.
export function contentOf(e) {
  const { screenshots, updatedAt, ...rest } = e || {};
  return JSON.stringify(sortKeys(rest));
}
function keepScreens(localE, cloudE) {
  const ls = localE && localE.screenshots;
  if (ls && ls.some(s => s && s.data)) return ls;
  return (cloudE && cloudE.screenshots) || [];
}

// ── Trades ───────────────────────────────────────────────────────────────────
// local: array of entries. cloudRows: [{id, data, updated_at}]. cloudTombs: [{id, deleted_at}].
// localDeleted: [{id, at}] (deleted here, not yet told to the cloud).
export function planTrades(local, cloudRows, cloudTombs, localDeleted, nowIso) {
  const now = nowIso || new Date().toISOString();
  const L = new Map(local.map(e => [String(e.id), e]));
  const C = new Map();
  (cloudRows || []).forEach(r => {
    const d = r.data && typeof r.data === "object" ? { ...r.data, id: r.id } : r;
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
export function planSettings(localSettings, cloudRow) {
  const lt = ms(localSettings && localSettings.settingsUpdatedAt);
  if (!cloudRow || !cloudRow.data) return { action: "push" };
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
  const { screenshots, ...rest } = e;
  return { ...rest, screenshots: (screenshots || []).map(s => ({ label: s.label, data: null })) };
}
const upsertHdr = { Prefer: "resolution=merge-duplicates,return=minimal" };
export async function pushTrades(ctx, entries) {
  for (let i = 0; i < entries.length; i += 50) {
    const body = entries.slice(i, i + 50).map(e => ({ id: e.id, data: stripScreens(e), updated_at: e.updatedAt || new Date().toISOString() }));
    await rest(ctx, "trades", { method: "POST", headers: upsertHdr, body: JSON.stringify(body) });
  }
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
export async function runSync(ctx, { readLocal, nowIso }) {
  const summary = { pushed: 0, pulled: 0, deleted: 0, settings: "none", warnings: [] };
  const cloudRows = await rest(ctx, "trades?select=id,data,updated_at&order=updated_at.asc");
  let cloudTombs = [], tombsOk = true;
  try { cloudTombs = await rest(ctx, "deleted_items?select=id,deleted_at"); } catch (e) { if (e.status === 404 || /PGRST205|does not exist/i.test(e.message)) tombsOk = false; else throw e; }
  let settingsRow = null, settingsOk = true;
  try { const r = await rest(ctx, "journal_settings?id=eq.main&select=data,updated_at"); settingsRow = r[0] || null; } catch (e) { if (e.status === 404 || /PGRST205|does not exist/i.test(e.message)) settingsOk = false; else throw e; }
  if (!tombsOk) summary.warnings.push("The deleted_items table is missing in Supabase, so deletes are not tracked yet.");

  const { entries, settings, deletedLog } = readLocal();
  const plan = planTrades(entries, cloudRows, cloudTombs, deletedLog, nowIso);

  // Safety net: never let one sync delete a large share of the local journal.
  let removeLocal = plan.localRemoved;
  if (removeLocal.length > Math.max(10, entries.length * 0.2)) {
    summary.warnings.push(`Sync wanted to remove ${removeLocal.length} trades from this device. That looks wrong, so nothing was removed.`);
    removeLocal = [];
  }
  const keep = new Set(removeLocal);
  const nextEntries = plan.next.filter(e => !keep.has(String(e.id)));
  const resurrect = new Set(plan.localRemoved.filter(id => !keep.has(id)));
  if (resurrect.size) {                                          // removal was refused: keep those trades (and do not delete them in the cloud either)
    entries.forEach(e => { if (resurrect.has(String(e.id)) && !nextEntries.some(n => String(n.id) === String(e.id))) nextEntries.push(e); });
    plan.cloudDelete = plan.cloudDelete.filter(id => !resurrect.has(id));
  }

  if (plan.push.length) await pushTrades(ctx, plan.push);
  if (plan.cloudDelete.length) await deleteTrades(ctx, plan.cloudDelete);
  if (tombsOk) { await pushTombs(ctx, plan.tombPush); await clearTombs(ctx, plan.tombClear); }
  summary.pushed = plan.push.length; summary.pulled = plan.pulled; summary.deleted = removeLocal.length;

  let nextSettings = null, settingsStamp = null;
  if (settingsOk) {
    const sp = planSettings(settings, settingsRow);
    if (sp.action === "push") {
      const stamp = (settings && settings.settingsUpdatedAt) || (nowIso || new Date().toISOString());
      const data = { ...syncableSettings(settings), settingsUpdatedAt: stamp };
      await rest(ctx, "journal_settings", { method: "POST", headers: upsertHdr, body: JSON.stringify({ id: "main", data, updated_at: stamp }) });
      settingsStamp = stamp; summary.settings = "pushed";
    } else if (sp.action === "pull") {
      nextSettings = applyCloudSettings({}, sp.data); summary.settings = "pulled";   // only the keys the cloud sent, never secrets
    }
  }
  // Every local delete was handled above (cloud copy removed and tombstone sent), so the pending list can be cleared.
  return { entries: nextEntries, settings: nextSettings, settingsStamp, deletedLog: tombsOk ? [] : (deletedLog || []), summary };
}
