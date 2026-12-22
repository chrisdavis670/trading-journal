// Tradovate "Orders" CSV importer. Pure functions, no app code, so it can be tested on its own.
// A trade runs from flat back to flat. Fills that grow the position are entries, fills that shrink it are exits.

export function parseCsv(text) {
  const rows = [];
  let row = [], cur = "", q = false;
  const s = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some(x => x.trim() !== "")) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some(x => x.trim() !== "")) rows.push(row);
  return rows;
}

const norm = h => String(h || "").toLowerCase().replace(/[^a-z0-9/ ]/g, " ").replace(/\s+/g, " ").trim();
const SYN = {
  orderId:  ["order id", "orderid", "order #", "order no", "id"],
  account:  ["account", "acct", "account name", "account id"],
  contract: ["contract", "symbol", "instrument", "product"],
  side:     ["b/s", "buy/sell", "side", "action"],
  type:     ["type", "order type", "ord type"],
  limit:    ["limit price", "limit"],
  stop:     ["stop price", "stop"],
  avg:      ["avg fill price", "avg  fill price", "average fill price", "avg price", "fill price", "avg fill"],
  qty:      ["filled qty", "fill qty", "filled quantity", "qty filled", "quantity filled", "filled"],
  qtyAll:   ["qty", "quantity", "order qty"],
  time:     ["fill time", "filled time", "timestamp", "time", "date"],
  status:   ["status", "order status"],
};
export function mapHeaders(headerRow) {
  const h = headerRow.map(norm);
  const idx = {};
  for (const [k, names] of Object.entries(SYN)) {
    for (const n of names) { const i = h.indexOf(norm(n)); if (i >= 0) { idx[k] = i; break; } }
  }
  return idx;
}

// "12/19/25 9:35:12 AM", "12/19/2025 09:35:12", "2025-12-19 09:35:12", "2025-12-19T09:35:12Z"
export function parseTime(str) {
  const t = String(str || "").trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  let y, mo, d, h, mi, se;
  if (m) { [, y, mo, d, h, mi, se] = m; }
  else {
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (!m) return null;
    mo = m[1]; d = m[2]; y = m[3]; h = m[4]; mi = m[5]; se = m[6];
    if (y.length === 2) y = "20" + y;
    if (m[7]) { h = parseInt(h, 10) % 12 + (/pm/i.test(m[7]) ? 12 : 0); }
  }
  const p = n => String(parseInt(n, 10)).padStart(2, "0");
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(se || 0));
  if (isNaN(ms)) return null;
  return { ms, iso: `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}` };
}

const num = v => { const n = parseFloat(String(v ?? "").replace(/[$,\s]/g, "")); return isFinite(n) ? n : NaN; };
const kindOf = type => {
  const t = String(type || "").toLowerCase();
  if (t.includes("market")) return "market";
  if (t.includes("stop")) return "stop";          // Stop, StopLimit, TrailingStop
  if (t.includes("limit") || t.includes("mit")) return "limit";
  return "unknown";
};
const round2 = n => Math.round(n * 100) / 100;

export function hashAccount(a) {
  let h = 5381; const s = String(a || "");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return "acct_" + (h >>> 0).toString(16);
}

