// Trade R multiple, 0-100 trade score, best/worst of the month, monthly scorecard.
// Pure functions: no storage, no React. App passes in the pieces it already has.

const num = v => { const n = parseFloat(v); return isFinite(n) ? n : NaN; };
const monthOf = e => (e.dateTime || "").slice(0, 7);
const dayOf = e => (e.dateTime || "").slice(0, 10);

export const EXIT_WHY_GOOD = ["Hit my plan target", "Plan reason (structure / invalidation)"];
export const EXIT_WHY_BAD = ["Fear of giving back profit", "Impatience"];
export const MIN_SCORED_TRADES = 5;

// "good" | "neutral" | "bad" for an option of "Why I exited". An option the user added is neutral unless switched.
export function exitWhyKind(option, settings) {
  const o = settings?.exitWhyKinds && settings.exitWhyKinds[option];
  if (o === "good" || o === "bad" || o === "neutral") return o;
  if (EXIT_WHY_GOOD.includes(option)) return "good";
  if (EXIT_WHY_BAD.includes(option)) return "bad";
  return "neutral";
}

// R = result / what was risked, from the saved prices. The saved stop is the one used.
// Returns null when the stop (or a price) is missing or on the wrong side of the entry.
export function tradeR(e) {
  const dir = e.direction === "BUY" ? 1 : e.direction === "SELL" ? -1 : 0;
  const en = num(e.entryPrice), sl = num(e.slPrice), ex = num(e.exitPrice), tp = num(e.tpPrice);
  if (!dir || !(en > 0) || !(sl > 0) || !(ex > 0)) return null;
  const risk = dir * (en - sl);
  if (!(risk > 0)) return null;
  const r = dir * (ex - en) / risk;
  const planned = tp > 0 && dir * (tp - en) > 0 ? dir * (tp - en) / risk : null;
  return { r: Math.round(r * 100) / 100, risk, planned: planned == null ? null : Math.round(planned * 100) / 100 };
}

// Money points out of 40 from R: 2R+ = 40, 1R = 32, 0 = 20, -1R = 10, -1.5R = 5, -2R and worse = 0.
export function moneyPointsFromR(r) {
  const pts = [[-2, 0], [-1.5, 5], [-1, 10], [0, 20], [1, 32], [2, 40]];
  if (r <= -2) return 0;
  if (r >= 2) return 40;
  for (let i = 1; i < pts.length; i++) {
    if (r <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * (r - x0) / (x1 - x0); }
  }
  return 40;
}

const GRADE_PTS = { "A+": 15, "B+": 10, "C+": 5, "F": 0 };

