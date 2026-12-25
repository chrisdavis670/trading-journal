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

// What each column could be called. Tradovate, NinjaTrader and generic broker exports.
const SYN = {
  orderId:    ["order id", "orderid", "order #", "order no", "order", "trade id", "trade no", "ticket", "id"],
  account:    ["account", "acct", "account name", "account id", "account number"],
  contract:   ["contract", "symbol", "instrument", "product", "market", "ticker"],
  side:       ["b/s", "buy/sell", "side", "action", "market pos", "direction", "position", "long/short", "cmd", "type"],
  type:       ["order type", "ord type", "type"],
  limit:      ["limit price", "limit"],
  stop:       ["stop price", "stop"],
  avg:        ["avgprice", "avg fill price", "average fill price", "avg price", "fill price", "executed price", "exec price", "price"],
  qty:        ["filled qty", "fill qty", "filled quantity", "qty filled", "qty", "quantity", "size", "contracts", "lots", "true volume", "volume", "filled"],
  time:       ["fill time", "filled time", "timestamp", "time", "date/time", "datetime", "execution time", "date"],
  status:     ["status", "order status"],
  orderTime:  ["timestamp", "order time", "placed time", "working time", "creation time", "create time", "submit time", "date/time"],
  entryPrice: ["entry price", "avg entry price", "open price", "entry", "avg. entry price"],
  exitPrice:  ["exit price", "avg exit price", "close price", "exit", "avg. exit price"],
  entryTime:  ["entry time", "open time", "entry date", "opened", "open date", "entry date/time"],
  profit:     ["true profit", "profit", "p/l", "p&l", "pnl", "net profit", "net p/l", "realized pnl", "realized p/l"],
  exitTime:   ["exit time", "close time", "exit date", "closed", "close date", "exit date/time", "close_time"],
};
export const FIELD_LABELS = {
  contract: "Contract / symbol", side: "Buy or sell (or long / short)", qty: "Quantity (contracts or lots)", account: "Account (optional)",
  avg: "Fill price", time: "Fill time", type: "Order type: market / limit / stop (optional)", limit: "Limit price (optional)",
  stop: "Stop price (optional)", status: "Status (optional)", orderId: "Order ID (optional)", orderTime: "Time the order was placed (optional)",
  entryPrice: "Entry price", exitPrice: "Exit price", entryTime: "Entry time (optional if there is an exit time)", exitTime: "Exit time", profit: "Profit in money (optional)",
};
export const FIELDS_BY_MODE = {
  fills:  { required: ["contract", "side", "avg", "qty", "time"], optional: ["account", "type", "limit", "stop", "status", "orderId", "orderTime"] },
  trades: { required: ["contract", "side", "qty", "entryPrice", "exitPrice"], optional: ["entryTime", "exitTime", "profit", "account", "orderId"] },
};
export function mapHeaders(headerRow) {
  const h = headerRow.map(norm);
  const idx = {};
  for (const [k, names] of Object.entries(SYN)) {
    for (const n of names) { const i = h.indexOf(norm(n)); if (i >= 0) { idx[k] = i; break; } }
  }
  return idx;
}
export function headerSignature(headerRow) {
  let h = 5381; const s = headerRow.map(norm).join("|");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return "sig_" + (h >>> 0).toString(16);
}

// Read a file: find the columns and decide whether each row is a fill (one order) or a finished trade.
// Pass `saved` ({ mode, mapping }) to reuse what the user chose last time for this kind of file.
export function analyze(csvText, saved) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return { rows, header: rows[0] || [], mode: "fills", mapping: {}, missing: ["a header row and at least one row of trades"], signature: "" };
  const header = rows[0];
  const signature = headerSignature(header);
  let mode, mapping;
  if (saved && saved.mapping) { mode = saved.mode || "fills"; mapping = { ...saved.mapping }; }
  // Older versions picked the rounded "Avg Fill Price" column; switch to the exact "avgPrice" column when the file has one.
  if (saved && saved.mapping && mapping.avg !== undefined) {
    const auto = mapHeaders(header);
    if (auto.avg !== undefined && auto.avg !== mapping.avg && norm(header[auto.avg]) === "avgprice" && norm(header[mapping.avg]) === norm("avg fill price")) mapping.avg = auto.avg;
  }
  else {
    mapping = mapHeaders(header);
    mode = mapping.entryPrice !== undefined && mapping.exitPrice !== undefined ? "trades" : "fills";
  }
  return { rows, header, mode, mapping, missing: missingFields(mode, mapping), signature };
}
export function missingFields(mode, mapping) {
  const has = k => mapping[k] !== undefined && mapping[k] !== null && mapping[k] >= 0;
  const out = FIELDS_BY_MODE[mode].required.filter(k => !has(k)).map(k => FIELD_LABELS[k]);
  if (mode === "trades" && !has("entryTime") && !has("exitTime")) out.push("Entry time or exit time");
  return out;
}

