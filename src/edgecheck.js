// Edge check: are your last N trades doing worse (or better) than your usual? Pure functions.
import { tradeR } from "./scoring.js";

const WINDOW = 20, MIN_BEFORE = 10;

function stats(list, dollars) {
  const n = list.length;
  const m = list.map(dollars);
  const rs = list.map(tradeR).filter(Boolean).map(x => x.r);
  const wins = m.filter(v => v > 0).reduce((a, b) => a + b, 0), loss = -m.filter(v => v < 0).reduce((a, b) => a + b, 0);
  return {
    n, net: m.reduce((a, b) => a + b, 0),
    winRate: n ? m.filter(v => v > 0).length / n * 100 : null,
    avgDollars: n ? m.reduce((a, b) => a + b, 0) / n : null,
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, rCount: rs.length,
    profitFactor: loss > 0 ? wins / loss : (wins > 0 ? null : null),
  };
}

// entries: any order. Returns null when there are not enough trades.
export function edgeCheck(entries, { dollars, window = WINDOW }) {
  const list = entries.filter(e => e.dateTime).slice().sort((a, b) => (a.dateTime || "").localeCompare(b.dateTime || ""));
  if (list.length < window + MIN_BEFORE) return { enough: false, total: list.length, need: window + MIN_BEFORE };
  const recent = list.slice(-window), before = list.slice(0, -window);
  const R = stats(recent, dollars), B = stats(before, dollars);
  // Verdict: average R when both sides have at least 10 trades with a stop, otherwise average dollars per trade.
  let verdict, basis, diff;
  if (R.rCount >= 10 && B.rCount >= 10) { basis = "R"; diff = R.avgR - B.avgR; verdict = diff <= -0.25 ? "below" : diff >= 0.25 ? "above" : "inline"; }
  else { basis = "$"; const scale = Math.max(1, Math.abs(B.avgDollars || 0)); diff = R.avgDollars - B.avgDollars; verdict = diff <= -0.5 * scale ? "below" : diff >= 0.5 * scale ? "above" : "inline"; }
  // Rolling series: each point looks at the 20 trades ending there.
  const series = [];
  for (let i = window - 1; i < list.length; i++) {
    const s = stats(list.slice(i - window + 1, i + 1), dollars);
    series.push({ i: i + 1, label: (list[i].dateTime || "").slice(0, 10), winRate: Math.round(s.winRate * 10) / 10, avgDollars: Math.round(s.avgDollars * 100) / 100 });
  }
  return { enough: true, total: list.length, window, recent: R, before: B, verdict, basis, diff, overall: stats(list, dollars), series };
}
