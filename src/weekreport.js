import { tradeDay } from "./tradingday.js";
// Builds a one-week report as a printable page. Pure function: App.jsx passes in the numbers it already has.
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const usd = n => (n < 0 ? "-$" : "+$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pts = n => (n > 0 ? "+" : "") + (Math.round(n * 10) / 10);
const noMoney = line => String(line).replace(/\s*\((?:[^()]*\$[^()]*)\)/g, "").replace(/Hit the \$[\d,.]+ loss limit/, "Hit the daily loss limit").replace(/\$[\d,.]+/g, "an amount");

export function buildWeekReportHtml({ weekStart, weekEnd, entries, facts = [], reviewText = "", debriefs = {}, money, hideMoney = false, generated = new Date() }) {
  const m = e => money(e);
  const wins = entries.filter(e => e.result === "WIN"), losses = entries.filter(e => e.result === "LOSS");
  const net = entries.reduce((s, e) => s + m(e), 0), totalPts = entries.reduce((s, e) => s + num(e.tradePipCount), 0);
  const grossW = wins.reduce((s, e) => s + Math.max(0, m(e)), 0), grossL = losses.reduce((s, e) => s + Math.abs(Math.min(0, m(e))), 0);
  const winRate = entries.length ? Math.round(wins.length / entries.length * 100) : 0;
  const pf = grossL > 0 ? (grossW / grossL).toFixed(2) : "—";
  const days = {};
  entries.forEach(e => { const d = tradeDay(e.dateTime); (days[d] = days[d] || []).push(e); });
  const dayKeys = Object.keys(days).sort();
  const dayRows = dayKeys.map(d => {
    const es = days[d], pnl = es.reduce((s, e) => s + m(e), 0), p = es.reduce((s, e) => s + num(e.tradePipCount), 0);
    const w = es.filter(e => e.result === "WIN").length, l = es.filter(e => e.result === "LOSS").length;
    const db = debriefs[d] || {}; const bits = [];
    if (db.sessionGrade) bits.push("Grade " + db.sessionGrade);
    if (db.marketBias) bits.push("Bias: " + db.marketBias);
    if (db.sessionFeel) bits.push("Felt: " + db.sessionFeel);
    if (db.tomorrowFocus) bits.push("Next: " + db.tomorrowFocus);
    const label = new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return `<tr><td>${esc(label)}</td><td>${es.length}</td><td>${w} / ${l}</td><td>${esc(pts(p))}</td><td class="${pnl >= 0 ? "g" : "r"}">${hideMoney ? "—" : esc(usd(pnl))}</td><td class="note">${esc(bits.join(" · "))}</td></tr>`;
  }).join("");
  const best = dayKeys.length ? dayKeys.reduce((a, b) => days[a].reduce((s, e) => s + m(e), 0) >= days[b].reduce((s, e) => s + m(e), 0) ? a : b) : "";
  const worst = dayKeys.length ? dayKeys.reduce((a, b) => days[a].reduce((s, e) => s + m(e), 0) <= days[b].reduce((s, e) => s + m(e), 0) ? a : b) : "";
  const dl = d => d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "—";
  const factHtml = facts.map(f => `<h3>${esc(f.title)}</h3><ul>${f.lines.map(l => `<li>${esc(hideMoney ? noMoney(l) : l)}</li>`).join("")}</ul>`).join("");
  const tradeRows = [...entries].sort((a, b) => (a.dateTime || "") < (b.dateTime || "") ? -1 : 1).map(e => `<tr><td>${esc((e.dateTime || "").replace("T", " "))}</td><td>${esc(e.instrument)}</td><td>${esc(e.direction)}</td><td class="${e.result === "WIN" ? "g" : "r"}">${esc(e.result)}</td><td>${esc(pts(num(e.tradePipCount)))}</td><td>${hideMoney ? "—" : esc(usd(m(e)))}</td><td class="note">${esc(e.whatWentWrong || "")}</td></tr>`).join("");
  const label = d => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const tile = (k, v, cls = "") => `<div class="tile"><div class="k">${esc(k)}</div><div class="v ${cls}">${esc(v)}</div></div>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Weekly report ${esc(weekStart)}</title><style>
body{font-family:'Segoe UI',Arial,sans-serif;color:#111;margin:32px;max-width:900px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:13px;color:#666;font-weight:400;margin:0 0 20px}
h3{font-size:12px;text-transform:uppercase;letter-spacing:1.5px;color:#555;margin:22px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px}
.tiles{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:8px}.tile{border:1px solid #ddd;border-radius:8px;padding:10px 14px;min-width:110px}
.k{font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#777}.v{font-size:18px;font-weight:700;margin-top:2px}
table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#777;border-bottom:2px solid #ccc;padding:6px 8px}
td{padding:6px 8px;border-bottom:1px solid #eee;vertical-align:top}.g{color:#15803d}.r{color:#b91c1c}.note{color:#555}
ul{margin:4px 0 0;padding-left:20px;font-size:13px;line-height:1.6}.review{background:#f6f3ff;border-left:3px solid #7c3aed;padding:10px 14px;font-size:13px;line-height:1.6;white-space:pre-wrap}
.foot{margin-top:30px;font-size:11px;color:#888;text-align:center}@media print{body{margin:14px}}
</style></head><body>
<h1>Weekly Trading Report</h1><h2>${esc(label(weekStart))} to ${esc(label(weekEnd))} · ${entries.length} trade${entries.length === 1 ? "" : "s"}</h2>
<div class="tiles">${tile("Win rate", winRate + "%", winRate >= 50 ? "g" : "r")}${tile("Wins / Losses", wins.length + " / " + losses.length)}${tile("Points", pts(totalPts), totalPts >= 0 ? "g" : "r")}${hideMoney ? "" : tile("Net P&L", usd(net), net >= 0 ? "g" : "r")}${hideMoney ? "" : tile("Profit factor", pf)}${tile("Best day", dl(best))}${tile("Hardest day", dl(worst))}</div>
<h3>Day by day</h3><table><tr><th>Day</th><th>Trades</th><th>W / L</th><th>Points</th><th>P&amp;L</th><th>Notes from the daily debrief</th></tr>${dayRows || '<tr><td colspan="6">No trades this week.</td></tr>'}</table>
${factHtml}
${reviewText && !/^Error/i.test(reviewText) ? `<h3>AI weekly review</h3><div class="review">${esc(reviewText)}</div>` : ""}
<h3>Trades</h3><table><tr><th>When</th><th>Instrument</th><th>Side</th><th>Result</th><th>Points</th><th>P&amp;L</th><th>What went wrong</th></tr>${tradeRows}</table>
<div class="foot">Generated by Trading Journal · ${esc(generated.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }))}</div>
</body></html>`;
}