// ctx: { dollars(e), tiltIds:Set, wrongTags:Set, settings, monthTiers: {id: 40|20|5} }
function scoreOne(e, ctx) {
  const parts = [];
  const add = (key, label, got, max, note, missing) => parts.push({ key, label, got: missing ? 0 : Math.round(got * 10) / 10, max, note: note || "", missing: !!missing });

  // Setup grade
  const conf = e.confluenceChecklist || {};
  const ticks = ["c1", "c2", "c3"].filter(k => conf[k]).length || ["htfBias", "keyLevel", "candleConf"].filter(k => conf[k]).length;
  if (e.setupGrade && e.setupGrade in GRADE_PTS) add("grade", "Setup grade " + e.setupGrade, GRADE_PTS[e.setupGrade], 15, "");
  else if (ticks > 0) { const g = ticks >= 3 ? "A+" : ticks === 2 ? "B+" : "C+"; add("grade", "Setup grade (from checks) " + g, GRADE_PTS[g], 15, ""); }
  else add("grade", "Setup grade", 0, 15, "not set", true);
  // Confluence checklist
  // A grade picked by hand with no boxes ticked: the checklist simply does not apply (not counted, not "partial").
  if (ticks > 0) add("conf", "Confluence checks " + ticks + " of 3", ticks / 3 * 10, 10, "");
  else if (e.setupGrade) { add("conf", "Confluence checks", 0, 10, "not used"); parts[parts.length - 1].na = true; }
  else add("conf", "Confluence checks", 0, 10, "none ticked", true);
  // Mistake tags (empty = none)
  const tags = (e.whatWentWrong || "").split(",").map(s => s.trim()).filter(s => ctx.wrongTags.has(s));
  add("mist", tags.length ? "Mistakes: " + tags.join(", ") : "No mistake tags", Math.max(0, 15 - 5 * tags.length), 15, "");
  // Tilt / daily limit
  const tilted = ctx.tiltIds.has(e.id);
  add("tilt", tilted ? "Tilt or loss-limit warning fired" : "No tilt warning", tilted ? 0 : 10, 10, "");
  // Exit
  const kinds = String(e.exitType || "").split(" + ").map(s => s.trim()).filter(Boolean);
  const isManual = kinds.includes("Manual exit");
  const planned = kinds.some(k => k === "TP" || k === "SL" || k === "Stop in profit");
  if (isManual || (!planned && e.exitWhy)) {
    if (e.exitWhy) {
      const k = exitWhyKind(e.exitWhy, ctx.settings);
      add("exit", "Exit: " + e.exitWhy, k === "good" ? 10 : k === "bad" ? 0 : 5, 10, "");
    } else add("exit", "Why I exited", 0, 10, "not answered", true);
  } else if (planned) add("exit", "Exit: " + kinds.filter(k => k !== "SL moved").join(" + "), 10, 10, "");
  else add("exit", "Why I exited", 0, 10, "not answered", true);
  // Money
  const R = tradeR(e);
  if (R) add("money", "Result " + (R.r >= 0 ? "+" : "") + R.r + "R", moneyPointsFromR(R.r), 40, "");
  else {
    const t = ctx.monthTiers && ctx.monthTiers[e.id];
    add("money", "Result vs your other trades this month", t == null ? 20 : t, 40, "no stop price, so R unknown", true);
  }
  // Only the money piece "missing" for no-stop still earns points (rank based) but marks the trade partial.
  const money = parts.find(p => p.key === "money");
  if (money.missing) { money.got = Math.round((ctx.monthTiers && ctx.monthTiers[e.id] != null ? ctx.monthTiers[e.id] : 20) * 10) / 10; }
  const missingLabels = parts.filter(p => p.missing).map(p => p.label + (p.note ? " (" + p.note + ")" : ""));
  const used = p => !p.na && !(p.missing && p.key !== "money");
  const available = parts.reduce((s, p) => s + (used(p) ? p.max : 0), 0);
  const earned = parts.reduce((s, p) => s + (used(p) ? p.got : 0), 0);
  const score = available > 0 ? Math.round(earned / available * 100) : 0;
  return { id: e.id, score, partial: missingLabels.length > 0, missing: missingLabels, parts, r: R ? R.r : null };
}

// Scores for every trade. Returns { byId: {id: result}, months: {YYYY-MM: {best, worst, scored, total, marks:boolean}} }
export function scoreAll(entries, { dollars, tiltIds, wrongTags, settings }) {
  const tiers = {};
  const monthsList = {};
  entries.forEach(e => { const m = monthOf(e); if (m) (monthsList[m] = monthsList[m] || []).push(e); });
  Object.values(monthsList).forEach(list => {
    const sorted = list.slice().sort((a, b) => dollars(b) - dollars(a));
    const n = sorted.length;
    sorted.forEach((e, i) => { const f = n > 1 ? i / (n - 1) : 0; tiers[e.id] = f < 1 / 3 ? 40 : f < 2 / 3 ? 20 : 5; });
  });
  const ctx = { dollars, tiltIds: tiltIds || new Set(), wrongTags: wrongTags || new Set(), settings, monthTiers: tiers };
  const byId = {};
  entries.forEach(e => { byId[e.id] = scoreOne(e, ctx); });
  const months = {};
  Object.entries(monthsList).forEach(([m, list]) => {
    const complete = list.filter(e => !byId[e.id].partial);
    const info = { best: null, worst: null, scored: complete.length, total: list.length, marks: complete.length >= MIN_SCORED_TRADES };
    if (info.marks) {
      const cmpBest = (a, b) => (byId[b.id].score - byId[a.id].score) || (dollars(b) - dollars(a));
      const cmpWorst = (a, b) => (byId[a.id].score - byId[b.id].score) || (dollars(a) - dollars(b));
      info.best = complete.slice().sort(cmpBest)[0].id;
      info.worst = complete.slice().sort(cmpWorst)[0].id;
    }
    months[m] = info;
  });
  return { byId, months };
}

const GRADE_NUM = { "A+": 4, "B+": 3, "C+": 2, "F": 1 };
const NUM_GRADE = n => n >= 3.5 ? "A+" : n >= 2.5 ? "B+" : n >= 1.5 ? "C+" : "F";