// Returns { trades, warnings, missing, headers }
export function buildTrades(csvText) {
  const rows = parseCsv(csvText);
  const warnings = [];
  if (rows.length < 2) return { trades: [], warnings, missing: ["a header row and at least one order"], headers: rows[0] || [] };
  const header = rows[0], ix = mapHeaders(header);
  const need = [["contract", "Contract"], ["side", "B/S (buy or sell)"], ["avg", "Avg Fill Price"], ["time", "Fill Time"]];
  const missing = need.filter(([k]) => ix[k] === undefined).map(x => x[1]);
  if (ix.qty === undefined && ix.qtyAll === undefined) missing.push("Filled Qty");
  if (missing.length) return { trades: [], warnings, missing, headers: header };

  const fills = [];
  let skippedRows = 0;
  rows.slice(1).forEach((r, n) => {
    const get = k => (ix[k] === undefined ? "" : (r[ix[k]] ?? "").trim());
    const status = get("status");
    if (ix.status !== undefined && status && !/fill/i.test(status)) { skippedRows++; return; }
    const qty = num(ix.qty !== undefined ? get("qty") : get("qtyAll"));
    const price = num(get("avg"));
    const tm = parseTime(get("time"));
    const side = get("side").toLowerCase();
    const sgn = side.startsWith("b") ? 1 : side.startsWith("s") ? -1 : 0;
    if (!(qty > 0) || isNaN(price) || !tm || !sgn || !get("contract")) { skippedRows++; return; }
    fills.push({
      n, orderId: get("orderId") || `row${n + 2}`, account: get("account"), contract: get("contract").toUpperCase(),
      sgn, qty, price, ms: tm.ms, iso: tm.iso, kind: kindOf(get("type")), limit: num(get("limit")), stop: num(get("stop")),
    });
  });
  if (skippedRows) warnings.push(`${skippedRows} row${skippedRows === 1 ? "" : "s"} skipped (cancelled, rejected, or missing a price, time or quantity).`);

  const groups = new Map();
  fills.forEach(f => { const k = f.account + "||" + f.contract; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); });

  const trades = [];
  groups.forEach(list => {
    list.sort((a, b) => a.ms - b.ms || String(a.orderId).localeCompare(String(b.orderId), undefined, { numeric: true }));
    let pos = 0, cur = null;
    const start = f => ({ account: f.account, contract: f.contract, dir: f.sgn, entries: [], exits: [], maxPos: 0 });
    const finish = () => { trades.push(summarize(cur)); cur = null; };
    list.forEach(f0 => {
      let rest = f0.qty;
      while (rest > 1e-9) {
        if (pos === 0) { cur = start(f0); }
        const growing = f0.sgn === cur.dir;
        const take = growing ? rest : Math.min(rest, Math.abs(pos));
        const piece = { ...f0, qty: take };
        if (growing) { cur.entries.push(piece); pos += cur.dir * take; cur.maxPos = Math.max(cur.maxPos, Math.abs(pos)); }
        else { cur.exits.push(piece); pos += f0.sgn * take; }
        rest -= take;
        if (Math.abs(pos) < 1e-9) { pos = 0; finish(); }
      }
    });
    if (cur && pos !== 0) warnings.push(`${cur.contract}: a ${cur.dir > 0 ? "long" : "short"} of ${Math.abs(pos)} is still open at the end of the file, so it was not imported.`);
  });
  trades.sort((a, b) => a.entryMs - b.entryMs);
  return { trades, warnings, missing: [], headers: header };
}

function wavg(list) { const q = list.reduce((s, f) => s + f.qty, 0); return list.reduce((s, f) => s + f.price * f.qty, 0) / q; }

function summarize(t) {
  const avgEntry = wavg(t.entries), avgExit = wavg(t.exits);
  const points = round2(t.dir * (avgExit - avgEntry));
  const first = t.entries[0], last = t.exits[t.exits.length - 1];
  const entryType = { market: "Market entry", limit: "Limit entry", stop: "Stop entry" }[first.kind] || "";
  const kinds = [];
  let tp = "", sl = "";
  t.exits.forEach(f => {
    let k = "Manual exit";
    if (f.kind === "limit") { k = "TP"; if (!tp) tp = f.limit > 0 ? f.limit : f.price; }
    else if (f.kind === "stop") {
      const pts = t.dir * (f.price - avgEntry);
      k = pts < 0 ? "SL" : "Stop in profit";
      if (k === "SL" && !sl) sl = f.stop > 0 ? f.stop : f.price;
    }
    if (!kinds.includes(k)) kinds.push(k);
  });
  const orderIds = [...new Set([...t.entries, ...t.exits].map(f => f.orderId))];
  return {
    importKey: `${t.account}|${t.contract}|${first.iso}|${last.iso}|${t.maxPos}`,
    orderIds, account: t.account, contract: t.contract,
    direction: t.dir > 0 ? "BUY" : "SELL", contracts: t.maxPos,
    entryTime: first.iso, exitTime: last.iso, entryMs: first.ms,
    avgEntry: round2(avgEntry), avgExit: round2(avgExit), points,
    orderEntry: entryType, exitType: kinds.join(" + "),
    tpPrice: tp === "" ? "" : String(tp), slPrice: sl === "" ? "" : String(sl),
    entryFills: t.entries.length, exitFills: t.exits.length,
  };
}