// "12/19/25 9:35:12 AM", "12/19/2025 09:35:12", "2025-12-19 09:35:12", "2025-12-19T09:35:12Z"
export function parseTime(str) {
  const t = String(str || "").trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  let y, mo, d, h, mi, se;
  if (m) { [, y, mo, d, h, mi, se] = m; }
  else {
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (!m) {
      const dt = new Date(t);                         // last try: "Dec 19, 2025 9:35 AM" and similar
      if (isNaN(dt)) return null;
      const p2 = n => String(n).padStart(2, "0");
      return { ms: Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate(), dt.getHours(), dt.getMinutes(), dt.getSeconds()), iso: `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}T${p2(dt.getHours())}:${p2(dt.getMinutes())}` };
    }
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
const round2 = n => Math.round(n * 100000) / 100000;   // 5 places so forex prices like 1.10523 survive

export function hashAccount(a) {
  let h = 5381; const s = String(a || "");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return "acct_" + (h >>> 0).toString(16);
}

// Returns { trades, warnings }. rows = parsed CSV (first row is the header).
export function buildTrades(rows, mode, ix) {
  const warnings = [];
  if (mode === "trades") return buildFromTrades(rows, ix);
  const fills = [];
  let skippedRows = 0;
  const pend = [];   // cancelled / replaced stop and limit orders
  rows.slice(1).forEach((r, n) => {
    const get = k => (ix[k] === undefined || ix[k] < 0 ? "" : (r[ix[k]] ?? "").trim());
    const status = get("status");
    if (ix.status !== undefined && ix.status >= 0 && status && !/fill/i.test(status)) {
      // Cancelled or replaced stop and target orders are kept: the first stop placed is the trade's original SL.
      const kind = kindOf(get("type")), sg = get("side").toLowerCase();
      const when = parseTime(get("orderTime")) || parseTime(get("time"));
      const px = kind === "stop" ? (num(get("stop")) > 0 ? num(get("stop")) : num(get("limit"))) : num(get("limit"));
      if ((kind === "stop" || kind === "limit") && when && px > 0 && get("contract") && (sg.startsWith("b") || sg.startsWith("s"))) {
        pend.push({ account: get("account"), contract: get("contract").toUpperCase(), sgn: sg.startsWith("b") ? 1 : -1, kind, price: px, ms: when.ms });
      } else skippedRows++;
      return;
    }
    const qty = num(get("qty"));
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
    const finish = () => { trades.push(summarize(cur, pend)); cur = null; };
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
  return { trades, warnings };
}

// Files where each row is one finished trade (NinjaTrader trades, many broker "closed trades" exports)
function buildFromTrades(rows, ix) {
  const warnings = [];
  const trades = [];
  let skipped = 0, approx = 0;
  rows.slice(1).forEach((r, n) => {
    const get = k => (ix[k] === undefined || ix[k] < 0 ? "" : (r[ix[k]] ?? "").trim());
    const side = get("side").toLowerCase();
    const dir = side.startsWith("b") || side.startsWith("l") ? 1 : side.startsWith("s") ? -1 : 0;
    const qty = Math.abs(num(get("qty")));
    const pin = num(get("entryPrice")), pout = num(get("exitPrice"));
    const te = get("entryTime") ? parseTime(get("entryTime")) : null, tx = get("exitTime") ? parseTime(get("exitTime")) : null;
    const t1 = te || tx, t2 = tx || te;
    if (!te) approx++;
    if (!dir || !(qty > 0) || isNaN(pin) || isNaN(pout) || !t1 || !get("contract")) { skipped++; return; }
    const profit = get("profit") ? num(get("profit")) : NaN;
    const contract = get("contract").toUpperCase(), account = get("account");
    const exitTime = (t2 || t1);
    trades.push({
      importKey: `${account}|${contract}|${t1.iso}|${exitTime.iso}|${qty}|${pin}|${pout}`,
      orderIds: get("orderId") ? [get("orderId")] : [`row${n + 2}`], account, contract,
      direction: dir > 0 ? "BUY" : "SELL", contracts: qty,
      entryTime: t1.iso, exitTime: exitTime.iso, entryMs: t1.ms,
      avgEntry: round2(pin), avgExit: round2(pout), points: round2(dir * (pout - pin)),
      brokerPnl: isNaN(profit) ? null : profit, entryApprox: !te, orderEntry: "", exitType: "", tpPrice: "", slPrice: "", entryFills: 1, exitFills: 1,
    });
  });
  if (approx) warnings.push("This file has no open time, only a close time, so each trade is dated by when it closed. Edit the time on a trade if it matters.");
  if (skipped) warnings.push(`${skipped} row${skipped === 1 ? "" : "s"} skipped (missing a symbol, direction, quantity, price or time).`);
  trades.sort((a, b) => a.entryMs - b.entryMs);
  return { trades, warnings };
}

function wavg(list) { const q = list.reduce((s, f) => s + f.qty, 0); return list.reduce((s, f) => s + f.price * f.qty, 0) / q; }

function summarize(t, pend = []) {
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
  // Original SL / TP from orders that were placed and then cancelled or moved: earliest one on the right side of the entry.
  let slNote = "";
  const lastMs = last.ms, firstMs = first.ms - 60000;
  const mine = pend.filter(o => o.account === t.account && o.contract === t.contract && o.sgn === -t.dir && o.ms >= firstMs && o.ms <= lastMs + 1000).sort((a, b) => a.ms - b.ms);
  const origSl = mine.find(o => o.kind === "stop" && t.dir * (o.price - avgEntry) < 0);
  const origTp = mine.find(o => o.kind === "limit" && t.dir * (o.price - avgEntry) > 0);
  if (origSl) {
    if (sl !== "" && Math.abs(sl - origSl.price) > 1e-9) slNote = "SL moved";
    else if (sl === "" && kinds.includes("Stop in profit")) slNote = "SL moved";
    sl = origSl.price;
  }
  if (origTp && tp === "") tp = origTp.price;
  if (slNote && !kinds.includes(slNote)) kinds.push(slNote);
  const orderIds = [...new Set([...t.entries, ...t.exits].map(f => f.orderId))];
  return {
    importKey: `${t.account}|${t.contract}|${first.iso}|${last.iso}|${t.maxPos}`,
    orderIds, account: t.account, contract: t.contract,
    direction: t.dir > 0 ? "BUY" : "SELL", contracts: t.entries.reduce((q, f) => q + f.qty, 0), peak: t.maxPos,   // contracts = everything bought in (what the P&L and commission are based on), peak = most held at once
    entryTime: first.iso, exitTime: last.iso, entryMs: first.ms,
    avgEntry: round2(avgEntry), avgExit: round2(avgExit), points,
    orderEntry: entryType, exitType: kinds.join(" + "),
    tpPrice: tp === "" ? "" : String(tp), slPrice: sl === "" ? "" : String(sl),
    entryFills: t.entries.length, exitFills: t.exits.length,
  };
}

// Move all times by a whole number of hours (for files saved in UTC or broker server time).
export function shiftTrades(trades, hours) {
  const h = Number(hours) || 0;
  if (!h) return trades;
  const shift = iso => { const d = new Date(Date.parse(iso + ":00Z") + h * 3600000); return d.toISOString().slice(0, 16); };
  return trades.map(t => ({ ...t, entryTime: shift(t.entryTime), exitTime: shift(t.exitTime), entryMs: t.entryMs + h * 3600000 }));
}

// UTC clock time "YYYY-MM-DDTHH:MM" -> New York clock time, with daylight saving handled.
const NYF = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
export function utcToNewYork(iso) {
  const ms = Date.parse(iso + ":00Z");
  const p = Object.fromEntries(NYF.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
// Which clock is the file on? Most trades happen near the New York open (9:00 to 12:00), so count how many
// trades land there if the file is already New York time versus if it is UTC. Only a guess: the screen shows it
// and the choice is remembered per file layout.
export function guessTimeZone(trades) {
  if (!trades.length) return "ny";
  const hr = iso => parseInt(iso.slice(11, 13), 10);
  const open = h => h >= 9 && h < 12;
  const asIs = trades.filter(t => open(hr(t.entryTime))).length;
  const utc = trades.filter(t => open(hr(utcToNewYork(t.entryTime)))).length;
  return utc > asIs ? "utc" : "ny";
}
// mode: "ny" (already New York), "utc", or "hours" (shift by a fixed number of hours). "auto" picks ny or utc.
export function toNewYork(trades, mode, hours) {
  const m = mode === "auto" ? guessTimeZone(trades) : mode;
  if (m === "utc") return trades.map(t => {
    const a = utcToNewYork(t.entryTime), b = utcToNewYork(t.exitTime);
    return { ...t, entryTime: a, exitTime: b, entryMs: Date.parse(a + ":00Z") };
  });
  if (m === "hours") return shiftTrades(trades, hours);
  return trades;
}
export function resolvedZone(trades, mode) { return mode === "auto" ? guessTimeZone(trades) : mode; }
