// Rule following vs rule breaking, and debrief answers vs the day's result. Pure functions.
import { tradeR } from "./scoring.js";

const dayOf = e => (e.dateTime || "").slice(0, 10);

// "broke": answered No to a discipline rule on this trade, or the tilt detector flagged it.
// "followed": answered at least one rule, none of them No, no tilt flag.
// "unknown": no rule answers and no tilt flag, so nothing to judge by.
export function classifyTrade(e, rules, tiltIds) {
  const list = e.snapshotRules && e.snapshotRules.length ? e.snapshotRules : (rules || []);
  const ans = e.tradeRules || {};
  const answered = list.filter(r => ans[r.id] !== undefined);
  const brokeRule = answered.some(r => ans[r.id] === false);
  const tilt = !!(tiltIds && tiltIds.has(e.id));
  if (brokeRule || tilt) return { kind: "broke", brokeRule, tilt };
  if (answered.length > 0) return { kind: "followed" };
  return { kind: "unknown" };
}

function summarize(list, dollars) {
  const n = list.length;
  const m = list.map(dollars);
  const rs = list.map(tradeR).filter(Boolean).map(x => x.r);
  return {
    n, net: m.reduce((a, b) => a + b, 0),
    winRate: n ? m.filter(v => v > 0).length / n * 100 : null,
    avgDollars: n ? m.reduce((a, b) => a + b, 0) / n : null,
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, rCount: rs.length,
  };
}

export function ruleFollowReport(entries, { rules, tiltIds, dollars }) {
  const groups = { followed: [], broke: [], unknown: [] };
  let tiltOnly = 0, ruleBreaks = 0;
  entries.forEach(e => {
    const c = classifyTrade(e, rules, tiltIds);
    groups[c.kind].push(e);
    if (c.kind === "broke") { if (c.brokeRule) ruleBreaks++; else tiltOnly++; }
  });
  // Running totals of the two groups on one time line (unknown trades left out).
  const timeline = entries.filter(e => !groups.unknown.includes(e)).slice().sort((a, b) => (a.dateTime || "").localeCompare(b.dateTime || ""));
  let f = 0, b = 0, i = 0;
  const kindById = {}; groups.followed.forEach(e => { kindById[e.id] = "f"; }); groups.broke.forEach(e => { kindById[e.id] = "b"; });
  const series = timeline.map(e => { i++; const m = dollars(e); if (kindById[e.id] === "f") f += m; else b += m; return { i, label: dayOf(e), followed: Math.round(f * 100) / 100, broke: Math.round(b * 100) / 100 }; });
  return {
    total: entries.length,
    followed: summarize(groups.followed, dollars), broke: summarize(groups.broke, dollars), unknown: groups.unknown.length,
    brokeByRule: ruleBreaks, brokeByTilt: tiltOnly, series,
    judged: groups.followed.length + groups.broke.length,
  };
}

// days: [{ day, net, debrief }]. Groups days by each debrief answer and shows the average day result.
export function debriefReport(days) {
  const withNet = days.filter(d => d.debrief && isFinite(d.net));
  const overall = withNet.length ? withNet.reduce((s, d) => s + d.net, 0) / withNet.length : null;
  const sections = {};
  const add = (key, label, value, d) => {
    if (!value) return;
    const s = sections[key] = sections[key] || { key, label, rows: {} };
    const r = s.rows[value] = s.rows[value] || { value, days: 0, net: 0, winDays: 0 };
    r.days++; r.net += d.net; if (d.net > 0) r.winDays++;
  };
  withNet.forEach(d => {
    const x = d.debrief;
    add("grade", "Session grade you gave yourself", x.sessionGrade, d);
    add("feel", "How the session felt", x.sessionFeel, d);
    add("bias", "Market bias", x.marketBias, d);
    const pk = x.coachingPick || {};
    [["q1", "Urge to deviate from the plan"], ["q2", "Cut a winner early"], ["q3", "Hesitated on a setup"], ["q4", "Trade I can't justify"]].forEach(([q, l]) => add(q, l, pk[q], d));
  });
  const out = Object.values(sections).map(s => ({
    key: s.key, label: s.label,
    rows: Object.values(s.rows).map(r => ({ value: r.value, days: r.days, avg: r.net / r.days, winRate: r.winDays / r.days * 100 })).sort((a, b) => b.days - a.days),
  }));
  return { overall, daysWithDebrief: withNet.length, sections: out };
}