// Monthly scorecard numbers. opts: { dollars, tiltIds, wrongTags, scores (byId), debriefDays:Set, dllForDay(day)->number }
export function monthStats(entries, month, opts) {
  const list = entries.filter(e => monthOf(e) === month);
  const days = {};
  list.forEach(e => { const d = dayOf(e); (days[d] = days[d] || []).push(e); });
  const dayKeys = Object.keys(days);
  const money = list.map(e => opts.dollars(e));
  const net = money.reduce((a, b) => a + b, 0);
  const wins = money.filter(m => m > 0).length;
  const clean = list.filter(e => {
    const tags = (e.whatWentWrong || "").split(",").map(s => s.trim()).filter(s => opts.wrongTags.has(s));
    return tags.length === 0 && !opts.tiltIds.has(e.id);
  }).length;
  const mistakes = list.reduce((n, e) => n + (e.whatWentWrong || "").split(",").map(s => s.trim()).filter(s => opts.wrongTags.has(s)).length, 0);
  const rs = list.map(tradeR).filter(Boolean).map(x => x.r);
  const grades = list.map(e => GRADE_NUM[e.setupGrade]).filter(Boolean);
  const scores = list.map(e => opts.scores && opts.scores[e.id]).filter(Boolean).map(s => s.score);
  let limitDays = null;
  if (opts.dllForDay) {
    let known = 0, over = 0;
    dayKeys.forEach(d => { const lim = opts.dllForDay(d); if (lim > 0) { known++; const p = days[d].reduce((s, e) => s + opts.dollars(e), 0); if (p <= -lim) over++; } });
    if (known) limitDays = { within: known - over, of: known };
  }
  const debriefs = opts.debriefDays ? { done: dayKeys.filter(d => opts.debriefDays.has(d)).length, of: dayKeys.length } : null;
  return {
    month, trades: list.length, net,
    winRate: list.length ? wins / list.length * 100 : null,
    cleanRate: list.length ? clean / list.length * 100 : null,
    mistakes,
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, rCount: rs.length,
    avgGrade: grades.length ? NUM_GRADE(grades.reduce((a, b) => a + b, 0) / grades.length) : null,
    avgScore: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
    limitDays, debriefs,
  };
}

// Extra reports for the Analytics tab.
export function rReport(entries, dollars) {
  const rows = entries.map(e => ({ e, R: tradeR(e) }));
  const withR = rows.filter(x => x.R);
  const rs = withR.map(x => x.R.r);
  const winsR = rs.filter(r => r > 0), lossR = rs.filter(r => r < 0);
  const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const takenShare = withR.filter(x => x.R.r > 0 && x.R.planned > 0).map(x => Math.min(1.5, x.R.r / x.R.planned));
  const byGrade = {};
  withR.forEach(x => { const g = x.e.setupGrade || "No grade"; (byGrade[g] = byGrade[g] || []).push(x.R.r); });
  const wdNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const byWeekday = {};
  entries.forEach(e => {
    const d = dayOf(e); if (!d) return;
    const w = new Date(d + "T12:00:00").getDay();
    const o = byWeekday[w] = byWeekday[w] || { name: wdNames[w], trades: 0, wins: 0, net: 0 };
    const m = dollars(e); o.trades++; if (m > 0) o.wins++; o.net += m;
  });
  const m = entries.map(dollars);
  const gross = m.filter(v => v > 0).reduce((a, b) => a + b, 0), lossSum = -m.filter(v => v < 0).reduce((a, b) => a + b, 0);
  return {
    count: entries.length, withR: withR.length, missingStop: entries.length - withR.length,
    avgR: avg(rs), avgWinR: avg(winsR), avgLossR: avg(lossR),
    expectancyR: avg(rs),
    totalR: rs.reduce((a, b) => a + b, 0),
    takenShare: avg(takenShare),
    byGrade: Object.entries(byGrade).map(([g, a]) => ({ grade: g, n: a.length, avgR: avg(a) })).sort((a, b) => (GRADE_NUM[b.grade] || 0) - (GRADE_NUM[a.grade] || 0)),
    byWeekday: [1, 2, 3, 4, 5, 0, 6].map(i => byWeekday[i]).filter(Boolean),
    expectancy: m.length ? m.reduce((a, b) => a + b, 0) / m.length : null,
    profitFactor: lossSum > 0 ? gross / lossSum : null,
  };
}
