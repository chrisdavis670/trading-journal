// Link a phone to the cloud with a QR code or a pasted link, and plain-language sync problems.
export const PHONE_URL = "https://chrisdavis670.github.io/trading-journal/";

const b64e = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64d = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

// session only needs the refresh token: the phone gets a fresh access token the first time it syncs
export function encodeLink({ url, anon, session }) {
  return b64e(JSON.stringify({ v: 1, u: url, k: anon, r: session.refresh_token, e: session.email || "" }));
}
export const makeLink = payload => PHONE_URL + "#link=" + encodeLink(payload);

// accepts the full link, the text after #link=, or the bare code. Returns { url, anon, session } or null
export function decodeLink(text) {
  try {
    let t = String(text || "").trim();
    const i = t.indexOf("link="); if (i >= 0) t = t.slice(i + 5);
    t = t.replace(/[^A-Za-z0-9_\-]/g, "");
    if (t.length < 20) return null;
    const d = JSON.parse(b64d(t));
    if (!d || d.v !== 1 || typeof d.u !== "string" || typeof d.k !== "string" || typeof d.r !== "string") return null;
    if (!/^https:\/\/[A-Za-z0-9.\-]+$/.test(d.u)) return null;
    return { url: d.u.replace(/\/+$/, ""), anon: d.k, session: { access_token: "", refresh_token: d.r, expires_at: 0, email: d.e || "" } };
  } catch { return null; }
}

// returns a friendly sentence for common cloud problems, or null to keep the original message
export function friendlySyncProblem(message, online = true) {
  const m = String(message || "");
  if (online === false) return "You are offline. Your changes are saved here and will sync when you are back online.";
  if (/\b540\b|project (is )?paused|paused/i.test(m) || /Failed to fetch|NetworkError|Load failed|fetch failed|ENOTFOUND|ECONNREFUSED|network request failed/i.test(m))
    return "Can't reach your cloud. If you have not used the app for over a week, Supabase may have paused your free project. Open supabase.com/dashboard, open your project and press Restore (it takes a few minutes), then sync again. Your trades are safe on this device.";
  return null;
}
