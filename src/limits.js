// Early warnings for prop/live account limits. Pure: the app passes in numbers it already computes.
export const YELLOW_AT = 0.7;   // yellow once 70% of an allowance is used, red at 100%
export const levelFor = frac => (frac >= 1 ? "red" : frac >= YELLOW_AT ? "yellow" : "");
const $ = v => "$" + (Math.round(Math.abs(v) * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });

// acct: { name, dll (0 = none), today (net $ today), dd: { room, size, floor } | null, cap (most allowed in one day, 0 = none), bestDay (largest day incl. today) }
export function buildWarnings(accts) {
  const out = [];
  accts.forEach(a => {
    if (a.dll > 0) {
      const loss = Math.max(0, -a.today), frac = loss / a.dll, lv = levelFor(frac);
      if (lv) out.push({ name: a.name, kind: "daily", level: lv, frac,
        text: lv === "red" ? `Daily loss limit reached: down ${$(loss)} of ${$(a.dll)} today. Stop trading for the day.`
                           : `Down ${$(loss)} today, ${Math.round(frac * 100)}% of your ${$(a.dll)} daily loss limit (${$(a.dll - loss)} left).` });
    }
    if (a.dd && a.dd.size > 0) {
      const frac = 1 - a.dd.room / a.dd.size, lv = levelFor(frac);
      if (lv) out.push({ name: a.name, kind: "dd", level: lv, frac,
        text: lv === "red" ? `At or below the drawdown floor (${$(a.dd.floor)}).`
                           : `${$(a.dd.room)} left before the drawdown floor (${$(a.dd.floor)}), ${Math.round(frac * 100)}% of the drawdown used.` });
    }
    if (a.cap > 0) {
      const day = Math.max(a.today, 0), frac = Math.max(day, a.bestDay || 0) / a.cap, lv = levelFor(frac);
      if (lv) out.push({ name: a.name, kind: "cons", level: lv, frac,
        text: lv === "red" ? `A day of ${$(Math.max(day, a.bestDay || 0))} is over the most you can make in one day (${$(a.cap)}).`
                           : (a.bestDay || 0) > day ? `Your best day so far (+${$(a.bestDay)}) is ${Math.round(frac * 100)}% of the most you can make in one day (${$(a.cap)}). Today is +${$(day)}.`
                           : `Today is +${$(day)}, ${Math.round(frac * 100)}% of the most you can make in one day (${$(a.cap)}).` });
    }
  });
  return out.sort((x, y) => (x.level === y.level ? y.frac - x.frac : x.level === "red" ? -1 : 1));
}
