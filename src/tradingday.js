// Trading day: futures brokers start a new trading day at 6:00 PM Eastern. A trade placed at 7:58 PM on the 16th
// belongs to the 17th, the same as the broker's own calendar. Times in the journal are Eastern.
let ON = true;
export function setTradingDay(on) { ON = on !== false; }
export function tradeDay(dt) {
  const s = String(dt || "");
  const d = s.slice(0, 10);
  if (!ON || s.length < 13) return d;
  const h = parseInt(s.slice(11, 13), 10);
  if (!(h >= 18)) return d;
  const t = new Date(d + "T12:00:00Z");
  if (isNaN(t)) return d;
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
export const dayOf = e => tradeDay(e && e.dateTime);
export function tradeDayNow() {
  const n = new Date(), p = v => String(v).padStart(2, "0");
  return tradeDay(`${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}T${p(n.getHours())}:${p(n.getMinutes())}`);
}
