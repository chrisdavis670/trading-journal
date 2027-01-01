import { useState, useEffect, useRef, useMemo, createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { analyze, buildTrades, missingFields, toNewYork, resolvedZone, FIELD_LABELS, FIELDS_BY_MODE, hashAccount } from "./importer.js";
import * as Sync from "./sync.js";
import { WELCOME, RELEASES, newer } from "./whatsnew.js";
import { SETUP_SQL, STEP_NAMES, runSetup } from "./supasetup.js";
import { buildWeekReportHtml } from "./weekreport.js";
import { buildWarnings } from "./limits.js";
import { ruleFollowReport, debriefReport } from "./rulefollow.js";
import { GLOSSARY } from "./glossary.js";
import { dayOf, tradeDay, tradeDayNow, setTradingDay } from "./tradingday.js";
import { edgeCheck } from "./edgecheck.js";
import { scoreAll, monthStats, rReport, tradeR, exitWhyKind } from "./scoring.js";
import { builtinProfile } from "./coaching.js";
import { collectExtras, applyExtras, parseBackup, buildBackup, mergeEntries } from "./extras.js";
import { makeLink, decodeLink, friendlySyncProblem } from "./phonelink.js";
import QRCode from "qrcode";
import jsQR from "jsqr";
import inter400 from "@fontsource/inter/files/inter-latin-400-normal.woff2";
import inter600 from "@fontsource/inter/files/inter-latin-600-normal.woff2";
import inter700 from "@fontsource/inter/files/inter-latin-700-normal.woff2";
import inter800 from "@fontsource/inter/files/inter-latin-800-normal.woff2";
// Inter is embedded for the printed report window, which cannot reach the app's own fonts.
const INTER_FACE = [[400, inter400], [600, inter600], [700, inter700], [800, inter800]].map(([w, u]) => `@font-face { font-family: 'Inter'; font-weight: ${w}; font-style: normal; src: url(${u}) format('woff2'); }`).join(" ");
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line, CartesianGrid, ReferenceLine } from "recharts";

const STORAGE_KEY = "trading_journal_entries";
const SETTINGS_KEY = "trading_journal_settings";
const PDF_KEY = "trading_journal_plan_text";
const SHARED = false;
const IS_ELECTRON = typeof window !== "undefined" && !!window?.electronAPI?.isElectron;

// Claude model used for every Claude call. Change it here, in one place.
const CLAUDE_MODEL = "claude-sonnet-5-5";
// Shown in Settings. Set from package.json at build time.
const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

// Small message popup (toast) that replaces the browser alert boxes.
function notify(msg) {
  const isError = /could not|couldn't|invalid|unsupported|please|✗|add your|long-press/i.test(String(msg));
  try { window.dispatchEvent(new CustomEvent("tj-toast", { detail: { msg: String(msg), isError } })); } catch {}
}

// ── Supabase Cloud Sync ───────────────────────────────────────────────────────
// The project URL and key are stored per device in settings (supabaseUrl + supabaseKey).
// Signing in (email + password, your own Supabase user) gives a session that is kept on this device only.
// The sync engine itself lives in sync.js. Nothing secret is ever uploaded.
let _supaSettings = { url: "", key: "", session: null };
let _supaOnSession = null;
function supaCtx() {
  const ctx = { url: String(_supaSettings.url || "").replace(/\/+$/, ""), anon: _supaSettings.key, session: _supaSettings.session || null, forceSettings: _supaSettings.forceSettings || false, adopt: !!_supaSettings.adopt };
  ctx.onSession = s => { _supaSettings.session = s; if (_supaOnSession) _supaOnSession(s); };
  return ctx;
}
const supaReady = () => !!(_supaSettings.url && _supaSettings.key);
// What this device last saw of the cloud's debrief rows (so an unchanged row is not downloaded again). Per device only.
let _rowState = null;
const rowStateGet = () => { if (!_rowState) { try { _rowState = JSON.parse(localStorage.getItem("tj_sync_rows") || "{}") || {}; } catch { _rowState = {}; } } return _rowState; };
const rowStateSave = () => { try { localStorage.setItem("tj_sync_rows", JSON.stringify(_rowState || {})); } catch {} };

async function sbUpsert(entry) {
  if (!_supaSettings.session) return;
  const e = entry.updatedAt ? entry : { ...entry, updatedAt: new Date().toISOString() };
  return Sync.pushTrades(supaCtx(), [e]);
}
async function sbDelete(id) {
  if (!_supaSettings.session) return;
  const ctx = supaCtx();
  await Sync.deleteTrades(ctx, [id]);
  try { await Sync.pushTombs(ctx, [{ id, at: new Date().toISOString() }]); } catch (e) { /* the deleted_items table may not exist yet; the full sync will retry */ }
}

// ── Candle Cache ──────────────────────────────────────────────────────────────
// Module-level ref so TradeReplayModal can read it without prop drilling.
// Updated by App on load and on each new cache write.
let _candleCache = {};

// ── Colors: same palettes as Budget Assistant so the two apps feel like a set ─
// Dark (pure black) or Light, or "Match my device". Every screen reads its colors from C
// when it draws, so switching swaps C's values and redraws. Kept per device.
const PALETTES = {
  dark: {
    bg: "#000000", panel: "#0c0c0c", panel2: "#151515", border: "#262626",
    accent: "#00e5a0", loss: "#ff4d6d", text: "#ededed", muted: "#8b8b8b",
    yellow: "#f5c518", blue: "#3b82f6", onAccent: "#04130d", tabBar: "#0c0c0cf2", backdrop: "#000000b3",
  },
  light: {
    bg: "#f3f5f8", panel: "#ffffff", panel2: "#f1f4f8", border: "#e1e6ed",
    accent: "#00a274", loss: "#e11d48", text: "#0f172a", muted: "#64748b",
    yellow: "#b7791f", blue: "#2563eb", onAccent: "#ffffff", tabBar: "#fffffff2", backdrop: "#0f172a66",
  },
};
const withDims = p => ({ ...p, accentDim: p.accent + "22", lossDim: p.loss + "22" });
const THEME_KEY = "tj_theme";
const THEMES = [["system", "Match my device"], ["dark", "Dark"], ["light", "Light"]];
function themeChoice() { try { return localStorage.getItem(THEME_KEY) || "system"; } catch { return "system"; } }
function resolveTheme(choice = themeChoice()) {
  if (choice === "light" || choice === "dark") return choice;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
const C = withDims(PALETTES[resolveTheme()]);

// True while a CSS media query matches (e.g. a narrow window or a phone)
function useMedia(q) {
  const [on, setOn] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q); if (!m) return;
    const f = () => setOn(m.matches); f();
    m.addEventListener("change", f); return () => m.removeEventListener("change", f);
  }, [q]);
  return on;
}

// Small line icons for the menu (same style as Budget Assistant)
const NAV_ICONS = {
  calendar:     "M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4",
  log:          "M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01",
  analytics:    "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  psychology:   "M12 3a6 6 0 0 0-6 6c0 2 1 3.4 2 4.5V17h8v-3.5c1-1.1 2-2.5 2-4.5a6 6 0 0 0-6-6z M9 21h6",
  settings:     "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  instructions: "M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z M20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7z",
  errors:       "M12 9v4 M12 17h.01 M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
};
function NavIcon({ v, size = 22 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={NAV_ICONS[v] || NAV_ICONS.log} />
    </svg>
  );
}

const TIMEFRAMES = ["1m — Entry", "5m", "15m", "4H"];
const SESSIONS = ["Asian", "London", "New York"];
const sessLabel = x => x === "London/NY Overlap" ? "Old overlap" : x.replace("New York", "NY");
const EXIT_AFTER_DEFAULT = ["Reached my TP", "Went my way, short of TP", "Went against me", "Chopped sideways"];
const EXIT_WHY_DEFAULT = ["Hit my plan target", "Plan reason (structure / invalidation)", "Fear of giving back profit", "Impatience", "Other"];
const DEBRIEF_PICKS_DEFAULT = {
  q1: ["No urge", "Wanted to move my stop", "Wanted to add or oversize", "Wanted a trade outside the plan", "Wanted to exit early"],
  q2: ["I didn't", "Fear of giving back profit", "Fear of a news move", "Hit my daily goal", "Impatient"],
  q3: ["No", "Afraid after a loss", "Waited for more than my plan needs", "Missed it", "Other"],
  q4: ["No", "Yes, bored", "Yes, revenge", "Yes, FOMO", "Yes, other"],
};
const lines2list = t => String(t || "").split("\n").map(x => x.trim()).filter(Boolean);
const WRONG_CHIPS = ["Moved SL","FOMO entry","Against HTF","Early exit","Overtraded","No confirmation","Wrong structure","Chased price","Revenge trade","Poor RR"];
const RIGHT_CHIPS = ["Followed plan","Good RR","HTF aligned","Patient entry","Confirmation present","Hit full TP","Correct structure","Managed risk well"];
const KNOWN_CHIPS = new Set([...WRONG_CHIPS,...RIGHT_CHIPS]);
const INSTRUMENTS_COMMON = ["US30", "XAUUSD"];

function round2(n) { return Math.round(n * 100) / 100; }

function calcTradeNumbers(entry, tp, sl, exit, direction) {
  const e = parseFloat(entry), t = parseFloat(tp), s = parseFloat(sl), x = parseFloat(exit);
  const isBuy = direction === "BUY";
  const result = { tradePipCount: "", riskPips: "", rrRatio: "", result: "" };

  // Trade pts + auto WIN/LOSS
  if (!isNaN(e) && !isNaN(x) && direction) {
    result.tradePipCount = String(round2(isBuy ? x - e : e - x));
    result.result = parseFloat(result.tradePipCount) >= 0 ? "WIN" : "LOSS";
  }

  // Risk pts: absolute entry → SL distance
  if (!isNaN(e) && !isNaN(s))
    result.riskPips = String(-round2(Math.abs(e - s))); // negative = money at risk

  // RR: absolute reward / absolute risk
  if (!isNaN(e) && !isNaN(t) && !isNaN(s)) {
    const reward = Math.abs(t - e);
    const risk   = Math.abs(e - s);
    if (risk > 0) result.rrRatio = String(round2(reward / risk));
  }

  return result;
}

// Default SL/TP (in points) for trades whose file had none. Marked tpIsDefault / slIsDefault so they are never mistaken for real orders.
// Account contract limits. Minis and micros count together the way prop firms do: 10 micros = 1 mini.
function isMicroSym(instrument) {
  const f = futureInfo(instrument);
  if (!f) return false;
  return /micro/i.test(f.name || "") || /^M(YM|ES|NQ|2K|GC|CL|6[A-Z])$/i.test(f.sym);
}
function accountLimits(a) {
  const mini = parseFloat(a?.maxMini) > 0 ? parseFloat(a.maxMini) : (parseFloat(a?.maxContracts) > 0 ? parseFloat(a.maxContracts) : 0);
  const micro = parseFloat(a?.maxMicro) > 0 ? parseFloat(a.maxMicro) : (mini ? mini * 10 : 0);
  return { mini, micro };
}
function sizeOf(e) { return parseFloat(e && e.peakSize) || parseFloat(e && e.lotSize) || 0; }   // most contracts held at once (a scaled trade trades more in total than it holds)
function overAccountMax(e, a) {
  const { mini, micro } = accountLimits(a);
  const lots = sizeOf(e);
  if (!mini || !futureInfo(e.instrument)) return false;
  return isMicroSym(e.instrument) ? lots > micro : lots > mini;
}
function defaultStopFor(settings, instrument) {
  if (!settings || settings.defaultStopsOn === false) return null;
  const sym = (futureInfo(instrument)?.sym || String(instrument || "")).toUpperCase();
  const row = (settings.defaultStops || []).find(r => String(r.sym || "").toUpperCase() === sym);
  if (!row) return null;
  const sl = parseFloat(row.sl), tp = parseFloat(row.tp);
  return { sl: sl > 0 ? sl : 0, tp: tp > 0 ? tp : 0 };
}
function applyDefaultStops(en, settings) {
  const d = defaultStopFor(settings, en.instrument);
  const e = parseFloat(en.entryPrice);
  if (!d || isNaN(e) || !en.direction) return en;
  const up = en.direction === "BUY" ? 1 : -1;
  const out = { ...en };
  if (!en.tpPrice && d.tp) { out.tpPrice = String(round2(e + up * d.tp)); out.tpIsDefault = true; }
  if (!en.slPrice && d.sl) { out.slPrice = String(round2(e - up * d.sl)); out.slIsDefault = true; }
  return { ...out, ...calcTradeNumbers(out.entryPrice, out.tpPrice, out.slPrice, out.exitPrice, out.direction) };
}

function fmt(n, d = 1) { return Number(n).toFixed(d); }
function pct(a, b) { return b === 0 ? 0 : Math.round((a / b) * 100); }

function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}



function buildTradePDFHtml(entry) {
  const charts = (entry.screenshots || []).filter(s => s.data);
  const chartHtml = charts.length ? `
    <div class="section">Charts</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:8px">
      ${charts.map(s => `<div><div style="font-size:10px;color:#555;margin-bottom:4px;font-weight:bold">${s.label}</div><img src="${s.data}" style="width:100%;border:1px solid #ccc;border-radius:4px"/></div>`).join("")}
    </div>` : "";
  return `<html><head><title>Trade — ${entry.instrument||""} ${entry.dateTime||""}</title><style>
    body{font-family:monospace;background:#fff;padding:32px;color:#111;max-width:800px;margin:auto}
    h1{border-bottom:2px solid #000;padding-bottom:8px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:16px 0}
    .label{font-size:11px;color:#555;text-transform:uppercase;letter-spacing:1px}
    .value{font-size:15px;font-weight:bold;border-bottom:1px solid #ccc;padding-bottom:4px;margin-bottom:8px}
    .win{color:green}.loss{color:red}
    .section{margin-top:24px;font-weight:bold;font-size:13px;text-transform:uppercase;letter-spacing:2px;color:#333;border-bottom:1px solid #eee;padding-bottom:4px}
    .box{margin:8px 0;border:1px solid #ccc;padding:8px;min-height:40px;white-space:pre-wrap}
  </style></head><body>
  <h1>Trading Review — ${entry.dateTime||"N/A"}</h1>
  <div class="grid">
    <div><div class="label">Instrument</div><div class="value">${entry.instrument||"—"}</div></div>
    <div><div class="label">Session</div><div class="value">${entry.session||"—"}</div></div>
    <div><div class="label">Result</div><div class="value ${entry.result?.toLowerCase()}">${entry.result||"—"}</div></div>
    <div><div class="label">Entry Price</div><div class="value">${entry.entryPrice||"—"}</div></div>
    <div><div class="label">Exit Price</div><div class="value">${entry.exitPrice||"—"}</div></div>
    <div><div class="label">Take Profit (TP)</div><div class="value">${entry.tpPrice||"—"}</div></div>
    <div><div class="label">Stop Loss (SL)</div><div class="value">${entry.slPrice||"—"}</div></div>
    <div><div class="label">Trade Pts</div><div class="value">${entry.tradePipCount||"—"}</div></div>
    <div><div class="label">Risk Pts (SL)</div><div class="value">${entry.riskPips||"—"}</div></div>
    <div><div class="label">RR Ratio</div><div class="value">${entry.rrRatio ? "1 : "+entry.rrRatio : "—"}</div></div>
    <div><div class="label">Direction</div><div class="value">${entry.direction||"—"}</div></div>
    ${entry.setupGrade ? `<div><div class="label">Setup Grade</div><div class="value">${entry.setupGrade}</div></div>` : ""}
  </div>
  <div class="section">HTF Trend (1hr/4hr)</div><div class="box">${entry.htfTrend||"—"} ${entry.htfNotes?"— "+entry.htfNotes:""}</div>
  <div class="section">LTF Trend (5m/15m)</div><div class="box">${entry.ltfTrend||"—"} ${entry.ltfNotes?"— "+entry.ltfNotes:""}</div>
  <div class="section">Candle Reason</div><div class="box">${entry.candleReason||"—"}</div>
  <div class="section">What Went Wrong?</div><div class="box">${entry.whatWentWrong||"—"}</div>
  <div class="section">What Went Right?</div><div class="box">${entry.whatWentRight||"—"}</div>
  ${entry.aiChartAnalysis?`<div class="section">AI Chart Analysis</div><div class="box">${entry.aiChartAnalysis}</div>`:""}
  ${chartHtml}
  </body></html>`;
}

function exportTradePDF(entry) {
  const html = buildTradePDFHtml(entry);
  if (IS_ELECTRON && window.electronAPI?.printPDF) {
    // Electron path: open a new window via IPC so it can print properly
    window.electronAPI.printPDF(html);
  } else {
    // Browser/artifact path
    const w = window.open("", "_blank");
    w.document.write(html);
    w.document.close();
    w.print();
  }
}


// Format HH:MM (24h) to 12h AM/PM
function fmtTime12(dtStr) {
  if (!dtStr || dtStr.length < 16) return "";
  const [h, m] = dtStr.slice(11, 16).split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2,"0")} ${ampm}`;
}

function blankEntry(instrument = "", settings = DEFAULT_SETTINGS) {
  const lotSize = instrument === "XAUUSD"
    ? String(settings.defaultXAULots)
    : instrument === "US30"
    ? String(settings.defaultUS30Lots)
    : "";
  return {
    id: Date.now().toString(),
    dateTime: easternNowLocal(),
    tzOffset: -new Date().getTimezoneOffset(), // minutes from UTC, e.g. EST=-300, MT=-360
    instrument: instrument || "", session: sessionFromTime(easternNowLocal()), direction: "", result: "",
    entryPrice: "", tpPrice: "", slPrice: "", exitPrice: "", lotSize: lotSize || "",
    tradePipCount: "", riskPips: "", rrRatio: "",
    priceContinued: "",
    htfTrend: "", htfNotes: "", ltfTrend: "", ltfNotes: "",
    structureSupport: false, structureResistance: false,
    entryType: "", confluenceChecklist: {}, candleReason: "", whatWentWrong: "", whatWentRight: "",
    screenshots: TIMEFRAMES.map(label => ({ label, data: null })),
    aiChartAnalysis: "",
    setupGrade: "",
    linkedTradeId: "",
    tradeRules: {}, // V3 per-trade rule compliance
    snapshotRules: [], // rules at time of logging — set on save
  };
}

// Get grade for an entry — uses manual setupGrade if set, otherwise confluence count
function getEntryGrade(entry) {
  if (entry.setupGrade) return entry.setupGrade;
  // Legacy: fall back to confluence count for old entries
  const cnt = ["htfBias","keyLevel","candleConf","c1","c2","c3"]
    .filter((k,i) => i < 3
      ? (entry.confluenceChecklist||{})[k]  // old keys
      : (entry.confluenceChecklist||{})[k]) // new keys
    .length;
  // Count unique (avoid double-counting old+new)
  const oldCnt = ["htfBias","keyLevel","candleConf"].filter(k=>(entry.confluenceChecklist||{})[k]).length;
  const newCnt = ["c1","c2","c3"].filter(k=>(entry.confluenceChecklist||{})[k]).length;
  const effectiveCnt = newCnt > 0 ? newCnt : oldCnt;
  return effectiveCnt === 3 ? "A+" : effectiveCnt === 2 ? "B+" : effectiveCnt === 1 ? "C+" : "F";
}

function gradeColor(grade) {
  return grade === "A+" ? C.accent : grade === "B+" ? "#f59e0b" : grade === "C+" ? C.loss : "#666";
}

function Stat({ label, value, color }) {
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, padding: "16px 20px" }}>
      <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 700, color: color || C.text, fontFamily: "'DM Mono', monospace" }}>{value}</div>
    </div>
  );
}

function Tag({ children, active, color, onClick }) {
  return (
    <button onClick={onClick} style={{
      background: active ? (color || C.accent) : "transparent",
      color: active ? C.bg : C.muted,
      border: `1px solid ${active ? (color || C.accent) : C.border}`,
      borderRadius: 4, padding: "4px 12px", fontSize: 12, cursor: "pointer",
      fontFamily: "'DM Mono', monospace", fontWeight: 600, transition: "all 0.15s"
    }}>{children}</button>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{ display: "block", fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6 }}>{label}</label>
      {children}
    </div>
  );
}

const inputStyle = {
  background: C.panel, border: `1px solid ${C.border}`, borderRadius: 6,
  color: C.text, padding: "8px 12px", width: "100%", fontSize: 13,
  fontFamily: "'DM Mono', monospace", outline: "none", boxSizing: "border-box",
  colorScheme: "dark", // makes calendar/clock picker icons visible on dark bg
};
const textareaStyle = { ...inputStyle, minHeight: 72, resize: "vertical" };
const textareaProps = { spellCheck: true }; // enable spellcheck on all free-text areas

// Swaps every color in place (C and the shared input styles), then the page colors
function applyTheme(choice = themeChoice()) {
  const name = resolveTheme(choice);
  Object.assign(C, withDims(PALETTES[name]));
  Object.assign(inputStyle, { background: C.panel, color: C.text, border: `1px solid ${C.border}`, colorScheme: name });
  Object.assign(textareaStyle, { background: C.panel, color: C.text, border: `1px solid ${C.border}`, colorScheme: name });
  if (typeof document !== "undefined") {
    const r = document.documentElement.style;
    r.setProperty("--bg", C.bg); r.setProperty("--panel", C.panel); r.setProperty("--border", C.border);
    r.setProperty("--muted", C.muted); r.setProperty("--accent", C.accent);
    r.colorScheme = name;
    document.body && (document.body.style.background = C.bg);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", C.panel);
  }
  return name;
}
function setThemeChoice(choice) {
  try { localStorage.setItem(THEME_KEY, choice); } catch {}
  const name = applyTheme(choice);
  try { window.dispatchEvent(new Event("tj-theme")); } catch {}
  return name;
}
applyTheme();

// ── Lightbox ──────────────────────────────────────────────────────────────────
function Lightbox({ screenshots, startIndex = 0, onClose }) {
  const filled = screenshots.filter(s => s.data);
  const [active, setActive] = useState(Math.min(startIndex, filled.length - 1));

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setActive(i => (i + 1) % filled.length);
      if (e.key === "ArrowLeft") setActive(i => (i - 1 + filled.length) % filled.length);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filled.length, onClose]);

  if (filled.length === 0) return null;

  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "#000000dd", zIndex: 1000,
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12,
        padding: 20, maxWidth: "92vw", display: "flex", flexDirection: "column", gap: 14,
      }}>
        {/* Tabs */}
        <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 6 }}>
            {filled.map((s, i) => (
              <button key={i} onClick={() => setActive(i)} style={{
                background: active === i ? C.accent : "transparent",
                color: active === i ? C.bg : C.muted,
                border: `1px solid ${active === i ? C.accent : C.border}`,
                borderRadius: 6, padding: "5px 14px", cursor: "pointer",
                fontFamily: "'DM Mono', monospace", fontWeight: 700, fontSize: 11,
              }}>{s.label}</button>
            ))}
          </div>
          <button onClick={onClose} style={{
            background: "transparent", color: C.muted, border: `1px solid ${C.border}`,
            borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 14,
          }}>✕</button>
        </div>

        {/* Image */}
        <img
          src={filled[active].data} alt={filled[active].label}
          style={{ maxWidth: "82vw", maxHeight: "72vh", objectFit: "contain", borderRadius: 8, border: `1px solid ${C.border}` }}
        />

        {/* Nav */}
        {filled.length > 1 && (
          <div style={{ display: "flex", justifyContent: "center", gap: 16, alignItems: "center" }}>
            <button onClick={() => setActive(i => (i - 1 + filled.length) % filled.length)} style={{
              background: "transparent", color: C.accent, border: `1px solid ${C.accent}`,
              borderRadius: 6, padding: "6px 22px", cursor: "pointer", fontSize: 16,
            }}>←</button>
            <span style={{ color: C.muted, fontSize: 12 }}>{active + 1} / {filled.length}</span>
            <button onClick={() => setActive(i => (i + 1) % filled.length)} style={{
              background: "transparent", color: C.accent, border: `1px solid ${C.accent}`,
              borderRadius: 6, padding: "6px 22px", cursor: "pointer", fontSize: 16,
            }}>→</button>
          </div>
        )}
        <div style={{ fontSize: 10, color: C.muted, textAlign: "center" }}>Use ← → arrow keys to navigate · ESC to close</div>
      </div>
    </div>
  );
}

// ── Screenshot uploader ───────────────────────────────────────────────────────
function ScreenshotUploader({ screenshots, onChange }) {
  const inputRefs = useRef({});
  const [preview, setPreview] = useState(null); // { index }

  // Always ensure we have all 4 slots
  const slots = TIMEFRAMES.map((label, i) =>
    (screenshots || [])[i] || { label, data: null }
  );

  async function handleFile(index, file) {
    if (!file || !file.type.startsWith("image/")) return;
    const data = await Sync.shrinkImage(await fileToBase64(file));   // shrunk to about 1600px so it is light to store and sync
    onChange(slots.map((s, i) => i === index ? { ...s, data } : s));
  }

  function handleDrop(index, e) {
    e.preventDefault();
    handleFile(index, e.dataTransfer.files[0]);
  }

  function remove(index, e) {
    e.stopPropagation();
    onChange(slots.map((s, i) => i === index ? { ...s, data: null, path: null, ph: null, dh: null, rm: s.path || s.rm || null } : s));
  }

  return (
    <div>
      {preview !== null && (
        <Lightbox screenshots={slots} startIndex={preview} onClose={() => setPreview(null)} />
      )}
      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10 }}>
        Chart Screenshots
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        {slots.map((s, i) => (
          <div
            key={i}
            onDrop={e => handleDrop(i, e)}
            onDragOver={e => e.preventDefault()}
            onClick={() => s.data ? setPreview(i) : inputRefs.current[i]?.click()}
            style={{
              border: `2px dashed ${s.data ? C.accent + "55" : C.border}`,
              borderRadius: 8, overflow: "hidden",
              cursor: "pointer",
              background: s.data ? "#000" : C.panel,
              position: "relative", aspectRatio: "16/9",
              display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column",
              transition: "border-color 0.15s",
            }}
          >
            {s.data ? (
              <>
                <img src={s.data} alt={s.label} style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.9 }} />
                <div style={{
                  position: "absolute", inset: 0, background: "transparent",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  opacity: 0, transition: "opacity 0.15s",
                }}
                  onMouseEnter={e => e.currentTarget.style.opacity = 1}
                  onMouseLeave={e => e.currentTarget.style.opacity = 0}
                >
                  <span style={{ background: "#000000aa", color: "#fff", borderRadius: 6, padding: "4px 10px", fontSize: 11 }}>🔍 View</span>
                </div>
                <button onClick={e => remove(i, e)} style={{
                  position: "absolute", top: 4, right: 4, background: "#000000cc",
                  color: C.loss, border: `1px solid ${C.loss}66`, borderRadius: 4,
                  padding: "1px 6px", cursor: "pointer", fontSize: 11, lineHeight: 1.5, zIndex: 2,
                }}>✕</button>
                <div style={{
                  position: "absolute", bottom: 0, left: 0, right: 0,
                  background: "#000000bb", padding: "3px 8px",
                  fontSize: 10, color: C.accent, fontFamily: "'DM Mono', monospace",
                }}>{s.label}</div>
              </>
            ) : (
              <>
                <div style={{ fontSize: 22, color: C.border, marginBottom: 4 }}>＋</div>
                <div style={{ fontSize: 10, color: C.muted, textAlign: "center", lineHeight: 1.4, padding: "0 6px" }}>{s.label}</div>
              </>
            )}
            <input
              ref={el => inputRefs.current[i] = el}
              type="file" accept="image/*" style={{ display: "none" }}
              onChange={e => handleFile(i, e.target.files[0])}
            />
          </div>
        ))}
      </div>
      <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>
        Click a slot to upload · Drag & drop supported · Click a filled slot to preview
      </div>
    </div>
  );
}

// ── FORM ──────────────────────────────────────────────────────────────────────

// Session from the entry time, read as Eastern (New York) clock time. Same hours all year.
// A trade belongs to the newest session that has opened: Asian 5pm-3am, London 3-8am, New York 8am-5pm.
export const SESSION_WINDOWS = [["Asian", "5pm to 3am"], ["London", "3am to 8am"], ["New York", "8am to 5pm"]];
// "YYYY-MM-DDTHH:MM" for right now on the New York clock, whatever time zone the device is set to.
export function easternNowLocal() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function sessionFromTime(dateTimeStr) {
  const m = /[T ](\d{2}):(\d{2})/.exec(dateTimeStr || "");
  if (!m) return "";
  const mins = +m[1] * 60 + +m[2];
  if (mins >= 17 * 60 || mins < 3 * 60) return "Asian";
  if (mins < 8 * 60) return "London";
  return "New York";
}
// Which market an account trades: set in Settings, else guessed from its trades (futures when it has none).
function acctMarket(a, entries) {
  if (!a) return "";
  if (a.market === "forex" || a.market === "futures") return a.market;
  const ts = (entries || []).filter(e => e.accountId === a.id);
  if (!ts.length) return "futures";
  return ts.some(e => futureInfo(e.instrument)) ? "futures" : "forex";
}
// Minis or micros, from the contract list (MNQ is the micro of NQ).
function contractNoun(sym) {
  if (!sym) return "";
  const has = x => FUTURES_TABLE.some(f => f.sym === x);
  if (/^M/.test(sym) && has(sym.slice(1))) return " (micros)";
  if (has("M" + sym)) return " (minis)";
  return "";
}

// A section the form keeps folded until you open it.
function FormFold({ title, hint, startOpen, done, total, children }) {
  const [open, setOpen] = useState(!!startOpen);
  return (
    <div style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 10, marginBottom: 16 }}>
      <button type="button" onClick={() => setOpen(o => !o)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, background: "transparent", border: "none", cursor: "pointer", padding: "14px 16px", fontFamily: "inherit", color: C.text, textAlign: "left" }}>
        <span style={{ fontSize: 14, fontWeight: 700, flex: 1 }}>{title}</span>
        {total ? (() => { const full = done >= total, none = !done; return (
          <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 9px", borderRadius: 10, whiteSpace: "nowrap",
            color: full ? C.accent : none ? "#f59e0b" : C.text, background: full ? C.accentDim : none ? "#f59e0b1f" : C.panel, border: `1px solid ${full ? C.accent + "55" : none ? "#f59e0b66" : C.border}` }}>
            {full ? "✓ Done" : none ? "Not filled in" : `${done} of ${total}`}
          </span>); })() : <span style={{ fontSize: 11, color: C.muted }}>{hint}</span>}
        <span style={{ fontSize: 10, color: C.muted, transform: open ? "rotate(180deg)" : "none" }}>▼</span>
      </button>
      {open && <div style={{ padding: "0 16px 16px" }}>{children}</div>}
    </div>
  );
}


// Small inline component for adding a one-off rule to a specific trade
function AddRuleInline({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  if (!open) return (
    <button onClick={() => setOpen(true)} style={{
      width: "100%", marginTop: 4, padding: "8px 14px", background: "transparent",
      border: `1px dashed ${C.border}`, color: C.muted, borderRadius: 8,
      cursor: "pointer", fontSize: 12, fontFamily: "inherit", textAlign: "left",
    }}>+ Add rule to this trade</button>
  );
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
      <input
        autoFocus
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { onAdd(text); setText(""); setOpen(false); } if (e.key === "Escape") setOpen(false); }}
        placeholder="Rule label..."
        style={{ flex: 1, background: C.panel, border: `1px solid ${C.accent}55`, borderRadius: 8, padding: "8px 12px", color: C.text, fontSize: 12, fontFamily: "inherit", outline: "none" }}
      />
      <button onClick={() => { onAdd(text); setText(""); setOpen(false); }}
        style={{ padding: "8px 14px", background: C.accentDim, border: `1px solid ${C.accent}55`, color: C.accent, borderRadius: 8, cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>
        Add
      </button>
      <button onClick={() => setOpen(false)}
        style={{ padding: "8px 10px", background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, cursor: "pointer", fontSize: 12 }}>
        ✕
      </button>
    </div>
  );
}

// ── CSV IMPORT (any broker) ──────────────────────────────────────────────
function importedToEntry(t, idx, accountId, settings) {
  const sym = futureInfo(t.contract)?.sym || t.contract;
  const base = blankEntry(sym, DEFAULT_SETTINGS);
  return applyDefaultStops({
    ...base,
    id: `imp_${Date.now()}_${idx}`,
    dateTime: t.entryTime, exitDateTime: t.exitTime,
    instrument: sym, contract: t.contract, direction: t.direction,
    lotSize: String(t.contracts), ...(t.peak && t.peak !== t.contracts ? { peakSize: String(t.peak) } : {}), entryPrice: String(t.avgEntry), exitPrice: String(t.avgExit),
    tpPrice: t.tpPrice, slPrice: t.slPrice,
    ...calcTradeNumbers(t.avgEntry, t.tpPrice, t.slPrice, t.avgExit, t.direction),
    session: sessionFromTime(t.entryTime),
    accountId: accountId || "",
    orderEntry: t.orderEntry, exitType: t.exitType,
    importKey: t.importKey, importIds: t.orderIds, imported: true,
    ...(t.brokerPnl != null ? { brokerPnl: t.brokerPnl } : {}),
    ...(t.entryApprox ? { timeIsClose: true } : {}),
  }, settings);
}

function ImportModal({ settings, entries, onClose, onImport }) {
  const [info, setInfo] = useState(null);        // { rows, header, mode, mapping, missing, signature }
  const [res, setRes] = useState(null);          // { trades, warnings }
  const [fileName, setFileName] = useState("");
  const [picked, setPicked] = useState({});
  const [accMap, setAccMap] = useState(settings.accountMap || {});
  const [newNames, setNewNames] = useState({});
  const [showCols, setShowCols] = useState(false);
  const [shift, setShift] = useState(0);
  const [tzMode, setTzMode] = useState("auto");
  const accounts = settings.propAccounts || [];
  const existingKeys = new Set(entries.map(e => e.importKey).filter(Boolean));
  const existingOrders = new Set(entries.flatMap(e => e.importIds || []).filter(id => !String(id).startsWith("row")));
  const isDup = t => existingKeys.has(t.importKey) || t.orderIds.some(id => existingOrders.has(id));
  const maskAcct = a => a.length > 4 ? "••••" + a.slice(-3) : a;

  function run(nextInfo) {
    setInfo(nextInfo);
    if (nextInfo.missing.length) { setRes(null); setPicked({}); return; }
    try {
      const out0 = buildTrades(nextInfo.rows, nextInfo.mode, nextInfo.mapping);
      const out = { ...out0, trades: toNewYork(out0.trades, nextInfo.tzMode ?? "auto", nextInfo.shift ?? 0) };
      out.zone = resolvedZone(out0.trades, nextInfo.tzMode ?? "auto");
      setRes(out);
      const sel = {}; out.trades.forEach((t, i) => { sel[i] = !isDup(t); }); setPicked(sel);
    } catch (err) { logError("CSV import", err); setRes({ trades: [], warnings: ["That file could not be read."] }); }
  }
  function onFile(ev) {
    const f = ev.target.files?.[0]; if (!f) return;
    setFileName(f.name);
    const r = new FileReader();
    r.onload = () => {
      try {
        const first = analyze(String(r.result || ""));
        const saved = (settings.csvMappings || {})[first.signature];
        const a = saved ? analyze(String(r.result || ""), saved) : first;
        setShowCols(a.missing.length > 0);
        setShift(saved?.shift ?? 0); setTzMode(saved?.tzMode ?? "auto");
        run({ ...a, shift: saved?.shift ?? 0, tzMode: saved?.tzMode ?? "auto" });
      } catch (err) { logError("CSV import", err); setInfo(null); setRes({ trades: [], warnings: ["That file could not be read."] }); }
    };
    r.readAsText(f);
  }
  function changeMapping(key, val) {
    const mapping = { ...info.mapping, [key]: val === "" ? undefined : Number(val) };
    run({ ...info, tzMode, shift, mapping, missing: missingFields(info.mode, mapping) });
  }
  function changeShift(v) { setShift(v); run({ ...info, shift: v, tzMode }); }
  function changeTz(v) { setTzMode(v); run({ ...info, tzMode: v, shift }); }
  function changeMode(mode) { run({ ...info, tzMode, shift, mode, missing: missingFields(mode, info.mapping) }); }

  const hasAcctCol = !!info && info.mapping.account !== undefined && info.mapping.account >= 0;
  const accountsInFile = res && hasAcctCol ? [...new Set(res.trades.map(t => t.account).filter(Boolean))] : [];
  const accKey = a => (hasAcctCol ? hashAccount(a) : "__all");
  const accChoice = a => accMap[accKey(a)] || "";
  const chosen = res ? res.trades.map((t, i) => ({ t, i })).filter(x => picked[x.i]) : [];
  const btn = { borderRadius: 8, padding: "10px 18px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" };
  const keysNeeded = hasAcctCol ? accountsInFile : ["__all"];
  // does the file's own P&L imply a different dollar value per point than the journal uses?
  const implied = {};
  if (res) res.trades.forEach(t => {
    if (t.brokerPnl == null || futureInfo(t.contract) || Math.abs(t.points) < 0.5) return;
    const v = t.brokerPnl / (t.contracts * t.points);
    if (isFinite(v) && v > 0) (implied[t.contract] = implied[t.contract] || []).push(v);
  });
  const suggestions = Object.entries(implied).map(([sym, vs]) => {
    vs.sort((a, b) => a - b); const med = Math.round(vs[Math.floor(vs.length / 2)] * 100) / 100;
    const steady = vs.every(v => Math.abs(v - med) / med < 0.03);   // every trade gives the same value, so the math is trustworthy
    return { sym, value: med, current: pipValuePerLot(sym, settings), steady };
  }).filter(x => x.steady && Math.abs(x.value - x.current) / x.current > 0.02);

  function doImport() {
    // make any new accounts the user asked for, then give every trade its own account
    const made = []; const map = { ...accMap };
    keysNeeded.forEach((a, k) => {
      const key = hasAcctCol ? hashAccount(a) : "__all";
      if (map[key] === "__new") {
        const id = "a" + Date.now() + "_" + k;
        made.push({ id, nickname: (newNames[key] || "").trim() || `Account ${accounts.length + made.length + 1}`, dailyLossLimit: "", maxDrawdown: "", profitTarget: "", maxContracts: "" });
        map[key] = id;
      }
    });
    const list = chosen.map(({ t }, k) => {
      const key = hasAcctCol ? hashAccount(t.account || "") : "__all";
      return importedToEntry(t, k, map[key] || "", settings);
    });
    const saveMap = {}; Object.keys(map).forEach(k => { if (map[k]) saveMap[k] = map[k]; });
    const pv = {}; suggestions.forEach(x => { pv[x.sym] = String(x.value); });
    onImport(list, saveMap, made, pv, info ? { [info.signature]: { mode: info.mode, mapping: info.mapping, shift, tzMode } } : {});
  }
  const selectStyle = { ...inputStyle, width: "auto", minWidth: 160 };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14, width: "100%", maxWidth: 860, maxHeight: "92vh", overflow: "auto", padding: 22 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>📊 Import trades from a CSV</div>
          <button onClick={onClose} style={{ ...btn, background: "transparent", color: C.muted, border: `1px solid ${C.border}`, padding: "6px 12px" }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, marginBottom: 14 }}>
          Works with a CSV from any broker or platform (Tradovate, NinjaTrader, others). Export your <strong>orders / fills</strong> or your <strong>closed trades</strong>, then choose the file here. Nothing leaves your computer. You see everything before it is added, and trades you already imported are unticked.
        </div>
        <label style={{ ...btn, display: "inline-block", background: "transparent", color: C.accent, border: `1px solid ${C.accent}` }}>
          {fileName ? "Choose a different file" : "Choose the CSV file"}
          <input type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={onFile} />
        </label>
        {fileName && <span style={{ fontSize: 12, color: C.muted, marginLeft: 10 }}>{fileName}</span>}

        {info && info.header.length > 0 && (
          <div style={{ marginTop: 14, border: `1px solid ${info.missing.length ? C.loss + "88" : C.border}`, borderRadius: 10, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13 }}>
                {info.missing.length
                  ? <>I could not tell which column is: <strong>{info.missing.join(", ")}</strong>. Pick them below.</>
                  : <>I read this as <strong>{info.mode === "trades" ? "one row per finished trade" : "one row per order (fill)"}</strong>.</>}
              </div>
              <button onClick={() => setShowCols(s => !s)} style={{ ...btn, padding: "6px 12px", fontSize: 12, background: "transparent", color: C.accent, border: `1px solid ${C.accent}` }}>
                {showCols ? "Hide" : "Check how I read your columns"}
              </button>
            </div>
            {showCols && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13 }}>Each row is</span>
                  <select value={info.mode} onChange={e => changeMode(e.target.value)} style={selectStyle}>
                    <option value="fills">one order or fill (I join them into trades)</option>
                    <option value="trades">one finished trade</option>
                  </select>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 8 }}>
                  {[...FIELDS_BY_MODE[info.mode].required, ...FIELDS_BY_MODE[info.mode].optional].map(k => (
                    <div key={k} style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12, color: FIELDS_BY_MODE[info.mode].required.includes(k) && (info.mapping[k] === undefined) ? C.loss : C.text }}>{FIELD_LABELS[k]}</span>
                      <select value={info.mapping[k] === undefined ? "" : info.mapping[k]} onChange={e => changeMapping(k, e.target.value)} style={{ ...inputStyle, width: 150 }}>
                        <option value="">— none —</option>
                        {info.header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>Your choices are remembered for files with the same columns.</div>
              </div>
            )}
            {info.missing.length === 0 && res && (
              <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13 }}>Times in this file are</span>
                <select value={tzMode} onChange={e => changeTz(e.target.value)} style={{ ...inputStyle, width: "auto" }}>
                  <option value="auto">Worked out for me{tzMode === "auto" ? (res.zone === "utc" ? " (looks like UTC)" : " (looks like New York)") : ""}</option>
                  <option value="ny">Already New York time</option>
                  <option value="utc">UTC (converted to New York)</option>
                  <option value="hours">Broker server time (shift by hours)</option>
                </select>
                {tzMode === "hours" && (
                  <select value={shift} onChange={e => changeShift(Number(e.target.value))} style={{ ...inputStyle, width: "auto" }}>
                    {Array.from({ length: 25 }, (_, i) => i - 12).map(h => <option key={h} value={h}>{h === 0 ? "0 hours" : `${h > 0 ? "+" : "−"}${Math.abs(h)} hours`}</option>)}
                  </select>
                )}
                <span style={{ fontSize: 11, color: C.muted }}>The journal always shows New York time. Check one trade against your platform.</span>
              </div>
            )}
          </div>
        )}
        {res && res.warnings.map((w, i) => <div key={i} style={{ marginTop: 10, fontSize: 12, color: C.yellow }}>⚠ {w}</div>)}
        {res && res.trades.length === 0 && !(info && info.missing.length) && <div style={{ marginTop: 16, color: C.muted, fontSize: 13 }}>No complete trades found in this file.</div>}

        {res && res.trades.length > 0 && (
          <>
            <div style={{ marginTop: 16, border: `1px solid ${C.border}`, borderRadius: 10, padding: 12 }}>
              <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>
                {hasAcctCol ? "Which of your accounts is each one? (remembered next time)" : "This file has no account column. Put all trades under:"}
              </div>
              {keysNeeded.map((a, k) => {
                const key = hasAcctCol ? hashAccount(a) : "__all";
                return (
                  <div key={key} style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
                    {hasAcctCol && <span style={{ fontSize: 13 }}>File account <span style={{ fontFamily: "'DM Mono', monospace" }}>{maskAcct(a)}</span> ({res.trades.filter(t => t.account === a).length} trades)</span>}
                    <select value={accChoice(a)} onChange={e => setAccMap(p => ({ ...p, [key]: e.target.value }))} style={selectStyle}>
                      <option value="">No account</option>
                      {accounts.map(x => <option key={x.id} value={x.id}>{x.nickname || "Account"}</option>)}
                      <option value="__new">+ New account…</option>
                    </select>
                    {accChoice(a) === "__new" && (
                      <input placeholder="Nickname, e.g. Funded 50K" value={newNames[key] || ""} onChange={e => setNewNames(p => ({ ...p, [key]: e.target.value }))} style={{ ...inputStyle, width: 190 }} />
                    )}
                  </div>
                );
              })}
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>Only a nickname is stored. The real account number is never saved.</div>
            </div>
            {suggestions.length > 0 && (
              <div style={{ marginTop: 14, border: `1px solid ${C.border}`, borderRadius: 10, padding: 12, fontSize: 13, lineHeight: 1.6 }}>
                Your file's profit works out to {suggestions.map(x => `$${x.value} per point per lot for ${x.sym}`).join(" and ")}. I will use that, so dollars match your broker. You can change it later in Settings.
              </div>
            )}
            <div style={{ marginTop: 16, overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ color: C.muted, textAlign: "left" }}>
                    <th style={{ padding: "6px 8px" }}></th><th style={{ padding: "6px 8px" }}>When</th><th style={{ padding: "6px 8px" }}>Trade</th>
                    <th style={{ padding: "6px 8px" }}>In → Out</th><th style={{ padding: "6px 8px" }}>Pts</th><th style={{ padding: "6px 8px" }}>P&amp;L</th><th style={{ padding: "6px 8px" }}>Account</th><th style={{ padding: "6px 8px" }}>How</th>
                  </tr>
                </thead>
                <tbody>
                  {res.trades.map((t, i) => {
                    const dup = isDup(t);
                    const sym = futureInfo(t.contract)?.sym || t.contract;
                    const d = t.brokerPnl != null ? t.brokerPnl : pointsToDollars(t.points, sym, t.contracts);
                    const ch = accMap[hasAcctCol ? hashAccount(t.account || "") : "__all"] || "";
                    const acctLabel = ch === "__new" ? (newNames[hasAcctCol ? hashAccount(t.account || "") : "__all"] || "New account") : (accounts.find(x => x.id === ch)?.nickname || (ch ? "Account" : "—"));
                    return (
                      <tr key={i} style={{ borderTop: `1px solid ${C.border}`, opacity: dup ? 0.5 : 1 }}>
                        <td style={{ padding: "7px 8px" }}><input type="checkbox" checked={!!picked[i]} onChange={() => setPicked(p => ({ ...p, [i]: !p[i] }))} /></td>
                        <td style={{ padding: "7px 8px", whiteSpace: "nowrap", fontFamily: "'DM Mono', monospace" }}>{t.entryTime.replace("T", " ")}</td>
                        <td style={{ padding: "7px 8px", whiteSpace: "nowrap" }}>{t.direction === "BUY" ? "▲" : "▼"} {t.contracts}× {t.contract}{t.peak && t.peak !== t.contracts && <span style={{ color: C.muted }}> (up to {t.peak} at once)</span>}{dup && <span style={{ color: C.yellow }}> · already imported</span>}</td>
                        <td style={{ padding: "7px 8px", fontFamily: "'DM Mono', monospace", whiteSpace: "nowrap" }}>{t.avgEntry} → {t.avgExit}</td>
                        <td style={{ padding: "7px 8px", fontFamily: "'DM Mono', monospace", color: t.points >= 0 ? C.accent : C.loss }}>{t.points >= 0 ? "+" : ""}{t.points}</td>
                        <td style={{ padding: "7px 8px", fontFamily: "'DM Mono', monospace", color: d >= 0 ? C.accent : C.loss }}>{fmtDollar(d)}</td>
                        <td style={{ padding: "7px 8px", whiteSpace: "nowrap" }}>{acctLabel}</td>
                        <td style={{ padding: "7px 8px", color: C.muted }}>{t.orderEntry}{t.orderEntry && t.exitType ? " · " : ""}{t.exitType}{(t.entryFills > 1 || t.exitFills > 1) ? ` · ${t.entryFills} in / ${t.exitFills} out` : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 10, lineHeight: 1.6 }}>
              P&amp;L is the profit from your file when it has one. Otherwise it is worked out from the dollars-per-point and fee in Settings. Times are shown as your file gave them.
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
              <button disabled={!chosen.length} onClick={doImport} style={{ ...btn, background: chosen.length ? C.accent : C.border, color: C.onAccent, border: "none" }}>Import {chosen.length} trade{chosen.length === 1 ? "" : "s"}</button>
              <button onClick={onClose} style={{ ...btn, background: "transparent", color: C.muted, border: `1px solid ${C.border}` }}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── START SCREEN + PRE-TRADE REMINDER ────────────────────────────────────────
// A button that opens a small inline name box (window.prompt does not exist in the desktop app).
function AskName({ label, buttonStyle, placeholder, initial, okLabel, onSubmit }) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState("");
  const go = () => { const v = val.trim(); if (!v) return; onSubmit(v); setOpen(false); setVal(""); };
  if (!open) return <button type="button" onClick={() => { setVal(initial || ""); setOpen(true); }} style={buttonStyle}>{label}</button>;
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input autoFocus value={val} placeholder={placeholder} onChange={e => setVal(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") setOpen(false); }}
        style={{ background: C.panel, color: C.text, border: `1px solid ${C.accent}`, borderRadius: 8, padding: "6px 10px", fontSize: 12, fontFamily: "inherit", minWidth: 180 }} />
      <button type="button" onClick={go} style={{ background: C.accent, color: C.onAccent || C.bg, border: "none", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{okLabel || "Add"}</button>
      <button type="button" onClick={() => setOpen(false)} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
    </span>
  );
}

function StartScreen({ settings, entries, onOpen }) {
  const [mode, setMode] = useState("choose"); // choose | reminder
  const accounts = settings.propAccounts || [];
  const [acct, setAcct] = useState(settings.lastAccountId || accounts[0]?.id || "");
  const [showPlan, setShowPlan] = useState(false);
  const [ticked, setTicked] = useState({});
  const account = accounts.find(a => a.id === acct);
  const num = v => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : null; };
  const weak = (() => { try { return (JSON.parse(localStorage.getItem("psychology_profile") || "null") || {}).weakPoints || []; } catch { return []; } })();
  const rules = settings.disciplineRules || [];
  const limits = [
    ["Daily loss limit (yours)", goalVal(settings, "dailyLossLimit") ? `$${goalVal(settings, "dailyLossLimit")}` : null],
    ["Daily point target", goalVal(settings, "dailyPointTarget") ? `${goalVal(settings, "dailyPointTarget")} pts` : null],
    ["Max trades today", goalVal(settings, "maxTradesPerDay") ? String(goalVal(settings, "maxTradesPerDay")) : null],
    ["Default contracts", settings.defaultFuturesContracts ? String(settings.defaultFuturesContracts) : null],
    ...(account ? [
      [`${account.nickname}: daily loss limit`, num(account.dailyLossLimit) && (() => { const tk = new Date(); const k = `${tk.getFullYear()}-${String(tk.getMonth() + 1).padStart(2, "0")}-${String(tk.getDate()).padStart(2, "0")}`; const v = dailyLimitFor(account, entries || [], k); return v ? `$${Math.round(v * 100) / 100}${(account.dllMode || "usd") !== "usd" ? ` (${account.dailyLossLimit}%)` : ""}` : null; })()],
      [`${account.nickname}: max drawdown`, num(account.maxDrawdown) && `$${num(account.maxDrawdown)}`],
      [`${account.nickname}: max contracts`, (() => { const l = accountLimits(account); return l.mini ? `${l.mini} mini or ${l.micro} micro` : null; })()],
      [`${account.nickname}: account size`, num(account.size) && `$${Number(num(account.size)).toLocaleString("en-US")}`],
      [`${account.nickname}: profit target`, num(account.profitTarget) && `$${num(account.profitTarget)}`],
      [`${account.nickname}: most in one day (consistency ${num(account.consistencyPct)}%)`, num(account.consistencyPct) && num(account.profitTarget) && `$${Math.round(num(account.profitTarget) * num(account.consistencyPct)) / 100}`],
    ] : []),
  ].filter(r => r[1]);
  const box = { background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12, padding: 18, marginBottom: 14 };
  const head = { fontSize: 11, color: C.accent, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 10 };
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 900, background: C.bg, overflowY: "auto", fontFamily: "'DM Sans', sans-serif", color: C.text }}>
      <div style={{ maxWidth: 560, margin: "0 auto", padding: "40px 18px 60px" }}>
        <div style={{ fontWeight: 800, fontSize: 20, marginBottom: 24 }}><span style={{ color: C.accent }}>●</span> Trading Journal</div>
        {mode === "choose" ? (
          <div style={{ display: "grid", gap: 14 }}>
            <button onClick={() => setMode("reminder")} style={{ padding: "26px 20px", borderRadius: 14, border: `1px solid ${C.accent}`, background: C.accent + "14", color: C.accent, fontSize: 18, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Pre-trade reminder</button>
            <button onClick={onOpen} style={{ padding: "26px 20px", borderRadius: 14, border: `1px solid ${C.border}`, background: C.panel, color: C.text, fontSize: 18, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Open journal</button>
            <div style={{ fontSize: 12, color: C.muted, textAlign: "center" }}>You can turn this screen off in Settings, This app.</div>
          </div>
        ) : (
          <>
            {accounts.length > 0 && (
              <div style={box}>
                <div style={head}>Account today</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {accounts.map(a => (
                    <button key={a.id} onClick={() => setAcct(a.id)} style={{ padding: "8px 14px", borderRadius: 20, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                      border: `1px solid ${acct === a.id ? C.accent : C.border}`, background: acct === a.id ? C.accent + "18" : "transparent", color: acct === a.id ? C.accent : C.muted }}>{a.nickname || "Account"}</button>
                  ))}
                </div>
              </div>
            )}
            {limits.length > 0 && (
              <div style={box}>
                <div style={head}>Your limits</div>
                {limits.map(([k, v]) => (
                  <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: `1px solid ${C.border}`, fontSize: 14 }}>
                    <span style={{ color: C.muted }}>{k}</span><span style={{ fontFamily: "'DM Mono', monospace", fontWeight: 700 }}>{v}</span>
                  </div>
                ))}
              </div>
            )}
            {rules.length > 0 && (
              <div style={box}>
                <div style={head}>My rules</div>
                {rules.map(r => (
                  <label key={r.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "7px 0", fontSize: 14, cursor: "pointer" }}>
                    <input type="checkbox" checked={!!ticked[r.id]} onChange={() => setTicked(p => ({ ...p, [r.id]: !p[r.id] }))} style={{ marginTop: 3 }} />
                    <span style={{ color: ticked[r.id] ? C.muted : C.text }}>{r.label}</span>
                  </label>
                ))}
              </div>
            )}
            {weak.length > 0 && (
              <div style={box}>
                <div style={head}>My focus</div>
                {weak.slice(0, 4).map((w, i) => (
                  <div key={w.id || i} style={{ padding: "7px 0" }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>{w.label}</div>
                    {w.mantra && <div style={{ fontSize: 13, color: "#a78bfa", fontStyle: "italic", marginTop: 2 }}>"{w.mantra}"</div>}
                  </div>
                ))}
              </div>
            )}
            {settings.tradingPlanText && (
              <div style={box}>
                <button onClick={() => setShowPlan(v => !v)} style={{ background: "transparent", border: "none", color: C.text, fontFamily: "inherit", fontSize: 14, fontWeight: 700, cursor: "pointer", padding: 0, width: "100%", textAlign: "left", display: "flex", justifyContent: "space-between" }}>
                  <span>My trading plan</span><span style={{ color: C.muted }}>{showPlan ? "▲" : "▼"}</span>
                </button>
                {showPlan && <div style={{ marginTop: 10, fontSize: 13, lineHeight: 1.7, color: C.muted, whiteSpace: "pre-wrap" }}>{settings.tradingPlanText}</div>}
              </div>
            )}
            <button onClick={onOpen} style={{ width: "100%", padding: "16px", borderRadius: 12, border: "none", background: C.accent, color: C.onAccent, fontSize: 16, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Open journal</button>
          </>
        )}
      </div>
    </div>
  );
}

function EntryForm({ onSave, onCancel, settings, initialEntry, entries = [] }) {
  const formPhone = useMedia("(max-width: 900px)");
  const [entry, setEntry] = useState(() => {
    if (initialEntry) return { ...initialEntry };
    const b = blankEntry("", settings);
    const accts = settings.propAccounts || [];
    if (accts.length) b.accountId = (accts.find(a => a.id === settings.lastAccountId) || accts[0]).id;
    return b;
  });
  const [tab, setTab] = useState("manual");
  // Contracts / lot size start from what you used last time on that instrument (same account first), until you type your own.
  const lotTouched = useRef(!!initialEntry);
  const lastLotFor = (sym, acctId) => {
    const ok = entries.filter(e => e.instrument === sym && e.lotSize && parseFloat(e.lotSize) > 0 && e.id !== (initialEntry && initialEntry.id));
    const same = ok.filter(e => acctId && e.accountId === acctId);
    const pool = same.length ? same : ok;
    return pool.length ? String(pool.slice().sort((x, y) => String(y.dateTime || "").localeCompare(String(x.dateTime || "")))[0].lotSize) : "";
  };
  const pickLot = (p, sym, dflt) => (lotTouched.current && p.lotSize) ? p.lotSize : (lastLotFor(sym, p.accountId) || dflt);

  function set(k, v) { setEntry(p => ({ ...p, [k]: v })); }
  const saveReady = e => (e.timeIsClose && !e.exitDateTime ? { ...e, exitDateTime: e.dateTime } : e);   // only the close time is known: keep it as the close time


  return (
    <div style={{ maxWidth: 720, margin: "0 auto" }}>
      {tab === "manual" && (
        <div>

          {/* BigBtn component inline */}
          {(() => {
            const BB = ({ label, sub, active, colorKey, onClick }) => {
              const cols = {
                green: { bg:"rgba(0,229,160,0.12)", border:C.accent, color:C.accent },
                red:   { bg:"rgba(255,77,109,0.12)", border:C.loss,   color:C.loss   },
                blue:  { bg:"rgba(59,130,246,0.12)", border:"#3b82f6", color:"#3b82f6"},
              };
              const col = active ? cols[colorKey] : null;
              return (
                <button onClick={onClick} style={{
                  borderRadius: 10, padding: "14px 10px", fontSize: 14, fontWeight: 700,
                  border: `2px solid ${col ? col.border : C.border}`,
                  background: col ? col.bg : "transparent",
                  color: col ? col.color : C.muted,
                  cursor: "pointer", fontFamily: "inherit", transition: "all 0.15s",
                  textAlign: "center", lineHeight: 1.4, width: "100%",
                }}>
                  {label}
                  {sub && <div style={{ fontSize: 11, fontWeight: 400, marginTop: 2, opacity: 0.8 }}>{sub}</div>}
                </button>
              );
            };

            const SectionTitle = ({ children }) => (
              <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: "2px", marginBottom: 10, fontWeight: 600 }}>
                {children}
              </div>
            );

            const Divider = () => <div style={{ height: 1, background: C.border, margin: "20px 0" }} />;

            const curAcct = (settings.propAccounts || []).find(a => a.id === entry.accountId);
            const market = curAcct ? acctMarket(curAcct, entries) : "";
            const showForex = market !== "futures" || (!!entry.instrument && !futureInfo(entry.instrument));
            const showFutures = market !== "forex" || !!futureInfo(entry.instrument);
            const AutoStat = ({ label, val }) => {
              const num = parseFloat(val);
              const color = !val ? C.border : num >= 0 ? C.accent : C.loss;
              const borderCol = !val ? C.border : num >= 0 ? "rgba(0,229,160,0.3)" : "rgba(255,77,109,0.3)";
              return (
                <div>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>
                    {label} <span style={{ color: C.accent, fontSize: 9 }}>AUTO</span>
                  </div>
                  <div style={{
                    background: C.panel, border: `1px solid ${borderCol}`, borderRadius: 8,
                    padding: "12px 14px", fontSize: 18, fontWeight: 700, color,
                    fontFamily: "'DM Mono', monospace",
                  }}>{val || "—"}</div>
                </div>
              );
            };

            return (
              <>
                {/* Date & Time */}
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Date & Time</div>
                  {entry.timeIsClose && <div style={{ fontSize: 11, color: C.yellow, marginBottom: 6 }}>⚠ Add the open time. The broker file only had the time the trade <strong>closed</strong> ({String(entry.exitDateTime || entry.dateTime || "").slice(11, 16)}), which is saved under Close time below. Enter when you entered the trade and this note goes away. Until then the trade is placed on its close time.</div>}
                  <input type="datetime-local" value={entry.timeIsClose ? "" : entry.dateTime} onBlur={e => { if (entry.timeIsClose && e.target.value && e.target.value !== (initialEntry && initialEntry.dateTime)) set("timeIsClose", false); }} onChange={e => { if (entry.timeIsClose && !e.target.value) return; if (entry.timeIsClose && !entry.exitDateTime) set("exitDateTime", entry.dateTime); set("dateTime", e.target.value); if (entry.timeIsClose && e.target.value) set("timeIsClose", false); const s = sessionFromTime(e.target.value); if (s) set("session", s); }} style={inputStyle} />
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, margin: "10px 0 6px", fontWeight: 600 }}>Close time (optional)</div>
                  <input type="datetime-local" value={entry.exitDateTime || (entry.timeIsClose ? entry.dateTime : "") || ""} onChange={e => set("exitDateTime", e.target.value)} style={inputStyle} />
                </div>

                {(settings.propAccounts || []).length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    <SectionTitle>Account</SectionTitle>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {settings.propAccounts.filter(a => !a.closed || entry.accountId === a.id).map(a => {
                        const on = entry.accountId === a.id;
                        return (
                          <button key={a.id} onClick={() => set("accountId", on ? "" : a.id)} style={{ padding: "8px 14px", borderRadius: 20, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                            border: `1px solid ${on ? C.accent : C.border}`, background: on ? C.accent + "18" : "transparent", color: on ? C.accent : C.muted }}>{a.nickname || "Account"}</button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Instrument */}
                <div style={{ marginBottom: 16 }}>
                  <SectionTitle>Instrument</SectionTitle>
                  {showForex && <>
                  {showFutures && <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, margin: "0 0 6px", fontWeight: 600 }}>Forex</div>}
                  {(() => {
                    const cur = futureInfo(entry.instrument) ? "" : (entry.instrument === "Other" ? "" : (entry.instrument || ""));
                    const listed = ["US30", "XAUUSD", "EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD", "US500", "US100", "UK100", "GER40", "JP225", "USOIL", "UKOIL", "SILVER", "NATGAS", "BTCUSD", "ETHUSD"];
                    const pick = v => setEntry(p => ({ ...p, instrument: v, lotSize: v === "US30" ? pickLot(p, "US30", String(settings.defaultUS30Lots)) : v === "XAUUSD" ? pickLot(p, "XAUUSD", String(settings.defaultXAULots)) : (v ? pickLot(p, v, (p.instrument && !futureInfo(p.instrument) && p.instrument !== "US30" && p.instrument !== "XAUUSD") ? p.lotSize : "") : p.lotSize) }));
                    return (
                      <select value={cur} onChange={e => pick(e.target.value)} style={{ ...inputStyle, cursor: "pointer", border: `1px solid ${cur ? C.accent : C.border}`, background: C.bg, color: cur ? C.text : C.muted }}>
                        <option value="">— Select instrument —</option>
                        {cur && !listed.includes(cur) && <option value={cur}>{cur}</option>}
                        <optgroup label="Your usual">
                          <option value="US30">🇺🇸 US30</option><option value="XAUUSD">🥇 XAUUSD</option>
                        </optgroup>
                        <optgroup label="Major Forex">
                          <option>EURUSD</option><option>GBPUSD</option><option>USDJPY</option>
                          <option>USDCHF</option><option>AUDUSD</option><option>USDCAD</option><option>NZDUSD</option>
                        </optgroup>
                        <optgroup label="Other Indices">
                          <option>US500</option><option>US100</option><option>UK100</option>
                          <option>GER40</option><option>JP225</option>
                        </optgroup>
                        <optgroup label="Commodities">
                          <option>USOIL</option><option>UKOIL</option><option>SILVER</option><option>NATGAS</option>
                        </optgroup>
                        <optgroup label="Crypto">
                          <option>BTCUSD</option><option>ETHUSD</option>
                        </optgroup>
                      </select>
                    );
                  })()}
                  </>}
                  {showFutures && <>
                  {showForex && <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, margin: "12px 0 6px", fontWeight: 600 }}>Futures</div>}
                  {(() => {
                    const cur = futureInfo(entry.instrument)?.sym || "";
                    return (
                      <select value={cur} onChange={e => { const v = e.target.value; if (v) setEntry(p => ({ ...p, instrument: v, lotSize: pickLot(p, v, String(settings.defaultFuturesContracts || 1)) })); }}
                        style={{ ...inputStyle, cursor: "pointer", border: `1px solid ${cur ? C.accent : C.border}`, background: C.bg, color: cur ? C.text : C.muted }}>
                        <option value="">— Select contract —</option>
                        {FUTURES_TABLE.map(f => <option key={f.sym} value={f.sym}>{f.sym} · ${f.perPt}/pt</option>)}
                      </select>
                    );
                  })()}
                  </>}
                  {futureInfo(entry.instrument) && (
                    <div style={{ marginTop: 10 }}>
                      <input type="text" value={entry.contract || ""} onChange={e => set("contract", e.target.value.toUpperCase())}
                        placeholder={`Contract month. Left empty it is filled in from the date${entry.dateTime ? " (" + frontContract(futureInfo(entry.instrument).sym, entry.dateTime) + ")" : ""}`} style={inputStyle} />
                    </div>
                  )}
                </div>

                {/* Lot Size */}
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>{futureInfo(entry.instrument) ? "Contracts" + contractNoun(futureInfo(entry.instrument).sym) : "Lot Size"}</div>
                  <input
                    type="text" inputMode="decimal"
                    value={entry.lotSize}
                    onChange={e => { lotTouched.current = true; set("lotSize", e.target.value); }}
                    placeholder={entry.instrument === "XAUUSD" ? "e.g. 0.20" : "e.g. 10"}
                    style={inputStyle}
                  />
                  {entry.peakSize && entry.peakSize !== entry.lotSize && <div style={{ marginTop: 6, fontSize: 11, color: C.yellow, lineHeight: 1.5 }}>Scaled trade: {entry.lotSize} contracts were bought in total, never more than {entry.peakSize} held at once. The dollar result and commission use the total.</div>}
                  {entry.lotSize && entry.instrument && (() => {
                    const lots = parseFloat(entry.lotSize);
                    const perPt = lots * pipValuePerLot(entry.instrument, settings);
                    const fee = futuresFee(entry.instrument, lots);
                    return (
                      <div style={{ marginTop: 6, fontSize: 12, color: C.accent, fontFamily: "'DM Mono', monospace" }}>
                        ${perPt.toFixed(2)} per point &nbsp;·&nbsp;
                        100 pts = ${(perPt * 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                        {fee > 0 && <> &nbsp;·&nbsp; fees ${fee.toFixed(2)}</>}
                      </div>
                    );
                  })()}
                </div>

                {/* Direction */}
                <div style={{ marginBottom: 16 }}>
                  <SectionTitle>Trade Direction</SectionTitle>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <BB label="▲ BUY / Long"   active={entry.direction==="BUY"}  colorKey="green"
                      onClick={()=>setEntry(p=>({...p,direction:"BUY",...calcTradeNumbers(p.entryPrice,p.tpPrice,p.slPrice,p.exitPrice,"BUY")}))} />
                    <BB label="▼ SELL / Short" active={entry.direction==="SELL"} colorKey="red"
                      onClick={()=>setEntry(p=>({...p,direction:"SELL",...calcTradeNumbers(p.entryPrice,p.tpPrice,p.slPrice,p.exitPrice,"SELL")}))} />
                  </div>
                </div>

                {/* Session: set from the entry time */}
                <div style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <SectionTitle>Session</SectionTitle>
                  <span style={{ background: C.accentDim, color: C.accent, borderRadius: 8, padding: "6px 12px", fontSize: 13, fontWeight: 700 }}>{entry.session || "Set by the time above"}</span>
                  <span style={{ fontSize: 11, color: C.muted }}>Automatic, from your entry time (Eastern)</span>
                </div>

                <Divider />

                {/* Result */}
                <div style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <SectionTitle>Result</SectionTitle>
                  {entry.result && entry.exitPrice && entry.entryPrice && entry.direction && (
                    <div style={{ fontSize: 10, color: C.accent, fontFamily: "'DM Mono', monospace", letterSpacing: 1 }}>AUTO-DETECTED</div>
                  )}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <BB label="✓  WIN"  active={entry.result==="WIN"}  colorKey="green" onClick={()=>set("result","WIN")}  />
                    <BB label="✗  LOSS" active={entry.result==="LOSS"} colorKey="red"   onClick={()=>set("result","LOSS")} />
                  </div>
                </div>

                <Divider />

                {/* Prices */}
                <SectionTitle>Prices</SectionTitle>
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Entry Price</div>
                  <input value={entry.entryPrice} onChange={e=>{const v=e.target.value;setEntry(p=>({...p,entryPrice:v,...calcTradeNumbers(v,p.tpPrice,p.slPrice,p.exitPrice,p.direction)}));}} placeholder="e.g. 2310.50" style={inputStyle} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
                  <div>
                    <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Take Profit (TP)</div>
                    <input value={entry.tpPrice||""} onFocus={e => { if (entry.tpIsDefault) e.target.select(); }} onChange={e=>{const v=e.target.value;setEntry(p=>({...p,tpPrice:v,tpIsDefault:false,...calcTradeNumbers(p.entryPrice,v,p.slPrice,p.exitPrice,p.direction)}));}} placeholder="e.g. 2360.00" style={{ ...inputStyle, ...(entry.tpIsDefault ? { fontStyle: "italic", color: C.muted } : {}) }} />
                    {entry.tpIsDefault && <div style={{ fontSize: 11, color: C.yellow, marginTop: 4 }}>Default, not from your broker. Type the real one to replace it.</div>}
                  </div>
                  <div>
                    <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Stop Loss (SL)</div>
                    <input value={entry.slPrice||""} onFocus={e => { if (entry.slIsDefault) e.target.select(); }} onChange={e=>{const v=e.target.value;setEntry(p=>({...p,slPrice:v,slIsDefault:false,...calcTradeNumbers(p.entryPrice,p.tpPrice,v,p.exitPrice,p.direction)}));}} placeholder="e.g. 2295.00" style={{ ...inputStyle, ...(entry.slIsDefault ? { fontStyle: "italic", color: C.muted } : {}) }} />
                    {entry.slIsDefault && <div style={{ fontSize: 11, color: C.yellow, marginTop: 4 }}>Default, not from your broker. Type the real one to replace it.</div>}
                  </div>
                </div>
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Exit Price</div>
                  <input value={entry.exitPrice} onChange={e=>{const v=e.target.value;setEntry(p=>({...p,exitPrice:v,...calcTradeNumbers(p.entryPrice,p.tpPrice,p.slPrice,v,p.direction)}));}} placeholder="e.g. 2340.00" style={inputStyle} />
                </div>

                {/* Auto stats */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 12 }}>
                  <AutoStat label="Trade Pts"   val={entry.tradePipCount} />
                  <AutoStat label="Risk Pts"    val={entry.riskPips ? (parseFloat(entry.riskPips) > 0 ? String(-parseFloat(entry.riskPips)) : entry.riskPips) : ""} />
                  <AutoStat label="RR Ratio"    val={entry.rrRatio ? `1:${entry.rrRatio}` : ""} />
                </div>

                {/* P&L in dollars */}
                {entry.tradePipCount && entry.lotSize && entry.instrument && (() => {
                  const pts = parseFloat(entry.tradePipCount) || 0;
                  const signed = pts; // tradePipCount already signed
                  const dollar = entryDollars(entry, signed);
                  const color = dollar >= 0 ? C.accent : C.loss;
                  const borderColor = dollar >= 0 ? "rgba(0,229,160,0.3)" : "rgba(255,77,109,0.3)";
                  return (
                    <div style={{
                      background: dollar >= 0 ? "rgba(0,229,160,0.08)" : "rgba(255,77,109,0.08)",
                      border: `1px solid ${borderColor}`,
                      borderRadius: 10, padding: "14px 18px", marginBottom: 12,
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                    }}>
                      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, fontWeight: 600 }}>
                        Est. P&L <span style={{ color: C.accent, fontSize: 9 }}>AUTO</span>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 26, fontWeight: 700, fontFamily: "'DM Mono', monospace", color }}>
                          {fmtDollar(dollar)}
                        </div>
                        {futuresFee(entry.instrument, entry.lotSize) > 0 && (
                          <div style={{ fontSize: 11, color: C.muted, fontFamily: "'DM Mono', monospace", marginTop: 2 }}>
                            gross {fmtDollar(dollar + futuresFee(entry.instrument, entry.lotSize))} · fees −${futuresFee(entry.instrument, entry.lotSize).toFixed(2)} · net {fmtDollar(dollar)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <Divider />

                {/* After the exit: quick picks (old trades with a Continue / Reverse answer keep showing it) */}
                {entry.priceContinued ? (
                  <div style={{ marginBottom: 16 }}>
                    <SectionTitle>After Exit — Did Price…</SectionTitle>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <BB label="↗ Continue" sub="in my direction" active={entry.priceContinued==="continued"} colorKey="green" onClick={()=>set("priceContinued","continued")} />
                      <BB label="↙ Reverse"  sub="against me"      active={entry.priceContinued==="reversed"}  colorKey="red"   onClick={()=>set("priceContinued","reversed")} />
                    </div>
                  </div>
                ) : (
                  <>
                    {[
                      { key: "exitAfter", title: "After I exited, price…", opts: settings.exitAfterOptions?.length ? settings.exitAfterOptions : EXIT_AFTER_DEFAULT },
                      { key: "exitWhy",   title: "Why I exited",           opts: settings.exitWhyOptions?.length ? settings.exitWhyOptions : EXIT_WHY_DEFAULT },
                    ].map(g => (
                      <div key={g.key} style={{ marginBottom: 16 }}>
                        <SectionTitle>{g.title}</SectionTitle>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {g.opts.map(o => {
                            const on = entry[g.key] === o;
                            return (
                              <button key={o} onClick={() => set(g.key, on ? "" : o)} style={{
                                padding: "7px 13px", borderRadius: 20, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                                border: `1px solid ${on ? C.accent : C.border}`, background: on ? C.accent + "18" : "transparent", color: on ? C.accent : C.muted,
                              }}>{o}</button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </>
                )}

                <Divider />

                <FormFold title="Market read" hint="trend, structure, entry type, candle" total={5} done={[entry.htfTrend, entry.ltfTrend, entry.structureReason, entry.entryType, entry.candleReason].filter(Boolean).length} startOpen={!!(entry.htfTrend || entry.ltfTrend || entry.structureReason || entry.entryType || entry.candleReason)}>
                {/* HTF */}
                <SectionTitle>HTF Trend — 1hr / 4hr</SectionTitle>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 12 }}>
                  {["Bullish","Bearish","Ranging"].map(t => (
                    <BB key={t} label={t} active={entry.htfTrend===t} colorKey={t==="Bullish"?"green":t==="Bearish"?"red":"blue"} onClick={()=>set("htfTrend", entry.htfTrend===t?"":t)} />
                  ))}
                </div>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>HTF Notes</div>
                  <textarea value={entry.htfNotes} onChange={e=>set("htfNotes",e.target.value)} placeholder="Notes on higher timeframe…" style={{...textareaStyle,minHeight:60}}/>
                </div>

                {/* LTF */}
                <SectionTitle>LTF Trend — 5m / 15m</SectionTitle>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 12 }}>
                  {["Bullish","Bearish","Ranging"].map(t => (
                    <BB key={t} label={t} active={entry.ltfTrend===t} colorKey={t==="Bullish"?"green":t==="Bearish"?"red":"blue"} onClick={()=>set("ltfTrend", entry.ltfTrend===t?"":t)} />
                  ))}
                </div>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>LTF Notes</div>
                  <textarea value={entry.ltfNotes} onChange={e=>set("ltfNotes",e.target.value)} placeholder="Notes on lower timeframe…" style={{...textareaStyle,minHeight:60}}/>
                </div>

                <Divider />

                {/* Structure */}
                <div style={{ marginBottom: 14 }}>
                  <SectionTitle>Structure Reason</SectionTitle>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <BB label="Support"    active={entry.structureSupport}    colorKey="blue" onClick={()=>set("structureSupport",!entry.structureSupport)} />
                    <BB label="Resistance" active={entry.structureResistance} colorKey="blue" onClick={()=>set("structureResistance",!entry.structureResistance)} />
                  </div>
                </div>

                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Entry Type</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {["Retest","Breakout","Reversal"].map(t => (
                      <button key={t} onClick={() => set("entryType", entry.entryType === t ? "" : t)} style={{
                        flex: 1, padding: "10px 0", borderRadius: 8, fontSize: 13, fontWeight: 600,
                        cursor: "pointer", fontFamily: "inherit",
                        border: `1px solid ${entry.entryType === t ? C.accent : C.border}`,
                        background: entry.entryType === t ? C.accentDim : "transparent",
                        color: entry.entryType === t ? C.accent : C.muted,
                      }}>{t}</button>
                    ))}
                  </div>
                </div>

                <div style={{ marginBottom: 18 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 6, fontWeight: 600 }}>Candle Reason</div>
                  <select value={entry.candleReason||""} onChange={e=>set("candleReason",e.target.value)} style={{...inputStyle, cursor:"pointer", color: entry.candleReason ? C.text : C.muted}}>
                    <option value="">— Select pattern —</option>
                    <optgroup label="Single Candle">
                      <option>Bullish Engulfing</option>
                      <option>Bearish Engulfing</option>
                      <option>Hammer</option>
                      <option>Inverted Hammer</option>
                      <option>Shooting Star</option>
                      <option>Hanging Man</option>
                      <option>Doji</option>
                      <option>Dragonfly Doji</option>
                      <option>Gravestone Doji</option>
                      <option>Spinning Top</option>
                      <option>Marubozu (Bullish)</option>
                      <option>Marubozu (Bearish)</option>
                    </optgroup>
                    <optgroup label="Two Candle">
                      <option>Bullish Harami</option>
                      <option>Bearish Harami</option>
                      <option>Tweezer Bottom</option>
                      <option>Tweezer Top</option>
                      <option>Piercing Line</option>
                      <option>Dark Cloud Cover</option>
                      <option>Bullish Kicker</option>
                      <option>Bearish Kicker</option>
                    </optgroup>
                    <optgroup label="Three Candle">
                      <option>Morning Star</option>
                      <option>Evening Star</option>
                      <option>Three White Soldiers</option>
                      <option>Three Black Crows</option>
                      <option>Three Inside Up</option>
                      <option>Three Inside Down</option>
                      <option>Three Outside Up</option>
                      <option>Three Outside Down</option>
                      <option>Abandoned Baby (Bullish)</option>
                      <option>Abandoned Baby (Bearish)</option>
                    </optgroup>
                  </select>
                </div>
                </FormFold>

                <Divider />

                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>What Went Wrong?</div>
                  {(() => {
                    const tagList = (settings.mistakeTags && settings.mistakeTags.length) ? settings.mistakeTags : WRONG_CHIPS;
                    const cur = (entry.whatWentWrong||"").split(",").map(x => x.trim()).filter(Boolean);
                    const toggle = t => set("whatWentWrong", (cur.includes(t) ? cur.filter(x => x !== t) : [...cur, t]).join(", "));
                    return (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                        {tagList.map(t => {
                          const on = cur.includes(t);
                          return (
                            <button key={t} onClick={() => toggle(t)} style={{
                              padding: "6px 12px", borderRadius: 20, fontSize: 11, fontWeight: 600,
                              cursor: "pointer", fontFamily: "inherit", transition: "all 0.15s",
                              border: `1px solid ${on ? C.loss + "88" : C.border}`,
                              background: on ? C.loss + "18" : "transparent",
                              color: on ? C.loss : C.muted,
                            }}>{t}</button>
                          );
                        })}
                        <AskName label="+ New tag" placeholder="New tag, for example Hesitated" okLabel="Add tag" onSubmit={v => {
                          const name = v.replace(/,/g, "").trim(); if (!name) return;
                          window.dispatchEvent(new CustomEvent("tj-add-tag", { detail: name }));
                          if (!cur.includes(name)) set("whatWentWrong", [...cur, name].join(", "));
                        }} buttonStyle={{ padding: "6px 12px", borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                          border: `1px dashed ${C.border}`, background: "transparent", color: C.muted }} />
                      </div>
                    );
                  })()}
                  <textarea value={entry.whatWentWrong} onChange={e=>set("whatWentWrong",e.target.value)} placeholder="Add notes…" style={{...textareaStyle, marginTop: 0}}/>
                </div>
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>What Went Right?</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                    {(settings.rightTags && settings.rightTags.length ? settings.rightTags : RIGHT_CHIPS).map(t => {
                      const cur = (entry.whatWentRight||"").split(",").map(x => x.trim()).filter(Boolean);
                      const on = cur.includes(t);
                      return (
                        <button key={t} onClick={() => set("whatWentRight", (on ? cur.filter(x => x !== t) : [...cur, t]).join(", "))} style={{
                          padding: "6px 12px", borderRadius: 20, fontSize: 11, fontWeight: 600,
                          cursor: "pointer", fontFamily: "inherit", transition: "all 0.15s",
                          border: `1px solid ${on ? "#00e5a088" : C.border}`,
                          background: on ? "#00e5a018" : "transparent",
                          color: on ? "#00e5a0" : C.muted,
                        }}>{t}</button>
                      );
                    })}
                  </div>
                  <textarea value={entry.whatWentRight} onChange={e=>set("whatWentRight",e.target.value)} placeholder="Add notes…" style={{...textareaStyle, marginTop: 0}}/>
                </div>

                {/* Confluence Checklist — uses user-defined labels from settings */}
                {/* Confluence Checklist — uses confluenceList (V3) with legacy fallback */}
                {(() => {
                  const list = (settings.confluenceList && settings.confluenceList.length > 0)
                    ? settings.confluenceList
                    : [
                        { id: "c1", label: settings.confluence1 },
                        { id: "c2", label: settings.confluence2 },
                        { id: "c3", label: settings.confluence3 },
                      ].filter(c => c.label);
                  if (!list.length) return null;
                  return (
                    <div style={{ marginTop: 8, marginBottom: 18 }}>
                      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10, fontWeight: 600 }}>✅ Confluence Checklist</div>
                      <div style={{ fontSize: 11, color: C.muted, marginBottom: 12 }}>Check all confluences present before entry:</div>
                      {list.map(c => {
                        const checked = !!(entry.confluenceChecklist || {})[c.id];
                        return (
                          <button key={c.id} onClick={() => set("confluenceChecklist", { ...(entry.confluenceChecklist||{}), [c.id]: !checked })}
                            style={{ display: "flex", alignItems: "center", gap: 10, width: "100%",
                              background: checked ? C.accentDim : "transparent",
                              border: `1px solid ${checked ? C.accent+"55" : C.border}`,
                              borderRadius: 8, padding: "10px 14px", marginBottom: 8,
                              cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
                            <div style={{ width: 18, height: 18, borderRadius: 4,
                              border: `2px solid ${checked ? C.accent : C.muted}`,
                              background: checked ? C.accent : "transparent",
                              display: "flex", alignItems: "center", justifyContent: "center",
                              flexShrink: 0, fontSize: 11, color: C.bg, fontWeight: 700 }}>
                              {checked ? "✓" : ""}
                            </div>
                            <div style={{ flex: 1 }}>
                              <div style={{ fontSize: 13, color: checked ? C.text : C.muted, fontWeight: checked ? 600 : 400 }}>{c.label}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* V3 Discipline Rules — only for new trades (no old discipline score data) */}
                {(() => {
                  // For existing trades: use snapshotRules (locked at save time)
                  // For new trades: use current settings.disciplineRules
                  const formRules = (initialEntry && entry.snapshotRules?.length)
                    ? entry.snapshotRules
                    : (settings.disciplineRules || []);
                  if (!formRules.length || Object.values(entry.disciplineScore || {}).some(Boolean)) return null;
                  return (
                  <div style={{ marginTop: 8, marginBottom: 18 }}>
                    <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10, fontWeight: 600 }}>📋 Rule Compliance</div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                      <div style={{ fontSize: 11, color: C.muted }}>Did you follow each rule on this trade?</div>
                      <button type="button" onClick={() => { const cur = entry.tradeRules || {}; const all = { ...cur }; formRules.forEach(r => { if (all[r.id] === undefined) all[r.id] = true; }); set("tradeRules", all); }}
                        style={{ padding: "5px 12px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", background: C.accentDim, color: C.accent, border: `1px solid ${C.accent}55` }}>✓ All Yes</button>
                    </div>
                    {formRules.map(r => {
                      const val = (entry.tradeRules || {})[r.id]; // true=yes, false=no, undefined=unanswered
                      return (
                        <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, background: C.panel, borderRadius: 8, padding: "10px 14px", border: `1px solid ${C.border}` }}>
                          <div style={{ flex: 1, fontSize: 13, color: C.text }}>{r.label}</div>
                          <div style={{ display: "flex", gap: 6 }}>
                            {[true, false].map(v => (
                              <button key={String(v)} onClick={() => set("tradeRules", { ...(entry.tradeRules||{}), [r.id]: val === v ? undefined : v })}
                                style={{
                                  padding: "4px 12px", borderRadius: 6, fontSize: 12, fontWeight: 700,
                                  cursor: "pointer", fontFamily: "inherit",
                                  background: val === v ? (v ? C.accentDim : C.lossDim) : "transparent",
                                  color: val === v ? (v ? C.accent : C.loss) : C.muted,
                                  border: `1px solid ${val === v ? (v ? C.accent+"55" : C.loss+"55") : C.border}`,
                                }}>
                                {v ? "Yes" : "No"}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {/* Inline add rule for this trade only */}
                    <AddRuleInline onAdd={label => {
                      if (!label.trim()) return;
                      const newRule = { id: "custom_" + Date.now(), label: label.trim() };
                      set("snapshotRules", [...formRules, newRule]);
                    }} />
                  </div>
                  );
                })()}

                {/* Setup Grade — manual pill selector */}
                <div style={{ marginTop: 8, marginBottom: 18 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10, fontWeight: 600 }}>🏆 Setup Grade</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8 }}>
                    {[
                      { grade: "A+", color: C.accent, desc: settings.gradeAPlus },
                      { grade: "B+", color: "#f59e0b", desc: settings.gradeBPlus },
                      { grade: "C+", color: C.loss, desc: settings.gradeCPlus },
                      { grade: "F",  color: "#666",   desc: settings.gradeF },
                    ].map(({ grade, color, desc }) => {
                      const active = entry.setupGrade === grade;
                      return (
                        <button key={grade} onClick={() => set("setupGrade", active ? "" : grade)}
                          title={desc || ""}
                          style={{ borderRadius: 8, padding: "12px 6px", fontWeight: 700, fontSize: 18,
                            border: `2px solid ${active ? color : C.border}`,
                            background: active ? color + "22" : "transparent",
                            color: active ? color : C.muted,
                            cursor: "pointer", fontFamily: "'DM Mono', monospace", transition: "all 0.15s",
                            display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                          {grade}
                          {desc && <div style={{ fontSize: 9, fontWeight: 400, color: active ? color : C.muted, lineHeight: 1.3, textAlign: "center", maxWidth: 80 }}>{desc.slice(0, 30)}{desc.length > 30 ? "…" : ""}</div>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Discipline Score — legacy, only for old trades that already have score data */}
                {(initialEntry && Object.values(initialEntry.disciplineScore || {}).some(Boolean)) && <div style={{ marginTop: 8, marginBottom: 18 }}>
                  <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10, fontWeight: 600 }}>⭐ Discipline Score (Legacy)</div>
                  <div style={{ fontSize: 11, color: C.muted, marginBottom: 12 }}>Tick each rule you followed:</div>
                  {SCORE_RULES.filter(r => !r.hidden && r.key !== "stoppedConsecLoss" && r.key !== "noConsecLosses").map(r => {
                    const checked = !!(entry.disciplineScore || {})[r.key];
                    return (
                      <button key={r.key} onClick={() => set("disciplineScore", { ...(entry.disciplineScore||{}), [r.key]: !checked })}
                        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%",
                          background: checked ? C.accentDim : "transparent",
                          border: `1px solid ${checked ? C.accent+"55" : C.border}`,
                          borderRadius: 8, padding: "10px 14px", marginBottom: 8,
                          cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
                        <div style={{ width: 18, height: 18, borderRadius: 4,
                          border: `2px solid ${checked ? C.accent : C.muted}`,
                          background: checked ? C.accent : "transparent",
                          display: "flex", alignItems: "center", justifyContent: "center",
                          flexShrink: 0, fontSize: 11, color: C.bg, fontWeight: 700 }}>
                          {checked ? "✓" : ""}
                        </div>
                        <span style={{ fontSize: 13, color: checked ? C.text : C.muted, fontWeight: checked ? 600 : 400 }}>{r.label}</span>
                        <span style={{ marginLeft: "auto", fontSize: 12, color: checked ? C.accent : C.border, fontWeight: 700 }}>+1</span>
                      </button>
                    );
                  })}
                  {/* Either/or: B2B losses rule */}
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6, fontWeight: 600 }}>Back-to-Back Losses (+1 for either)</div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {[
                        { key: "stoppedConsecLoss", label: "Stopped after B2B losses" },
                        { key: "noConsecLosses",    label: "No B2B losses today" },
                      ].map(opt => {
                        const checked = !!(entry.disciplineScore||{})[opt.key];
                        const otherKey = opt.key === "stoppedConsecLoss" ? "noConsecLosses" : "stoppedConsecLoss";
                        return (
                          <button key={opt.key} onClick={() => set("disciplineScore", {
                            ...(entry.disciplineScore||{}),
                            [opt.key]: !checked,
                            [otherKey]: false,
                          })}
                            style={{ flex: 1, display: "flex", alignItems: "center", gap: 8,
                              background: checked ? C.accentDim : "transparent",
                              border: `1px solid ${checked ? C.accent+"55" : C.border}`,
                              borderRadius: 8, padding: "10px 10px", marginBottom: 0,
                              cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
                            <div style={{ width: 16, height: 16, borderRadius: 8,
                              border: `2px solid ${checked ? C.accent : C.muted}`,
                              background: checked ? C.accent : "transparent",
                              flexShrink: 0 }} />
                            <span style={{ fontSize: 12, color: checked ? C.text : C.muted, fontWeight: checked ? 600 : 400 }}>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {entry.disciplineScore && Object.values(entry.disciplineScore).some(Boolean) && (() => {
                    const pts = calcScore(entry.disciplineScore);
                    return (
                      <div style={{ marginTop: 4, padding: "10px 14px", borderRadius: 8,
                        background: C.panel, border: `1px solid ${C.border}`,
                        fontSize: 14, fontWeight: 700, textAlign: "center" }}>
                        Score: <span style={{ color: scoreColor(pts/6*100), fontSize: 18 }}>{pts}/6</span>
                      </div>
                    );
                  })()}
                </div>}

                {/* V3 Rule Compliance score display */}
                {!Object.values(entry.disciplineScore || {}).some(Boolean) && (() => {
                  const rules = (initialEntry && entry.snapshotRules?.length)
                    ? entry.snapshotRules
                    : (settings.disciplineRules || []);
                  if (!rules.length) return null;
                  const yes = rules.filter(r => (entry.tradeRules || {})[r.id] === true).length;
                  const answered = rules.filter(r => (entry.tradeRules || {})[r.id] !== undefined).length;
                  if (!answered) return null;
                  const pct = Math.round(yes / answered * 100);
                  return (
                    <div style={{ marginTop: 4, padding: "10px 14px", borderRadius: 8,
                      background: C.panel, border: `1px solid ${C.border}`,
                      fontSize: 14, fontWeight: 700, textAlign: "center", marginBottom: 18 }}>
                      Discipline Score: <span style={{ color: scoreColor(pct), fontSize: 18 }}>{yes}/{answered}</span>
                    </div>
                  );
                })()}
              </>
            );
          })()}

          {/* Screenshots section */}
          <FormFold title="Chart screenshots" hint="4 slots" total={4} done={(entry.screenshots || []).filter(x => x && x.data).length} startOpen={(entry.screenshots || []).some(x => x.data)}>
            <ScreenshotUploader screenshots={entry.screenshots} onChange={ss=>set("screenshots",ss)}/>
          </FormFold>

          {entry.linkedTradeId && (
            <div style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 10, padding: "12px 16px", marginBottom: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ fontSize: 12, color: C.muted, flex: 1, minWidth: 200, lineHeight: 1.5 }}>This trade is linked to another trade (an old feature that has been removed). Order imports now combine partial exits into one trade by themselves.</div>
              <button onClick={() => set("linkedTradeId", "")} style={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }}>Unlink</button>
            </div>
          )}

          {!formPhone && <div style={{ display: "flex", gap: 12 }}>
            <button onClick={()=>onSave(saveReady(entry))} style={{
              background: C.accent, color: C.bg, border: "none", borderRadius: 6,
              padding: "12px 32px", fontFamily: "'DM Mono', monospace", fontWeight: 700, fontSize: 13, cursor: "pointer",
            }}>Save Trade</button>
            <button onClick={onCancel} style={{
              background: "transparent", color: C.muted, border: `1px solid ${C.border}`,
              borderRadius: 6, padding: "12px 24px", fontFamily: "'DM Mono', monospace", fontSize: 13, cursor: "pointer",
            }}>Cancel</button>
          </div>}
        </div>
      )}
      {(tab === "manual" || initialEntry) && (
        <div style={{
          position: "sticky", bottom: 0, zIndex: 40, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between",
          background: C.panel, borderTop: `1px solid ${C.border}`, padding: "10px 12px max(10px, calc(env(safe-area-inset-bottom, 0px) - 10px))", margin: "16px -12px 0", boxShadow: "0 -6px 14px rgba(0,0,0,0.12)",
        }}>
          <button onClick={onCancel} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 18px", fontFamily: "'DM Mono', monospace", fontSize: 13, cursor: "pointer" }}>← Back</button>
          <button onClick={() => onSave(saveReady(entry))} style={{ background: C.accent, color: C.onAccent || C.bg, border: "none", borderRadius: 6, padding: "10px 26px", fontFamily: "'DM Mono', monospace", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Save Trade</button>
        </div>
      )}
    </div>
  );
}

// ── ANALYTICS ─────────────────────────────────────────────────────────────────
// Trade numbers: the position of a trade in date order (oldest = 1). The P&L curve and the Log use the same rule, so a trade has the same number in both, and the numbers renumber themselves when trades are added or deleted.
export const chronoCmp = (a, b) => String(a.dateTime || "").localeCompare(String(b.dateTime || "")) || String(a.id).localeCompare(String(b.id));
// Remembers where you were in Analytics, so coming back from the Log (after tapping a trade) lands on the same tab, account and month.
const _anMem = { sub: null, acct: "all", monthSel: "", navN: null };
function Analytics({ entries: allEntries, settings, onDrillDown, nav, hideTabs }) {
  const anNarrow = useMedia("(max-width: 700px)");
  const freshNav = !!(nav && nav.view === "analytics" && nav.key && nav.n !== _anMem.navN); // a new menu click beats the remembered tab
  const [sub, setSub] = useState(freshNav ? nav.key : (_anMem.sub || (nav && nav.view === "analytics" && nav.key) || "overview"));
  useEffect(() => { if (nav && nav.view === "analytics" && nav.key) { setSub(nav.key); } if (nav) _anMem.navN = nav.n; }, [nav && nav.n]);
  const [acct, setAcct] = useState(freshNav ? "all" : _anMem.acct);
  const [monthSel, setMonthSel] = useState(freshNav ? "" : _anMem.monthSel);
  useEffect(() => { _anMem.sub = sub; _anMem.acct = acct; _anMem.monthSel = monthSel; }, [sub, acct, monthSel]);
  const scoreData = useMemo(() => computeScores(allEntries, settings), [allEntries, settings]);
  const acctList = settings?.propAccounts || [];
  const entries = acct === "all" ? allEntries : allEntries.filter(e => (acct === "none" ? !e.accountId : e.accountId === acct));

  // Helper: navigate to log with filtered entries
  function drillDown(label, filterFn) {
    if (!onDrillDown) return;
    const ids = entries.filter(filterFn).map(e => e.id);
    onDrillDown({ label, ids });
  }

  const SUB_TABS = [
    ["overview",  "Overview"],
    ["pnl",       "P&L Curve"],
    ["sessions",  "Sessions"],
    ["timeofday", "Time of Day"],
    ["winloss",   "Win / Loss"],
    ["setups",    "Setups"],
    ["grades",    "Setup Grades"],
    ["rscore",    "R & Score"],
    ["rules",     "Rule Following"],
    ["debriefs",  "Debrief vs Results"],
    ["monthly",   "Monthly"],
    ["edge",      "Edge Check"],
    ["mistakes",  "Mistakes"],
    ["tilt",      "Tilt"],
  ];

  const TabBar = () => (
    <div>
    {acctList.length > 0 && (
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: C.muted }}>Account</span>
        <select value={acct} onChange={e => setAcct(e.target.value)} style={{ ...inputStyle, width: "auto", minWidth: 170 }}>
          <option value="all">All accounts</option>
          {acctList.map(a => <option key={a.id} value={a.id}>{(a.nickname || "Account") + (a.closed ? " (closed)" : "")}</option>)}
          <option value="none">No account</option>
        </select>
        <span style={{ fontSize: 11, color: C.muted }}>Applies to every tab here except Accounts, which always lists them all.</span>
      </div>
    )}
    <div style={{
      display: hideTabs ? "none" : "flex", gap: 6, marginBottom: 24, flexWrap: "wrap",
    }}>
      {SUB_TABS.map(([key, label]) => (
        <button key={key} onClick={() => setSub(key)} style={{
          background: sub === key ? C.accent : C.panel,
          color: sub === key ? C.bg : C.muted,
          border: `1px solid ${sub === key ? C.accent : C.border}`,
          borderRadius: 20, padding: "7px 18px", cursor: "pointer",
          fontFamily: "'DM Sans', sans-serif", fontWeight: 700, fontSize: 13,
          transition: "all 0.15s",
        }}>{label}</button>
      ))}
    </div>
    </div>
  );

  if (entries.length === 0) return (
    <div>
      <TabBar />
      <div style={{ textAlign: "center", color: C.muted, padding: "80px 0" }}>No trades yet — log some trades to see analytics.</div>
    </div>
  );

  // ── Derived data ──
  // Exclude child (partial) trades from win rate so partials don't skew stats
  const deduped = entries.filter(e => !e.linkedTradeId);
  const wins   = deduped.filter(e => e.result === "WIN");
  const losses = deduped.filter(e => e.result === "LOSS");
  const winRate = pct(wins.length, deduped.length);

  const totalDollars = entries.reduce((s, e) => {
    return s + entryDollars(e, parseFloat(e.tradePipCount) || 0);
  }, 0);

  const avgWin = wins.length ? wins.reduce((s, e) => {
    return s + entryDollars(e, parseFloat(e.tradePipCount) || 0);
  }, 0) / wins.length : 0;

  const avgLoss = losses.length ? Math.abs(losses.reduce((s, e) => {
    return s + entryDollars(e, parseFloat(e.tradePipCount) || 0);
  }, 0) / losses.length) : 0;

  const avgRR = entries.filter(e => e.rrRatio).reduce((s, e, _, a) =>
    s + parseFloat(e.rrRatio) / a.length, 0);

  let running = 0;
  const entriesChrono = entries.slice().sort(chronoCmp);
  const pnlCurve = entriesChrono.map((e, i) => {
    const tradePnl = Math.round(entryDollars(e, parseFloat(e.tradePipCount) || 0));
    running += tradePnl;
    return { trade: i + 1, dollars: Math.round(running), tradePnl, date: (e.dateTime || "").slice(5, 10) };
  });

  const sessList = entries.some(e => e.session === "London/NY Overlap") ? [...SESSIONS, "London/NY Overlap"] : SESSIONS;
  const sessionData = sessList.map(s => ({
    name: sessLabel(s),
    wins: entries.filter(e => e.session === s && e.result === "WIN").length,
    losses: entries.filter(e => e.session === s && e.result === "LOSS").length,
    pnl: Math.round(entries.filter(e => e.session === s).reduce((sum, e) => {
      return sum + entryDollars(e, parseFloat(e.tradePipCount) || 0);
    }, 0)),
  })).filter(s => s.wins + s.losses > 0);

  // ── Time of Day periods ──────────────────────────────────────────────────────
  const TIME_PERIODS = [
    { label: "Asia Pre",     start: "18:00", end: "19:00" },
    { label: "Asia Open",    start: "19:00", end: "22:00" },
    { label: "Asia Mid",     start: "22:00", end: "01:00" },
    { label: "London Pre",   start: "01:00", end: "03:00" },
    { label: "London Open",  start: "03:00", end: "05:00" },
    { label: "London Mid",   start: "05:00", end: "08:00" },
    { label: "NY Pre",       start: "08:00", end: "09:30" },
    { label: "NY Open",      start: "09:30", end: "10:30" },
    { label: "NY Mid",       start: "10:30", end: "12:00" },
    { label: "NY Lunch",     start: "12:00", end: "13:30" },
    { label: "NY Afternoon", start: "13:30", end: "15:00" },
    { label: "NY EOD",       start: "15:00", end: "17:00" },
  ];

  function timeToMins(t) {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  }

  function entryPeriod(entry) {
    if (!entry.dateTime) return null;
    const timeStr = entry.dateTime.slice(11, 16); // "HH:MM"
    if (!timeStr) return null;
    const mins = timeToMins(timeStr);
    for (const p of TIME_PERIODS) {
      const s = timeToMins(p.start);
      const e = timeToMins(p.end);
      // Handle overnight periods (e.g. 22:00 - 01:00)
      if (s > e) {
        if (mins >= s || mins < e) return p.label;
      } else {
        if (mins >= s && mins < e) return p.label;
      }
    }
    return null;
  }

  const periodData = TIME_PERIODS.map(p => {
    const periodEntries = entries.filter(e => entryPeriod(e) === p.label);
    const wins   = periodEntries.filter(e => e.result === "WIN").length;
    const losses = periodEntries.filter(e => e.result === "LOSS").length;
    const pnl    = Math.round(periodEntries.reduce((s, e) => s + entryDollars(e, parseFloat(e.tradePipCount) || 0), 0));
    return { name: p.label, range: `${p.start}–${p.end}`, wins, losses, total: wins + losses, pnl, winRate: pct(wins, wins + losses) };
  }).filter(p => p.total > 0);

  const _instCount = {}; entries.forEach(e => { const n = e.instrument || "Other"; _instCount[n] = (_instCount[n] || 0) + 1; });
  const instrData = Object.keys(_instCount).sort((a, b) => _instCount[b] - _instCount[a] || a.localeCompare(b)).map(inst => ({
    name: inst,
    wins: entries.filter(e => (e.instrument || "Other") === inst && e.result === "WIN").length,
    losses: entries.filter(e => (e.instrument || "Other") === inst && e.result === "LOSS").length,
    pnl: Math.round(entries.filter(e => (e.instrument || "Other") === inst).reduce((sum, e) => {
      return sum + entryDollars(e, parseFloat(e.tradePipCount) || 0);
    }, 0)),
    total: entries.filter(e => (e.instrument || "Other") === inst).length,
  })).filter(i => i.total > 0);

  const candleFreq = {};
  entries.forEach(e => { if (e.candleReason) candleFreq[e.candleReason] = (candleFreq[e.candleReason] || 0) + 1; });
  const candleData = Object.entries(candleFreq).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

  const entryTypeFreq = {};
  entries.forEach(e => { if (e.entryType) entryTypeFreq[e.entryType] = (entryTypeFreq[e.entryType] || 0) + 1; });
  const entryTypeData = Object.entries(entryTypeFreq).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

  const dirData = ["BUY", "SELL"].map(d => ({
    name: d,
    wins: entries.filter(e => e.direction === d && e.result === "WIN").length,
    losses: entries.filter(e => e.direction === d && e.result === "LOSS").length,
    total: entries.filter(e => e.direction === d).length,
  })).filter(d => d.total > 0);

  // Setup grade analytics
  const gradeStats = ["A+", "B+", "C+", "F"].map(grade => {
    const graded = entries.filter(e => {
      const cnt = 0; // unused - using getEntryGrade below
      const g = getEntryGrade(e);
      {/* cnt unused */}
      return g === grade;
    });
    const wins   = graded.filter(e => e.result === "WIN");
    const losses = graded.filter(e => e.result === "LOSS");
    const pnl    = graded.reduce((s,e) => {
      return s + entryDollars(e, parseFloat(e.tradePipCount)||0);
    }, 0);
    const avgRR  = wins.length ? wins.reduce((s,e) => s + (parseFloat(e.rrRatio)||0), 0) / wins.length : 0;
    const winRate = graded.length ? Math.round(wins.length / graded.length * 100) : 0;
    return { grade, total: graded.length, wins: wins.length, losses: losses.length, winRate, pnl, avgRR };
  }).filter(g => g.total > 0);

  const gradeColor = g => g==="A+"?C.accent:g==="B+"?"#f59e0b":g==="C+"?C.loss:"#555";

  // Stop words to filter out
  const STOP_WORDS = new Set(["that","this","with","from","have","been","were","they","then","when","just","into","back","also","more","some","than","over","your","will","went","give","exit","what","made","felt","felt","could","would","should","trade","price","took","took","make","came","want","need","move","wait","lost","gain","felt","does","like","know","into","only","even","much","such","well","very","didnt","wasnt","wasnt","couldnt","shouldnt","wouldnt","against","still"]);
  
  function extractPhrases(text) {
    if (!text) return [];
    // Split by sentence/clause boundaries
    return text.split(/[.,;!?]/)
      .map(s => s.trim())
      .filter(s => s.length > 8 && s.length < 80)
      .map(s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
  }

  function extractKeyTerms(texts) {
    const freq = {};
    texts.forEach(text => {
      if (!text) return;
      // Extract 2-3 word meaningful phrases
      const words = text.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(w => w.length > 3 && !STOP_WORDS.has(w));
      // Single meaningful words
      words.forEach(w => { freq[w] = (freq[w] || 0) + 1; });
      // Bigrams from original (capitalised for display)
      const origWords = text.replace(/[^a-zA-Z\s]/g, " ").split(/\s+/).filter(w => w.length > 2);
      for (let i = 0; i < origWords.length - 1; i++) {
        const a = origWords[i].toLowerCase(), b = origWords[i+1].toLowerCase();
        if (!STOP_WORDS.has(a) && !STOP_WORDS.has(b) && a.length > 3 && b.length > 3) {
          const phrase = origWords[i] + " " + origWords[i+1];
          freq[phrase] = (freq[phrase] || 0) + 0.5;
        }
      }
    });
    return Object.entries(freq)
      .filter(([k, v]) => v >= 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([word, count]) => ({ word, count: Math.round(count) }));
  }

  // Extract only chip tags (comma-separated known items), not free-text notes
  const knownChips = new Set([...KNOWN_CHIPS, ...(settings?.mistakeTags || []), ...(settings?.rightTags || []), ...(settings?.retiredTags || [])]);
  const extractChips = (text) => (text||"").split(",").map(s=>s.trim()).filter(s => knownChips.has(s));
  // Cost of each mistake tag = P&L of every trade that carries it
  const wrongTagSet = new Set([...WRONG_CHIPS, ...(settings?.mistakeTags || []), ...(settings?.retiredTags || [])]);
  const tradeDollars = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
  const tagCost = [...wrongTagSet].map(tag => {
    const ts = entries.filter(e => (e.whatWentWrong||"").split(",").map(x => x.trim()).includes(tag));
    const total = ts.reduce((sum, e) => sum + tradeDollars(e), 0);
    return { tag, count: ts.length, total, avg: ts.length ? total / ts.length : 0 };
  }).filter(r => r.count > 0).sort((a, b) => a.total - b.total);
  // Prop accounts
  const acctStats = (settings?.propAccounts || []).map(a => {
    const ts = allEntries.filter(e => e.accountId === a.id).slice().sort((x, y) => (x.dateTime || "").localeCompare(y.dateTime || ""));
    const perDay = {}; let cum = 0, peak = 0, dd = 0, overContracts = 0;
    ts.forEach(e => {
      const m = tradeDollars(e); cum += m; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum);
      const d = dayOf(e); perDay[d] = (perDay[d] || 0) + m;
      if (overAccountMax(e, a)) overContracts++;
    });
    const days = Object.entries(perDay);
    const lim = parseFloat(a.dailyLossLimit) > 0 ? parseFloat(a.dailyLossLimit) : 0;
    const best = days.length ? Math.max(...days.map(x => x[1])) : 0;
    const todayKey = tradeDayNow();
    const today = perDay[todayKey] || 0;
    return { a, best, today, n: ts.length, net: cum, dd, worst: days.length ? Math.min(...days.map(x => x[1])) : 0, overLimitDays: lim ? days.filter(x => { const l = dailyLimitFor(a, allEntries, x[0]); return l && x[1] <= -l; }).map(x => x[0]) : [], overContracts };
  });
  // Tilt / overtrading
  const tiltDays = detectTilt(entries, settingsForAccount(settings, acctList.find(x => x.id === acct), allEntries));
  const tiltFlagged = tiltDays.filter(d => d.flags.length > 0);
  const tiltCounts = {};
  tiltFlagged.forEach(d => new Set(d.flags.map(f => f.code)).forEach(c => { tiltCounts[c] = (tiltCounts[c] || 0) + 1; }));
  const flaggedIds = new Set(tiltFlagged.flatMap(d => d.flags.map(f => f.tradeId).filter(Boolean)));
  const flaggedTrades = entries.filter(e => flaggedIds.has(e.id));
  const otherTrades = entries.filter(e => !flaggedIds.has(e.id));
  const sumD = arr => arr.reduce((t, e) => t + tradeDollars(e), 0);
  const psychPoints = (() => { try { return (JSON.parse(localStorage.getItem("psychology_profile") || "null") || {}).weakPoints || []; } catch { return []; } })();
  const TILT_NAMES = { over: "Over your daily trade cap", quick: "Quick re-entry after a loss", size: "Bigger size after a loss", streak: "Traded after hitting your losing-streak limit", limit: "Traded past the daily loss limit", dtarget: "Traded past the daily point target", dprofit: "Traded past the daily profit target", dpl: "Traded past the daily point loss limit", wlimit: "Traded past the weekly loss limit", wprofit: "Traded past the weekly profit target", wtarget: "Traded past the weekly point target", wpl: "Traded past the weekly point loss limit", wover: "Over your weekly trade cap", wstreak: "Traded after a win streak", bigloss: "Lost more than your max on one trade", lowrules: "Followed fewer rules than your minimum" };
  // Exit patterns (quick picks)
  const groupBy = key => {
    const m = new Map();
    entries.forEach(e => { const v = e[key]; if (!v) return; if (!m.has(v)) m.set(v, { label: v, n: 0, pnl: 0 }); const r = m.get(v); r.n++; r.pnl += tradeDollars(e); });
    return [...m.values()].sort((a, b) => b.n - a.n);
  };
  const exitAfterStats = groupBy("exitAfter");
  const exitWhyStats = groupBy("exitWhy");
  // Debrief quick picks across every saved daily debrief
  const debriefPickStats = (() => {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith("debrief_")) continue;
        const d = JSON.parse(localStorage.getItem(k) || "{}");
        Object.entries(d.coachingPick || {}).forEach(([q, v]) => { if (!v) return; out[q] = out[q] || {}; out[q][v] = (out[q][v] || 0) + 1; });
      }
    } catch {}
    return out;
  })();
  const DEBRIEF_Q_LABELS = { q1: "Urge to deviate from the plan", q2: "Cut a winner early", q3: "Hesitated on a setup", q4: "Trade I can't justify" };
  // Rule stats: P&L on trades where each rule was followed vs broken (only trades where you answered the rule)
  const ruleStats = (() => {
    const map = new Map();
    entries.forEach(e => {
      const rules = e.snapshotRules?.length ? e.snapshotRules : (settings?.disciplineRules || []);
      rules.forEach(r => {
        const v = (e.tradeRules || {})[r.id];
        if (v === undefined || !r.label) return;
        if (!map.has(r.id)) map.set(r.id, { label: r.label, yes: { n: 0, pnl: 0 }, no: { n: 0, pnl: 0 } });
        const side = v === true ? map.get(r.id).yes : map.get(r.id).no;
        side.n++; side.pnl += tradeDollars(e);
      });
    });
    return [...map.values()].filter(r => r.yes.n + r.no.n > 0).sort((a, b) => (b.no.n) - (a.no.n));
  })();
  const lossTexts = losses.flatMap(e => extractChips(e.whatWentWrong));
  const winTexts  = wins.flatMap(e => extractChips(e.whatWentRight));
  // Count chip occurrences directly
  const countChips = (arr) => {
    const freq = {};
    arr.forEach(chip => { freq[chip] = (freq[chip]||0) + 1; });
    return Object.entries(freq).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([word,count])=>({word,count}));
  };
  const topLossReasons = countChips(lossTexts);
  const topWinReasons  = countChips(winTexts);
  
  // Raw phrases for display
  const lossPhrases = losses.flatMap(e => extractPhrases(e.whatWentWrong));
  const winPhrases  = wins.flatMap(e => extractPhrases(e.whatWentRight));

  const COLORS = [C.accent, "#3b82f6", C.yellow, "#a78bfa", "#fb923c", "#34d399"];

  const Card = ({ title, children, full, onClick, style: cardStyle }) => (
    <div onClick={onClick} style={{
      background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12,
      padding: 20, gridColumn: full ? "1 / -1" : undefined,
      ...(onClick ? { cursor: "pointer", transition: "border-color 0.15s" } : {}),
      ...cardStyle,
    }}
      onMouseEnter={onClick ? (el => el.currentTarget.style.borderColor = C.accent + "88") : undefined}
      onMouseLeave={onClick ? (el => el.currentTarget.style.borderColor = C.border) : undefined}
    >
      <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 16, fontWeight: 600 }}>{title}</div>
      {children}
    </div>
  );

  const StatRow = ({ label, val, color }) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `1px solid ${C.border}` }}>
      <span style={{ fontSize: 13, color: C.muted }}>{label}</span>
      <span style={{ fontSize: 15, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: color || C.text }}>{val}</span>
    </div>
  );

  const chartStyle = { background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 11 };
  const tooltipProps = {
    contentStyle: chartStyle,
    labelStyle: { color: C.text, fontWeight: 700, marginBottom: 2 },
    itemStyle: { color: C.muted },
  };

  // ── Views ──
  const views = {

    overview: (
      <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
        <Card title="Performance Summary" full>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(max(230px, 45%), 1fr))", columnGap: 28, rowGap: 0 }}>
            <StatRow label="Total Trades" val={entries.length} />
            <StatRow label="Win Rate" val={`${winRate}%`} color={winRate >= 50 ? C.accent : C.loss} />
            <StatRow label="Net P&L" val={fmtDollar(totalDollars)} color={totalDollars >= 0 ? C.accent : C.loss} />
            <StatRow label="Wins / Losses" val={`${wins.length} / ${losses.length}`} />
            <StatRow label="Avg Win" val={fmtDollar(avgWin)} color={C.accent} />
            <StatRow label="Avg Loss" val={fmtDollar(avgLoss)} color={C.loss} />
            <StatRow label="Avg RR" val={avgRR ? `1 : ${fmt(avgRR)}` : "—"} />
            <StatRow label="Profit Factor" val={avgLoss > 0 ? fmt(avgWin / avgLoss) : "—"} color={C.accent} />
          </div>
        </Card>

        {instrData.map(inst => (
          <Card key={inst.name} title={`${inst.name} Breakdown`} onClick={() => drillDown(`${inst.name} trades`, x => (x.instrument || "Other") === inst.name)}>
            <StatRow label="Trades" val={inst.total} />
            <StatRow label="Win Rate" val={`${pct(inst.wins, inst.total)}%`} color={pct(inst.wins, inst.total) >= 50 ? C.accent : C.loss} />
            <StatRow label="Net P&L" val={fmtDollar(inst.pnl)} color={inst.pnl >= 0 ? C.accent : C.loss} />
            <StatRow label="W / L" val={`${inst.wins} / ${inst.losses}`} />
          </Card>
        ))}

        {dirData.map(d => (
          <Card key={d.name} title={`${d.name === "BUY" ? "▲ BUY" : "▼ SELL"} Breakdown`} onClick={() => drillDown(`${d.name} trades`, x => x.direction === d.name)}>
            <StatRow label="Trades" val={d.total} />
            <StatRow label="Win Rate" val={`${pct(d.wins, d.total)}%`} color={pct(d.wins, d.total) >= 50 ? C.accent : C.loss} />
            <StatRow label="W / L" val={`${d.wins} / ${d.losses}`} />
          </Card>
        ))}
      </div>
    ),

    pnl: (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Card title="Cumulative P&L Over Time" full>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={pnlCurve} onClick={(d) => { if (d?.activePayload?.[0]) { const idx = d.activePayload[0].payload.trade - 1; const e = entriesChrono[idx]; if (e) drillDown(`Trade #${idx+1} — ${e.instrument} ${e.result}`, x => x.id === e.id); } }} style={{ cursor: "pointer" }}>
              <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
              <XAxis dataKey="trade" stroke={C.muted} tick={{ fontSize: 10 }} label={{ value: "Trade # (click to view)", position: "insideBottom", offset: -2, fill: C.muted, fontSize: 11 }} />
              <YAxis stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => `$${v}`} />
              <Tooltip {...tooltipProps} formatter={v => [fmtDollar(v), "P&L"]} labelFormatter={l => `Trade #${l} — click to view`} />
              <Line type="monotone" dataKey="dollars" stroke={C.accent} strokeWidth={2.5} dot={{ fill: C.accent, r: 3 }} activeDot={{ r: 6, cursor: "pointer" }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Trade-by-Trade P&L" full>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={pnlCurve} onClick={(d) => { if (d?.activePayload?.[0]) { const idx = d.activePayload[0].payload.trade - 1; const e = entriesChrono[idx]; if (e) drillDown(`Trade #${idx+1} — ${e.instrument} ${e.result}`, x => x.id === e.id); } }} style={{ cursor: "pointer" }}>
              <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
              <XAxis dataKey="trade" stroke={C.muted} tick={{ fontSize: 10 }} />
              <YAxis stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => `$${v}`} />
              <Tooltip {...tooltipProps} formatter={(v) => [fmtDollar(v), "Trade P&L — click to view"]} labelFormatter={l => `Trade #${l}`} />
              <Bar dataKey="tradePnl" radius={[3, 3, 0, 0]}>
                {pnlCurve.map((entry, i) => (
                  <Cell key={i} fill={entry.tradePnl >= 0 ? C.accent : C.loss} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>
    ),

    sessions: (
      <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
        <Card title="Session Wins vs Losses (click to filter)" full>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={sessionData} style={{ cursor: "pointer" }} onClick={(d) => { if (d?.activeLabel) { const sess = d.activeLabel; const fullSess = sessList.find(s => sessLabel(s) === sess) || sess; drillDown(`${sess} trades`, x => x.session === fullSess); } }}>
              <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
              <XAxis dataKey="name" stroke={C.muted} tick={{ fontSize: 11 }} />
              <YAxis stroke={C.muted} tick={{ fontSize: 10 }} />
              <Tooltip {...tooltipProps} formatter={(v, name) => [`${v} trades — click to view`, name]} />
              <Bar dataKey="wins" name="Wins" fill={C.accent} radius={[3, 3, 0, 0]} />
              <Bar dataKey="losses" name="Losses" fill={C.loss} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Session P&L (click to filter)" full>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={sessionData} onClick={(d) => { if (d?.activeLabel) { const sess = d.activeLabel; const fullSess = sessList.find(s => sessLabel(s) === sess) || sess; drillDown(`${sess} trades`, x => x.session === fullSess); } }} style={{ cursor: "pointer" }}>
              <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
              <XAxis dataKey="name" stroke={C.muted} tick={{ fontSize: 11 }} />
              <YAxis stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => `$${v}`} />
              <Tooltip {...tooltipProps} formatter={(v, name) => [fmtDollar(v) + " — click to view", "P&L"]} labelFormatter={label => `Session: ${label}`} />
              <Bar dataKey="pnl" radius={[3, 3, 0, 0]}>
                {sessionData.map((s, i) => <Cell key={i} fill={s.pnl >= 0 ? C.accent : C.loss} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
        {sessionData.map(s => (
          <Card key={s.name} title={s.name} onClick={() => { const fullSess = sessList.find(x => sessLabel(x) === s.name) || s.name; drillDown(`${s.name} trades`, x => x.session === fullSess); }}>
            <StatRow label="Win Rate" val={`${pct(s.wins, s.wins + s.losses)}%`} color={pct(s.wins, s.wins + s.losses) >= 50 ? C.accent : C.loss} />
            <StatRow label="Trades" val={s.wins + s.losses} />
            <StatRow label="Net P&L" val={fmtDollar(s.pnl)} color={s.pnl >= 0 ? C.accent : C.loss} />
            <StatRow label="W / L" val={`${s.wins} / ${s.losses}`} />
          </Card>
        ))}
      </div>
    ),

    get rscore() { return (() => {
      const rep = rReport(entries, scoreData.dollars);
      const f1 = v => v == null ? "—" : (v >= 0 ? "+" : "") + (Math.round(v * 100) / 100);
      const Table = ({ head, rows }) => (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr>{head.map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", color: C.muted, fontWeight: 600, fontSize: 11, padding: "6px 8px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r2, ri) => <tr key={ri}>{r2.map((c, i) => <td key={i} style={{ textAlign: i ? "right" : "left", padding: "7px 8px", borderBottom: `1px solid ${C.border}`, fontFamily: i ? "'DM Mono', monospace" : "inherit", color: c && c.color ? c.color : C.text, whiteSpace: "nowrap" }}>{c && c.v !== undefined ? c.v : c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      const scored = entries.map(e => ({ e, s: scoreData.byId[e.id] })).filter(x => x.s);
      const complete = scored.filter(x => !x.s.partial);
      const avgScore = scored.length ? Math.round(scored.reduce((s, x) => s + x.s.score, 0) / scored.length) : null;
      const sortedS = complete.slice().sort((x, y) => y.s.score - x.s.score);
      const rowOf = x => `${(x.e.dateTime || "").slice(0, 10)} ${x.e.instrument || ""} · ${x.s.score}`;
      return (
        <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
          <Card title="Results in R" full>
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, marginBottom: 10 }}>R compares each result with what you risked: 1R is the distance from your entry to your saved stop. +2R means you made twice what you risked, -1R means a full stop-out. Partial exits count as one trade (total result divided by total risk).</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(max(230px, 45%), 1fr))", columnGap: 28 }}>
              <StatRow label="Trades with a stop price" val={`${rep.withR} of ${rep.count}`} />
              <StatRow label="Average R per trade" val={f1(rep.avgR) + (rep.avgR == null ? "" : "R")} color={rep.avgR == null ? C.text : rep.avgR >= 0 ? C.accent : C.loss} />
              <StatRow label="Average winner" val={f1(rep.avgWinR) + (rep.avgWinR == null ? "" : "R")} color={C.accent} />
              <StatRow label="Average loser" val={f1(rep.avgLossR) + (rep.avgLossR == null ? "" : "R")} color={C.loss} />
              <StatRow label="Total R" val={rep.withR ? f1(rep.totalR) + "R" : "—"} color={rep.totalR >= 0 ? C.accent : C.loss} />
              <StatRow label="Share of target taken on winners" val={rep.takenShare == null ? "—" : Math.round(rep.takenShare * 100) + "%"} />
              <StatRow label="Average result per trade" val={rep.expectancy == null ? "—" : fmtDollar(rep.expectancy)} color={rep.expectancy >= 0 ? C.accent : C.loss} />
              <StatRow label="Profit factor (gross wins / gross losses)" val={rep.profitFactor == null ? "—" : (Math.round(rep.profitFactor * 100) / 100)} />
            </div>
            {rep.missingStop > 0 && <div style={{ fontSize: 12, color: C.yellow, marginTop: 10, lineHeight: 1.5 }}>{rep.missingStop} trade{rep.missingStop === 1 ? " has" : "s have"} no usable stop price, so {rep.missingStop === 1 ? "it is" : "they are"} left out of the R numbers. Open {rep.missingStop === 1 ? "it" : "them"} in the Log and add the stop.</div>}
          </Card>
          <Card title="Average R by setup grade">
            {rep.byGrade.length ? <Table head={["Grade", "Trades", "Avg R"]} rows={rep.byGrade.map(g => [g.grade, g.n, { v: f1(g.avgR) + "R", color: g.avgR >= 0 ? C.accent : C.loss }])} /> : <div style={{ color: C.muted, fontSize: 13 }}>No trades with a stop price yet.</div>}
          </Card>
          <Card title="Results by weekday">
            {rep.byWeekday.length ? <Table head={["Day", "Trades", "Win rate", "Net"]} rows={rep.byWeekday.map(d => [d.name, d.trades, Math.round(d.wins / d.trades * 100) + "%", { v: fmtDollar(d.net), color: d.net >= 0 ? C.accent : C.loss }])} /> : <div style={{ color: C.muted, fontSize: 13 }}>No trades yet.</div>}
          </Card>
          <Card title="Trade scores (0 to 100)" full>
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, marginBottom: 10 }}>Each trade is scored on your rules (setup grade, checks, mistakes, tilt warnings, why you exited) and on its result in R. Tap the score on a trade in the Log to see how it was worked out. A * means something was missing; those trades can't be picked as best or worst.</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(max(230px, 45%), 1fr))", columnGap: 28 }}>
              <StatRow label="Average score" val={avgScore == null ? "—" : avgScore} />
              <StatRow label="Fully scored trades" val={`${complete.length} of ${scored.length}`} />
            </div>
            {complete.length >= 2 && (
              <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 20, marginTop: 14 }}>
                {[["Highest scores", sortedS.slice(0, 5)], ["Lowest scores", sortedS.slice(-5).reverse()]].map(([t, list]) => (
                  <div key={t}>
                    <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>{t}</div>
                    {list.map(x => (
                      <div key={x.e.id} onClick={() => drillDown(rowOf(x), z => z.id === x.e.id)} style={{ cursor: "pointer", padding: "6px 0", borderBottom: `1px solid ${C.border}`, fontSize: 13, display: "flex", justifyContent: "space-between", gap: 10 }}>
                        <span>{rowOf(x).split(" · ")[0]}</span><span style={{ fontFamily: "'DM Mono', monospace", color: x.s.score >= 70 ? C.accent : x.s.score >= 45 ? C.yellow : C.loss }}>{x.s.score}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      );
    })(); },

    get rules() { return (() => {
      const rules = settings?.disciplineRules || [];
      const rep = ruleFollowReport(entries, { rules, tiltIds: scoreData.tiltIds, dollars: scoreData.dollars });
      const f1 = v => v == null ? "—" : (v >= 0 ? "+" : "") + (Math.round(v * 100) / 100) + "R";
      const cell = { padding: "8px", borderBottom: `1px solid ${C.border}`, textAlign: "right", fontFamily: "'DM Mono', monospace" };
      const col = v => v == null ? C.text : v >= 0 ? C.accent : C.loss;
      if (!rep.judged) return (
        <Card title="Rule following" full>
          <div style={{ color: C.muted, fontSize: 13, lineHeight: 1.6 }}>Nothing to compare yet. A trade counts as rule-following when you answered Yes to your discipline rules on it (in the trade form) with no tilt warning, and as rule-breaking when you answered No to a rule or the tilt detector flagged it. {rules.length === 0 ? "You haven't set discipline rules yet: add them in Settings." : ""} {rep.unknown} trade{rep.unknown === 1 ? " has" : "s have"} no rule answers.</div>
        </Card>
      );
      const rows = [
        ["Trades", rep.followed.n, rep.broke.n, v => String(v)],
        ["Win rate", rep.followed.winRate, rep.broke.winRate, v => v == null ? "—" : Math.round(v) + "%"],
        ["Average R", rep.followed.avgR, rep.broke.avgR, f1],
        ["Average result per trade", rep.followed.avgDollars, rep.broke.avgDollars, v => v == null ? "—" : fmtDollar(v)],
        ["Total result", rep.followed.net, rep.broke.net, v => fmtDollar(v)],
      ];
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <TipNote id="rules"><strong>Rule Following.</strong> This splits your trades into ones where you kept your rules and ones where you broke one (answered No to a discipline rule, or got a tilt warning), and shows what each group made. Mistake tags are not used.</TipNote>
          <Card title="Rule following vs rule breaking" full>
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, marginBottom: 10 }}>A trade counts as <strong>rule-breaking</strong> if you answered No to one of your discipline rules on it, or the tilt detector flagged it (too many trades, quick re-entry after a loss, bigger size after a loss, trading after losses in a row, trading past the daily loss limit). It counts as <strong>rule-following</strong> if you answered at least one rule and none were No. Trades with no rule answers and no tilt flag are left out.</div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr>{["", "Followed the rules", "Broke a rule"].map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", color: C.muted, fontWeight: 600, fontSize: 11, padding: "6px 8px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
                <tbody>{rows.map(([label, fv, bv, fn]) => (
                  <tr key={label}>
                    <td style={{ padding: "8px", borderBottom: `1px solid ${C.border}`, color: C.muted }}>{label}</td>
                    <td style={{ ...cell, color: label === "Trades" || label === "Win rate" ? C.text : col(fv) }}>{fv == null ? "—" : fn(fv)}</td>
                    <td style={{ ...cell, color: label === "Trades" || label === "Win rate" ? C.text : col(bv) }}>{bv == null ? "—" : fn(bv)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 10, lineHeight: 1.6 }}>
              {rep.judged} of {rep.total} trades could be judged; {rep.unknown} left out (no rule answers). Of the rule-breaking trades, {rep.brokeByRule} had a rule marked No and {rep.brokeByTilt} were flagged by tilt only.
              {rep.judged < 20 ? " This is a small sample, so read it as a hint." : ""}
            </div>
          </Card>
          <Card title="Running total: followed vs broke" full>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={rep.series}>
                <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                <XAxis dataKey="i" stroke={C.muted} tick={{ fontSize: 10 }} />
                <YAxis stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => `$${v}`} width={56} />
                <Tooltip {...tooltipProps} labelFormatter={(i, p) => `Trade ${i}${p && p[0] ? " · " + p[0].payload.label : ""}`} formatter={(v, n) => [fmtDollar(v), n]} />
                <Line type="monotone" dataKey="followed" name="Followed the rules" stroke={C.accent} dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="broke" name="Broke a rule" stroke={C.loss} dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>Each line adds up only its own trades, in the order you took them.</div>
          </Card>
        </div>
      );
    })(); },

    get debriefs() { return (() => {
      const deb = loadDebriefs();
      const dayNet = {};
      entries.forEach(e => { const d = dayOf(e); if (d) dayNet[d] = (dayNet[d] || 0) + scoreData.dollars(e); });
      const days = Object.keys(dayNet).map(d => ({ day: d, net: dayNet[d], debrief: deb[d] }));
      const rep = debriefReport(days);
      if (!rep.daysWithDebrief) return <Card title="Debrief vs results" full><div style={{ color: C.muted, fontSize: 13, lineHeight: 1.6 }}>No trading days with a saved debrief yet. Fill in the daily debrief (grade, feel, the four questions) and this page shows how each answer lines up with that day's result.</div></Card>;
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <TipNote id="debriefs"><strong>Debrief vs Results.</strong> Your daily debrief answers lined up with that day's result, so you can see which answers go with good days and which with bad ones. Nothing new to type.</TipNote>
          <Card title="Debrief answers vs the day's result" full>
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6 }}>For each answer you gave in a daily debrief, this shows how many days you gave it and what you made on average on those days. {rep.daysWithDebrief} trading day{rep.daysWithDebrief === 1 ? "" : "s"} with a debrief; all of them average {fmtDollar(rep.overall)} a day. Answers given on only a few days are hints, not patterns.</div>
          </Card>
          <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
            {rep.sections.map(s => (
              <Card key={s.key} title={s.label}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr>{["Answer", "Days", "Avg day", "Green days"].map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", color: C.muted, fontWeight: 600, fontSize: 11, padding: "6px 6px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
                  <tbody>{s.rows.map(r2 => (
                    <tr key={r2.value}>
                      <td style={{ padding: "7px 6px", borderBottom: `1px solid ${C.border}`, overflowWrap: "anywhere" }}>{r2.value}</td>
                      <td style={{ padding: "7px 6px", borderBottom: `1px solid ${C.border}`, textAlign: "right", fontFamily: "'DM Mono', monospace" }}>{r2.days}</td>
                      <td style={{ padding: "7px 6px", borderBottom: `1px solid ${C.border}`, textAlign: "right", fontFamily: "'DM Mono', monospace", color: r2.avg >= 0 ? C.accent : C.loss, whiteSpace: "nowrap" }}>{fmtDollar(r2.avg)}</td>
                      <td style={{ padding: "7px 6px", borderBottom: `1px solid ${C.border}`, textAlign: "right", fontFamily: "'DM Mono', monospace" }}>{Math.round(r2.winRate)}%</td>
                    </tr>
                  ))}</tbody>
                </table>
              </Card>
            ))}
          </div>
        </div>
      );
    })(); },

    get edge() { return (() => {
      const rep = edgeCheck(entries, { dollars: scoreData.dollars });
      if (!rep.enough) return <Card title="Edge check" full><div style={{ color: C.muted, fontSize: 13, lineHeight: 1.6 }}>This compares your last 20 trades with the trades before them, so it needs at least {rep.need} trades. You have {rep.total}.</div></Card>;
      const { recent: R, before: B } = rep;
      const f1 = v => v == null ? "—" : (v >= 0 ? "+" : "") + (Math.round(v * 100) / 100) + "R";
      const msg = {
        below: ["🔻 Your last 20 trades are doing worse than usual.", C.loss, "Look at what changed: your setups, the time of day, size, rule-following, or how you were feeling. The Rule Following and Debrief vs Results tabs can help."],
        above: ["🔺 Your last 20 trades are doing better than usual.", C.accent, "Worth noticing what you are doing differently, so you can keep doing it."],
        inline: ["▬ Your last 20 trades are in line with your usual.", C.muted, "Nothing has shifted much."],
      }[rep.verdict];
      const td = { padding: "8px", borderBottom: `1px solid ${C.border}`, textAlign: "right", fontFamily: "'DM Mono', monospace" };
      const rows = [
        ["Trades", R.n, B.n, v => String(v)],
        ["Win rate", R.winRate, B.winRate, v => Math.round(v) + "%"],
        ["Average R", R.avgR, B.avgR, f1],
        ["Average result per trade", R.avgDollars, B.avgDollars, v => fmtDollar(v)],
        ["Total result", R.net, B.net, v => fmtDollar(v)],
      ];
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <TipNote id="edge"><strong>Edge Check.</strong> This compares your last 20 trades with all the trades before them, to show whether something has slipped (or improved) lately. Twenty trades is a small sample, so it is a nudge to look, not a verdict.</TipNote>
          <Card title="Edge check: last 20 trades vs the ones before" full>
            <div style={{ background: msg[1] + "18", border: `1px solid ${msg[1]}66`, borderRadius: 8, padding: "10px 12px", marginBottom: 12 }}>
              <div style={{ fontWeight: 700, color: msg[1], fontSize: 14 }}>{msg[0]}</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 4, lineHeight: 1.5 }}>{msg[2]}</div>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr>{["", "Last 20", `The ${B.n} before`].map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", color: C.muted, fontWeight: 600, fontSize: 11, padding: "6px 8px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
                <tbody>{rows.map(([label, rv, bv, fn]) => (
                  <tr key={label}>
                    <td style={{ padding: "8px", borderBottom: `1px solid ${C.border}`, color: C.muted }}>{label}</td>
                    <td style={{ ...td, fontWeight: 700 }}>{rv == null ? "—" : fn(rv)}</td>
                    <td style={{ ...td, color: C.muted }}>{bv == null ? "—" : fn(bv)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 10, lineHeight: 1.5 }}>
              "Worse" or "better" is judged on {rep.basis === "R" ? "average R (a gap of 0.25R or more)" : "average result per trade (a gap of half your usual or more), because too few trades have a stop price for R"}. Twenty trades is a small sample, so treat this as a nudge to look, not a verdict.
            </div>
          </Card>
          <Card title="Rolling win rate (each point = the 20 trades ending there)" full>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={rep.series}>
                <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                <XAxis dataKey="i" stroke={C.muted} tick={{ fontSize: 10 }} />
                <YAxis stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => v + "%"} width={44} domain={[0, 100]} />
                <Tooltip {...tooltipProps} labelFormatter={(i, p) => `Trade ${i}${p && p[0] ? " · " + p[0].payload.label : ""}`} formatter={v => [v + "%", "Win rate"]} />
                <ReferenceLine y={rep.overall.winRate} stroke={C.muted} strokeDasharray="4 4" />
                <Line type="monotone" dataKey="winRate" stroke={C.accent} dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>The dashed line is your win rate across all {rep.total} trades.</div>
          </Card>
          <Card title="Rolling average result per trade" full>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={rep.series}>
                <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                <XAxis dataKey="i" stroke={C.muted} tick={{ fontSize: 10 }} />
                <YAxis stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => "$" + v} width={52} />
                <Tooltip {...tooltipProps} labelFormatter={(i, p) => `Trade ${i}${p && p[0] ? " · " + p[0].payload.label : ""}`} formatter={v => [fmtDollar(v), "Average per trade"]} />
                <ReferenceLine y={rep.overall.avgDollars} stroke={C.muted} strokeDasharray="4 4" />
                <ReferenceLine y={0} stroke={C.border} />
                <Line type="monotone" dataKey="avgDollars" stroke={C.accent} dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>The dashed line is your average across all trades.</div>
          </Card>
        </div>
      );
    })(); },

    get monthly() { return (() => {
      const months = [...new Set(entries.map(e => dayOf(e).slice(0, 7)).filter(Boolean))].sort();
      if (!months.length) return <Card title="Monthly scorecard" full><div style={{ color: C.muted, textAlign: "center", padding: "40px 0" }}>No trades yet.</div></Card>;
      const cur = months.includes(monthSel) ? monthSel : months[months.length - 1];
      const idx = months.indexOf(cur);
      const prevM = (() => { const [y, m] = cur.split("-").map(Number); const d = new Date(y, m - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
      const acctObj = acctList.find(x => x.id === acct);
      const es = settingsForAccount(settings, acctObj, allEntries);
      const dll = es.dllForDay ? es.dllForDay : (parseFloat(es.dailyLossLimit) > 0 ? () => parseFloat(es.dailyLossLimit) : null);
      const opts = { dollars: scoreData.dollars, tiltIds: scoreData.tiltIds, wrongTags: scoreData.wrongTags, scores: scoreData.byId, debriefDays: debriefDaySet(), dllForDay: dll };
      const prev2M = (() => { const [y, m] = cur.split("-").map(Number); const d = new Date(y, m - 3, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
      const A = monthStats(entries, cur, opts), B = monthStats(entries, prevM, opts), Cm = monthStats(entries, prev2M, opts);
      const name = m => { const [y, mo] = m.split("-").map(Number); return new Date(y, mo - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" }); };
      const pct = v => v == null ? "—" : Math.round(v) + "%";
      const rr = v => v == null ? "—" : (v >= 0 ? "+" : "") + (Math.round(v * 100) / 100) + "R";
      // [label, A value, B value, text fn, higherIsBetter]
      const vals = S => [
        S.trades ? S.net : null, S.trades || null, S.winRate, S.cleanRate, S.trades ? S.mistakes : null, S.avgR, S.avgGrade, S.avgScore,
        S.limitDays ? S.limitDays.within / S.limitDays.of * 100 : null,
        S.debriefs && S.debriefs.of ? S.debriefs.done / S.debriefs.of * 100 : null,
      ];
      const meta = [
        ["Net P&L", v => fmtDollar(v), true], ["Trades", v => String(v), null], ["Win rate", pct, true],
        ["Trades with no mistake or tilt warning", pct, true], ["Mistake tags", v => String(v), false], ["Average R", rr, true],
        ["Average setup grade", v => v, "grade"], ["Average trade score", v => String(Math.round(v)), true],
        ["Days within your loss limit", (v, S) => S && S.limitDays ? `${S.limitDays.within} of ${S.limitDays.of}` : pct(v), true],
        ["Debriefs done", (v, S) => S && S.debriefs ? `${S.debriefs.done} of ${S.debriefs.of} days` : pct(v), true],
      ];
      const vA = vals(A), vB = vals(B), vC = vals(Cm);
      const rows = meta.map(([label, fn, hib], i) => [label, vA[i], vB[i], vC[i], fn, hib]);
      const GN = { "A+": 4, "B+": 3, "C+": 2, "F": 1 };
      const arrow = (av, bv, hib) => {
        if (av == null || bv == null || hib === null) return null;
        const x = hib === "grade" ? GN[av] : av, y = hib === "grade" ? GN[bv] : bv;
        if (x === y) return { t: "=", c: C.muted };
        const up = x > y, good = hib === false ? !up : up;
        return { t: up ? "▲" : "▼", c: good ? C.accent : C.loss };
      };
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Monthly scorecard" full>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
              <button disabled={idx <= 0} onClick={() => setMonthSel(months[idx - 1])} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "5px 12px", cursor: idx <= 0 ? "default" : "pointer", opacity: idx <= 0 ? 0.4 : 1 }}>←</button>
              <select value={cur} onChange={e => setMonthSel(e.target.value)} style={{ ...inputStyle, width: "auto" }}>{months.slice().reverse().map(m => <option key={m} value={m}>{name(m)}</option>)}</select>
              <button disabled={idx >= months.length - 1} onClick={() => setMonthSel(months[idx + 1])} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "5px 12px", cursor: idx >= months.length - 1 ? "default" : "pointer", opacity: idx >= months.length - 1 ? 0.4 : 1 }}>→</button>
              <span style={{ fontSize: 12, color: C.muted }}>compared with {name(prevM)} and {name(prev2M)}</span>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr>{["", name(cur), "", name(prevM), "", name(prev2M)].map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", color: C.muted, fontWeight: 600, fontSize: 11, padding: "6px 8px", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap", width: i === 2 || i === 4 ? 28 : undefined }}>{h}</th>)}</tr></thead>
                <tbody>{rows.map(([label, av, bv, cv, fn, hib]) => {
                  const ar1 = arrow(av, bv, hib), ar2 = arrow(bv, cv, hib);
                  const td = { padding: "8px", borderBottom: `1px solid ${C.border}`, textAlign: "right", fontFamily: "'DM Mono', monospace" };
                  return (
                    <tr key={label}>
                      <td style={{ padding: "8px", borderBottom: `1px solid ${C.border}`, color: C.muted }}>{label}</td>
                      <td style={{ ...td, fontWeight: 700 }}>{av == null ? "—" : fn(av, A)}</td>
                      <td style={{ ...td, fontFamily: "inherit", color: ar1 ? ar1.c : C.muted, width: 28 }}>{ar1 ? ar1.t : ""}</td>
                      <td style={{ ...td, color: C.muted }}>{bv == null ? "—" : fn(bv, B)}</td>
                      <td style={{ ...td, fontFamily: "inherit", color: ar2 ? ar2.c : C.muted, width: 28 }}>{ar2 ? ar2.t : ""}</td>
                      <td style={{ ...td, color: C.muted, opacity: 0.8 }}>{cv == null ? "—" : fn(cv, Cm)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 10, lineHeight: 1.5 }}>Each arrow compares the month on its left with the month on its right: green means better, red means worse. {A.rCount < A.trades ? `Average R counts ${A.rCount} of ${A.trades} trades (the rest have no stop price). ` : ""}The loss-limit row needs a daily loss limit in Settings, and "Debriefs done" counts days with a saved debrief on this device.</div>
          </Card>
        </div>
      );
    })(); },

    timeofday: (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {periodData.length === 0 ? (
          <Card title="Time of Day" full>
            <div style={{ color: C.muted, textAlign: "center", padding: "40px 0" }}>No trades with timestamps yet.</div>
          </Card>
        ) : (
          <>
            <Card title="Trades by Time Period — Win / Loss (click to filter)" full>
              <ResponsiveContainer width="100%" height={Math.max(220, periodData.length * 38)}>
                <BarChart data={periodData} layout="vertical" style={{ cursor: "pointer" }}
                  onClick={(d) => { if (d?.activeLabel) drillDown(`${d.activeLabel} trades`, x => entryPeriod(x) === d.activeLabel); }}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis type="number" stroke={C.muted} tick={{ fontSize: 10 }} allowDecimals={false} />
                  <YAxis type="category" dataKey="name" stroke={C.muted} tick={{ fontSize: 11 }} width={90} />
                  <Tooltip {...tooltipProps} formatter={(v, name) => [`${v} — click to view`, name]} labelFormatter={l => { const p = TIME_PERIODS.find(x => x.label === l); return `${l}${p ? ` (${p.start}–${p.end})` : ""}`; }} />
                  <Bar dataKey="wins" name="Wins" stackId="a" fill={C.accent} radius={[0, 0, 0, 0]} />
                  <Bar dataKey="losses" name="Losses" stackId="a" fill={C.loss} radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <Card title="P&L by Time Period (click to filter)" full>
              <ResponsiveContainer width="100%" height={Math.max(220, periodData.length * 38)}>
                <BarChart data={periodData} layout="vertical" style={{ cursor: "pointer" }}
                  onClick={(d) => { if (d?.activeLabel) drillDown(`${d.activeLabel} trades`, x => entryPeriod(x) === d.activeLabel); }}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis type="number" stroke={C.muted} tick={{ fontSize: 10 }} tickFormatter={v => `$${v}`} />
                  <YAxis type="category" dataKey="name" stroke={C.muted} tick={{ fontSize: 11 }} width={90} />
                  <Tooltip {...tooltipProps} formatter={(v) => [fmtDollar(v) + " — click to view", "P&L"]} labelFormatter={l => { const p = TIME_PERIODS.find(x => x.label === l); return `${l}${p ? ` (${p.start}–${p.end})` : ""}`; }} />
                  <Bar dataKey="pnl" radius={[0, 3, 3, 0]}>
                    {periodData.map((p, i) => <Cell key={i} fill={p.pnl >= 0 ? C.accent : C.loss} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
              {periodData.map(p => (
                <Card key={p.name} title={p.name} onClick={() => drillDown(`${p.name} trades`, x => entryPeriod(x) === p.name)}>
                  <div style={{ fontSize: 10, color: C.muted, marginBottom: 10 }}>{p.range} EST</div>
                  <StatRow label="Trades" val={p.total} />
                  <StatRow label="Win Rate" val={`${p.winRate}%`} color={p.winRate >= 50 ? C.accent : C.loss} />
                  <StatRow label="W / L" val={`${p.wins} / ${p.losses}`} />
                  <StatRow label="Net P&L" val={fmtDollar(p.pnl)} color={p.pnl >= 0 ? C.accent : C.loss} />
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    ),

    winloss: (
      <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
        <Card title="Win / Loss Split">
          <div style={{ display: "flex", alignItems: "center", gap: anNarrow ? 12 : 24, justifyContent: "center", padding: "10px 0", flexWrap: "wrap" }}>
            <ResponsiveContainer width={160} height={160}>
              <PieChart>
                <Pie data={[{ value: wins.length }, { value: losses.length }]} cx="50%" cy="50%" innerRadius={45} outerRadius={70} dataKey="value" strokeWidth={0}>
                  <Cell fill={C.accent} /><Cell fill={C.loss} />
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <div style={{ width: 12, height: 12, borderRadius: 3, background: C.accent }} />
                <span style={{ fontSize: 14 }}>WIN  <strong>{wins.length}</strong> ({winRate}%)</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ width: 12, height: 12, borderRadius: 3, background: C.loss }} />
                <span style={{ fontSize: 14 }}>LOSS  <strong>{losses.length}</strong> ({100 - winRate}%)</span>
              </div>
            </div>
          </div>
        </Card>
        <Card title="Key Metrics">
          <StatRow label="Win Rate" val={`${winRate}%`} color={winRate >= 50 ? C.accent : C.loss} />
          <StatRow label="Avg Win $" val={fmtDollar(avgWin)} color={C.accent} />
          <StatRow label="Avg Loss $" val={fmtDollar(avgLoss)} color={C.loss} />
          <StatRow label="Profit Factor" val={avgLoss > 0 ? fmt(avgWin / avgLoss) : "—"} color={C.accent} />
          <StatRow label="Avg RR" val={avgRR ? `1 : ${fmt(avgRR)}` : "—"} />
          <StatRow label="Net P&L" val={fmtDollar(totalDollars)} color={totalDollars >= 0 ? C.accent : C.loss} />
        </Card>
        {dirData.length > 0 && (
          <Card title="BUY vs SELL Performance (click to filter)" full>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={dirData} style={{ cursor: "pointer" }}>
                <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                <XAxis dataKey="name" stroke={C.muted} tick={{ fontSize: 12 }} />
                <YAxis stroke={C.muted} tick={{ fontSize: 10 }} />
                <Tooltip {...tooltipProps} formatter={(v, name) => [`${v} — click to view`, name]} />
                <Bar dataKey="wins" name="Wins" fill={C.accent} radius={[3, 3, 0, 0]} onClick={(d) => drillDown(`${d.name} trades`, x => x.direction === d.name)} />
                <Bar dataKey="losses" name="Losses" fill={C.loss} radius={[3, 3, 0, 0]} onClick={(d) => drillDown(`${d.name} trades`, x => x.direction === d.name)} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        )}
      </div>
    ),

    setups: (
      <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
        {candleData.length > 0 ? (
          <>
            <Card title="Candle Setups — Frequency" full>
              <ResponsiveContainer width="100%" height={Math.max(220, candleData.length * 30 + 40)}>
                <BarChart data={candleData} layout="vertical" onClick={(d) => { if (d?.activeLabel) drillDown(`${d.activeLabel}`, x => x.candleReason === d.activeLabel); }} style={{ cursor: "pointer" }}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis type="number" stroke={C.muted} tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" stroke={C.muted} tick={{ fontSize: 11 }} width={anNarrow ? 110 : 150} interval={0} />
                  <Tooltip {...tooltipProps} formatter={(v) => [`${v} — click to view`, "Trades"]} />
                  <Bar dataKey="value" name="Trades" radius={[0, 3, 3, 0]}>
                    {candleData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Candle Setup Distribution">
              {(() => {
                const total = candleData.reduce((t, d) => t + d.value, 0) || 1;
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: anNarrow ? 12 : 24, justifyContent: "center", flexWrap: "wrap" }}>
                    <ResponsiveContainer width={170} height={170}>
                      <PieChart onClick={(d) => { const name = d?.activePayload?.[0]?.payload?.name; if (name) drillDown(name, x => x.candleReason === name); }} style={{ cursor: "pointer" }}>
                        <Pie data={candleData} cx="50%" cy="50%" outerRadius={80} dataKey="value" strokeWidth={1}>
                          {candleData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                        </Pie>
                        <Tooltip {...tooltipProps} formatter={(v, name) => [`${v} — click to view`, name]} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div style={{ flex: "1 1 170px", minWidth: 0, maxWidth: 320 }}>
                      {candleData.map((d, i) => (
                        <div key={d.name} onClick={() => drillDown(d.name, x => x.candleReason === d.name)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0", cursor: "pointer", fontSize: 12 }}>
                          <span style={{ width: 10, height: 10, borderRadius: 2, background: COLORS[i % COLORS.length], flexShrink: 0 }} />
                          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</span>
                          <span style={{ fontFamily: "'DM Mono', monospace", color: C.muted }}>{Math.round(100 * d.value / total)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </Card>
          </>
        ) : (
          <Card title="Candle Setups" full>
            <div style={{ color: C.muted, textAlign: "center", padding: "40px 0" }}>No candle setup data yet — fill in the Candle Reason field when logging trades.</div>
          </Card>
        )}
        {entryTypeData.length > 0 && (
          <Card title="Entry Type Performance">
            {entryTypeData.map(({ name, value }) => {
              const wins = entries.filter(e => e.entryType === name && e.result === "WIN").length;
              const wr = value ? Math.round(wins/value*100) : 0;
              return (
                <div key={name} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
                  <div style={{ width:80, fontSize:13, fontWeight:600 }}>{name}</div>
                  <div style={{ flex:1, background:C.border, borderRadius:4, height:8, overflow:"hidden" }}>
                    <div style={{ width:wr+"%", background:C.accent, height:"100%", borderRadius:4 }} />
                  </div>
                  <div style={{ fontSize:12, color:C.muted, width:90, textAlign:"right" }}>{value} trades · {wr}% WR</div>
                </div>
              );
            })}
          </Card>
        )}
      </div>
    ),

    grades: (
      <div>
        {gradeStats.length === 0 ? (
          <div style={{ textAlign: "center", color: C.muted, padding: "60px 0" }}>No graded trades yet — use the Confluence Checklist when logging trades.</div>
        ) : (
          <>
            {/* Summary cards */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(250px, 100%), 1fr))", gap: 14, marginBottom: 24 }}>
              {gradeStats.map(g => (
                <div key={g.grade} onClick={() => drillDown(`${g.grade} setups`, x => getEntryGrade(x) === g.grade)} style={{ background: C.panel, border: `2px solid ${gradeColor(g.grade)}55`, borderRadius: 12, padding: "18px 16px", cursor: "pointer" }}
                  onMouseEnter={el => el.currentTarget.style.border = `2px solid ${gradeColor(g.grade)}`}
                  onMouseLeave={el => el.currentTarget.style.border = `2px solid ${gradeColor(g.grade)}55`}>
                  <div style={{ fontSize: 28, fontWeight: 700, color: gradeColor(g.grade), fontFamily: "'DM Mono', monospace", marginBottom: 4 }}>{g.grade}</div>
                  <div style={{ fontSize: 12, color: C.muted, marginBottom: 12 }}>{g.total} trade{g.total!==1?"s":""}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 8 }}>
                    {[
                      { label: "Win Rate", val: g.winRate + "%", color: g.winRate >= 50 ? C.accent : C.loss },
                      { label: "P&L",      val: fmtDollar(g.pnl), color: g.pnl >= 0 ? C.accent : C.loss },
                      { label: "Wins",     val: g.wins, color: C.accent },
                      { label: "Avg RR",   val: g.avgRR ? "1:" + round2(g.avgRR) : "—", color: C.text },
                    ].map(s => (
                      <div key={s.label} style={{ background: C.bg, borderRadius: 6, padding: "8px 10px", minWidth: 0 }}>
                        <div style={{ fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 3 }}>{s.label}</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: s.color, fontFamily: "'DM Mono', monospace", overflowWrap: "anywhere" }}>{s.val}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Comparison bar chart */}
            <Card title="Win Rate by Setup Grade" full>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={gradeStats} margin={{ top: 10, right: 10, left: -10, bottom: 0 }} onClick={(d) => { if (d?.activeLabel) { const grade = d.activeLabel; drillDown(`${grade} setups`, x => getEntryGrade(x) === grade); } }} style={{ cursor: "pointer" }}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="grade" tick={{ fill: C.muted, fontSize: 11 }} />
                  <YAxis tick={{ fill: C.muted, fontSize: 10 }} domain={[0,100]} unit="%" />
                  <Tooltip {...tooltipProps} formatter={(v, name) => [v + "% — click to view", name]} labelFormatter={label => `Grade: ${label}`} />
                  <Bar dataKey="winRate" name="Win Rate" radius={[4,4,0,0]}>
                    {gradeStats.map(g => <Cell key={g.grade} fill={gradeColor(g.grade)} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>

            {/* P&L by grade */}
            <Card title="Net P&L by Setup Grade" full style={{ marginTop: 14 }}>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={gradeStats} margin={{ top: 10, right: 10, left: 0, bottom: 0 }} onClick={(d) => { if (d?.activeLabel) { const grade = d.activeLabel; drillDown(`${grade} setups`, x => getEntryGrade(x) === grade); } }} style={{ cursor: "pointer" }}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="grade" tick={{ fill: C.muted, fontSize: 11 }} />
                  <YAxis tick={{ fill: C.muted, fontSize: 10 }} tickFormatter={v => "$"+Math.round(v)} />
                  <Tooltip {...tooltipProps} formatter={(v, name) => [fmtDollar(v) + " — click to view", name]} labelFormatter={label => `Grade: ${label}`} />
                  <Bar dataKey="pnl" name="Net P&L" radius={[4,4,0,0]}>
                    {gradeStats.map(g => <Cell key={g.grade} fill={g.pnl >= 0 ? gradeColor(g.grade) : C.loss} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>

            {/* Trade volume by grade */}
            <Card title="Trade Volume by Grade" full style={{ marginTop: 14 }}>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={gradeStats} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="grade" tick={{ fill: C.muted, fontSize: 11 }} />
                  <YAxis tick={{ fill: C.muted, fontSize: 10 }} />
                  <Tooltip {...tooltipProps} />
                  <Bar dataKey="wins"   name="Wins"   stackId="a" fill={C.accent}  radius={[0,0,0,0]} />
                  <Bar dataKey="losses" name="Losses" stackId="a" fill={C.loss}    radius={[4,4,0,0]} />
                </BarChart>
              </ResponsiveContainer>
              <div style={{ display: "flex", gap: 16, justifyContent: "center", marginTop: 10 }}>
                <span style={{ fontSize: 11, color: C.accent }}>■ Wins</span>
                <span style={{ fontSize: 11, color: C.loss }}>■ Losses</span>
              </div>
            </Card>

            {/* Key insight */}
            {gradeStats.length >= 2 && (() => {
              const best = [...gradeStats].sort((a,b) => b.winRate - a.winRate)[0];
              const mostProfitable = [...gradeStats].sort((a,b) => b.pnl - a.pnl)[0];
              return (
                <div style={{ marginTop: 14, background: C.accentDim, border: `1px solid ${C.accent}44`, borderRadius: 10, padding: "14px 18px" }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: C.accent, marginBottom: 6 }}>💡 Key Insights</div>
                  <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.8 }}>
                    • Highest win rate: <strong style={{ color: C.text }}>{best.grade}</strong> at <strong style={{ color: C.accent }}>{best.winRate}%</strong> ({best.total} trades)<br/>
                    • Most profitable: <strong style={{ color: C.text }}>{mostProfitable.grade}</strong> at <strong style={{ color: mostProfitable.pnl>=0?C.accent:C.loss }}>{fmtDollar(mostProfitable.pnl)}</strong><br/>
                    {gradeStats.find(g=>g.grade==="A+") && (gradeStats.find(g=>g.grade==="C+") || gradeStats.find(g=>g.grade==="F")) && (
                      <>• A+ vs C+/F win rate: <strong style={{ color: C.accent }}>{gradeStats.find(g=>g.grade==="A+").winRate}%</strong> vs <strong style={{ color: C.loss }}>{(gradeStats.find(g=>g.grade==="C+") || gradeStats.find(g=>g.grade==="F"))?.winRate}%</strong></>
                    )}
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </div>
    ),

    accounts: (
      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 14 }}>
        {acctStats.length === 0 ? (
          <Card title="🏦 Accounts"><div style={{ color: C.muted, textAlign: "center", padding: "24px 0", lineHeight: 1.7 }}>No accounts yet. Add one in Settings, Your trading, Trading Accounts. Use a nickname only.</div></Card>
        ) : acctStats.map(({ a, best, today, n, net, dd, worst, overLimitDays, overContracts }) => (
          <Card key={a.id} title={`🏦 ${a.nickname || "Account"}${parseFloat(a.size) > 0 ? " · $" + Number(parseFloat(a.size)).toLocaleString("en-US") : ""}`}>
            <StatRow label="Trades" val={n} />
            {(() => { const b = accountBalance(a, allEntries); return b ? <StatRow label="Balance now" val={`$${b.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} /> : null; })()}
            <StatRow label="Net P&L" val={fmtDollar(net)} color={net >= 0 ? C.accent : C.loss} />
            {parseFloat(a.profitTarget) > 0 && <StatRow label="Progress to profit target" val={`${fmtDollar(net)} of $${a.profitTarget}`} />}
            {parseFloat(a.consistencyPct) > 0 && (() => {
              const lim = parseFloat(a.consistencyPct), target = parseFloat(a.profitTarget) > 0 ? parseFloat(a.profitTarget) : 0;
              const cap = target ? target * lim / 100 : 0;
              const pct = net > 0 ? best / net * 100 : 0;
              const checked = target ? net >= target : net > 0;     // the rule is checked when you reach the target
              return (
                <>
                  {cap > 0 && <StatRow label={`Most you can make in one day (${lim}% of $${target.toLocaleString("en-US")})`} val={`$${cap.toLocaleString("en-US")}`} />}
                  {cap > 0 && <StatRow label="Room left today" val={fmtDollar(Math.max(0, cap - Math.max(0, today)))} color={today > cap ? C.loss : C.text} />}
                  {cap > 0 && <StatRow label="Best day so far" val={fmtDollar(best)} color={best > cap ? C.loss : C.text} />}
                  {net > 0 && <StatRow label="Best day as % of total profit" val={`${pct.toFixed(0)}% (limit ${lim}%)${checked ? "" : " · counts only once you reach the target"}`} color={checked && pct > lim ? C.loss : C.muted} />}
                  {cap > 0 && best > cap && <div style={{ fontSize: 12, color: C.loss, padding: "8px 0" }}>⚠ A day over ${cap.toLocaleString("en-US")} breaks the {lim}% rule. To still pass you would need total profit of about ${Math.ceil(best / (lim / 100)).toLocaleString("en-US")}. Check the firm's own rule for how it counts.</div>}
                  {!cap && checked && pct > lim && <div style={{ fontSize: 12, color: C.loss, padding: "8px 0" }}>⚠ Your best day is over this account's consistency rule. You would need about ${Math.ceil(best / (lim / 100) - net).toLocaleString("en-US")} more total profit to meet it.</div>}
                </>
              );
            })()}
            <StatRow label="Worst day" val={fmtDollar(worst)} color={worst < 0 ? C.loss : C.text} />
            <StatRow label="Biggest drop from a peak" val={fmtDollar(-dd)} color={parseFloat(a.maxDrawdown) > 0 && dd >= parseFloat(a.maxDrawdown) ? C.loss : C.text} />
            {parseFloat(a.maxDrawdown) > 0 && dd >= parseFloat(a.maxDrawdown) && <div style={{ fontSize: 12, color: C.loss, padding: "8px 0" }}>⚠ That is past this account's max drawdown of ${a.maxDrawdown}.</div>}
            {overLimitDays.length > 0 && <div style={{ fontSize: 12, color: C.loss, padding: "8px 0" }}>⚠ Days at or past the daily loss limit: {overLimitDays.join(", ")}</div>}
            {overContracts > 0 && <div style={{ fontSize: 12, color: C.loss, padding: "8px 0" }}>⚠ {overContracts} trade{overContracts === 1 ? "" : "s"} above the account max of {accountLimits(a).mini} mini or {accountLimits(a).micro} micro contracts.</div>}
            <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>Drawdown here is measured from your best point in this journal, not from the firm's own rules. Check the firm's rules for how it measures.</div>
          </Card>
        ))}
      </div>
    ),

    tilt: (
      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 14 }}>
        <Card title="⚠️ Tilt & overtrading">
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
            Plain rules, no AI. Flags any trade that breaks a goal on your list: too many trades, a quick re-entry after a loss, a bigger size after a loss, trading after your losing or winning streak limit, trading past a loss limit or profit target, and more. Add or delete goals in Settings, Daily &amp; Weekly Goals.
          </div>
          {tiltDays.length === 0 ? (
            <div style={{ color: C.muted, textAlign: "center", padding: "24px 0" }}>No trades yet.</div>
          ) : (
            <>
              <StatRow label="Days flagged" val={`${tiltFlagged.length} of ${tiltDays.length}`} color={tiltFlagged.length ? C.yellow : C.accent} />
              {Object.keys(TILT_NAMES).filter(k => tiltCounts[k]).map(k => <StatRow key={k} label={TILT_NAMES[k]} val={`${tiltCounts[k]} day${tiltCounts[k] === 1 ? "" : "s"}`} />)}
              {flaggedTrades.length > 0 && (
                <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.7 }}>
                  Trades taken right after a trigger: <strong>{flaggedTrades.length}</strong>, {fmtDollar(sumD(flaggedTrades))} in total ({fmtDollar(sumD(flaggedTrades) / flaggedTrades.length)} each).
                  {otherTrades.length > 0 && <> Your other trades: {fmtDollar(sumD(otherTrades) / otherTrades.length)} each.</>}
                </div>
              )}
            </>
          )}
        </Card>
        {tiltFlagged.length > 0 && (
          <Card title="Flagged days">
            {tiltFlagged.slice().reverse().slice(0, 30).map(d => (
              <div key={d.day} onClick={() => drillDown(`${d.day} trades`, x => dayOf(x) === d.day)} style={{ padding: "10px 0", borderBottom: `1px solid ${C.border}`, cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 600 }}>
                  <span>{d.day} · {d.trades.length} trade{d.trades.length === 1 ? "" : "s"}</span>
                  <span style={{ fontFamily: "'DM Mono', monospace", color: d.pnl >= 0 ? C.accent : C.loss }}>{fmtDollar(d.pnl)}</span>
                </div>
                {d.flags.map((f, i) => <div key={i} style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>⚠ {f.text}</div>)}
              </div>
            ))}
          </Card>
        )}
        {psychPoints.length > 0 && tiltFlagged.length > 0 && (
          <Card title="🧠 Your own focus points">
            <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>From your Psychology tab. Read these before your next session.</div>
            {psychPoints.slice(0, 4).map((w, i) => (
              <div key={w.id || i} style={{ padding: "8px 0", borderBottom: `1px solid ${C.border}` }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{w.label}</div>
                {w.mantra && <div style={{ fontSize: 12, color: "#a78bfa", fontStyle: "italic", marginTop: 3 }}>"{w.mantra}"</div>}
              </div>
            ))}
          </Card>
        )}
      </div>
    ),

    mistakes: (
      <div style={{ display: "grid", gridTemplateColumns: anNarrow ? "minmax(0,1fr)" : "1fr 1fr", gap: 14 }}>
        <Card title="💸 What each mistake cost" full>
          {tagCost.length > 0 ? (
            <div>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.5 }}>
                Total P&amp;L of every trade you tagged with it. Most costly first. Tap a row to see those trades.
              </div>
              {tagCost.map(r => (
                <div key={r.tag} onClick={() => drillDown(`${r.tag} trades`, x => (x.whatWentWrong||"").split(",").map(y => y.trim()).includes(r.tag))}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: `1px solid ${C.border}`, cursor: "pointer", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{r.tag} <span style={{ color: C.muted, fontWeight: 400, fontSize: 12 }}>· {r.count} trade{r.count === 1 ? "" : "s"}</span></span>
                  <span style={{ fontFamily: "'DM Mono', monospace", fontSize: 14, fontWeight: 700, color: r.total >= 0 ? C.accent : C.loss }}>
                    {fmtDollar(r.total)} <span style={{ color: C.muted, fontWeight: 400, fontSize: 11 }}>({fmtDollar(r.avg)} avg)</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: C.muted, textAlign: "center", padding: "30px 0" }}>Tag your trades under "What Went Wrong?" and the cost of each mistake shows up here.</div>
          )}
        </Card>
        <Card title="🚪 How I exit" full>
          {exitAfterStats.length + exitWhyStats.length > 0 ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 18 }}>
              {[["After I exited, price…", exitAfterStats], ["Why I exited", exitWhyStats]].map(([title, rows]) => (
                <div key={title}>
                  <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>{title}</div>
                  {rows.length === 0 ? <div style={{ color: C.muted, fontSize: 12 }}>No answers yet.</div> : rows.map(r => (
                    <div key={r.label} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderBottom: `1px solid ${C.border}`, fontSize: 13 }}>
                      <span>{r.label} <span style={{ color: C.muted, fontSize: 12 }}>· {r.n}×</span></span>
                      <span style={{ fontFamily: "'DM Mono', monospace", fontWeight: 700, color: r.pnl >= 0 ? C.accent : C.loss }}>{fmtDollar(r.pnl)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: C.muted, textAlign: "center", padding: "30px 0" }}>Pick "After I exited" and "Why I exited" on your trades and the pattern shows up here.</div>
          )}
        </Card>
        <Card title="🧠 Debrief patterns" full>
          {Object.keys(debriefPickStats).length > 0 ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 18 }}>
              {Object.entries(DEBRIEF_Q_LABELS).filter(([q]) => debriefPickStats[q]).map(([q, label]) => (
                <div key={q}>
                  <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>{label}</div>
                  {Object.entries(debriefPickStats[q]).sort((a, b) => b[1] - a[1]).map(([opt, n]) => (
                    <div key={opt} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${C.border}`, fontSize: 13 }}>
                      <span>{opt}</span><span style={{ fontFamily: "'DM Mono', monospace", color: C.muted }}>{n} day{n === 1 ? "" : "s"}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: C.muted, textAlign: "center", padding: "30px 0" }}>Tap the quick picks in your Daily Debrief and the counts show up here.</div>
          )}
        </Card>
        <Card title="📋 Rules: followed vs broken" full>
          {ruleStats.length > 0 ? (
            <div>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.5 }}>
                Your P&amp;L on trades where you answered Yes or No to each rule. Needs a few trades on each side before it means much.
              </div>
              {ruleStats.map(r => (
                <div key={r.label} style={{ padding: "10px 0", borderBottom: `1px solid ${C.border}` }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{r.label}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 12, fontFamily: "'DM Mono', monospace" }}>
                    <div><span style={{ color: C.muted }}>Followed · {r.yes.n}</span><br /><span style={{ color: r.yes.pnl >= 0 ? C.accent : C.loss, fontWeight: 700 }}>{fmtDollar(r.yes.pnl)}</span>{r.yes.n > 0 && <span style={{ color: C.muted }}> ({fmtDollar(r.yes.pnl / r.yes.n)} avg)</span>}</div>
                    <div><span style={{ color: C.muted }}>Broken · {r.no.n}</span><br /><span style={{ color: r.no.pnl >= 0 ? C.accent : C.loss, fontWeight: 700 }}>{fmtDollar(r.no.pnl)}</span>{r.no.n > 0 && <span style={{ color: C.muted }}> ({fmtDollar(r.no.pnl / r.no.n)} avg)</span>}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: C.muted, textAlign: "center", padding: "30px 0" }}>Answer the rule buttons on your trades and the results show up here.</div>
          )}
        </Card>
        <Card title="🔴 What Went Wrong" full>
          {lossTexts.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Key themes */}
              {topLossReasons.length > 0 && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Recurring Themes</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {topLossReasons.map(({ word, count }) => (
                      <div key={word} style={{ background: C.lossDim, border: `1px solid ${C.loss}33`, borderRadius: 20, padding: "5px 14px", display: "flex", gap: 8, alignItems: "center" }}>
                        <span style={{ fontSize: 13 }}>{word}</span>
                        {count > 1 && <span style={{ color: C.loss, fontSize: 11, fontFamily: "'DM Mono', monospace" }}>{count}×</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {/* Actual notes */}
              <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>Trade Notes</div>
              {losses.filter(e => e.whatWentWrong).map(e => (
                <div key={e.id} style={{ background: C.lossDim, border: `1px solid ${C.loss}22`, borderRadius: 8, padding: "10px 14px" }}>
                  <div style={{ fontSize: 11, color: C.loss, marginBottom: 4, fontFamily: "'DM Mono', monospace" }}>
                    {e.instrument} {e.direction} · {(e.dateTime||"").slice(0,10)}
                  </div>
                  <div style={{ fontSize: 13, color: C.text, lineHeight: 1.6 }}>{e.whatWentWrong}</div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: C.muted, textAlign: "center", padding: "40px 0" }}>No loss notes yet — fill in "What Went Wrong?" when logging losing trades.</div>
          )}
        </Card>
        <Card title="🟢 What Went Right" full>
          {winTexts.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {topWinReasons.length > 0 && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Recurring Themes</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {topWinReasons.map(({ word, count }) => (
                      <div key={word} style={{ background: C.accentDim, border: `1px solid ${C.accent}33`, borderRadius: 20, padding: "5px 14px", display: "flex", gap: 8, alignItems: "center" }}>
                        <span style={{ fontSize: 13 }}>{word}</span>
                        {count > 1 && <span style={{ color: C.accent, fontSize: 11, fontFamily: "'DM Mono', monospace" }}>{count}×</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>Trade Notes</div>
              {wins.filter(e => e.whatWentRight).map(e => (
                <div key={e.id} style={{ background: C.accentDim, border: `1px solid ${C.accent}22`, borderRadius: 8, padding: "10px 14px" }}>
                  <div style={{ fontSize: 11, color: C.accent, marginBottom: 4, fontFamily: "'DM Mono', monospace" }}>
                    {e.instrument} {e.direction} · {(e.dateTime||"").slice(0,10)}
                  </div>
                  <div style={{ fontSize: 13, color: C.text, lineHeight: 1.6 }}>{e.whatWentRight}</div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: C.muted, textAlign: "center", padding: "40px 0" }}>No win notes yet — fill in "What Went Right?" when logging winning trades.</div>
          )}
        </Card>
      </div>
    ),
  };

  return (
    <div>
      <TabBar />
      {views[sub]}
    </div>
  );
}

// ── TRADE LOG ─────────────────────────────────────────────────────────────────
// A trade that still needs its journal work: no rule answers and no old-style score ticks.
export function needsJournaling(e) {
  const answered = Object.values(e.tradeRules || {}).some(v => v === true || v === false);
  const oldScore = Object.values(e.disciplineScore || {}).some(Boolean);
  return !answered && !oldScore;
}

// Price sanity check: a price far from what you usually see on that instrument (needs 8 earlier trades to compare).
export function priceLooksOff(e, others) {
  const sym = e.instrument;
  if (!sym) return "";
  const nums = (others || []).filter(x => x.instrument === sym && x.id !== e.id).map(x => parseFloat(x.entryPrice)).filter(n => n > 0).sort((a, b) => a - b);
  if (nums.length < 8) return "";
  const med = nums[Math.floor(nums.length / 2)];
  for (const [label, key] of [["entry price", "entryPrice"], ["exit price", "exitPrice"]]) {
    const v = parseFloat(e[key]);
    if (v > 0 && Math.abs(v - med) / med > 0.2) return `The ${label} (${v}) is far from your usual ${sym} price (about ${Math.round(med)}).\n\nSave it anyway?`;
  }
  return "";
}

function TradeLog({ initialAcct, entries: allLogEntries, onDelete, onDeleteMany, onEditEntry, settings, filterDay, onClearFilter, onViewPlan, analyticsFilter, onClearAnalyticsFilter, needsKeep, onNeedsChange }) {
  const [needsOnly, setNeedsOnlyRaw] = useState(!!needsKeep);
  const setNeedsOnly = v => { setNeedsOnlyRaw(v); if (onNeedsChange) onNeedsChange(v); };
  const [lightbox, setLightbox] = useState(null);
  const [suggestionModal, setSuggestionModal] = useState(null);
  const [replayEntry, setReplayEntry] = useState(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [selMode, setSelMode] = useState(false);
  const [sel, setSel] = useState([]);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const toggleSel = id => setSel(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const [showDebrief, setShowDebrief] = useState(false);
  const [logAcct, setLogAcct] = useState(initialAcct || "all");
  const logAccounts = settings?.propAccounts || [];
  const scoreData = useMemo(() => computeScores(allLogEntries, settings), [allLogEntries, settings]);
  const [openScore, setOpenScore] = useState(null);
  const entries = logAcct === "all" ? allLogEntries : allLogEntries.filter(e => (logAcct === "none" ? !e.accountId : e.accountId === logAcct));
  const tradeNo = {}; entries.slice().sort(chronoCmp).forEach((e, i) => { tradeNo[e.id] = i + 1; });

  async function handleSuggest(entry, force = false) {
    const saved = force ? null : loadSuggestion(entry);
    if (saved) { setSuggestionModal({ entry, text: saved.text, loading: false, savedAt: saved.at }); return; }
    setSuggestionModal({ entry, text: "", loading: true });
    try {
      const text = await getPerTradeSuggestion(entry, settings.tradingPlanText || null, settings.anthropicApiKey, settings.aiProvider, settings.geminiApiKey, entries);
      const o = saveSuggestion(entry, text);
      setSuggestionModal({ entry, text, loading: false, savedAt: o.at, fresh: true });
    } catch(err) {
      const reason = String(err && err.message || err || "Unknown problem").replace(/^Error:\s*/, "").slice(0, 300);
      const pts = parseFloat(entry.tradePipCount) || 0;
      const prompt = `Review this trade vs my plan. Be brief and direct — max 4 bullet points total. Format: ✓ what worked, ✗ rule violations, → one key improvement.

TRADING PLAN:
${settings.tradingPlanText || "No plan uploaded"}

TRADE:
- Instrument: ${entry.instrument || "—"} | Direction: ${entry.direction || "—"} | Session: ${entry.session || "—"}
- Entry: ${entry.entryPrice || "—"} | TP: ${entry.tpPrice || "—"} | SL: ${entry.slPrice || "—"} | Exit: ${entry.exitPrice || "—"}
- Result: ${entry.result || "—"} | Points: ${pts} | RR: ${entry.rrRatio ? "1:"+entry.rrRatio : "—"}
- HTF: ${entry.htfTrend || "—"} | LTF: ${entry.ltfTrend || "—"}
- Entry Type: ${entry.entryType || "—"} | Candle reason: ${entry.candleReason || "—"}
- What went wrong: ${entry.whatWentWrong || "—"}
- What went right: ${entry.whatWentRight || "—"}`;
      setSuggestionModal({ entry, text: "__COPY_PROMPT__:" + prompt, loading: false, err: reason });
    }
  }

  const [logSort, setLogSortRaw] = useState(() => { try { return localStorage.getItem("tj_log_sort") || "newest"; } catch { return "newest"; } });
  const setLogSort = v => { setLogSortRaw(v); try { localStorage.setItem("tj_log_sort", v); } catch {} };
  const scopedList = (() => {
    let list = analyticsFilter
      ? entries.filter(e => analyticsFilter.ids.includes(e.id))
      : filterDay
      ? entries.filter(e => dayOf(e) === filterDay)
      : entries;
    // Apply date range filter
    if (!filterDay) {
      if (dateFrom) list = list.filter(e => dayOf(e) >= dateFrom);
      if (dateTo)   list = list.filter(e => dayOf(e) <= dateTo);
    }
    return list;
  })();
  // Needs journaling counts only the trades inside what the Log is showing now (day, range, account), and the filter is off when there are none.
  const nNeedHere = scopedList.filter(needsJournaling).length;
  const needsActive = needsOnly && nNeedHere > 0;
  const displayed = needsActive ? scopedList.filter(needsJournaling) : scopedList;

  const filterDate = filterDay
    ? new Date(filterDay + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : null;

  const dayPnL = filterDay
    ? displayed.reduce((sum, e) => {
        const pts = parseFloat(e.tradePipCount) || 0;
        return sum + entryDollars(e, pts);
      }, 0)
    : null;

  const dayPts = filterDay
    ? displayed.reduce((sum, e) => {
        const pts = parseFloat(e.tradePipCount) || 0;
        return sum + pts;
      }, 0)
    : null;

  if (entries.length === 0 && !filterDay) return (
    <div style={{ textAlign: "center", color: C.muted, padding: "80px 0" }}>No trades logged yet.</div>
  );

  return (
    <>
      {lightbox && <Lightbox screenshots={lightbox} onClose={() => setLightbox(null)} />}

      {/* Suggestion Modal */}
      {suggestionModal && (
        <div onClick={() => setSuggestionModal(null)} style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 300,
          display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
            padding: 24, width: "100%", maxWidth: 540, maxHeight: "80vh", overflow: "auto",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>⚡ AI Trade Suggestion</div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
                  {suggestionModal.entry.instrument} {suggestionModal.entry.direction} · {suggestionModal.entry.dateTime?.slice(0,10)}
                  {settings.tradingPlanText ? " · Based on your trading plan" : " · No plan uploaded — general feedback"}
                </div>
              </div>
              <button onClick={() => setSuggestionModal(null)} style={{
                background: "transparent", color: C.muted, border: `1px solid ${C.border}`,
                borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 13,
              }}>✕</button>
            </div>
            {suggestionModal.loading ? (
              <div style={{ textAlign: "center", padding: "40px 0", color: C.muted }}>
                <div style={{ fontSize: 28, marginBottom: 12 }}>⚡</div>
                <div>Analysing trade{settings.tradingPlanText ? " against your plan" : ""}…</div>
              </div>
            ) : suggestionModal.text.startsWith("__COPY_PROMPT__:") ? (
              <div>
                <div style={{ background: "#2a1f00", border: "1px solid #f59e0b44", borderRadius: 8, padding: "12px 14px", marginBottom: 12 }}>
                  <div style={{ fontSize: 12, color: "#f59e0b", fontWeight: 600, marginBottom: 6 }}>⚠️ The AI could not answer</div>
                  {suggestionModal.err && <div style={{ fontSize: 12, color: C.text, lineHeight: 1.6, marginBottom: 6, wordBreak: "break-word" }}>Reason: {suggestionModal.err}</div>}
                  <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6 }}>{/key|403|401|400|permission/i.test(suggestionModal.err || "") ? "Check the key in Settings, Connections, AI Provider on this device. " : ""}You can also copy the prompt below and paste it into the Claude chat.</div>
                </div>
                <textarea readOnly value={suggestionModal.text.slice("__COPY_PROMPT__:".length)}
                  style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8,
                    padding: "10px 12px", color: C.text, width: "100%", minHeight: 160,
                    fontSize: 11, fontFamily: "'DM Mono', monospace", lineHeight: 1.6,
                    resize: "none", boxSizing: "border-box", marginBottom: 10 }} />
                <button onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(suggestionModal.text.slice("__COPY_PROMPT__:".length));
                    notify("✓ Prompt copied — paste it into Claude chat");
                  } catch { notify("Long-press the text above and copy it manually"); }
                }} style={{
                  width: "100%", background: C.accent, color: C.bg, border: "none",
                  borderRadius: 8, padding: "12px 0", fontWeight: 700, fontSize: 14,
                  cursor: "pointer", fontFamily: "inherit",
                }}>📋 Copy Prompt</button>
              </div>
            ) : (
              <div style={{
                background: C.accentDim, border: `1px solid ${C.accent}33`,
                borderRadius: 10, padding: 16, fontSize: 13, color: C.text,
                lineHeight: 1.8, whiteSpace: "pre-wrap",
              }}>
                {suggestionModal.text}
              </div>
            )}
            {suggestionModal.savedAt && !suggestionModal.loading && (
              <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", fontSize: 11, color: C.muted }}>
                <span>{suggestionModal.fresh ? "Saved " : "Saved review from "}{new Date(suggestionModal.savedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}. Opening this trade again shows it without using AI.</span>
                <button onClick={() => handleSuggest(suggestionModal.entry, true)} style={{ background: "transparent", color: C.accent, border: `1px solid ${C.accent}55`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11, fontWeight: 700, fontFamily: "inherit" }}>↻ Regenerate</button>
              </div>
            )}
            {!settings.tradingPlanText && !suggestionModal.loading && !suggestionModal.text.startsWith("__COPY_PROMPT__:") && (
              <div style={{ marginTop: 12, fontSize: 11, color: C.muted, fontStyle: "italic" }}>
                💡 Upload your trading plan in Settings for plan-specific feedback.
              </div>
            )}
          </div>
        </div>
      )}

      <LimitStrip entries={allLogEntries} settings={settings} />

      {/* Date range filter */}
      {!filterDay && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: C.muted, fontWeight: 600 }}>Filter:</span>
          {logAccounts.length > 0 && (
            <select value={logAcct} onChange={e => setLogAcct(e.target.value)} style={{ background: C.panel, border: `1px solid ${C.border}`, color: C.text, borderRadius: 6, padding: "6px 10px", fontSize: 12, fontFamily: "inherit" }}>
              <option value="all">All accounts</option>
              {logAccounts.map(a => <option key={a.id} value={a.id}>{(a.nickname || "Account") + (a.closed ? " (closed)" : "")}</option>)}
              <option value="none">No account</option>
            </select>
          )}
          <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} style={{
            background: C.panel, border: `1px solid ${C.border}`, color: dateFrom ? C.text : C.muted,
            borderRadius: 6, padding: "6px 10px", fontSize: 12, fontFamily: "inherit", cursor: "pointer",
            colorScheme: "dark",
          }} />
          <span style={{ color: C.muted, fontSize: 12 }}>→</span>
          <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} style={{
            background: C.panel, border: `1px solid ${C.border}`, color: dateTo ? C.text : C.muted,
            borderRadius: 6, padding: "6px 10px", fontSize: 12, fontFamily: "inherit", cursor: "pointer",
            colorScheme: "dark",
          }} />
          {(dateFrom || dateTo) && (
            <button onClick={() => { setDateFrom(""); setDateTo(""); }} style={{
              background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
              borderRadius: 6, padding: "6px 10px", fontSize: 12, fontFamily: "inherit", cursor: "pointer",
            }}>✕ Clear</button>
          )}
          {(dateFrom || dateTo) && (
            <span style={{ fontSize: 12, color: C.accent, marginLeft: 4 }}>
              {displayed.length} trade{displayed.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      )}

      {/* Analytics drill-down filter header */}
      {analyticsFilter && (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          marginBottom: 20, background: C.accentDim, border: `1px solid ${C.accent}44`,
          borderRadius: 10, padding: "14px 20px",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <button onClick={onClearAnalyticsFilter} style={{
              background: "transparent", color: C.accent, border: `1px solid ${C.accent}55`,
              borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 12,
              fontFamily: "inherit", fontWeight: 600,
            }}>← Analytics</button>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, color: C.accent }}>📊 {analyticsFilter.label}</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{displayed.length} trade{displayed.length !== 1 ? "s" : ""}</div>
            </div>
          </div>
        </div>
      )}

      {/* Day filter header */}
      {filterDay && (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          marginBottom: 20, background: C.panel, border: `1px solid ${C.border}`,
          borderRadius: 10, padding: "14px 20px",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <button onClick={onClearFilter} style={{
              background: "transparent", color: C.accent, border: `1px solid ${C.accent}55`,
              borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 12,
              fontFamily: "inherit", fontWeight: 600,
            }}>← Calendar</button>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{filterDate}</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{displayed.length} trade{displayed.length !== 1 ? "s" : ""}</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button onClick={() => setShowDebrief(true)} style={{
              background: "#7c3aed22", border: "1px solid #7c3aed55", color: "#a78bfa",
              borderRadius: 6, padding: "6px 14px", cursor: "pointer", fontSize: 12,
              fontFamily: "inherit", fontWeight: 600,
            }}>📝 Daily Debrief</button>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 22, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: dayPnL >= 0 ? C.accent : C.loss }}>
                {fmtDollar(dayPnL)}
              </div>
              <div style={{ fontSize: 12, color: C.muted, fontFamily: "'DM Mono', monospace" }}>
                {dayPts >= 0 ? "+" : ""}{round2(dayPts)} pts
              </div>
              {(() => {
                if (!displayed.length) return null;
                const totals = displayed.reduce((s,e) => {
                  const { pts, max } = calcEntryScore(e, settings?.disciplineRules);
                  return { pts: s.pts + pts, max: s.max + max };
                }, { pts: 0, max: 0 });
                if (!totals.max) return null;
                const pct = Math.round(totals.pts/totals.max*100);
                return (
                  <div style={{ marginTop:6, fontSize:11, fontWeight:700, color:scoreColor(pct),
                    fontFamily:"'DM Mono',monospace" }}>⭐ {totals.pts}/{totals.max} discipline</div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Daily Discipline Score Card */}
      {filterDay && (() => {
        const scored = displayed;
        if (!scored.length) return null;
        const totals = scored.reduce((s,e) => {
          const { pts, max } = calcEntryScore(e, settings?.disciplineRules);
          return { pts: s.pts + pts, max: s.max + max };
        }, { pts: 0, max: 0 });
        const total = totals.pts;
        const max = totals.max || 1;
        const pct = Math.round(total/max*100);
        return (
          <div style={{ background: C.panel, border: `2px solid ${scoreColor(pct)}44`,
            borderRadius: 12, padding: "16px 20px", marginBottom: 16 }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:12 }}>
              <div style={{ fontSize:11, color:C.muted, textTransform:"uppercase", letterSpacing:2, fontWeight:600 }}>
                ⭐ Daily Discipline Score
              </div>
              <div style={{ fontSize:26, fontWeight:700, color:scoreColor(pct), fontFamily:"'DM Mono',monospace" }}>
                {total}/{max} <span style={{ fontSize:13 }}>({pct}%)</span>
              </div>
            </div>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"6px 16px" }}>
              {(() => {
                const legacyTrades = scored.filter(e => Object.values(e.disciplineScore || {}).some(Boolean));
                const v3Trades = scored.filter(e => !Object.values(e.disciplineScore || {}).some(Boolean));
                const rows = [];

                // Legacy rows
                if (legacyTrades.length) {
                  SCORE_RULES.filter(r => !r.hidden && r.key !== "noConsecLosses").forEach(r => {
                    const cnt = r.key === "stoppedConsecLoss"
                      ? legacyTrades.filter(e => (e.disciplineScore||{}).stoppedConsecLoss || (e.disciplineScore||{}).noConsecLosses).length
                      : legacyTrades.filter(e => (e.disciplineScore||{})[r.key]).length;
                    const label = r.key === "stoppedConsecLoss" ? "B2B losses rule" : r.label;
                    const allGood = cnt === legacyTrades.length;
                    rows.push(
                      <div key={"leg_"+r.key} style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <span style={{ color: allGood ? C.accent : cnt===0 ? C.loss : "#f59e0b", fontSize:13, flexShrink:0 }}>
                          {allGood ? "✓" : cnt===0 ? "✗" : "~"}
                        </span>
                        <span style={{ fontSize:12, color: allGood ? C.text : C.muted }}>{label}</span>
                        <span style={{ marginLeft:"auto", fontSize:11, fontFamily:"'DM Mono',monospace", fontWeight:700, flexShrink:0,
                          color: allGood ? C.accent : cnt===0 ? C.loss : "#f59e0b" }}>
                          {cnt}/{legacyTrades.length}
                        </span>
                      </div>
                    );
                  });
                }

                // V3 rows — aggregate rules from each trade's snapshotRules
                if (v3Trades.length) {
                  // Collect all unique rules across all v3 trades
                  const ruleMap = new Map(); // id -> { label, yes, total }
                  v3Trades.forEach(e => {
                    const tradeRules = e.snapshotRules?.length ? e.snapshotRules : (settings?.disciplineRules || []);
                    tradeRules.forEach(r => {
                      if (!ruleMap.has(r.id)) ruleMap.set(r.id, { label: r.label, yes: 0, total: 0 });
                      const val = (e.tradeRules||{})[r.id];
                      if (val !== undefined) {
                        ruleMap.get(r.id).total++;
                        if (val === true) ruleMap.get(r.id).yes++;
                      }
                    });
                  });
                  ruleMap.forEach((data, id) => {
                    if (!data.total) return;
                    const allGood = data.yes === data.total;
                    rows.push(
                      <div key={"v3_"+id} style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <span style={{ color: allGood ? C.accent : data.yes===0 ? C.loss : "#f59e0b", fontSize:13, flexShrink:0 }}>
                          {allGood ? "✓" : data.yes===0 ? "✗" : "~"}
                        </span>
                        <span style={{ fontSize:12, color: allGood ? C.text : C.muted }}>{data.label}</span>
                        <span style={{ marginLeft:"auto", fontSize:11, fontFamily:"'DM Mono',monospace", fontWeight:700, flexShrink:0,
                          color: allGood ? C.accent : data.yes===0 ? C.loss : "#f59e0b" }}>
                          {data.yes}/{data.total}
                        </span>
                      </div>
                    );
                  });
                }

                return rows;
              })()}
            </div>
          </div>
        );
      })()}

      {displayed.length > 0 && <TipNote id="score"><strong>Scores and marks.</strong> Each trade shows a score out of 100. Tap it to see how it was worked out. The 🏆 is the best trade of the month and the red <strong>L</strong> the worst; a * on a score means something it needs (grade, checks, stop price, exit reason) isn't filled in yet.</TipNote>}
      {nNeedHere > 0 && (() => {
        const nextOne = [...displayed].sort((x, y) => String(y.dateTime || "").localeCompare(String(x.dateTime || "")))[0];
        return (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
            <button type="button" onClick={() => setNeedsOnly(!needsOnly)} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
              background: needsActive ? C.accentDim : "transparent", color: needsActive ? C.accent : C.muted, border: `1px solid ${needsActive ? C.accent + "55" : C.border}` }}>
              📝 Needs journaling ({nNeedHere}){needsActive ? " ✓" : ""}
            </button>
            {needsActive && nextOne && <button type="button" onClick={() => onEditEntry(nextOne)} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", background: C.accent, color: C.onAccent || C.bg, border: "none" }}>Open the newest one →</button>}
            {!needsActive && <span style={{ fontSize: 11, color: C.muted }}>Trades with no rule answers yet</span>}
          </div>
        );
      })()}
      {displayed.length > 0 && onDeleteMany && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
          <button type="button" data-testid="sel-toggle" onClick={() => { setSelMode(!selMode); setSel([]); }} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
            background: selMode ? C.accentDim : "transparent", color: selMode ? C.accent : C.muted, border: `1px solid ${selMode ? C.accent + "55" : C.border}` }}>
            {selMode ? "Done selecting" : "☑ Select trades"}
          </button>
          {selMode && <>
            <button type="button" data-testid="sel-all" onClick={() => setSel(sel.length === displayed.length ? [] : displayed.map(e => e.id))} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer", fontFamily: "inherit", background: "transparent", color: C.text, border: `1px solid ${C.border}` }}>
              {sel.length === displayed.length ? "Clear selection" : `Select all ${displayed.length} shown`}
            </button>
            <button type="button" data-testid="sel-delete" disabled={sel.length === 0} onClick={() => setBulkConfirm(true)} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 700, fontFamily: "inherit", cursor: sel.length ? "pointer" : "default", opacity: sel.length ? 1 : 0.4, background: "transparent", color: C.loss, border: `1px solid ${C.loss}66` }}>
              🗑 Delete {sel.length} selected
            </button>
            <span style={{ fontSize: 11, color: C.muted }}>Tap trades to tick them. "Shown" means what the filters above are showing.</span>
          </>}
        </div>
      )}
      {displayed.length > 1 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, fontSize: 12, color: C.muted }}>
          <label htmlFor="tj-log-sort" style={{ fontWeight: 600 }}>Sort by</label>
          <select id="tj-log-sort" value={logSort} onChange={e => setLogSort(e.target.value)} style={{ background: C.panel, color: C.text, border: `1px solid ${C.border}`, borderRadius: 6, padding: "6px 10px", fontSize: 12, fontFamily: "inherit", cursor: "pointer" }}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="win">Biggest win first</option>
            <option value="loss">Biggest loss first</option>
            <option value="scoreHi">Highest score first</option>
            <option value="scoreLo">Lowest score first</option>
          </select>
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {displayed.length === 0 && filterDay ? (
          <div style={{ textAlign: "center", color: C.muted, padding: "60px 0" }}>
            No trades logged on this day.
          </div>
        ) : (
          (() => {
            // Newest first is the base order; the picked sort reorders it (stable, so ties stay newest first).
            const when = e => e.dateTime || "";
            const base = [...displayed].sort((x, y) => when(y).localeCompare(when(x)));   // newest first, by the trade's own date and time
            const money = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
            const sc = e => { const s = scoreData.byId[e.id]; return s && isFinite(s.score) ? s.score : null; };
            const cmp = {
              oldest: null,
              win: (x, y) => money(y) - money(x),
              loss: (x, y) => money(x) - money(y),
              scoreHi: (x, y) => (sc(y) ?? -1) - (sc(x) ?? -1),
              scoreLo: (x, y) => (sc(x) ?? 101) - (sc(y) ?? 101),
            }[logSort];
            if (logSort === "oldest") return base.slice().reverse();
            return cmp ? base.sort(cmp) : base;
          })().map((e, _idx, reversed) => {
          const isChild = !!e.linkedTradeId;
          const isParent = reversed.some(c => c.linkedTradeId === e.id);
          const isGrouped = isChild || isParent;
          const children = isParent ? reversed.filter(c => c.linkedTradeId === e.id) : [];

          const chartCount = (e.screenshots||[]).filter(s=>s.data).length;

          function renderCard(entry, badge = null, isChildCard = false) {
            const cc = (entry.screenshots||[]).filter(s=>s.data).length;
            const isLegacyTrade = Object.values(entry.disciplineScore || {}).some(Boolean);
            const disciplinePts = isLegacyTrade ? calcScore(entry.disciplineScore) : null;
            // Use snapshotRules (rules at time of logging) for accurate compliance display
            const entryRules = entry.snapshotRules?.length ? entry.snapshotRules : (settings?.disciplineRules || []);
            const ruleCompliancePts = !isLegacyTrade && entry.tradeRules && entryRules.length ? (() => {
              const yes = entryRules.filter(r => entry.tradeRules[r.id] === true).length;
              const answered = entryRules.filter(r => entry.tradeRules[r.id] !== undefined).length;
              return answered > 0 ? { yes, total: entryRules.length, answered } : null;
            })() : null;
            return (
              <div key={entry.id} data-testid={selMode ? "sel-card" : undefined} onClick={() => selMode ? toggleSel(entry.id) : (onEditEntry && onEditEntry(entry))} style={{
                background: selMode && sel.includes(entry.id) ? C.accentDim : C.panel,
                border: selMode && sel.includes(entry.id) ? `2px solid ${C.accent}` : `1px solid ${entry.result==="WIN" ? C.accent+"44" : C.loss+"44"}`,
                borderRadius: 10, padding: "16px 20px",
                display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap",
                boxSizing: "border-box", maxWidth: "100%", minWidth: 0, overflowWrap: "anywhere",
                cursor: "pointer",
                marginLeft: isChildCard ? 20 : 0,
                borderLeft: isChildCard ? `3px solid ${C.accent}55` : undefined,
              }}>
                <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", flex: "1 1 260px", minWidth: 0 }}>
                  {selMode && <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: 6, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 800, border: `2px solid ${sel.includes(entry.id) ? C.accent : C.muted}`, background: sel.includes(entry.id) ? C.accent : "transparent", color: C.onAccent || C.bg }}>{sel.includes(entry.id) ? "✓" : ""}</span>}
                  {badge && <span style={{ fontSize: 11, color: C.accent, fontWeight: 700, fontFamily: "'DM Mono', monospace" }}>{badge}</span>}
                  {tradeNo[entry.id] && <span title="Trade number, oldest first. Same number as on the P&L curve." style={{ fontSize: 11, color: C.muted, fontWeight: 700, fontFamily: "'DM Mono', monospace" }}>#{tradeNo[entry.id]}</span>}
                  <div style={{
                    background: entry.result==="WIN" ? C.accentDim : C.lossDim,
                    color: entry.result==="WIN" ? C.accent : C.loss,
                    border: `1px solid ${entry.result==="WIN" ? C.accent : C.loss}`,
                    borderRadius: 4, padding: "2px 10px", fontSize: 11, fontWeight: 700,
                    fontFamily: "'DM Mono', monospace", letterSpacing: 1, minWidth: 46, textAlign: "center",
                  }}>{entry.result||"—"}</div>
                  {entry.exitType && String(entry.exitType).split(" + ").map(k => {
                    const nice = { "Stop in profit": "SL+ (stop moved into profit)", "SL": "SL hit", "TP": "TP hit", "SL moved": "SL moved", "Manual exit": "Manual exit" }[k] || k;
                    const col = k === "Stop in profit" ? C.accent : k === "SL" ? C.loss : k === "TP" ? C.accent : C.muted;
                    return <span key={k} style={{ fontSize: 10, fontWeight: 700, color: col, border: `1px solid ${col}`, borderRadius: 4, padding: "2px 7px", fontFamily: "'DM Mono', monospace", whiteSpace: "nowrap" }}>{nice}</span>;
                  })}

                  {(() => {
                    const sc = scoreData.byId[entry.id]; if (!sc) return null;
                    const mo = scoreData.months[dayOf(entry).slice(0, 7)] || {};
                    const best = mo.best === entry.id, worst = mo.worst === entry.id;
                    const col = worst ? C.loss : best ? C.accent : sc.score >= 70 ? C.accent : sc.score >= 45 ? C.yellow : C.loss;
                    return (
                      <button title="Tap to see how this score was worked out" onClick={ev => { ev.stopPropagation(); setOpenScore(openScore === entry.id ? null : entry.id); }} style={{
                        display: "flex", alignItems: "center", gap: 5, background: col + "18", border: `1px solid ${col}66`, color: col,
                        borderRadius: 6, padding: "3px 9px", fontSize: 12, fontWeight: 700, fontFamily: "'DM Mono', monospace", cursor: "pointer",
                      }}>
                        {best && <span>🏆</span>}
                        {worst && <span style={{ background: C.loss, color: "#fff", borderRadius: 3, padding: "0 5px", fontSize: 11 }}>L</span>}
                        <span>{sc.score}{sc.partial ? "*" : ""}</span>
                      </button>
                    );
                  })()}

                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>{entry.instrument||"—"}</div>
                    <div style={{ fontSize: 11, color: C.muted }}>{entry.dateTime?.slice(0,10)} · {entry.timeIsClose ? "closed " : ""}{entry.dateTime?.slice(11,16)} · {entry.session||"—"}</div>
                  </div>

                  <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 13 }}>
                    <span style={{ color: C.muted }}>Entry </span>{entry.entryPrice||"—"}
                    <span style={{ color: C.muted }}> → </span>{entry.exitPrice||"—"}
                  </div>

                  <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 13, color: entry.result==="WIN"?C.accent:C.loss }}>
                    {entry.tradePipCount ? `${entry.result==="WIN" ? "+" : ""}${entry.tradePipCount} pts` : "—"}
                    {(() => { const rr = scoreData.byId[entry.id]?.r; return rr == null ? null : <span style={{ color: C.muted, marginLeft: 8 }}>{rr >= 0 ? "+" : ""}{rr}R</span>; })()}
                  </div>

                  {entry.tradePipCount && (
                    <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 14, fontWeight: 700, color: entry.result==="WIN"?C.accent:C.loss }}>
                      {fmtDollar(entryDollars(entry, parseFloat(entry.tradePipCount)||0))}
                    </div>
                  )}

                  {/* Score badge — legacy: discipline score, new: rule compliance */}
                  {isLegacyTrade && disciplinePts !== null && (() => {
                    const sc = disciplinePts;
                    return (
                      <div style={{ background: C.panel, border: `1px solid ${scoreColor(sc/6*100)}55`,
                        borderRadius: 6, padding: "3px 10px", fontSize: 12, fontWeight: 700,
                        color: scoreColor(sc/6*100), fontFamily: "'DM Mono', monospace" }}>
                        ⭐ {sc}/6
                      </div>
                    );
                  })()}
                  {!isLegacyTrade && ruleCompliancePts && (() => {
                    const { yes, total } = ruleCompliancePts;
                    return (
                      <div style={{ background: C.panel, border: `1px solid ${scoreColor(yes/total*100)}55`,
                        borderRadius: 6, padding: "3px 10px", fontSize: 12, fontWeight: 700,
                        color: scoreColor(yes/total*100), fontFamily: "'DM Mono', monospace" }}>
                        ✓ {yes}/{total}
                      </div>
                    );
                  })()}

                  {(() => {
                    const grade = getEntryGrade(entry);
                    const gc = gradeColor(grade);
                    // Only show if there's actually a grade (has confluence data or manual grade)
                    const hasGrade = entry.setupGrade || Object.values(entry.confluenceChecklist || {}).some(Boolean);
                    if (!hasGrade) return null;
                    return (
                      <div style={{
                        background: gc + "18", border: `1px solid ${gc}55`,
                        borderRadius: 6, padding: "3px 10px", fontSize: 12, fontWeight: 700,
                        color: gc, fontFamily: "'DM Mono', monospace",
                      }}>
                        {grade}
                      </div>
                    );
                  })()}

                  {(entry.direction || entry.rrRatio) && (
                    <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 12, color: C.muted, display: "flex", gap: 8 }}>
                      {entry.direction && <span style={{ color: entry.direction==="BUY"?C.accent:C.loss }}>{entry.direction==="BUY"?"▲":"▼"} {entry.direction}</span>}
                      {entry.rrRatio && <span>RR 1:{entry.rrRatio}</span>}
                    </div>
                  )}

                  {cc > 0 && (
                    <div style={{ display: "flex", gap: 4, cursor: "pointer" }} onClick={(ev) => { ev.stopPropagation(); setLightbox(entry.screenshots); }}>
                      {entry.screenshots.filter(s=>s.data).slice(0,4).map((s,i) => (
                        <div key={i} style={{ position: "relative" }}>
                          <img src={s.data} alt={s.label} style={{
                            width: 44, height: 30, objectFit: "cover", borderRadius: 4,
                            border: `1px solid ${C.border}`,
                          }}/>
                          <div style={{
                            position: "absolute", bottom: 0, left: 0, right: 0,
                            background: "#000000bb", fontSize: 8, color: C.accent,
                            textAlign: "center", borderRadius: "0 0 3px 3px",
                            fontFamily: "'DM Mono', monospace", lineHeight: "14px",
                          }}>{s.label.split("—")[0].trim()}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", gap: 8, flex: "0 1 auto", minWidth: 0, maxWidth: "100%", flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {cc > 0 && (
                    <button onClick={(ev) => { ev.stopPropagation(); setLightbox(entry.screenshots); }} style={{
                      background: C.accentDim, color: C.accent,
                      border: `1px solid ${C.accent}44`, borderRadius: 6,
                      padding: "6px 12px", cursor: "pointer", fontSize: 11,
                      fontFamily: "'DM Mono', monospace", whiteSpace: "nowrap",
                    }}>📈 {cc} chart{cc>1?"s":""}</button>
                  )}
                  {settings.tradingPlanText && (
                    <button onClick={ev => {ev.stopPropagation(); if(onViewPlan) onViewPlan();}} style={{
                      background: "transparent", color: C.yellow, border: `1px solid ${C.yellow}44`,
                      borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 11,
                      fontFamily: "inherit", whiteSpace: "nowrap",
                    }}>📋 Plan</button>
                  )}
                  <button onClick={ev => {ev.stopPropagation(); handleSuggest(entry);}} style={{
                    background: "transparent", color: C.accent, border: `1px solid ${C.accent}44`,
                    borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 11,
                    fontFamily: "inherit", whiteSpace: "nowrap",
                  }}>⚡ Suggest</button>
                  <button onClick={ev => {ev.stopPropagation(); if (!isFuturesTrade(entry)) setReplayEntry(entry);}} disabled={isFuturesTrade(entry)} title={isFuturesTrade(entry) ? NO_FUTURES_REPLAY : "Replay this trade"} style={{
                    background: "transparent", color: "#3b82f6", border: `1px solid #3b82f644`,
                    borderRadius: 6, padding: "6px 12px", cursor: isFuturesTrade(entry) ? "not-allowed" : "pointer", fontSize: 11,
                    fontFamily: "inherit", whiteSpace: "nowrap", opacity: isFuturesTrade(entry) ? 0.35 : 1,
                  }}>📈 Replay</button>
                  <button onClick={ev => {ev.stopPropagation(); openTradeOnTradingView(entry, settings);}} title="Open this trade's contract on TradingView" style={{
                    background: "transparent", color: "#3b82f6", border: `1px solid #3b82f644`,
                    borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 11,
                    fontFamily: "inherit", whiteSpace: "nowrap",
                  }}>↗ TradingView</button>
                  <button onClick={ev => {ev.stopPropagation(); exportTradePDF(entry);}} style={{
                    background: "transparent", color: C.muted, border: `1px solid ${C.border}`,
                    borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 11,
                  }}>PDF</button>
                  <button onClick={ev => { ev.stopPropagation(); setDeleteConfirm(entry.id); }} style={{
                    background: "transparent", color: C.loss, border: `1px solid ${C.loss}44`,
                    borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 11,
                  }}>✕</button>
                </div>
                {openScore === entry.id && scoreData.byId[entry.id] && (() => {
                  const sc = scoreData.byId[entry.id];
                  const mo = scoreData.months[dayOf(entry).slice(0, 7)] || {};
                  return (
                    <div onClick={ev => ev.stopPropagation()} style={{ flexBasis: "100%", borderTop: `1px solid ${C.border}`, paddingTop: 10, fontSize: 12, cursor: "default" }}>
                      <div style={{ fontWeight: 700, marginBottom: 6 }}>Score {sc.score} out of 100{sc.partial ? " (partial: some information is missing)" : ""}</div>
                      {sc.parts.map(pt => (
                        <div key={pt.key} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "3px 0", color: pt.na ? C.muted : pt.missing && pt.key !== "money" ? C.yellow : C.text }}>
                          <span>{pt.label}{pt.note ? ` · ${pt.note}` : ""}</span>
                          <span style={{ fontFamily: "'DM Mono', monospace", whiteSpace: "nowrap" }}>{pt.na ? "n/a" : pt.missing && pt.key !== "money" ? "not counted" : `${pt.got} / ${pt.max}`}</span>
                        </div>
                      ))}
                      <div style={{ color: C.muted, marginTop: 6, lineHeight: 1.5 }}>
                        {sc.partial ? "A * means a piece is missing, so this trade can't be picked as best or worst of the month. Add: " + sc.missing.join("; ") + ". " : ""}
                        {mo.marks === false ? `Best and worst for this month show once ${5} trades are fully scored (${mo.scored} of ${mo.total} so far).` : ""}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          }

          // Skip children — they're rendered as part of their parent group
          if (isChild) return null;

          // Skip malformed entries with no instrument (e.g. corrupted sync records)
          if (!e.instrument && !e.result && !e.dateTime) return null;

          if (isParent && children.length > 0) {
            return (
              <div key={e.id} style={{
                border: `1px solid ${C.accent}44`, borderRadius: 12, overflow: "hidden",
              }}>
                <div style={{
                  background: C.accentDim, padding: "8px 16px", fontSize: 11, fontWeight: 700,
                  color: C.accent, fontFamily: "'DM Mono', monospace", letterSpacing: 1,
                }}>
                  🔗 Partial Position · {e.instrument} · {children.length + 1} parts
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, padding: 8 }}>
                  {renderCard(e, null, false)}
                  {children.map((child, ci) => renderCard(child, `Part ${ci + 2}`, true))}
                </div>
              </div>
            );
          }

          return renderCard(e, null, false);
        })
        )}
      </div>
      {replayEntry && <TradeReplayModal entry={replayEntry} onClose={() => setReplayEntry(null)} settings={settings} />}
      {showDebrief && filterDay && (
        <DailyDebriefModal
          date={filterDay}
          entries={displayed}
          settings={settings}
          onClose={() => setShowDebrief(false)}
        />
      )}

      {bulkConfirm && (
        <div style={{ position: "fixed", inset: 0, background: "#000a", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }} onClick={() => setBulkConfirm(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14, padding: "32px 36px", maxWidth: 380, width: "90%", textAlign: "center" }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>🗑️</div>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>Delete {sel.length} trade{sel.length === 1 ? "" : "s"}?</div>
            <div style={{ color: C.muted, fontSize: 13, marginBottom: 28 }}>This cannot be undone, and they are removed from your other devices too. To keep a copy first, cancel and use Settings → Backup.</div>
            <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
              <button onClick={() => setBulkConfirm(false)} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "10px 24px", cursor: "pointer", fontSize: 13, fontFamily: "inherit" }}>Cancel</button>
              <button data-testid="bulk-confirm" onClick={() => { onDeleteMany(sel); setSel([]); setBulkConfirm(false); setSelMode(false); }} style={{ background: C.loss, border: "none", color: "#fff", borderRadius: 8, padding: "10px 24px", cursor: "pointer", fontSize: 13, fontFamily: "inherit", fontWeight: 700 }}>Delete {sel.length}</button>
            </div>
          </div>
        </div>
      )}
      {/* Delete confirmation modal */}
      {deleteConfirm && (
        <div style={{
          position: "fixed", inset: 0, background: "#000a", zIndex: 1000,
          display: "flex", alignItems: "center", justifyContent: "center",
        }} onClick={() => setDeleteConfirm(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
            padding: "32px 36px", maxWidth: 360, width: "90%", textAlign: "center",
          }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>🗑️</div>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>Delete this trade?</div>
            <div style={{ color: C.muted, fontSize: 13, marginBottom: 28 }}>This cannot be undone.</div>
            <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
              <button onClick={() => setDeleteConfirm(null)} style={{
                background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
                borderRadius: 8, padding: "10px 24px", cursor: "pointer", fontSize: 13, fontFamily: "inherit",
              }}>Cancel</button>
              <button onClick={() => { onDelete(deleteConfirm); setDeleteConfirm(null); }} style={{
                background: C.loss, border: "none", color: "#fff",
                borderRadius: 8, padding: "10px 24px", cursor: "pointer", fontSize: 13,
                fontFamily: "inherit", fontWeight: 700,
              }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── POINT VALUE HELPER ────────────────────────────────────────────────────────
// US30:   $1 per point per 1.0 lot  → dollarPerPt = lots * 1
// XAUUSD: $100 per $1 move per 1.0 lot → dollarPerPt = lots * 100
const INDICES   = new Set(["US30","US500","US100","UK100","GER40","JP225"]);
const COMMODITIES = new Set(["XAUUSD","SILVER","USOIL","UKOIL","NATGAS"]);
const FOREX_CRYPTO = new Set(["EURUSD","GBPUSD","USDJPY","USDCHF","AUDUSD","USDCAD","NZDUSD","BTCUSD","ETHUSD"]);

// ── FUTURES ──────────────────────────────────────────────────────────────────
// Editable in Settings. perPt = dollars per point per contract. fee = round-turn fee per contract.
const DEFAULT_FUTURES = [
  { sym: "YM",  name: "Mini Dow",         perPt: 5,    fee: 0 },
  { sym: "MYM", name: "Micro Dow",        perPt: 0.5,  fee: 0 },
  { sym: "ES",  name: "Mini S&P 500",     perPt: 50,   fee: 0 },
  { sym: "MES", name: "Micro S&P 500",    perPt: 5,    fee: 0 },
  { sym: "NQ",  name: "Mini Nasdaq",      perPt: 20,   fee: 0 },
  { sym: "MNQ", name: "Micro Nasdaq",     perPt: 2,    fee: 0 },
];
let FUTURES_TABLE = DEFAULT_FUTURES;
let ACCOUNT_CFG = {};   // id -> account, so every screen can use that account's own fees
function setAccountCfg(list) { const m = {}; (list || []).forEach(a => { m[a.id] = a; }); ACCOUNT_CFG = m; }
// Dollar result of one trade. Uses the trade's account fees when that account has them, else the shared futures table.
// Whole cents, halves rounded away from zero (80.175 -> 80.18). The tiny nudge stops 80.17499999 from rounding down.
function roundCents(x) { return isFinite(x) ? Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100 : x; }
function entryDollars(e, pts) {
  let base = pointsToDollars(pts, e.instrument, e.lotSize);
  // An account can price index CFD lots its own way (a live broker's lot is not a prop firm's lot).
  const ac = ACCOUNT_CFG[e.accountId];
  const ipp = ac ? parseFloat(ac.indexPerPt) : 0;
  if (ipp > 0 && INDICES.has(e.instrument)) base = parseFloat(pts) * (parseFloat(e.lotSize) || 0) * ipp;
  // If the broker's own file gave the profit, that is the real number (different brokers and account types price a "lot" differently): use it exactly.
  const bp = parseFloat(e.brokerPnl);
  if (isFinite(bp)) base = bp - futuresFee(e.instrument, parseFloat(e.lotSize) || 0);
  const a = ACCOUNT_CFG[e.accountId];
  const f = futureInfo(e.instrument);
  if (!a || !f || !(a.fees || []).length) return roundCents(base);
  const row = a.fees.find(r => String(r.sym || "").toUpperCase() === String(f.sym).toUpperCase());
  if (!row) return roundCents(base);
  const lots = parseFloat(e.lotSize) || 0;
  return roundCents(base + futuresFee(e.instrument, lots) - 2 * (parseFloat(row.perSide) || 0) * lots);
}
// Drawdown floor. static: start - amount. trailing: highest balance - amount (never lower than the start floor).
// trailLock: trails until profit reaches the amount, then stays at start + lock level.
// Live accounts have no separate starting balance: it is the first deposit, and later deposits and withdrawals move it.
// Props start at the account size and only have payouts (withdrawals). Returns { start, cash } or null.
// Prop accounts: every cash line is a payout, typed as a plain positive number and taken off the balance. Live: + deposit, - withdrawal.
function flowAmt(a, c) { const v = parseFloat(c.amount) || 0; return a.kind === "live" ? v : -Math.abs(v); }
function accountBase(a) {
  const flows = (a.cashflows || []).map(c => ({ date: c.date || "", amt: flowAmt(a, c) })).filter(c => c.amt !== 0);
  if (a.kind === "live") {
    const deps = flows.filter(c => c.amt > 0).sort((x, y) => x.date.localeCompare(y.date));
    if (deps.length) {
      const first = deps[0];
      const rest = flows.reduce((sum, c) => sum + c.amt, 0) - first.amt;
      return { start: first.amt, cash: rest, fromDeposits: true };
    }
  }
  const start = parseFloat(a.startBalance);
  if (!isFinite(start)) return null;
  return { start, cash: flows.reduce((sum, c) => sum + c.amt, 0) };
}
function drawdownStatus(a, sortedTrades) {
  const dd = parseFloat(a.maxDrawdown), start = accountBase(a)?.start;
  const type = a.ddType || "";
  if (!(dd > 0) || !isFinite(start) || !type) return null;
  let bal = start, peak = start;
  sortedTrades.forEach(e => { bal += entryDollars(e, parseFloat(e.tradePipCount) || 0); peak = Math.max(peak, bal); });
  const lockAt = start + (parseFloat(a.ddLockOffset) || 0);
  let floor = start - dd, locked = false;
  if (type === "trailing") floor = Math.max(start - dd, peak - dd);
  else if (type === "trailLock") {
    if (peak - start >= dd) { floor = lockAt; locked = true; }
    else floor = Math.max(start - dd, peak - dd);
  }
  return { type, floor, locked, bal, peak, room: bal - floor };
}
// Daily loss limit in dollars for one day. The account can set it as $, as % of the starting balance,
// or as % of the balance at the start of that day (so it shrinks and grows with the account).
function dailyLimitFor(a, allEntries, day) {
  const v = parseFloat(a?.dailyLossLimit);
  if (!(v > 0)) return 0;
  const mode = a.dllMode || "usd";
  if (mode === "usd") return v;
  const base = accountBase(a);
  if (!base) return 0;
  const start = base.start;
  if (mode === "pctStart") return start * v / 100;
  const from = a.startDate || "";
  const live = !!base.fromDeposits;   // live: the first deposit is inside the cash list
  const inclDay = live ? (c => !c.date || c.date <= day) : (c => !c.date || c.date < day);
  const flowSum = (a.cashflows || []).filter(inclDay).reduce((x, c) => x + flowAmt(a, c), 0);
  const cash = live ? flowSum - start : flowSum;
  const pnl = allEntries.filter(e => e.accountId === a.id && dayOf(e) < day && (!from || (e.dateTime || "").slice(0, 10) >= from))
    .reduce((x, e) => x + entryDollars(e, parseFloat(e.tradePipCount) || 0), 0);
  return Math.max(0, (start + cash + pnl) * v / 100);
}
const DLL_MODES = { usd: "$", pctStart: "% of starting balance", pctDay: "% of the balance at the start of each day" };
// Settings as seen through one account: its own daily loss limit replaces the general one.
function settingsForAccount(settings, a, allEntries) {
  if (!a || !(parseFloat(a.dailyLossLimit) > 0)) return settings;
  return { ...settings, dailyLossLimit: dailyLimitFor(a, allEntries || [], "9999-12-31"), dllForDay: day => dailyLimitFor(a, allEntries || [], day) };
}
// Account trades in time order, from its start date.
function accountTrades(a, entries) {
  const from = a.startDate || "";
  return entries.filter(e => e.accountId === a.id && (!from || (e.dateTime || "").slice(0, 10) >= from)).slice().sort((x, y) => (x.dateTime || "").localeCompare(y.dateTime || ""));
}
// Balance = starting balance + deposits/withdrawals + the journal's net result for that account.
function accountBalance(a, entries) {
  const base = accountBase(a);
  if (!base) return null;
  const { start, cash } = base;
  const from = a.startDate || "";
  const pnl = entries.filter(e => e.accountId === a.id && (!from || (e.dateTime || "").slice(0, 10) >= from))
    .reduce((s, e) => s + entryDollars(e, parseFloat(e.tradePipCount) || 0), 0);
  return { start, cash, pnl, balance: start + cash + pnl };
}
let CUSTOM_PIPS = {};   // your per-market dollar values from Settings, so every screen uses them
function setCustomPips(m) { CUSTOM_PIPS = m || {}; }
function setFuturesTable(t) { FUTURES_TABLE = Array.isArray(t) && t.length ? t : DEFAULT_FUTURES; }
// "MNQZ6", "YMH27", "ES1!" and plain "YM" all resolve to the table row. Anything else returns null.
function futureInfo(instrument) {
  if (!instrument) return null;
  const x = String(instrument).trim().toUpperCase();
  const find = sym => FUTURES_TABLE.find(r => String(r.sym).toUpperCase() === sym) || null;
  let row = find(x);
  if (row) return row;
  const m = x.match(/^([A-Z]{1,3})[FGHJKMNQUVXZ]\d{1,2}$/) || x.match(/^([A-Z]{1,3})1!$/);
  return m ? find(m[1]) : null;
}
function futuresFee(instrument, lots) {
  const f = futureInfo(instrument);
  const n = parseFloat(lots) || 0;
  return f ? (parseFloat(f.fee) || 0) * n : 0;
}

// ── TILT / OVERTRADING DETECTOR ──────────────────────────────────────────────
// Plain rules, no AI. Looks at each day's trades in time order.
// Goals you can add or delete in Settings. Each is one setting key; a number above 0 switches it on.
// Three have a built-in starting value (4 trades a day, 1 minute re-entry, stop after 2 losses); deleting one writes goalsOff[key] so the starting value stops applying.
export const GOAL_DEFAULTS = { maxTradesPerDay: 4, reentryMinutes: 1, lossStreakStop: 2, sizeAfterLoss: 1 };
export const GOAL_TYPES = [
  { k: "dailyLossLimit", label: "Daily loss limit", unit: "$", ph: "600", group: "Day" },
  { k: "dailyProfitTarget", label: "Daily profit target", unit: "$", ph: "500", group: "Day" },
  { k: "dailyPointTarget", label: "Daily point target", unit: "pts", ph: "100", group: "Day" },
  { k: "dailyPointLimit", label: "Daily point loss limit", unit: "pts", ph: "100", group: "Day" },
  { k: "maxTradesPerDay", label: "Max trades per day", unit: "", ph: "4", group: "Day" },
  { k: "weeklyLossLimit", label: "Weekly loss limit", unit: "$", ph: "1500", group: "Week" },
  { k: "weeklyProfitTarget", label: "Weekly profit target", unit: "$", ph: "2000", group: "Week" },
  { k: "weeklyPointTarget", label: "Weekly point target", unit: "pts", ph: "300", group: "Week" },
  { k: "weeklyPointLimit", label: "Weekly point loss limit", unit: "pts", ph: "300", group: "Week" },
  { k: "maxTradesPerWeek", label: "Max trades per week", unit: "", ph: "15", group: "Week" },
  { k: "reentryMinutes", label: "Wait after a loss (minutes, counted from when the last trade closed)", unit: "min", ph: "1", group: "Streaks and waits" },
  { k: "sizeAfterLoss", label: "Flag a bigger size right after a loss (more than this % bigger than the losing trade)", unit: "%", ph: "1", group: "Streaks and waits" },
  { k: "lossStreakStop", label: "Stop after this many losses in a row", unit: "", ph: "2", group: "Streaks and waits" },
  { k: "winStreakStop", label: "Stop after this many wins in a row", unit: "", ph: "3", group: "Streaks and waits" },
  { k: "maxLossPerTrade", label: "Max loss on one trade", unit: "$", ph: "300", group: "Each trade" },
  { k: "minRulesPct", label: "Minimum share of your rules followed on a trade", unit: "%", ph: "80", group: "Each trade" },
];
export function goalVal(settings, k) {
  if (settings?.goalsOff && settings.goalsOff[k]) return 0;
  const n = parseFloat(settings?.[k]);
  if (n > 0) return n;
  return GOAL_DEFAULTS[k] || 0;
}

export function detectTilt(entries, settings) {
  const maxTrades = goalVal(settings, "maxTradesPerDay");
  const reMin = goalVal(settings, "reentryMinutes");
  const lossN = goalVal(settings, "lossStreakStop"), winN = goalVal(settings, "winStreakStop");
  const dLoss = goalVal(settings, "dailyLossLimit"), dProfit = goalVal(settings, "dailyProfitTarget");
  const dPtsGoal = goalVal(settings, "dailyPointTarget"), dPtsLimit = goalVal(settings, "dailyPointLimit");
  const wLossGoal = goalVal(settings, "weeklyLossLimit"), wProfitGoal = goalVal(settings, "weeklyProfitTarget");
  const wPtsGoal = goalVal(settings, "weeklyPointTarget"), wPtsLimit = goalVal(settings, "weeklyPointLimit");
  const wMaxTrades = goalVal(settings, "maxTradesPerWeek");
  const sizeUp = goalVal(settings, "sizeAfterLoss");
  const maxLossTrade = goalVal(settings, "maxLossPerTrade"), minRules = goalVal(settings, "minRulesPct");
  const money = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
  const pts = e => parseFloat(e.tradePipCount) || 0;
  const weekKey = day => { const d = new Date(day + "T12:00:00"); d.setDate(d.getDate() - d.getDay()); return d.toISOString().slice(0, 10); }; // calendar weeks run Sunday to Saturday
  let curWeek = "", wMoney = 0, wPts = 0, wCount = 0;
  const byDay = {};
  entries.forEach(e => { const d = dayOf(e); if (d) (byDay[d] = byDay[d] || []).push(e); });
  const days = [];
  Object.keys(byDay).sort().forEach(day => {
    const list = byDay[day].slice().sort((a, b) => (a.dateTime || "").localeCompare(b.dateTime || ""));
    const flags = []; // { code, text, tradeId }
    { const wk = weekKey(day); if (wk !== curWeek) { curWeek = wk; wMoney = 0; wPts = 0; wCount = 0; } }
    let dayPts = 0;
    if (maxTrades && list.length > maxTrades) flags.push({ code: "over", text: `${list.length} trades (your cap is ${maxTrades})` });
    let running = 0, streak = 0, wins = 0;
    list.forEach((e, i) => {
      const prev = list[i - 1];
      const t = new Date(e.dateTime).getTime();
      // Gap is counted from when the previous trade closed (if its exit time is saved), otherwise from its entry.
      let pt = prev ? new Date(prev.dateTime).getTime() : 0;
      if (prev && prev.exitDateTime) { const px = new Date(prev.exitDateTime).getTime(); if (isFinite(px) && px >= pt && px <= t) pt = px; }
      const prevLoss = prev && money(prev) < 0;
      if (reMin && prevLoss && t - pt >= 0 && (t - pt) / 60000 <= reMin) flags.push({ code: "quick", text: `Re-entered within ${reMin} min of a losing trade (${(e.dateTime || "").slice(11, 16)})`, tradeId: e.id });
      if (sizeUp && prevLoss && sizeOf(e) > sizeOf(prev) * (1 + sizeUp / 100)) flags.push({ code: "size", text: `Bigger size right after a loss (${prev.lotSize} to ${e.lotSize}) at ${(e.dateTime || "").slice(11, 16)}`, tradeId: e.id });
      if (lossN && streak >= lossN) flags.push({ code: "streak", text: `Traded again after ${streak} losses in a row (${(e.dateTime || "").slice(11, 16)})`, tradeId: e.id });
      const dl = settings?.dllForDay ? settings.dllForDay(day) : dLoss;
      if (dl && running <= -dl) flags.push({ code: "limit", text: `Traded after hitting the daily loss limit (${(e.dateTime || "").slice(11, 16)})`, tradeId: e.id });
      const hhmm = (e.dateTime || "").slice(11, 16);
      if (winN && wins >= winN) flags.push({ code: "wstreak", text: `Traded again after ${wins} wins in a row (${hhmm})`, tradeId: e.id });
      if (dProfit && running >= dProfit) flags.push({ code: "dprofit", text: `Traded after reaching the daily profit target (${hhmm})`, tradeId: e.id });
      if (dPtsGoal && dayPts >= dPtsGoal) flags.push({ code: "dtarget", text: `Traded after reaching the daily point target (${hhmm})`, tradeId: e.id });
      if (dPtsLimit && dayPts <= -dPtsLimit) flags.push({ code: "dpl", text: `Traded after hitting the daily point loss limit (${hhmm})`, tradeId: e.id });
      if (wLossGoal && wMoney <= -wLossGoal) flags.push({ code: "wlimit", text: `Traded after hitting the weekly loss limit (${hhmm})`, tradeId: e.id });
      if (wProfitGoal && wMoney >= wProfitGoal) flags.push({ code: "wprofit", text: `Traded after reaching the weekly profit target (${hhmm})`, tradeId: e.id });
      if (wPtsGoal && wPts >= wPtsGoal) flags.push({ code: "wtarget", text: `Traded after reaching the weekly point target (${hhmm})`, tradeId: e.id });
      if (wPtsLimit && wPts <= -wPtsLimit) flags.push({ code: "wpl", text: `Traded after hitting the weekly point loss limit (${hhmm})`, tradeId: e.id });
      if (wMaxTrades && wCount >= wMaxTrades) flags.push({ code: "wover", text: `Trade number ${wCount + 1} this week (your cap is ${wMaxTrades}) at ${hhmm}`, tradeId: e.id });
      const m = money(e);
      if (maxLossTrade && m <= -maxLossTrade) flags.push({ code: "bigloss", text: `Lost ${fmtDollar(m)} on one trade (your max is $${maxLossTrade}) at ${hhmm}`, tradeId: e.id });
      if (minRules) {
        const rl = e.snapshotRules && e.snapshotRules.length ? e.snapshotRules : (settings?.disciplineRules || []);
        const ans = e.tradeRules || {}, answered = rl.filter(r => ans[r.id] !== undefined);
        if (answered.length) { const pct = Math.round(100 * answered.filter(r => ans[r.id] === true).length / answered.length); if (pct < minRules) flags.push({ code: "lowrules", text: `Followed ${pct}% of your rules (your minimum is ${minRules}%) at ${hhmm}`, tradeId: e.id }); }
      }
      running += m; dayPts += pts(e); wMoney += m; wPts += pts(e); wCount += 1; streak = m < 0 ? streak + 1 : 0; wins = m > 0 ? wins + 1 : 0;
    });
    days.push({ day, trades: list, flags, pnl: running });
  });
  return days;
}

// Trade scores (0-100), best/worst of each month. Cached for the last entries + settings it saw.
let _scoreCache = { e: null, s: null, v: null };
function computeScores(entries, settings) {
  if (_scoreCache.e === entries && _scoreCache.s === settings) return _scoreCache.v;
  const wrongTags = new Set([...WRONG_CHIPS, ...(settings?.mistakeTags || []), ...(settings?.retiredTags || [])]);
  const tiltIds = new Set();
  const groups = {};
  (entries || []).forEach(e => { (groups[e.accountId || ""] = groups[e.accountId || ""] || []).push(e); });
  Object.entries(groups).forEach(([id, list]) => {
    const acc = (settings?.propAccounts || []).find(x => x.id === id);
    detectTilt(list, settingsForAccount(settings, acc, entries)).forEach(d => d.flags.forEach(f => { if (f.tradeId) tiltIds.add(f.tradeId); }));
  });
  const dollars = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
  const v = scoreAll(entries || [], { dollars, tiltIds, wrongTags, settings });
  v.tiltIds = tiltIds; v.wrongTags = wrongTags; v.dollars = dollars;
  _scoreCache = { e: entries, s: settings, v };
  return v;
}
// Inputs for the limit warnings: today's numbers for every open account.
function computeLimitWarnings(entries, settings) {
  const key = tradeDayNow();
  const money = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
  const accts = (settings?.propAccounts || []).filter(a => !a.closed).map(a => {
    const ts = accountTrades(a, entries);
    const perDay = {}; ts.forEach(e => { const d = dayOf(e); perDay[d] = (perDay[d] || 0) + money(e); });
    const today = perDay[key] || 0;
    const ddS = drawdownStatus(a, ts), size = parseFloat(a.maxDrawdown);
    const tgt = parseFloat(a.profitTarget), cp = parseFloat(a.consistencyPct);
    return {
      name: a.nickname || "Account", today,
      dll: dailyLimitFor(a, entries, key) || 0,
      dd: ddS && size > 0 ? { room: ddS.room, size, floor: ddS.floor } : null,
      cap: tgt > 0 && cp > 0 ? tgt * cp / 100 : 0,
      bestDay: Math.max(0, ...Object.values(perDay)),
    };
  });
  return buildWarnings(accts);
}
function LimitStrip({ entries, settings }) {
  const list = useMemo(() => computeLimitWarnings(entries, settings), [entries, settings]);
  if (!list.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
      {list.map((w, i) => {
        const col = w.level === "red" ? C.loss : C.yellow;
        return (
          <div key={i} style={{ background: col + "18", border: `1px solid ${col}77`, color: C.text, borderRadius: 8, padding: "8px 12px", fontSize: 12, lineHeight: 1.5, overflowWrap: "anywhere" }}>
            <strong style={{ color: col }}>{w.level === "red" ? "🛑" : "⚠️"} {w.name}</strong> · {w.text}
          </div>
        );
      })}
    </div>
  );
}
function loadDebriefs() {
  const out = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && /^debrief_\d{4}-\d\d-\d\d$/.test(k)) { try { out[k.slice(8)] = JSON.parse(localStorage.getItem(k) || "{}"); } catch {} } } } catch {}
  return out;
}
function debriefDaySet() {
  const s = new Set();
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && /^(S_)?debrief_\d{4}-\d\d-\d\d$/.test(k)) s.add(k.slice(-10)); } } catch {}
  return s;
}

function pipValuePerLot(instrument, settings) {
  const fut = futureInfo(instrument);
  if (fut) return parseFloat(fut.perPt) || 0;
  const cpv = parseFloat(((settings && settings.customPipValues) || CUSTOM_PIPS)[instrument]);
  if (INDICES.has(instrument))    return cpv > 0 ? cpv : 1;          // $1/pt/lot unless you set your broker's value in Settings
  if (COMMODITIES.has(instrument)) return cpv > 0 ? cpv : 100;        // $100/pt/lot unless set
  if (FOREX_CRYPTO.has(instrument)) {
    // Use custom pip value from settings if set
    const custom = ((settings && settings.customPipValues) || CUSTOM_PIPS)[instrument];
    return custom ? parseFloat(custom) : 10; // default $10/pip/lot
  }
  return 1; // fallback
}

function pointsToDollars(pts, instrument, lotSize, settings) {
  const lots = parseFloat(lotSize) || 0;
  const perPtPerLot = pipValuePerLot(instrument, settings);
  // Futures: P&L is shown after fees (fee is 0 until you set it in Settings)
  return parseFloat(pts) * lots * perPtPerLot - futuresFee(instrument, lots);
}

function fmtDollar(n) {
  if (isNaN(n) || n === 0) return "$0.00";
  const abs = Math.abs(n).toFixed(2);
  return (n >= 0 ? "+$" : "-$") + Number(abs).toLocaleString("en-US", { minimumFractionDigits: 2 });
}

// ── ACCOUNTS TAB ─────────────────────────────────────────────────────────────
function AccountsView({ entries, settings, nav }) {
  const [showClosed, setShowClosed] = useState(false);
  const [only, setOnly] = useState(() => (nav && nav.view === "accounts" && nav.key && nav.key.startsWith("acct:") && nav.key !== "acct:all") ? nav.key.slice(5) : null);
  useEffect(() => { if (nav && nav.view === "accounts") setOnly(nav.key && nav.key.startsWith("acct:") && nav.key !== "acct:all" ? nav.key.slice(5) : null); }, [nav && nav.n]);
  const accounts = (settings?.propAccounts || []).filter(a => only ? a.id === only : (showClosed || !a.closed));
  const pos = v => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; };
  const money = n => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const todayKey = tradeDayNow();
  const KIND = { eval: "Evaluation", funded: "Funded", live: "Live" };
  // Limit rows: green under 70% used, yellow from 70%, red at 100% (same as the warning bar on Calendar and Log).
  const lvColor = f => (f >= 1 ? C.loss : f >= 0.7 ? C.yellow : C.accent);
  const Row = ({ label, val, color, note, bar }) => (
    <div style={{ padding: "9px 0", borderBottom: `1px solid ${C.border}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 13, color: C.muted }}>{label}</span>
        <span style={{ fontSize: 15, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: bar != null && bar >= 0.7 ? lvColor(bar) : (color || C.text), textAlign: "right" }}>{val}</span>
      </div>
      {bar != null && isFinite(bar) && <Bar frac={bar} color={lvColor(bar)} />}
      {note && <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>{note}</div>}
    </div>
  );
  const Bar = ({ frac, color }) => (
    <div style={{ height: 6, background: C.border, borderRadius: 3, margin: "6px 0 2px", overflow: "hidden" }}>
      <div style={{ width: `${Math.max(0, Math.min(1, frac)) * 100}%`, height: "100%", background: color || C.accent }} />
    </div>
  );
  return (
    <div style={{ maxWidth: 900, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>🏦 Accounts</div>
        <label style={{ fontSize: 12, color: C.muted, display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> Show closed accounts
        </label>
      </div>
      <TipNote id="limits"><strong>Limit bars.</strong> Each bar shows how much of a limit is used (daily loss, drawdown, most in one day): green under 70%, yellow from 70%, red at the limit. When you get close, the same warning also shows at the top of the Calendar and the Log.</TipNote>
      {accounts.length === 0 && <div style={{ color: C.muted, lineHeight: 1.7, padding: "40px 0", textAlign: "center" }}>No accounts yet. Add one in Settings, Trading Accounts (a nickname only, never the account number).</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
        {accounts.map(a => {
          const from = a.startDate || "";
          const ts = entries.filter(e => e.accountId === a.id && (!from || (e.dateTime || "").slice(0, 10) >= from)).slice().sort((x, y) => (x.dateTime || "").localeCompare(y.dateTime || ""));
          const perDay = {}; let cum = 0, peak = 0, dd = 0, over = 0;
          ts.forEach(e => {
            const m = entryDollars(e, parseFloat(e.tradePipCount) || 0); cum += m; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum);
            const d = dayOf(e); perDay[d] = (perDay[d] || 0) + m;
            if (overAccountMax(e, a)) over++;
          });
          const days = Object.entries(perDay).map(([d, v]) => ({ d, v }));
          const best = days.length ? Math.max(...days.map(x => x.v)) : 0;
          const today = perDay[todayKey] || 0;
          const bal = accountBalance(a, entries);
          const target = pos(a.profitTarget), dll = dailyLimitFor(a, entries, todayKey), mdd = pos(a.maxDrawdown), cons = pos(a.consistencyPct);
          const cap = target && cons ? target * cons / 100 : 0;
          const pct = cum > 0 ? best / cum * 100 : 0;
          const checked = target ? cum >= target : cum > 0;
          const wdN = pos(a.winDaysCount), wdMin = pos(a.winDayMin);
          const wd = wdN ? days.filter(x => x.v >= (wdMin || 0.01)).length : 0;
          const lim = accountLimits(a);
          const ddS = drawdownStatus(a, ts);
          return (
            <div key={a.id} id={`acct-${a.id}`} style={{ scrollMarginTop: 70, background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12, padding: 18, opacity: a.closed ? 0.7 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{a.nickname || "Account"}</div>
                <div style={{ fontSize: 11, color: C.muted }}>{[KIND[a.kind], pos(a.size) ? "$" + pos(a.size).toLocaleString("en-US") : "", a.closed ? "closed" : ""].filter(Boolean).join(" · ")}</div>
              </div>
              {bal && <Row label="Balance now" val={money(bal.balance)} note={`Started ${money(bal.start)}${bal.cash ? `, deposits and withdrawals ${bal.cash >= 0 ? "+" : "-"}${money(Math.abs(bal.cash))}` : ""}`} />}
              <Row label="Net P&L" val={fmtDollar(cum)} color={cum >= 0 ? C.accent : C.loss} note={`${ts.length} trade${ts.length === 1 ? "" : "s"}${from ? ` since ${from}` : ""}`} />
              {days.length > 0 && <Row label="Worst day" val={fmtDollar(Math.min(...days.map(x => x.v)))} color={Math.min(...days.map(x => x.v)) < 0 ? C.loss : C.text} />}
              <Row label="Today" val={fmtDollar(today)} color={today > 0 ? C.accent : today < 0 ? C.loss : C.text} />
              {target > 0 && (
                <div style={{ padding: "9px 0", borderBottom: `1px solid ${C.border}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ fontSize: 13, color: C.muted }}>Profit target</span><span style={{ fontSize: 14, fontWeight: 700, fontFamily: "'DM Mono', monospace" }}>{fmtDollar(cum)} of ${target.toLocaleString("en-US")}</span></div>
                  <Bar frac={cum / target} />
                </div>
              )}
              {dll > 0 && <Row label="Daily loss limit" val={`${fmtDollar(Math.min(0, today))} of -$${dll.toLocaleString("en-US", { maximumFractionDigits: 2 })}`} color={today <= -dll ? C.loss : C.text} bar={Math.max(0, -today) / dll} note={(a.dllMode || "usd") !== "usd" ? `${a.dailyLossLimit}% of ${a.dllMode === "pctDay" ? "the balance at the start of today" : "the starting balance"}` : undefined} />}
              {ddS && <Row label={`Drawdown floor (${{ static: "fixed", trailing: "trailing", trailLock: ddS.locked ? "trailing, now locked" : "trailing until it locks" }[ddS.type]})`} val={money(ddS.floor)} color={ddS.room <= 0 ? C.loss : C.text} bar={mdd > 0 ? 1 - ddS.room / mdd : null}
                note={`Balance ${money(ddS.bal)}. Room before the floor: ${money(Math.max(0, ddS.room))}${ddS.room <= 0 ? ". The floor is hit." : ""}${ddS.type !== "static" && !ddS.locked ? ` Highest balance so far ${money(ddS.peak)}.` : ""} Updates when a trade closes; open trades are not counted.`} />}
              {mdd > 0 && !ddS && <Row label="Biggest drop from a peak" val={`${fmtDollar(-dd)} of -$${mdd.toLocaleString("en-US")}`} color={dd >= mdd ? C.loss : C.text} bar={dd / mdd} note="Measured from your best point in this journal. The firm's own drawdown rule may differ." />}
              {cons > 0 && (
                <>
                  <Row label={`Consistency: best day vs total profit (limit ${cons}%)`} val={cum > 0 ? `${pct.toFixed(0)}%` : "—"} color={checked && pct > cons ? C.loss : C.text}
                    note={cum > 0 ? `Best day ${fmtDollar(best)} of ${fmtDollar(cum)} total.${checked ? "" : " The rule is checked when you reach the target, so this will change."}` : "No profit yet."} />
                  {cap > 0 && <Row label={`Most in one day (${cons}% of $${target.toLocaleString("en-US")})`} val={`$${cap.toLocaleString("en-US")}`} color={best > cap ? C.loss : C.text} bar={Math.max(0, today) / cap} note={`Room left today: ${money(Math.max(0, cap - Math.max(0, today)))}. Best day so far ${fmtDollar(best)} (${Math.round(best / cap * 100)}% of this).${best > cap ? ` A day over the cap breaks the rule; you would need about $${Math.ceil(best / (cons / 100)).toLocaleString("en-US")} total profit to still pass.` : ""}`} />}
                </>
              )}
              {wdN > 0 && (
                <div style={{ padding: "9px 0", borderBottom: `1px solid ${C.border}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ fontSize: 13, color: C.muted }}>Winning days{wdMin ? ` of $${wdMin.toLocaleString("en-US")} or more` : ""}</span><span style={{ fontSize: 14, fontWeight: 700, fontFamily: "'DM Mono', monospace" }}>{wd} of {wdN}</span></div>
                  <Bar frac={wd / wdN} />
                </div>
              )}
              {pos(a.minTradingDays) > 0 && (() => { const need = pos(a.minTradingDays), have = days.length; return (
                <div style={{ padding: "9px 0", borderBottom: `1px solid ${C.border}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ fontSize: 13, color: C.muted }}>Trading days (minimum {need})</span><span style={{ fontSize: 15, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: have >= need ? C.accent : C.text }}>{have} of {need}</span></div>
                  <Bar frac={have / need} />
                  <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>{have >= need ? "Minimum reached." : `${need - have} more trading day${need - have === 1 ? "" : "s"} needed.`}</div>
                </div>
              ); })()}
              {lim.mini > 0 && <Row label="Max contracts" val={`${lim.mini} mini or ${lim.micro} micro`} color={over ? C.loss : C.text} note={over ? `${over} trade${over === 1 ? "" : "s"} over the max.` : undefined} />}
              {!bal && <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>Add a starting balance in Settings to see its balance.</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── SETTINGS VIEW ─────────────────────────────────────────────────────────────
async function handlePlanFileUpload(e, set2) {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const name = file.name;
  const ext = name.split(".").pop().toLowerCase();
  try {
    if (ext === "txt") {
      const text = await file.text();
      set2("tradingPlanText", text.trim(), "tradingPlanName", name);
    } else if (ext === "pdf") {
      const arrayBuffer = await file.arrayBuffer();
      if (!window.pdfjsLib) {
        await new Promise((res, rej) => {
          const s = document.createElement("script");
          s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
          s.onload = res; s.onerror = rej;
          document.head.appendChild(s);
        });
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      }
      const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      let text = "";
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        // Group items by Y position to reconstruct lines
        const lines = [];
        let currentLine = [];
        let lastY = null;
        for (const item of content.items) {
          const y = Math.round(item.transform[5]);
          if (lastY === null) lastY = y;
          if (Math.abs(y - lastY) > 2) {
            // New line — check if it's a bigger gap (paragraph break)
            const gap = Math.abs(y - lastY);
            if (currentLine.length) lines.push({ text: currentLine.join(" "), gap });
            currentLine = [];
            lastY = y;
          }
          if (item.str.trim()) currentLine.push(item.str);
        }
        if (currentLine.length) lines.push({ text: currentLine.join(" "), gap: 0 });

        // Build text with paragraph breaks for large gaps
        const avgGap = lines.length > 1
          ? lines.slice(0,-1).reduce((s,l) => s + l.gap, 0) / (lines.length - 1)
          : 14;
        for (const line of lines) {
          if (!line.text.trim()) continue;
          text += line.text + "\n";
          if (line.gap > avgGap * 1.5) text += "\n"; // paragraph break
        }
        text += "\n"; // page break
      }
      set2("tradingPlanText", text.trim(), "tradingPlanName", name);
    } else if (ext === "docx" || ext === "doc") {
      const arrayBuffer = await file.arrayBuffer();
      if (!window.mammoth) {
        await new Promise((res, rej) => {
          const s = document.createElement("script");
          s.src = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js";
          s.onload = res; s.onerror = rej;
          document.head.appendChild(s);
        });
      }
      const result = await window.mammoth.extractRawText({ arrayBuffer });
      set2("tradingPlanText", result.value.trim(), "tradingPlanName", name);
    } else {
      notify("Unsupported file type. Please use PDF, DOCX, or TXT.");
    }
  } catch(err) {
    notify("Could not read file: " + err.message);
  }
}

function CacheAllCandlesButton({ entries, apiKey }) {
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  function getUncached() {
    const seen = new Set();
    const pairs = [];
    entries.forEach(e => {
      if (!e.instrument || !e.dateTime) return;
      const key = `${e.instrument}_${e.dateTime.slice(0, 10)}`;
      if (!seen.has(key) && !_candleCache[key]) { seen.add(key); pairs.push({ instrument: e.instrument, date: e.dateTime.slice(0, 10), key }); }
    });
    return pairs;
  }

  async function cacheAll() {
    if (!IS_ELECTRON || !window.electronAPI?.fetchCandlesForDay) return;
    if (!apiKey) { notify("Add your Oanda API token in Settings → Trade Replay first."); return; }
    const pairs = getUncached();
    if (!pairs.length) { setStatus("done"); setTimeout(() => setStatus("idle"), 3000); return; }
    setStatus("caching");
    setProgress({ done: 0, total: pairs.length });
    let newCache = { ..._candleCache };
    for (let i = 0; i < pairs.length; i++) {
      try {
        const candles = await window.electronAPI.fetchCandlesForDay({ instrument: pairs[i].instrument, date: pairs[i].date, apiKey });
        if (candles && (candles.m1?.length || candles.m5?.length)) {
          newCache[pairs[i].key] = candles;
        }
      } catch {}
      setProgress({ done: i + 1, total: pairs.length });
    }
    _candleCache = newCache;
    window.electronAPI.candleCacheSet(newCache).catch(() => {});
    setStatus("done");
    setTimeout(() => setStatus("idle"), 4000);
  }

  const uncached = getUncached();
  if (!IS_ELECTRON) return null;

  return (
    <button onClick={cacheAll} disabled={status === "caching"} style={{
      background: status === "done" ? C.accentDim : C.panel,
      color: status === "done" ? C.accent : C.text,
      border: `1px solid ${status === "done" ? C.accent + "55" : C.border}`,
      borderRadius: 8, padding: "9px 18px", cursor: status === "caching" ? "default" : "pointer",
      fontSize: 13, fontWeight: 600, fontFamily: "inherit",
      opacity: status === "caching" ? 0.7 : 1, width: "100%", marginTop: 8,
    }}>
      {status === "caching" ? `↻ Caching… ${progress.done} / ${progress.total} days` :
       status === "done"    ? `✓ Candle cache up to date` :
       uncached.length === 0 ? `✓ All candles already cached` :
       `📦 Cache candles for ${uncached.length} uncached trade day${uncached.length !== 1 ? "s" : ""}`}
    </button>
  );
}

// ── Collapsible Section ───────────────────────────────────────────────────────
// A box where each line is one option. Keeps what you type, saves the list as you go.
function LinesEditor({ value, onChange, rows = 4 }) {
  const [text, setText] = useState((value || []).join("\n"));
  return (
    <textarea value={text} rows={rows} onChange={e => { setText(e.target.value); onChange(lines2list(e.target.value)); }}
      style={{ ...textareaStyle, marginTop: 0, minHeight: 0, fontFamily: "inherit", fontSize: 13, lineHeight: 1.6 }} />
  );
}

function SessionsPanel({ local, set }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.6 }}>
        Every trade gets its session from the entry time, read as Eastern (New York) time, the same hours all year (daylight saving included automatically). A trade belongs to the newest session that has opened and counts in one session only.
      </div>
      {SESSION_WINDOWS.map(([n, w]) => <div key={n} style={{ fontSize: 13, color: C.text, marginBottom: 4 }}><strong>{n}</strong> <span style={{ color: C.muted }}>{w}</span></div>)}
      <div style={{ fontSize: 12, color: C.muted, marginTop: 12, lineHeight: 1.6 }}>
        Change a trade's time and its session follows. Older trades were moved to these hours automatically when this version opened.
      </div>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 8, marginTop: 14, fontSize: 13, color: C.text, lineHeight: 1.5, cursor: "pointer" }}>
        <input type="checkbox" checked={local.tradingDay !== false} onChange={e => set("tradingDay", e.target.checked)} style={{ marginTop: 3 }} />
        <span><strong>Trading day starts at 6:00 PM Eastern.</strong> <span style={{ color: C.muted }}>A trade placed after 6 PM counts on the next day in the Calendar, Analytics, goals, limits and weekly review, the same as futures brokers count it. The trade keeps its real time. Turn this off to use the plain calendar date.</span></span>
      </label>
    </div>
  );
}

function CollapsibleSection({ title, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  const boxRef = useRef(null);
  useEffect(() => {
    const go = d => {
      if (!d || d.view !== "settings" || !d.key || !String(title).toLowerCase().includes(String(d.key).toLowerCase())) return;
      setOpen(true);
      setTimeout(() => { try { boxRef.current && boxRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch {} }, 80);
    };
    go(window.__tjNav && Date.now() - window.__tjNav.t < 2500 ? window.__tjNav : null);
    const h = e => go(e.detail);
    window.addEventListener("tj-nav", h);
    return () => window.removeEventListener("tj-nav", h);
  }, []);
  return (
    <div ref={boxRef} style={{ scrollMarginTop: 70, background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, marginBottom: 14, overflow: "hidden" }}>
      <button onClick={() => setOpen(o => !o)} style={{
        width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "16px 20px", background: "transparent", border: "none", cursor: "pointer",
        color: C.text, fontFamily: "inherit",
      }}>
        <span style={{ fontWeight: 700, fontSize: 15 }}>{title}</span>
        <span style={{ color: C.muted, fontSize: 12, transition: "transform 0.2s", display: "inline-block", transform: open ? "rotate(180deg)" : "rotate(0deg)" }}>▼</span>
      </button>
      {open && <div style={{ padding: "0 20px 20px" }}>{children}</div>}
    </div>
  );
}

// Trades tagged to an account that is no longer in the list (for example after accounts were re-created): attach them to a current one.
function OrphanTags({ entries, accounts, onRetag }) {
  const [pick, setPick] = useState({});
  const ids = new Set(accounts.map(a => a.id));
  const groups = {};
  (entries || []).forEach(e => { if (e.accountId && !ids.has(e.accountId)) (groups[e.accountId] = groups[e.accountId] || []).push(e); });
  const keys = Object.keys(groups);
  if (!keys.length || !onRetag) return null;
  return (
    <div style={{ marginTop: 16, border: `1px solid ${C.yellow}66`, borderRadius: 10, padding: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>Trades not attached to any account</div>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.6 }}>These trades were tagged to an account that is no longer in your list. Choose which of your accounts each group belongs to, then tap Attach.</div>
      {keys.map(k => {
        const g = groups[k].slice().sort((a, b) => (a.dateTime || "").localeCompare(b.dateTime || ""));
        const mk = [...new Set(g.map(e => e.instrument).filter(Boolean))].join(", ");
        return (
          <div key={k} style={{ borderTop: `1px solid ${C.border}`, padding: "10px 0" }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{g.length} trade{g.length === 1 ? "" : "s"} · {(g[0].dateTime || "").slice(0, 10)} to {(g[g.length - 1].dateTime || "").slice(0, 10)}{mk ? " · " + mk : ""}</div>
            <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              <select value={pick[k] || ""} onChange={e => setPick(p => ({ ...p, [k]: e.target.value }))} style={{ ...inputStyle, flex: 1, minWidth: 160 }}>
                <option value="">Choose account…</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.nickname || "Account"}</option>)}
              </select>
              <button disabled={!pick[k]} onClick={() => { if (window.confirm(`Attach these ${g.length} trades to this account?`)) onRetag(k, pick[k]); }}
                style={{ background: pick[k] ? C.accent : C.border, color: pick[k] ? C.onAccent : C.muted, border: "none", borderRadius: 8, padding: "8px 14px", cursor: pick[k] ? "pointer" : "default", fontFamily: "inherit", fontWeight: 700, fontSize: 12 }}>Attach</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Phone side: link this phone to the cloud by scanning a QR code or pasting a link
function LinkPhone({ onCode, onClose }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [scanning, setScanning] = useState(false);
  const video = useRef(null), stream = useRef(null), timer = useRef(null);
  const stop = () => { clearInterval(timer.current); try { (stream.current?.getTracks() || []).forEach(t => t.stop()); } catch {} stream.current = null; setScanning(false); };
  useEffect(() => stop, []);
  async function apply(t) {
    if (!decodeLink(t)) { setErr("That is not a link from your Trading Journal. On your computer, open Settings, Cloud Sync, Link my phone."); return; }
    setErr(""); try { await onCode(t); } catch (e) { setErr(String(e.message || e)); }
  }
  async function scan() {
    setErr("");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      stream.current = s; setScanning(true);
      await new Promise(r => setTimeout(r, 50));
      video.current.srcObject = s; await video.current.play();
      const cv = document.createElement("canvas");
      timer.current = setInterval(() => {
        const v = video.current; if (!v || !v.videoWidth) return;
        cv.width = v.videoWidth; cv.height = v.videoHeight;
        const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(v, 0, 0);
        const img = cx.getImageData(0, 0, cv.width, cv.height);
        const r = jsQR(img.data, img.width, img.height);
        if (r && r.data && decodeLink(r.data)) { stop(); apply(r.data); }
      }, 300);
    } catch (e) { stop(); setErr("The camera is not available. Allow camera access for this app, or use Paste link below."); }
  }
  const btn = { background: C.accent, border: "none", color: C.onAccent, borderRadius: 8, padding: "10px 16px", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700 };
  const ghost = { background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "10px 16px", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 600 };
  return (
    <div>
      <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, marginBottom: 10 }}>On your computer, open Settings, Cloud Sync, and press Link my phone. Then scan the code it shows, or paste the link here.</div>
      {scanning ? <video ref={video} playsInline muted style={{ width: "100%", borderRadius: 10, background: "#000", marginBottom: 10 }} /> : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {scanning ? <button style={ghost} onClick={stop}>Stop camera</button> : <button style={btn} onClick={scan}>📷 Scan QR code</button>}
        {onClose && <button style={ghost} onClick={onClose}>Not now</button>}
      </div>
      <textarea value={text} onChange={e => setText(e.target.value)} placeholder="Or paste the link here" rows={2} style={{ ...inputStyle, marginBottom: 8, resize: "vertical" }} />
      <button style={ghost} onClick={() => apply(text)} disabled={!text.trim()}>Link with pasted link</button>
      {err && <div style={{ fontSize: 12, color: C.loss, marginTop: 10, lineHeight: 1.5 }}>{err}</div>}
    </div>
  );
}

// Computer side: shows a QR code for the phone. Needs a fresh sign-in, so it is shown for 2 minutes only.
function PhoneLinkCard({ link, onHide }) {
  const [img, setImg] = useState("");
  const [left, setLeft] = useState(120);
  useEffect(() => { QRCode.toDataURL(link, { width: 280, margin: 2, errorCorrectionLevel: "L" }).then(setImg).catch(() => {}); }, [link]);
  useEffect(() => { const t = setInterval(() => setLeft(x => x - 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (left <= 0) onHide(); }, [left]);
  const small = { background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600 };
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, marginBottom: 8 }}>
        On your phone: open the journal app from your home screen, go to Settings, Cloud Sync, and tap Scan QR code. (Or press Copy link, send it to yourself, and paste it there.)
      </div>
      {img ? <img src={img} alt="QR code to link your phone" style={{ width: 240, height: 240, background: "#fff", borderRadius: 8, display: "block" }} /> : <div style={{ fontSize: 12, color: C.muted }}>Making the code…</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
        <button style={small} onClick={() => { try { navigator.clipboard.writeText(link); notify("Copied"); } catch {} }}>Copy link</button>
        <button style={small} onClick={onHide}>Hide</button>
        <span style={{ fontSize: 11, color: C.muted }}>Hides itself in {Math.max(left, 0)} s. Anyone who scans it can open your journal, so keep it private.</span>
      </div>
    </div>
  );
}

// Asks for the password again, then shows the phone QR. Used in Settings, Cloud Sync.
function LinkMyPhone({ url, anon, email, signInFn }) {
  const [pw, setPw] = useState(""), [link, setLink] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  async function go() {
    if (!pw) { setErr("Type your journal password."); return; }
    setBusy(true); setErr("");
    try { const ses = await signInFn(url, anon, email, pw); setLink(makeLink({ url, anon, session: ses })); setPw(""); }
    catch (e) { setErr(String(e.message || e).replace(/^Error:\s*/, "")); }
    setBusy(false);
  }
  const small = { background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600 };
  if (link) return <PhoneLinkCard link={link} onHide={() => setLink("")} />;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>Link my phone</div>
      <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, marginBottom: 8 }}>Type your journal password to make a QR code for your phone. The password is not saved or put in the code.</div>
      <input type="password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === "Enter") go(); }} placeholder="Journal password" autoComplete="current-password" style={{ ...inputStyle, marginBottom: 8 }} />
      <button onClick={go} disabled={busy} style={small}>{busy ? "Working…" : "Show QR code"}</button>
      {err && <div style={{ fontSize: 12, color: C.loss, marginTop: 8 }}>{err}</div>}
    </div>
  );
}

// Restore points (Windows app): automatic full copies kept in the person's own app folder
function AutoCopy() {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { window.electronAPI.autoCopyGet().then(setSt).catch(() => {}); }, []);
  if (!st) return null;
  const fmt = d => d ? new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "never";
  const btn = { background: "transparent", border: `1px solid ${C.border}`, color: C.text, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600 };
  return (
    <div style={{ marginTop: 22 }}>
      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>Weekly copy to a folder</div>
      <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, marginBottom: 10 }}>
        Off until you turn it on. When on, this computer saves a full backup file (trades, debriefs, coaching profile, saved reviews) into the folder you pick, about once a week, while the app is open. It keeps the newest 8 and never touches other files in that folder. A folder inside OneDrive or Dropbox also gives you an off-computer copy. Each computer has its own choice.
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <button style={btn} onClick={async () => { setSt(await window.electronAPI.autoCopyChoose()); setMsg(""); }}>📁 {st.folder ? "Change folder" : "Choose folder"}</button>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: st.folder ? "pointer" : "not-allowed", opacity: st.folder ? 1 : 0.5 }}>
          <input type="checkbox" disabled={!st.folder} checked={st.enabled} onChange={async e => setSt(await window.electronAPI.autoCopySet(e.target.checked))} /> Turn on weekly copy
        </label>
        <button style={{ ...btn, opacity: st.folder ? 1 : 0.5 }} disabled={!st.folder} onClick={async () => { const r = await window.electronAPI.autoCopyNow(); setSt(r.state); setMsg(r.ok ? `✓ Saved ${r.file} (${r.trades} trades)` : "✗ " + r.error); }}>Copy now</button>
      </div>
      {st.folder && <div style={{ fontSize: 11, color: C.muted, wordBreak: "break-all", marginBottom: 4 }}>Folder: {st.folder}</div>}
      <div style={{ fontSize: 11, color: C.muted }}>Last copy: {fmt(st.last)}</div>
      {st.lastError && <div style={{ fontSize: 12, color: C.loss, marginTop: 6, wordBreak: "break-word" }}>Last attempt failed: {st.lastError}</div>}
      {msg && <div style={{ fontSize: 12, color: msg.startsWith("✓") ? C.accent : C.loss, marginTop: 6, wordBreak: "break-word" }}>{msg}</div>}
    </div>
  );
}

function RestorePoints({ settings }) {
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState("");
  const load = async () => { try { setList(await window.electronAPI.restorePointsList()); } catch { setList([]); } };
  useEffect(() => { load(); }, []);
  const small = { background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600 };
  async function save() { try { await window.electronAPI.extrasSet(collectExtras(localStorage)); } catch {} const id = await window.electronAPI.restorePointsCreate(); setMsg(id ? "✓ Restore point saved" : "Nothing to save yet"); load(); }
  async function restore(p) {
    const synced = !!settings.supabaseSession;
    const ok = window.confirm(`Go back to "${p.label}" (${p.trades} trades, saved ${new Date(p.createdAt).toLocaleString()})?\n\nYour current data is saved as a new restore point first, so you can undo this. The app will restart.` + (synced ? "\n\nCloud Sync is on: newer copies of your trades in the cloud can replace the restored ones at the next sync. For a true rollback, sign out of Cloud Sync first (Settings, Cloud Sync, Sign out)." : ""));
    if (!ok) return;
    const r = await window.electronAPI.restorePointsRestore(p.id);
    if (!r || !r.ok) setMsg((r && r.error) || "Could not restore");
  }
  return (
    <div style={{ marginTop: 22 }}>
      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>Restore points</div>
      <div style={{ fontSize: 11, color: C.muted, marginBottom: 10, lineHeight: 1.6 }}>The app saves a full copy of your trades and settings by itself the first time a new version opens. They stay on this computer, in your own app folder. The newest 12 are kept.</div>
      <button style={small} onClick={save}>Save a restore point now</button>
      {msg && <span style={{ fontSize: 12, color: C.muted, marginLeft: 10 }}>{msg}</span>}
      <div style={{ marginTop: 10 }}>
        {list && list.length === 0 && <div style={{ fontSize: 12, color: C.muted }}>No restore points yet.</div>}
        {(list || []).map(p => (
          <div key={p.id} style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderBottom: `1px solid ${C.border}` }}>
            <div style={{ fontSize: 12, lineHeight: 1.5 }}><div style={{ fontWeight: 600 }}>{p.label}</div><div style={{ color: C.muted }}>{p.createdAt ? new Date(p.createdAt).toLocaleString() : ""} · {p.trades} trades</div></div>
            <button style={small} onClick={() => restore(p)}>Restore</button>
          </div>
        ))}
      </div>
    </div>
  );
}

// One-click cloud setup (PC app only). Makes the person's own Supabase project and connects this app to it.
function AutoSetup({ sync, set, onClose }) {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [step, setStep] = useState(-1);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [hidePhone, setHidePhone] = useState(false);
  const st = useRef({});
  const btn = { background: C.accent, border: "none", color: C.onAccent, borderRadius: 8, padding: "10px 16px", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700 };
  const small = { background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600 };
  async function go() {
    if (!token.trim() || !email.trim() || pw.length < 8) { setErr("Fill in all three boxes. The password needs at least 8 characters."); return; }
    setBusy(true); setErr("");
    const mgmt = (method, path, body) => window.electronAPI.supabaseMgmt({ token: token.trim(), method, path, body });
    try {
      const r = await runSetup({ mgmt, email: email.trim(), password: pw, state: st.current, onStep: setStep });
      set("supabaseUrl", r.url); set("supabaseKey", r.anon);
      await sync.signIn(email.trim(), pw, r.url, r.anon);
      let phoneLink = "";
      try { const ses = await Sync.signIn(r.url, r.anon, email.trim(), pw); phoneLink = makeLink({ url: r.url, anon: r.anon, session: ses }); } catch {}
      setDone({ ...r, phoneLink }); setToken(""); setPw(""); setStep(-1);
    } catch (e) { setErr(String(e.message || e).replace(/^Error:\s*/, "") + (st.current.ref ? " Press the button again to continue with the same project." : "")); }
    setBusy(false);
  }
  const copy = t => { try { navigator.clipboard.writeText(t); notify("Copied"); } catch {} };
  if (done) return (
    <div style={{ background: C.accentDim, border: `1px solid ${C.accent}44`, borderRadius: 10, padding: 14, marginBottom: 14, fontSize: 13, lineHeight: 1.6 }}>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>✓ Your cloud is ready and this app is signed in.</div>
      <div style={{ marginTop: 4 }}>Next, link your phone. Put the phone app on your home screen (the Guide, Phone App tab, shows how), open it, and scan this code:</div>
      {done.phoneLink && !hidePhone ? <PhoneLinkCard link={done.phoneLink} onHide={() => setHidePhone(true)} /> : <div style={{ fontSize: 12, color: C.muted, marginTop: 8 }}>You can show this code again any time: Settings, Cloud Sync, Link my phone.</div>}
      <button style={{ ...small, marginTop: 10 }} onClick={onClose}>Done</button>
    </div>
  );
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.accent}55`, borderRadius: 10, padding: 14, marginBottom: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>⚡ Set up my cloud for me</div>
      <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, marginBottom: 10 }}>
        1. Make a free account at <span style={{ color: C.accent }}>supabase.com</span> and sign in.<br/>
        2. Open <span style={{ color: C.accent }}>supabase.com/dashboard/account/tokens</span>, click Generate new token, name it anything, and copy it.<br/>
        3. Paste it below, choose the email and password you will sign in with, and press the button. The token is used once and not saved.
      </div>
      <input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder="Supabase access token (starts with sbp_)" autoComplete="off" style={{ ...inputStyle, marginBottom: 8 }} />
      <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Your email (for your journal login)" autoComplete="off" style={{ ...inputStyle, marginBottom: 8 }} />
      <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Choose a password (8 or more characters)" autoComplete="new-password" style={{ ...inputStyle, marginBottom: 10 }} />
      <button onClick={go} disabled={busy} style={{ ...btn, opacity: busy ? 0.6 : 1 }}>{busy ? "Working…" : "Set up my cloud"}</button>
      {step >= 0 && busy && <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>{STEP_NAMES.map((n, i) => <div key={n} style={{ color: i < step ? "#22c55e" : i === step ? C.text : C.muted }}>{i < step ? "✓" : i === step ? "…" : "○"} {n}</div>)}</div>}
      {err && <div style={{ fontSize: 12, color: C.loss, marginTop: 10, lineHeight: 1.5 }}>{err}</div>}
    </div>
  );
}

function SupaLogin({ settings, sync, url, anon }) {
  const [email, setEmail] = useState((settings.supabaseSession && settings.supabaseSession.email) || "");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const signed = !!settings.supabaseSession;
  async function doSignIn() {
    if (!email.trim() || !pw) { setMsg("Type your email and password."); return; }
    setBusy(true); setMsg("");
    try { await sync.signIn(email.trim(), pw, url, anon); setPw(""); setMsg("✓ Signed in"); }
    catch (e) { setMsg(String(e.message || e).replace(/^Error:\s*/, "")); }
    setBusy(false);
  }
  const btn = { background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600 };
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>Your sign in</div>
      {signed ? (
        <div>
          <div style={{ color: "#22c55e", fontSize: 13, fontWeight: 600, marginBottom: 10 }}>✓ Signed in as {settings.supabaseSession.email}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button onClick={() => sync.syncNow(true)} style={btn}>↻ Sync now</button>
            <button onClick={() => sync.pushMySettings()} title="Makes this device's settings the master copy for every device" style={{ ...btn, color: C.muted, border: `1px solid ${C.border}` }}>Use this device's settings everywhere</button>
            <button onClick={() => sync.pullCloudSettings()} title="Takes the settings saved in the cloud and applies them here" style={{ ...btn, color: C.muted, border: `1px solid ${C.border}` }}>Use the cloud's settings on this device</button>
            <button onClick={() => sync.adoptCloudNow()} title="For a second PC: take everything from the cloud and only add this device's screenshots" style={{ ...btn, color: C.muted, border: `1px solid ${C.border}` }}>Match the cloud, keep my screenshots</button>
            <button onClick={() => sync.fullCheckNow()} title="Syncing normally only downloads what changed. This downloads every trade once to double-check nothing was missed." style={{ ...btn, color: C.muted, border: `1px solid ${C.border}` }}>Full re-check</button>
            <button onClick={() => sync.signOut()} style={{ ...btn, color: C.muted, border: `1px solid ${C.border}` }}>Sign out</button>
          </div>
          <LinkMyPhone url={url} anon={anon} email={settings.supabaseSession.email} signInFn={Sync.signIn} />
        </div>
      ) : (
        <div>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.6 }}>Use the email and password of the user you created in your Supabase project (Authentication, Users). The password is only used to sign in and is never saved. Only a sign-in token stays on this device.</div>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" autoComplete="username" style={{ ...inputStyle, marginBottom: 8 }} />
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === "Enter") doSignIn(); }} placeholder="Password" autoComplete="current-password" style={{ ...inputStyle, marginBottom: 10 }} />
          <button onClick={doSignIn} disabled={busy} style={btn}>{busy ? "Signing in…" : "Sign in"}</button>
        </div>
      )}
      {msg && <div style={{ fontSize: 12, marginTop: 8, color: msg.startsWith("✓") ? "#22c55e" : C.loss }}>{msg}</div>}
      {sync.lastSync ? <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>Last synced {new Date(sync.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div> : null}
    </div>
  );
}

function GoalsEditor({ local, setLocal }) {
  const [pending, setPending] = useState({});
  const [pick, setPick] = useState("");
  const off = local.goalsOff || {};
  const active = GOAL_TYPES.filter(g => goalVal(local, g.k) > 0 || pending[g.k]);
  const free = GOAL_TYPES.filter(g => !active.includes(g));
  const edit = (k, v) => { setPending(p => ({ ...p, [k]: true })); setLocal(p => ({ ...p, [k]: v, goalsOff: { ...(p.goalsOff || {}), [k]: false } })); };
  const del = k => { setPending(p => { const n = { ...p }; delete n[k]; return n; }); setLocal(p => ({ ...p, [k]: "", goalsOff: { ...(p.goalsOff || {}), [k]: true } })); };
  // A new goal starts with its suggested number as a real, saved value (a grey placeholder alone would never be saved or synced).
  const add = k => { if (!k) return; const g = GOAL_TYPES.find(x => x.k === k) || {}; const v = String(GOAL_DEFAULTS[k] || g.ph || ""); setPending(p => ({ ...p, [k]: true })); setLocal(p => ({ ...p, [k]: v, goalsOff: { ...(p.goalsOff || {}), [k]: false } })); setPick(""); };
  return (
    <div>
      {active.length === 0 && <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>No goals yet. Add one below.</div>}
      {["Day", "Week", "Streaks and waits", "Each trade"].map(grp => {
        const rows = active.filter(g => g.group === grp);
        if (!rows.length) return null;
        return (
          <div key={grp} style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: C.muted, marginBottom: 6 }}>{grp}</div>
            {rows.map(g => (
              <div key={g.k} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ flex: 1, fontSize: 13, minWidth: 0 }}>{g.label}</span>
                <input type="number" min="0" value={local[g.k] ?? ""} placeholder={String(GOAL_DEFAULTS[g.k] || g.ph || "")} onChange={e => edit(g.k, e.target.value)}
                  style={{ ...inputStyle, width: 84, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
                <span style={{ fontSize: 12, color: C.muted, width: 26 }}>{g.unit}</span>
                <button title={`Delete ${g.label}`} aria-label={`Delete ${g.label}`} onClick={() => del(g.k)} style={{ background: "none", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 6, width: 28, height: 28, cursor: "pointer", fontSize: 13 }}>✕</button>
              </div>
            ))}
          </div>
        );
      })}
      {free.length > 0 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <select value={pick} onChange={e => add(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 0 }}>
            <option value="">+ Add a goal…</option>
            {["Day", "Week", "Streaks and waits", "Each trade"].map(grp => {
              const o = free.filter(g => g.group === grp);
              return o.length ? <optgroup key={grp} label={grp}>{o.map(g => <option key={g.k} value={g.k}>{g.label}</option>)}</optgroup> : null;
            })}
          </select>
        </div>
      )}
    </div>
  );
}

function SettingsView({ settings, onSave, onSaveSilent, entries, onRestore, sync, onRetag }) {
  const [local, setLocal] = useState(settings);
  const [autoOpen, setAutoOpen] = useState(() => !(settings.supabaseUrl && settings.supabaseKey)); // keeps the one-click setup card on screen until the person closes it
  const [openAccts, setOpenAccts] = useState({});   // which account cards are expanded
  const [backupStatus, setBackupStatus] = useState("");
  function set(k, v) { setLocal(p => ({ ...p, [k]: v })); }
  function set2(k1, v1, k2, v2) { setLocal(p => ({ ...p, [k1]: v1, [k2]: v2 })); }
  // Changes save by themselves a moment after you stop typing
  const firstRun = useRef(true);
  const [autoSaved, setAutoSaved] = useState("");
  // This screen edits its own copy. Only the things YOU changed are saved, on top of the live settings, so a sync that
  // arrived while this screen was open (new goals from another device, say) is never overwritten by an old copy.
  const baseRef = useRef(settings);       // the copy this screen last matched
  const liveRef = useRef(settings); liveRef.current = settings;
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    setAutoSaved("saving");
    const t = setTimeout(() => {
      try {
        const base = baseRef.current || {}, patch = {};
        new Set([...Object.keys(local), ...Object.keys(base)]).forEach(k => { if (JSON.stringify(local[k]) !== JSON.stringify(base[k])) patch[k] = local[k]; });
        baseRef.current = local;
        if (Object.keys(patch).length) onSaveSilent({ ...liveRef.current, ...patch });
        setAutoSaved("saved");
      } catch { setAutoSaved("error"); }
    }, 900);
    return () => clearTimeout(t);
  }, [local]);
  // Settings that arrive from outside (a sync) show up here too, for every setting you have not just edited.
  useEffect(() => {
    const base = baseRef.current || {};
    const incoming = {};
    new Set([...Object.keys(settings), ...Object.keys(base)]).forEach(k => { if (JSON.stringify(settings[k]) !== JSON.stringify(base[k])) incoming[k] = settings[k]; });
    if (!Object.keys(incoming).length) return;
    setLocal(p => {
      const next = { ...p };
      Object.keys(incoming).forEach(k => { if (JSON.stringify(p[k]) === JSON.stringify(base[k])) next[k] = incoming[k]; });   // untouched here: take the new value
      return next;
    });
    baseRef.current = { ...base, ...incoming };
  }, [settings]);

  const isElectron = typeof window !== "undefined" && window.electronAPI?.isElectron;

  function status(msg, isError) {
    setBackupStatus({ msg, isError });
    setTimeout(() => setBackupStatus(""), 4000);
  }

  // Mobile — copies JSON text to clipboard
  async function handleExportMobile() {
    const json = JSON.stringify(buildBackup(entries, collectExtras(localStorage)), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      status("✓ Copied to clipboard — paste into Notes or email to yourself");
    } catch {
      status("✗ Clipboard not available — try Export Desktop instead", true);
    }
  }

  // Desktop — triggers a file download
  async function handleExportDesktop() {
    if (isElectron) {
      const ok = await window.electronAPI.exportBackup(collectExtras(localStorage));
      ok ? status("✓ Backup file saved") : status("Cancelled");
    } else {
      const blob = new Blob([JSON.stringify(buildBackup(entries, collectExtras(localStorage)), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `trading_journal_backup_${new Date().toISOString().slice(0,10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      status("✓ Backup file downloaded");
    }
  }

  // Restore — accepts a backup JSON file
  // Restore adds back anything missing (and any trade or note whose backup copy is newer). It never deletes what you have now.
  async function handleRestore() {
    try {
      let parsed = null;
      if (IS_ELECTRON) parsed = await window.electronAPI.importBackup();
      else parsed = await new Promise(resolve => {
        const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".json,application/json";
        inp.onchange = async () => { const f = inp.files && inp.files[0]; if (!f) return resolve(null); try { resolve(parseBackup(await f.text())); } catch { resolve(null); } };
        inp.oncancel = () => resolve(null); inp.click();
      });
      if (!parsed) { status("Nothing restored (cancelled, or that is not a journal backup file)", true); return; }
      if (!window.confirm(`This backup has ${parsed.entries.length} trade${parsed.entries.length === 1 ? "" : "s"}${parsed.extras ? " plus your debriefs, coaching profile and saved reviews" : ""}.\n\nRestore adds back anything missing on this device. It does not delete anything you have now.\n\nContinue?`)) { status("Cancelled"); return; }
      const m = mergeEntries(entries, parsed.entries.map(normaliseBackupEntry));
      const stamp = new Date().toISOString();                       // a restored trade counts as a fresh edit so it syncs to your other devices
      const finalEntries = m.entries.map(e => m.changed.has(String(e.id)) ? { ...e, updatedAt: stamp } : e);
      onRestore(finalEntries);
      const x = parsed.extras ? applyExtras(localStorage, parsed.extras, "newer") : null;
      if (x) window.dispatchEvent(new Event("tj-debrief-synced"));
      status(`✓ Restored: ${m.added} trade${m.added === 1 ? "" : "s"} added, ${m.updated} updated${x ? `, ${x.added + x.updated} debrief/coaching/review item${x.added + x.updated === 1 ? "" : "s"}` : " (this older file has trades only)"}`);
    } catch (e) { console.error("Restore", e); status("Could not restore: " + String(e.message || e).slice(0, 120), true); }
  }
  const normaliseBackupEntry = e => ({ ...e, id: e.id != null ? e.id : Date.now().toString() + Math.random() });

  const btnBase = {
    borderRadius: 8, padding: "12px 20px", fontWeight: 700, fontSize: 13,
    cursor: "pointer", fontFamily: "inherit",
  };

  return (
    <div style={{ maxWidth: 760 }}>

      <div style={{ margin: "26px 0 12px" }}>
        <div style={{ fontSize: 11, color: C.accent, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700 }}>Your trading</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>Contracts, sizes, fees and your trading plan.</div>
      </div>

      {/* Futures contracts */}
      <CollapsibleSection title="📈 Futures Contracts" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Dollars per point for one contract, and your round-trip fee per contract (buy and sell together). P&amp;L is shown after fees. Leave the fee at 0 until you know it. Check the point values against the CME specs for each contract.
        </div>
        {(local.futuresContracts || DEFAULT_FUTURES).map((f, i) => {
          const upd = (k, v) => set("futuresContracts", (local.futuresContracts || DEFAULT_FUTURES).map((r, j) => j === i ? { ...r, [k]: v } : r));
          return (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
              <input value={f.sym} onChange={e => upd("sym", e.target.value.toUpperCase())} style={{ ...inputStyle, width: 70, fontFamily: "'DM Mono',monospace", fontWeight: 700 }} />
              <input value={f.name || ""} onChange={e => upd("name", e.target.value)} placeholder="Name" style={{ ...inputStyle, flex: 1, minWidth: 110 }} />
              <input type="number" value={f.perPt} onChange={e => upd("perPt", e.target.value)} style={{ ...inputStyle, width: 80, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
              <span style={{ fontSize: 11, color: C.muted }}>$/pt</span>
              <input type="number" value={f.fee} onChange={e => upd("fee", e.target.value)} style={{ ...inputStyle, width: 70, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
              <span style={{ fontSize: 11, color: C.muted }}>fee</span>
              <button onClick={() => { if (window.confirm(`Remove ${f.sym} from the list? Past trades keep their data but will be calculated as a CFD.`)) set("futuresContracts", (local.futuresContracts || DEFAULT_FUTURES).filter((_, j) => j !== i)); }}
                style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>✕</button>
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <button onClick={() => set("futuresContracts", [...(local.futuresContracts || DEFAULT_FUTURES), { sym: "", name: "", perPt: "", fee: 0 }])}
            style={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 12 }}>+ Add contract</button>
          <button onClick={() => { if (window.confirm("Put the six standard contracts back with their default values? Your fees will be reset to 0.")) set("futuresContracts", DEFAULT_FUTURES); }}
            style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }}>Reset to standard six</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14 }}>
          <span style={{ fontSize: 13 }}>Default contracts for a new trade</span>
          <input type="number" value={local.defaultFuturesContracts ?? 1} onChange={e => set("defaultFuturesContracts", e.target.value)}
            style={{ ...inputStyle, width: 80, textAlign: "right", fontFamily: "'DM Mono',monospace", fontWeight: 700 }} />
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="🎚 Default SL and TP (when a file has none)" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Broker files usually only show the stop or target that was actually hit. When a trade has no SL or TP, the journal fills in these distances (in points from your entry) and marks them <em>default</em> everywhere. They count in risk and R:R stats. Typing the real price replaces the default.
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginBottom: 12 }}>
          <input type="checkbox" checked={local.defaultStopsOn !== false} onChange={e => set("defaultStopsOn", e.target.checked)} /> Use defaults on imported trades
        </label>
        {(local.defaultStops || []).map((r, i) => {
          const upd = (k, v) => set("defaultStops", (local.defaultStops || []).map((x, j) => j === i ? { ...x, [k]: v } : x));
          return (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
              <input value={r.sym} onChange={e => upd("sym", e.target.value.toUpperCase())} placeholder="US30" style={{ ...inputStyle, width: 90, fontFamily: "'DM Mono',monospace" }} />
              <span style={{ fontSize: 12, color: C.muted }}>SL</span>
              <input type="number" value={r.sl} onChange={e => upd("sl", e.target.value)} style={{ ...inputStyle, width: 80, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
              <span style={{ fontSize: 12, color: C.muted }}>pts   TP</span>
              <input type="number" value={r.tp} onChange={e => upd("tp", e.target.value)} style={{ ...inputStyle, width: 80, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
              <span style={{ fontSize: 12, color: C.muted }}>pts</span>
              <button onClick={() => set("defaultStops", (local.defaultStops || []).filter((_, j) => j !== i))} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 6, padding: "4px 8px", cursor: "pointer" }}>✕</button>
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
          <button onClick={() => set("defaultStops", [...(local.defaultStops || []), { sym: "", sl: 50, tp: 100 }])}
            style={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 12 }}>+ Add market</button>
          <button onClick={() => window.dispatchEvent(new CustomEvent("tj-fill-defaults"))}
            style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.text, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }}>Fill missing SL/TP on trades I already imported</button>
        </div>
        <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>The fill button only touches imported trades that have no SL or no TP, and only those fields. Press Save now first if you just changed the numbers.</div>
      </CollapsibleSection>

      {/* Prop accounts */}
      <CollapsibleSection title="🏦 Trading Accounts (optional)" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Give each account a nickname and its limits. Use a nickname only. Never type the account number. Trades can be tagged to an account, and the Accounts tab shows how each one is doing against its limits after you trade.
        </div>
        {(local.propAccounts || []).map((a, i) => {
          const upd = (k, v) => set("propAccounts", (local.propAccounts || []).map((r, j) => j === i ? { ...r, [k]: v } : r));
          const isLive = a.kind === "live";
          const needMarket = !!a.fresh && !!a.kind && !a.market;   // step 2 for a new account: futures or forex
          const needType = !!a.fresh && !a.kind;          // a brand new account: pick the type first
          const isOpen = !!openAccts[a.id] || needType;
          const KIND_LABEL = { eval: "Prop, evaluation", funded: "Prop, funded", live: "Live (own money)" };
          return (
            <div key={a.id} style={{ border: `1px solid ${C.border}`, borderRadius: 10, padding: 12, marginBottom: 10 }}>
              {isOpen && <div style={{ marginBottom: 8 }}>
                <label style={{ fontSize: 11, color: C.muted }}>{needType ? "Step 1: what kind of account is this?" : "Type"}
                  <select value={a.kind || ""} onChange={e => set("propAccounts", (local.propAccounts || []).map((r, j) => j === i ? { ...r, kind: e.target.value, fresh: false } : r))} style={{ ...inputStyle, marginTop: 4 }}>
                    <option value="">{needType ? "Choose a type…" : "Not set"}</option><option value="eval">Prop, evaluation</option><option value="funded">Prop, funded</option><option value="live">Live (own money)</option>
                  </select>
                </label>
              </div>}
              {needType && <div style={{ fontSize: 12, color: C.muted }}>The right fields will show once you pick a type.</div>}
              {needMarket && <label style={{ fontSize: 11, color: C.muted, display: "block", marginBottom: 10 }}>Step 2: which market does this account trade?
                <select value="" onChange={e => upd("market", e.target.value)} style={{ ...inputStyle, marginTop: 4 }}>
                  <option value="">Choose a market…</option>
                  <option value="futures">Futures (index and commodity contracts)</option>
                  <option value="forex">Forex (pairs, gold, indices, commodities)</option>
                </select>
              </label>}
              {!needType && <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                <input value={a.nickname} onChange={e => upd("nickname", e.target.value)} placeholder="Nickname, for example Lucid 50k" style={{ ...inputStyle, flex: 1, fontWeight: 700 }} />
                <button onClick={() => setOpenAccts(o => ({ ...o, [a.id]: !isOpen }))} title={isOpen ? "Hide the details" : "Show the details"}
                  style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.text, borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }}>{isOpen ? "Hide ▴" : "Edit ▾"}</button>
                <button onClick={() => { if (window.confirm(`Remove the account "${a.nickname || "Account"}"? Trades tagged to it keep their tag but it will no longer show a name.`)) set("propAccounts", (local.propAccounts || []).filter((_, j) => j !== i)); }}
                  style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>✕</button>
              </div>}
              {!needType && !needMarket && !isOpen && <div style={{ fontSize: 12, color: C.muted }}>{KIND_LABEL[a.kind] || "Type not set"}{a.closed ? " · closed" : ""}{!isLive && a.size ? ` · $${a.size}` : ""}{a.dailyLossLimit ? ` · daily loss limit ${a.dllMode === "pctDay" || a.dllMode === "pctStart" ? a.dailyLossLimit + "%" : "$" + a.dailyLossLimit}` : ""}. Tap Edit to change it.</div>}
              {!needType && !needMarket && isOpen && <>
              <label style={{ fontSize: 11, color: C.muted, display: "block", marginBottom: 10 }}>Market (decides which instruments the trade form shows)
                <select value={acctMarket(a, entries)} onChange={e => upd("market", e.target.value)} style={{ ...inputStyle, marginTop: 4 }}>
                  <option value="futures">Futures (index and commodity contracts)</option>
                  <option value="forex">Forex (pairs, gold, indices, commodities)</option>
                </select>
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {[["size", "Account size $ (for example 50000)"], ["maxDrawdown", "Max drawdown $"], ["profitTarget", "Profit target $"], ["consistencyPct", "Consistency rule: best day at most this % of total profit (blank = off)"], ["winDaysCount", "Winning days needed (blank = off)"], ["winDayMin", "A winning day = at least $"], ["minTradingDays", "Minimum trading days needed (blank = off). A trading day is any day with a trade"], ["maxMini", "Max contracts: minis (YM, ES, NQ)"], ["maxMicro", "Max contracts: micros (MYM, MES, MNQ). Blank = 10 × minis"]].filter(([k]) => !isLive || k === "maxMini" || k === "maxMicro").map(([k, label]) => (
                  <label key={k} style={{ fontSize: 11, color: C.muted }}>{label}
                    <input type="number" min="0" value={a[k] ?? ""} onChange={e => upd(k, e.target.value)} style={{ ...inputStyle, marginTop: 4, fontFamily: "'DM Mono',monospace" }} />
                  </label>
                ))}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                <label style={{ fontSize: 11, color: C.muted, gridColumn: "1 / -1" }}>Daily loss limit (blank = none)
                  <div style={{ display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                    <input type="number" min="0" value={a.dailyLossLimit ?? ""} onChange={e => upd("dailyLossLimit", e.target.value)} style={{ ...inputStyle, width: 110, fontFamily: "'DM Mono',monospace" }} />
                    <select value={a.dllMode || "usd"} onChange={e => upd("dllMode", e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 200 }}>
                      {Object.entries(DLL_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                  {(a.dllMode === "pctDay" || a.dllMode === "pctStart") && parseFloat(a.dailyLossLimit) > 0 && !!accountBase(a) && <div style={{ marginTop: 4 }}>Today that is about ${Math.round(dailyLimitFor(a, (entries || []), "9999-12-31") * 100) / 100}. It needs a starting balance (props) or a first deposit (live).</div>}
                </label>
                {isLive ? (
                  <div style={{ fontSize: 11, color: C.muted, alignSelf: "end", paddingBottom: 8 }}>Live account: no starting balance. Your first deposit below is the start.</div>
                ) : (
                  <label style={{ fontSize: 11, color: C.muted }}>Starting balance $
                    <input type="number" value={a.startBalance ?? ""} onChange={e => upd("startBalance", e.target.value)} placeholder="50000" style={{ ...inputStyle, marginTop: 4, fontFamily: "'DM Mono',monospace" }} />
                  </label>
                )}
                {!isLive && <label style={{ fontSize: 11, color: C.muted }}>Drawdown type (uses "Max drawdown $" above)
                  <select value={a.ddType || ""} onChange={e => upd("ddType", e.target.value)} style={{ ...inputStyle, marginTop: 4 }}>
                    <option value="">Not tracked (just show biggest drop)</option>
                    <option value="static">Fixed (start minus the amount)</option>
                    <option value="trailing">Trailing (follows your highest balance)</option>
                    <option value="trailLock">Trailing, then locks</option>
                  </select>
                </label>}
                {!isLive && a.ddType === "trailLock" ? (
                  <label style={{ fontSize: 11, color: C.muted }}>Locks at starting balance plus $ (once profit reaches the drawdown amount)
                    <input type="number" value={a.ddLockOffset ?? ""} onChange={e => upd("ddLockOffset", e.target.value)} placeholder="100" style={{ ...inputStyle, marginTop: 4, fontFamily: "'DM Mono',monospace" }} />
                  </label>
                ) : <div />}
                <label style={{ fontSize: 11, color: C.muted }}>Dollars per point per 1 lot, index CFDs like US30 (optional)
                  <input type="number" min="0" step="any" value={a.indexPerPt ?? ""} onChange={e => upd("indexPerPt", e.target.value)} placeholder="leave empty to use Settings, Dollars per point" style={{ ...inputStyle, marginTop: 4, fontFamily: "'DM Mono',monospace" }} />
                </label>
                <label style={{ fontSize: 11, color: C.muted }}>Count trades from (optional)
                  <input type="date" value={a.startDate || ""} onChange={e => upd("startDate", e.target.value)} style={{ ...inputStyle, marginTop: 4 }} />
                </label>
                <label style={{ fontSize: 12, color: C.text, display: "flex", gap: 8, alignItems: "center", alignSelf: "end", paddingBottom: 8 }}>
                  <input type="checkbox" checked={!!a.closed} onChange={e => upd("closed", e.target.checked)} /> Closed account (hide from the trade form)
                </label>
              </div>
              {!isLive && <div style={{ marginTop: 10 }}>
                <AskName label="Start next stage (eval → funded → live)" okLabel="Create" placeholder="Name for the next stage"
                  initial={(() => { const k = a.kind === "eval" ? "funded" : a.kind === "funded" ? "live" : (a.kind || ""); const lb = { funded: "Funded", live: "Live", eval: "Eval", "": "Next stage" }[k]; return `${(a.nickname || "Account").replace(/\s*(Eval|Funded|Live)$/i, "")} ${lb}`.trim(); })()}
                  onSubmit={name => {
                    const nextKind = a.kind === "eval" ? "funded" : a.kind === "funded" ? "live" : (a.kind || "");
                    const fresh = { ...a, id: "a" + Date.now(), nickname: name, kind: nextKind, startDate: new Date().toISOString().slice(0, 10), cashflows: [], closed: false, fees: (a.fees || []).map(x => ({ ...x })) };
                    set("propAccounts", [...(local.propAccounts || []).map(r => r.id === a.id ? { ...r, closed: true } : r), fresh]);
                  }}
                  buttonStyle={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }} />
                <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>Copies the limits and fees into a new account starting today, and marks this one closed. Its trades and history stay here. Change the starting balance on the new one if it resets to a different number.</div>
              </div>}
              <div style={{ marginTop: 12, fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>{a.kind === "live" ? "Deposits and withdrawals (the first deposit is your starting balance)" : "Payouts (type the amount as a normal positive number; it comes off the balance)"}</div>
              {(a.cashflows || []).map((c, ci) => {
                const updc = (k, v) => upd("cashflows", (a.cashflows || []).map((x, xi) => xi === ci ? { ...x, [k]: v } : x));
                return (
                  <div key={ci} style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <input type="date" value={c.date || ""} onChange={e => updc("date", e.target.value)} style={{ ...inputStyle, width: 150 }} />
                    <input type="number" value={c.amount ?? ""} onChange={e => updc("amount", e.target.value)} placeholder={a.kind === "live" ? "+500 or -300" : "300"} style={{ ...inputStyle, width: 110, fontFamily: "'DM Mono',monospace" }} />
                    <input value={c.note || ""} onChange={e => updc("note", e.target.value)} placeholder="Note (payout, deposit)" style={{ ...inputStyle, flex: 1, minWidth: 120 }} />
                    <button onClick={() => upd("cashflows", (a.cashflows || []).filter((_, xi) => xi !== ci))} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 6, padding: "4px 8px", cursor: "pointer" }}>✕</button>
                  </div>
                );
              })}
              <button onClick={() => upd("cashflows", [...(a.cashflows || []), { date: new Date().toISOString().slice(0, 10), amount: "", note: "" }])}
                style={{ marginTop: 8, background: "transparent", border: `1px solid ${C.border}`, color: C.text, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }}>{a.kind === "live" ? "+ Add deposit or withdrawal" : "+ Add payout"}</button>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>Live: balance = deposits - withdrawals + your trades. Prop: balance = starting balance - payouts (typed as positive numbers) + your trades.</div>

              <div style={{ marginTop: 14, fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Commission for this account (per side, per contract)</div>
              {(a.fees || []).map((r, fi) => {
                const updf = (k, v) => upd("fees", (a.fees || []).map((x, xi) => xi === fi ? { ...x, [k]: v } : x));
                return (
                  <div key={fi} style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center" }}>
                    <input value={r.sym || ""} onChange={e => updf("sym", e.target.value.toUpperCase())} placeholder="MYM" style={{ ...inputStyle, width: 90, fontFamily: "'DM Mono',monospace" }} />
                    <span style={{ fontSize: 12, color: C.muted }}>$</span>
                    <input type="number" step="0.01" value={r.perSide ?? ""} onChange={e => updf("perSide", e.target.value)} style={{ ...inputStyle, width: 90, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
                    <span style={{ fontSize: 11, color: C.muted }}>per side = ${((parseFloat(r.perSide) || 0) * 2).toFixed(2)} in and out</span>
                    <button onClick={() => upd("fees", (a.fees || []).filter((_, xi) => xi !== fi))} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 6, padding: "4px 8px", cursor: "pointer" }}>✕</button>
                  </div>
                );
              })}
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <button onClick={() => upd("fees", [...(a.fees || []), { sym: "", perSide: "" }])}
                  style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.text, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 12 }}>+ Add contract</button>
                {(local.propAccounts || []).some((o, oi) => oi !== i && (o.fees || []).length) && (
                  <select value="" onChange={e => { const src = (local.propAccounts || []).find(o => o.id === e.target.value); if (src) upd("fees", (src.fees || []).map(x => ({ ...x }))); }}
                    style={{ ...inputStyle, width: "auto", fontSize: 12 }}>
                    <option value="">Copy fees from another account…</option>
                    {(local.propAccounts || []).filter((o, oi) => oi !== i && (o.fees || []).length).map(o => <option key={o.id} value={o.id}>{o.nickname || "Account"}</option>)}
                  </select>
                )}
              </div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>Leave empty to use the shared fees under Futures Contracts. Check your firm's commission page for the rates.</div>
              <button onClick={() => setOpenAccts(o => ({ ...o, [a.id]: false }))}
                style={{ marginTop: 12, width: "100%", background: C.accent, border: "none", color: "#000", borderRadius: 8, padding: "10px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 700, fontSize: 13 }}>Done (changes are saved as you type)</button>
              </>}
            </div>
          );
        })}
        <button onClick={() => { const nid = "a" + Date.now(); setOpenAccts(o => ({ ...o, [nid]: true })); set("propAccounts", [...(local.propAccounts || []), { id: nid, fresh: true, kind: "", nickname: "", dailyLossLimit: "", maxDrawdown: "", profitTarget: "", maxContracts: "" }]); }}
          style={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 12 }}>+ Add account</button>
        <OrphanTags entries={entries} accounts={local.propAccounts || []} onRetag={onRetag} />
      </CollapsibleSection>

      {/* Default Lot Sizes */}
      <CollapsibleSection title="🎯 Default lot sizes" defaultOpen={false}>
      <div style={{ fontSize: 13, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
        Default lot sizes — pre-fill the lot size field when logging a new trade.
      </div>

      {[
        { key: "defaultUS30Lots", label: "US30 / Indices", sub: "$1 per point per lot (US30, US500, US100…)", placeholder: "10", instrument: "US30" },
        { key: "defaultXAULots", label: "Gold / Commodities", sub: "$100 per point per lot (XAUUSD, SILVER, OIL…)", placeholder: "0.20", instrument: "XAUUSD" },
      ].map(({ key, label, sub, placeholder, instrument }) => {
        const lots = parseFloat(local[key]) || 0;
        const perPt = lots * pipValuePerLot(instrument, local);
        return (
          <div key={key} style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: 20, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{label}</div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{sub}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="number" value={local[key]}
                  onChange={e => set(key, e.target.value)}
                  placeholder={placeholder}
                  style={{ ...inputStyle, width: 100, textAlign: "right", fontFamily: "'DM Mono', monospace", fontSize: 16, fontWeight: 700 }}
                />
                <span style={{ color: C.muted, fontSize: 12 }}>lots</span>
              </div>
            </div>
            {lots > 0 && (
              <div style={{ fontSize: 12, color: C.accent, fontFamily: "'DM Mono', monospace" }}>
                ${perPt.toFixed(2)}/pt &nbsp;·&nbsp;
                100 pts = ${(perPt * 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} &nbsp;·&nbsp;
                50 pts = ${(perPt * 50).toLocaleString("en-US", { minimumFractionDigits: 2 })}
              </div>
            )}
          </div>
        );
      })}
      </CollapsibleSection>

      {/* Forex / Crypto Custom Pip Values */}
      <CollapsibleSection title="💲 Dollars per point or pip, per 1 lot" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 14 }}>
          Set the dollar value of one point (indices, gold) or pip (forex, crypto) for 1 lot, to match your broker. Leave blank for the default shown. Changing it changes the dollars on all trades of that market.
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {["US30","US500","US100","XAUUSD","EURUSD","GBPUSD","USDJPY","USDCHF","AUDUSD","USDCAD","NZDUSD","BTCUSD","ETHUSD"].map(sym => {
            const val = (local.customPipValues||{})[sym] || "";
            return (
              <div key={sym} style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:12, color:C.muted, width:70 }}>{sym}</span>
                <input type="number" value={val} placeholder={INDICES.has(sym) ? "1" : COMMODITIES.has(sym) ? "100" : "10"}
                  onChange={e => set("customPipValues", {...(local.customPipValues||{}), [sym]: e.target.value})}
                  style={{...inputStyle, width:80, textAlign:"right", fontFamily:"'DM Mono',monospace", fontSize:13}}
                />
                <span style={{ fontSize:11, color:C.muted }}>{INDICES.has(sym) || COMMODITIES.has(sym) ? "$/pt/lot" : "$/pip/lot"}</span>
              </div>
            );
          })}
        </div>
      </CollapsibleSection>

      {/* Trading Plan */}
      <CollapsibleSection title="📄 Trading Plan" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 16, lineHeight: 1.6 }}>
          The AI uses your trading plan to review each trade and weekly performance against your own rules.
        </div>
        {local.tradingPlanName ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: C.accentDim, border: `1px solid ${C.accent}44`, borderRadius: 8, padding: "10px 14px", marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 18 }}>📄</span>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: C.accent }}>{local.tradingPlanName}</div>
                <div style={{ fontSize: 11, color: C.muted }}>Plan loaded — AI suggestions active</div>
              </div>
            </div>
            <button onClick={() => { if(window.confirm("Clear the current plan? You can paste or upload a new one.")) { set2("tradingPlanText", "", "tradingPlanName", ""); } }} style={{
              background: "transparent", color: C.muted, border: `1px solid ${C.border}`,
              borderRadius: 6, padding: "4px 10px", cursor: "pointer", fontSize: 11, fontFamily: "inherit",
            }}>Reset</button>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 12 }}>No plan — AI will give general feedback.</div>
        )}
        {/* Upload button */}
        <div style={{ marginBottom: 10 }}>
          <label style={{
            display: "flex", alignItems: "center", gap: 8, padding: "10px 14px",
            background: C.bg, border: `1px dashed ${C.border}`, borderRadius: 8,
            cursor: "pointer", fontSize: 12, color: C.muted,
          }}>
            <span style={{ fontSize: 16 }}>📎</span>
            <span>Upload PDF, Word (.docx), or .txt plan — replaces current plan</span>
            <input type="file" accept=".pdf,.doc,.docx,.txt" style={{ display: "none" }}
              onChange={async e => {
                await handlePlanFileUpload(e, set2);
                // Auto-save after upload so new plan is immediately active
                setTimeout(() => document.getElementById("settings-save-btn")?.click(), 200);
              }}
            />
          </label>
        </div>

        {/* Paste fallback */}
        <details style={{ marginTop: 4 }}>
          <summary style={{ fontSize: 12, color: C.muted, cursor: "pointer", userSelect: "none" }}>
            ✏️ Or paste plan text directly
          </summary>
          <div style={{ marginTop: 10 }}>
            <textarea
              value={local.tradingPlanText || ""}
              onChange={e => set2("tradingPlanText", e.target.value, "tradingPlanName", local.tradingPlanName || "Custom Plan")}
              placeholder="Paste your trading plan text here..."
              style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8,
                padding: "10px 12px", color: C.text, resize: "vertical", outline: "none",
                width: "100%", minHeight: 120, fontSize: 12, fontFamily: "inherit",
                lineHeight: 1.6, boxSizing: "border-box", marginBottom: 6 }}
            />
            <div style={{ fontSize: 11, color: C.muted }}>Changes save by themselves.</div>
          </div>
        </details>
      </CollapsibleSection>

      <div style={{ margin: "26px 0 12px" }}>
        <div style={{ fontSize: 11, color: C.accent, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700 }}>Your journal</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>What you tick, grade and review on each trade.</div>
      </div>

      {/* Custom Confluences — dynamic list */}
      <CollapsibleSection title="✅ Confluences" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
          Define your confluence criteria. These appear on the trade entry form and in the daily debrief.
        </div>
        {(local.confluenceList || []).map((c, i) => (
          <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
            <input
              type="text" value={c.label}
              onChange={e => { const l = [...(local.confluenceList||[])]; l[i] = { ...l[i], label: e.target.value }; set("confluenceList", l); }}
              placeholder={`Confluence ${i+1}`}
              style={{ ...inputStyle, flex: 1 }}
            />
            <button onClick={() => { const l = [...(local.confluenceList||[])]; l.splice(i,1); set("confluenceList", l); }}
              style={{ background: "transparent", border: `1px solid ${C.loss}44`, color: C.loss, borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontSize: 12, fontFamily: "inherit" }}>✕</button>
          </div>
        ))}
        <button onClick={() => set("confluenceList", [...(local.confluenceList||[]), { id: Date.now().toString(), label: "" }])}
          style={{ background: C.accentDim, border: `1px solid ${C.accent}44`, color: C.accent, borderRadius: 6, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 600, marginTop: 4 }}>
          + Add Confluence
        </button>
        <div style={{ marginTop: 10, fontSize: 11, color: C.muted }}>Legacy: confluences 1–3 from old settings still work on existing trades.</div>
      </CollapsibleSection>

      {/* Exit & debrief picks */}
      <CollapsibleSection title="🚪 Exit & Debrief Quick Picks" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          The buttons you tap instead of typing. One option per line. Changing the wording does not change past trades, which keep what you picked.
        </div>
        {[
          { k: "exitAfterOptions", label: "After I exited, price…", def: EXIT_AFTER_DEFAULT },
          { k: "exitWhyOptions", label: "Why I exited", def: EXIT_WHY_DEFAULT },
        ].map(g => (
          <div key={g.k} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{g.label}</div>
            <LinesEditor value={local[g.k]?.length ? local[g.k] : g.def} onChange={v => set(g.k, v)} />
            {g.k === "exitWhyOptions" && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, color: C.muted, lineHeight: 1.5, marginBottom: 6 }}>Optional: how each reason counts in the trade score (Analytics, R &amp; Score). New reasons count as neutral unless you change them here. You never have to touch this.</div>
                {(local.exitWhyOptions?.length ? local.exitWhyOptions : EXIT_WHY_DEFAULT).map(opt => {
                  const kind = exitWhyKind(opt, local);
                  return (
                    <div key={opt} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "4px 0" }}>
                      <span style={{ fontSize: 12, flex: "1 1 180px", minWidth: 0 }}>{opt}</span>
                      {[["good", "Good"], ["neutral", "Neutral"], ["bad", "Bad"]].map(([k2, l2]) => (
                        <button key={k2} onClick={() => set("exitWhyKinds", { ...(local.exitWhyKinds || {}), [opt]: k2 })} style={{
                          background: kind === k2 ? (k2 === "good" ? C.accent : k2 === "bad" ? C.loss : C.muted) : "transparent",
                          color: kind === k2 ? C.bg : C.muted, border: `1px solid ${kind === k2 ? "transparent" : C.border}`,
                          borderRadius: 6, padding: "3px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
                        }}>{l2}</button>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        {[
          { id: "q1", label: "Debrief: urge to deviate from the plan" },
          { id: "q2", label: "Debrief: cut a winner early" },
          { id: "q3", label: "Debrief: hesitated on a setup" },
          { id: "q4", label: "Debrief: trade I can't justify" },
        ].map(q => (
          <div key={q.id} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{q.label}</div>
            <LinesEditor value={(local.debriefPicks || DEBRIEF_PICKS_DEFAULT)[q.id]} onChange={v => set("debriefPicks", { ...(local.debriefPicks || DEBRIEF_PICKS_DEFAULT), [q.id]: v })} />
          </div>
        ))}
      </CollapsibleSection>

      {/* Goals */}
      <CollapsibleSection title="🎯 Daily & Weekly Goals" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Add the goals you want and delete the ones you do not. Days and weeks on the calendar get a 🎯 when you reach a profit or point target and a 🛑 when you hit a loss limit. Tilt uses every goal on this list: a trade that breaks one is flagged and loses the tilt points in its score. Delete a goal and its flag disappears everywhere, including on old trades.
        </div>
        <GoalsEditor local={local} setLocal={setLocal} />
      </CollapsibleSection>

      {/* Mistake tags */}
      <CollapsibleSection title="🔴 Mistake Tags" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          The tags you tap under "What Went Wrong?" on a trade. Deleting one here only removes it from the list. Trades that already have it keep it, and it still counts in Analytics.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {(local.mistakeTags && local.mistakeTags.length ? local.mistakeTags : WRONG_CHIPS).map(t => (
            <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: `1px solid ${C.border}`, borderRadius: 20, padding: "5px 6px 5px 12px", fontSize: 12 }}>
              {t}
              <button title={`Delete ${t}`} onClick={() => {
                if (!window.confirm(`Delete the tag "${t}" from your list?\n\nTrades that already have it keep it.`)) return;
                const cur = local.mistakeTags && local.mistakeTags.length ? local.mistakeTags : WRONG_CHIPS;
                set2("mistakeTags", cur.filter(x => x !== t), "retiredTags", [...new Set([...(local.retiredTags || []), t])]);
              }} style={{ background: "transparent", border: "none", color: C.muted, cursor: "pointer", fontSize: 13, padding: "0 6px", fontFamily: "inherit" }}>✕</button>
            </span>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input id="new-tag-input" placeholder="New tag, for example Hesitated" style={{ ...inputStyle, flex: 1 }}
            onKeyDown={e => { if (e.key === "Enter") document.getElementById("new-tag-btn")?.click(); }} />
          <button id="new-tag-btn" onClick={() => {
            const el = document.getElementById("new-tag-input"); const name = (el?.value || "").trim().replace(/,/g, "");
            if (!name) return;
            const cur = local.mistakeTags && local.mistakeTags.length ? local.mistakeTags : WRONG_CHIPS;
            if (!cur.includes(name)) set2("mistakeTags", [...cur, name], "retiredTags", (local.retiredTags || []).filter(x => x !== name));
            el.value = "";
          }} style={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 12 }}>+ Add</button>
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="🟢 Right Tags" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          The tags you tap under "What Went Right?" on a trade. Deleting one only removes it from the list. Trades that already have it keep it.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {(local.rightTags && local.rightTags.length ? local.rightTags : RIGHT_CHIPS).map(t => (
            <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: `1px solid ${C.border}`, borderRadius: 20, padding: "5px 6px 5px 12px", fontSize: 12, color: C.text }}>
              {t}
              <button title={`Delete ${t}`} onClick={() => {
                if (!window.confirm(`Delete the tag "${t}" from your list?\n\nTrades that already have it keep it.`)) return;
                const cur = local.rightTags && local.rightTags.length ? local.rightTags : RIGHT_CHIPS;
                set("rightTags", cur.filter(x => x !== t));
              }} style={{ background: "transparent", border: "none", color: C.muted, cursor: "pointer", fontSize: 13, padding: "0 6px", fontFamily: "inherit" }}>✕</button>
            </span>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input id="new-rtag-input" placeholder="New tag, for example Waited for retest" style={{ ...inputStyle, flex: 1 }}
            onKeyDown={e => { if (e.key === "Enter") document.getElementById("new-rtag-btn")?.click(); }} />
          <button id="new-rtag-btn" onClick={() => {
            const el = document.getElementById("new-rtag-input"); const name = (el?.value || "").trim().replace(/,/g, "");
            if (!name) return;
            const cur = local.rightTags && local.rightTags.length ? local.rightTags : RIGHT_CHIPS;
            if (!cur.includes(name)) set("rightTags", [...cur, name]);
            el.value = "";
          }} style={{ background: "transparent", border: `1px solid ${C.accent}`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 12 }}>Add</button>
        </div>
      </CollapsibleSection>

      {/* Discipline Rules — dynamic list */}
      <CollapsibleSection title="📋 Discipline Rules" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
          Your trading rules. Each trade will have a Yes/No for each rule. The daily debrief shows compliance across all trades.
        </div>
        {(local.disciplineRules || []).map((r, i) => (
          <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
            <input
              type="text" value={r.label}
              onChange={e => { const l = [...(local.disciplineRules||[])]; l[i] = { ...l[i], label: e.target.value }; set("disciplineRules", l); }}
              placeholder={`Rule ${i+1}`}
              style={{ ...inputStyle, flex: 1 }}
            />
            <button onClick={() => { const l = [...(local.disciplineRules||[])]; l.splice(i,1); set("disciplineRules", l); }}
              style={{ background: "transparent", border: `1px solid ${C.loss}44`, color: C.loss, borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontSize: 12, fontFamily: "inherit" }}>✕</button>
          </div>
        ))}
        <button onClick={() => set("disciplineRules", [...(local.disciplineRules||[]), { id: Date.now().toString(), label: "" }])}
          style={{ background: C.accentDim, border: `1px solid ${C.accent}44`, color: C.accent, borderRadius: 6, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 600, marginTop: 4 }}>
          + Add Rule
        </button>
      </CollapsibleSection>

      {/* Setup Grade Descriptions */}
      <CollapsibleSection title="🏆 Setup Grade Descriptions" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 16, lineHeight: 1.6 }}>
          Describe what each grade means to you. Shown as a tooltip on the grade selector.
        </div>
        {[
          { key: "gradeAPlus", label: "A+ Grade", placeholder: "e.g. 3 confluences, clean entry, HTF aligned" },
          { key: "gradeBPlus", label: "B+ Grade", placeholder: "e.g. 2 confluences, decent setup" },
          { key: "gradeCPlus", label: "C+ Grade", placeholder: "e.g. 1 confluence, marginal setup" },
          { key: "gradeF",    label: "F Grade",  placeholder: "e.g. No confluences, should not have taken" },
        ].map(({ key, label, placeholder }) => (
          <div key={key} style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 5, fontWeight: 600 }}>{label}</div>
            <input
              type="text" value={local[key] || ""}
              onChange={e => set(key, e.target.value)}
              placeholder={placeholder}
              style={inputStyle}
            />
          </div>
        ))}
      </CollapsibleSection>

      {/* Chart URLs for Replay */}
      <CollapsibleSection title="🔗 Chart URLs for Replay" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 6, lineHeight: 1.6 }}>
          Paste your saved TradingView chart link for each market. The TradingView button in Replay opens that saved chart (with your indicators) on the contract the trade used. If a market has no link here, the button opens a plain chart of that market (for example MYM) on the trade's contract.
        </div>
        <div style={{ fontSize: 11, color: C.accent, marginBottom: 16, lineHeight: 1.6 }}>
          How to get your URL: Open TradingView → set up your chart → save the layout → copy the URL from your browser address bar.
        </div>
        {[
          { key: "YM",     label: "YM",         placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "MYM",    label: "MYM",        placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "ES",     label: "ES",         placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "MES",    label: "MES",        placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "NQ",     label: "NQ",         placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "MNQ",    label: "MNQ",        placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "US30",   label: "🇺🇸 US30",   placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "XAUUSD", label: "🥇 XAUUSD",  placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "EURUSD", label: "EURUSD",     placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "GBPUSD", label: "GBPUSD",     placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "USDJPY", label: "USDJPY",     placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "US500",  label: "US500",      placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "US100",  label: "US100",      placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
          { key: "BTCUSD", label: "BTCUSD",     placeholder: "https://www.tradingview.com/chart/xxxxxxxx/" },
        ].map(({ key, label, placeholder }) => {
          const val = (local.chartUrls || {})[key] || "";
          return (
            <div key={key} style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ fontSize: 12, color: C.muted, width: 70, flexShrink: 0, fontFamily: "'DM Mono', monospace", fontWeight: 600 }}>{label}</div>
              <div style={{ flex: 1, position: "relative" }}>
                <input
                  type="text"
                  value={val}
                  onChange={e => set("chartUrls", { ...(local.chartUrls || {}), [key]: e.target.value })}
                  placeholder={placeholder}
                  style={{ ...inputStyle, fontSize: 11, paddingRight: val ? 28 : 12 }}
                />
                {val && (
                  <button onClick={() => set("chartUrls", { ...(local.chartUrls || {}), [key]: "" })}
                    style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
                      background: "transparent", border: "none", color: C.muted, cursor: "pointer", fontSize: 13, lineHeight: 1 }}>
                    ✕
                  </button>
                )}
              </div>
              {val && <span style={{ fontSize: 11, color: C.accent, flexShrink: 0 }}>✓</span>}
            </div>
          );
        })}
        <div style={{ marginTop: 8, fontSize: 11, color: C.muted, lineHeight: 1.6 }}>
          Leave blank to use the default TradingView symbol for that instrument.
        </div>
      </CollapsibleSection>

      <div style={{ margin: "26px 0 12px" }}>
        <div style={{ fontSize: 11, color: C.accent, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700 }}>Connections</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>AI, cloud sync and chart data. Optional.</div>
      </div>

      {/* AI Provider Settings */}
      {(
        <CollapsibleSection title="🤖 AI Provider" defaultOpen={false}>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
            Used for trade suggestions and weekly reviews.
          </div>

          {/* Provider toggle */}
          <div style={{ display:"flex", gap:8, marginBottom:16 }}>
            {[["gemini","🟢 Gemini (Free)"],["claude","🟣 Claude"]].map(([v,label]) => (
              <button key={v} onClick={() => set("aiProvider", v)} style={{
                flex:1, padding:"10px 0", borderRadius:8, cursor:"pointer",
                fontWeight:700, fontSize:13, fontFamily:"inherit",
                background: local.aiProvider===v ? (v==="gemini" ? "#22c55e22" : C.accentDim) : "transparent",
                color: local.aiProvider===v ? (v==="gemini" ? "#22c55e" : C.accent) : C.muted,
                border: `1px solid ${local.aiProvider===v ? (v==="gemini" ? "#22c55e" : C.accent) : C.border}`,
              }}>{label}</button>
            ))}
          </div>

          {/* Gemini key */}
          {(local.aiProvider === "gemini" || !local.aiProvider) && (
            <div>
              <div style={{ fontSize:12, color:C.muted, marginBottom:8 }}>
                Gemini API key — free at <span style={{ color:"#22c55e" }}>aistudio.google.com</span>
              </div>
              <input type="password" value={local.geminiApiKey || ""}
                onChange={e => set("geminiApiKey", e.target.value)}
                placeholder="AIza..."
                style={{ ...inputStyle, fontFamily:"'DM Mono',monospace" }}
              />
            </div>
          )}

          {/* Claude key */}
          {local.aiProvider === "claude" && (
            <div>
              <div style={{ fontSize:12, color:C.muted, marginBottom:8 }}>
                Claude API key — from <span style={{ color:C.accent }}>console.anthropic.com</span>
              </div>
              <input type="password" value={local.anthropicApiKey || ""}
                onChange={e => set("anthropicApiKey", e.target.value)}
                placeholder="sk-ant-..."
                style={{ ...inputStyle, fontFamily:"'DM Mono',monospace" }}
              />
            </div>
          )}

          <div style={{ fontSize:11, color:C.muted, marginTop:10 }}>
            Keys stay on this device only. They are never synced or uploaded, so type it on each device you want AI on.
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, fontSize: 13 }}>
            <span>AI weekly reviews allowed per month</span>
            <input type="number" min="1" value={local.aiMonthlyCap ?? ""} placeholder="10" onChange={e => set("aiMonthlyCap", e.target.value)}
              style={{ ...inputStyle, width: 80, textAlign: "right", fontFamily: "'DM Mono',monospace" }} />
          </div>
          <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>
            Each review is saved, so opening it again is free. Gemini has a free tier; Claude uses your API credits.
          </div>
        </CollapsibleSection>
      )}

      {/* Cloud Sync */}
      {true && (
        <CollapsibleSection title="☁️ Cloud Sync (Supabase)" defaultOpen={false}>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
            Sync your trades to the cloud. Create a free project at <span style={{ color: C.accent }}>supabase.com</span> and paste your credentials below.
          </div>
          {IS_ELECTRON && window.electronAPI?.supabaseMgmt && autoOpen && <AutoSetup sync={sync} set={set} onClose={() => setAutoOpen(false)} />}
          {!IS_ELECTRON && !(local.supabaseUrl && local.supabaseKey) && (
            <div style={{ background: C.panel, border: `1px solid ${C.accent}55`, borderRadius: 10, padding: 14, marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>📱 Link this phone</div>
              <LinkPhone onCode={async t => { const d = decodeLink(t); await sync.linkCode(t); set("supabaseUrl", d.url); set("supabaseKey", d.anon); }} />
            </div>
          )}
          {(local.supabaseUrl && local.supabaseKey) ? (
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:12, color:"#22c55e", fontSize:13, fontWeight:600 }}>
              <span>✓</span> Cloud sync active
            </div>
          ) : (
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:12, color:"#f59e0b", fontSize:13, fontWeight:600 }}>
              <span>⚠</span> No credentials set — trades saved locally only
            </div>
          )}
          <div style={{ marginBottom:10 }}>
            <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:5, fontWeight:600 }}>Project URL</div>
            <input type="text" value={local.supabaseUrl||""} onChange={e=>set("supabaseUrl",e.target.value)}
              placeholder="https://xxxx.supabase.co" style={inputStyle} />
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:5, fontWeight:600 }}>Anon Key</div>
            <input type="password" value={local.supabaseKey||""} onChange={e=>set("supabaseKey",e.target.value)}
              placeholder="eyJ..." style={inputStyle} />
          </div>
          {(local.supabaseUrl && local.supabaseKey) && (
            <SupaLogin settings={settings} sync={sync} url={local.supabaseUrl} anon={local.supabaseKey} />
          )}
        </CollapsibleSection>
      )}

      {/* Trade Replay */}
      {IS_ELECTRON && (
        <CollapsibleSection title="📈 Trade Replay (Oanda)" defaultOpen={false}>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
            Candle data is powered by Oanda's free practice API — true 24h coverage for US30 and XAUUSD with no gaps.
            Create a free practice account at <span style={{ color: C.accent }}>oanda.com</span> and paste your API token below.
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 5, fontWeight: 600 }}>Oanda Practice API Token</div>
            <input
              type="password"
              value={local.oandaApiKey || ""}
              onChange={e => set("oandaApiKey", e.target.value)}
              placeholder="your-oanda-practice-api-token"
              style={inputStyle}
            />
          </div>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 14, lineHeight: 1.6 }}>
            Candles are automatically cached when you save a trade. Use the button below to cache candles for existing trades.
          </div>
          <CacheAllCandlesButton entries={entries} apiKey={local.oandaApiKey} />
        </CollapsibleSection>
      )}

      <div style={{ margin: "26px 0 12px" }}>
        <div style={{ fontSize: 11, color: C.accent, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700 }}>This app</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>Look and backups.</div>
      </div>

      <CollapsibleSection title="💡 First-use tips" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Small notes that appear once on a screen with something new. A "Got it" button hides each one, and once hidden it stays hidden on all your devices.
        </div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
          <button onClick={() => { set("tipsSeen", {}); set("tipsOff", false); }} style={{ background: C.accent, color: C.onAccent, border: "none", borderRadius: 8, padding: "9px 14px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Show all tips again</button>
          <label style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
            <input type="checkbox" checked={!!local.tipsOff} onChange={e => set("tipsOff", e.target.checked)} /> Turn tips off completely
          </label>
        </div>
        <div style={{ fontSize: 11, color: C.muted, marginTop: 10, lineHeight: 1.5 }}>{Object.keys(local.tipsSeen || {}).length} tip{Object.keys(local.tipsSeen || {}).length === 1 ? "" : "s"} dismissed so far. After "Show all tips again", open the Calendar to see the first one.</div>
      </CollapsibleSection>

      <CollapsibleSection title="🚦 Start Screen" defaultOpen={false}>
        <label style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 14, cursor: "pointer" }}>
          <input type="checkbox" checked={local.startScreen !== false} onChange={e => set("startScreen", e.target.checked)} />
          Show the start screen when I open the app (Pre-trade reminder or Open journal)
        </label>
      </CollapsibleSection>

      {/* Appearance */}
      <CollapsibleSection title="🎨 Appearance" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Light or dark. "Match my device" follows your Windows setting. This is saved on this computer only.
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {THEMES.map(([v, label]) => {
            const on = themeChoice() === v;
            return (
              <button key={v} onClick={() => setThemeChoice(v)} style={{
                flex: 1, padding: "10px 4px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 13, fontFamily: "inherit",
                background: on ? C.accentDim : "transparent", color: on ? C.accent : C.muted,
                border: `1px solid ${on ? C.accent : C.border}`,
              }}>{label}</button>
            );
          })}
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="🕒 Sessions" defaultOpen={false}>
        <SessionsPanel local={local} set={set} />
      </CollapsibleSection>

      {/* Errors */}
      <CollapsibleSection title="🔴 Errors" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12, lineHeight: 1.6 }}>
          Problems the app caught are listed here. If something looks wrong, check this first.
        </div>
        <button onClick={() => window.dispatchEvent(new Event("tj-errorlog"))} style={{ background: "transparent", color: C.text, border: `1px solid ${C.border}`, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontWeight: 700, fontFamily: "inherit" }}>Open the error list</button>
      </CollapsibleSection>

      {/* Backup & Restore */}
      <CollapsibleSection title="💾 Backup & Restore" defaultOpen={false}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 18, lineHeight: 1.6 }}>
          Back up your trades, daily debriefs, coaching profile and saved AI reviews so you can restore them on a new device or after reinstalling. Restore adds back what is missing and never deletes what you have now. Settings, keys and screenshots are not in this file (settings sync through your cloud).
        </div>

        {/* Export row */}
        <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>Export</div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
          <button onClick={handleExportMobile} style={{ ...btnBase, background: C.accentDim, color: C.accent, border: `1px solid ${C.accent}55` }}>
            📱 Export Mobile
          </button>
          <button onClick={handleExportDesktop} style={{ ...btnBase, background: C.panel, color: C.text, border: `1px solid ${C.border}` }}>
            💻 Export Desktop
          </button>
        </div>
        <div style={{ fontSize: 11, color: C.muted, marginBottom: 18, lineHeight: 1.6 }}>
          <strong style={{ color: C.text }}>Mobile</strong> — copies backup text to clipboard. Paste into Notes, WhatsApp, or email to yourself.<br/>
          <strong style={{ color: C.text }}>Desktop</strong> — saves a .json backup file to your computer.
        </div>

        {/* Restore row */}
        <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 8, fontWeight: 600 }}>Restore</div>
        <button onClick={handleRestore} style={{ ...btnBase, background: "transparent", color: C.text, border: `1px solid ${C.border}` }}>
          ↑ Restore from Backup File
        </button>
        {IS_ELECTRON && window.electronAPI?.restorePointsList && <RestorePoints settings={settings} />}
        {IS_ELECTRON && window.electronAPI?.autoCopyGet && <AutoCopy />}

        {backupStatus && (
          <div style={{
            marginTop: 14, fontSize: 13, fontWeight: 600, lineHeight: 1.5,
            color: backupStatus.isError ? C.loss : C.accent,
            fontFamily: "'DM Mono', monospace",
          }}>{backupStatus.msg}</div>
        )}

        <div style={{ marginTop: 16, fontSize: 11, color: C.muted, lineHeight: 1.6, borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
          {isElectron
            ? "Data file location: AppData/Roaming/trading-journal/ (Windows) · ~/Library/Application Support/trading-journal/ (Mac)"
            : "Your data is saved in this Claude conversation. Use Export Mobile to back it up regularly."
          }
        </div>
      </CollapsibleSection>

      <div style={{ marginTop: 16, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button id="settings-save-btn" onClick={() => onSave(local)} style={{ ...btnBase, background: "transparent", color: C.accent, border: `1px solid ${C.accent}`, padding: "8px 16px" }}>
          Save now
        </button>
        <span style={{ fontSize: 12, color: autoSaved === "error" ? C.loss : C.muted }}>
          {autoSaved === "saving" ? "Saving…" : autoSaved === "saved" ? "✓ Saved. Changes save by themselves." : autoSaved === "error" ? "Could not save. Try Save now." : "Changes save by themselves."}
        </span>
      </div>
      <div style={{ marginTop: 10, fontSize: 11, color: C.muted, textAlign: "center" }}>
        Trading Journal · version {APP_VERSION}
        {IS_ELECTRON && window.electronAPI?.updateCheck && (
          <button onClick={async () => {
            const r = await window.electronAPI.updateCheck();
            notify(r?.state === "uptodate" ? "You have the latest version." :
                   r?.state === "downloading" ? "Update found. Downloading it now." :
                   r?.state === "ready" ? "Update ready. Click Restart at the top right." :
                   r?.state === "unavailable" ? "Updates are only checked in the installed app." :
                   r?.state === "error" ? "Could not check for updates: " + (r.message || "unknown error") :
                   "Checking for updates…");
          }} style={{ marginLeft: 10, background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
            borderRadius: 6, padding: "3px 8px", fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>
            Check for updates
          </button>
        )}
      </div>
    </div>
  );
}

// ── CALENDAR VIEW ─────────────────────────────────────────────────────────────
// Same reason repeated many times in a day becomes one line with a count ("... x9").
function groupReasons(texts) {
  const order = [], map = {};
  texts.forEach(t => {
    const clean = String(t).replace(/\s*\(\d{1,2}:\d\d\)/g, "");
    const m = clean.match(/after (\d+) losses/);
    const key = clean.replace(/after \d+ losses/, "after N losses");
    if (!map[key]) { map[key] = { text: clean, n: 0, max: 0, tpl: !!m }; order.push(key); }
    const g = map[key]; g.n++;
    if (m && +m[1] > g.max) { g.max = +m[1]; g.text = clean; }
  });
  return order.map(k => { const g = map[k]; return g.n > 1 ? `${g.text} (${g.n} times)` : g.text; });
}

// First-use notes. Dismissed with "Got it"; the seen list is `settings.tipsSeen`, so it syncs to every device.
const TipsCtx = createContext({ seen: {}, dismiss: () => {} });   // when tips are switched off, `seen` answers true for every id
function useTipId(ids) { const { seen } = useContext(TipsCtx); return ids.find(i => !seen[i]) || null; }
function TipNote({ id, children }) {
  const { seen, dismiss } = useContext(TipsCtx);
  if (!id || seen[id]) return null;
  return (
    <div role="note" style={{ display: "flex", gap: 10, alignItems: "flex-start", background: C.accentDim, border: `1px solid ${C.accent}55`, borderRadius: 10, padding: "10px 12px", marginBottom: 12, fontSize: 12, lineHeight: 1.55, color: C.text }}>
      <span style={{ fontSize: 15, lineHeight: 1.2 }}>💡</span>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
      <button onClick={() => dismiss(id)} style={{ background: C.accent, color: C.onAccent, border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", flexShrink: 0, whiteSpace: "nowrap" }}>Got it</button>
    </div>
  );
}

// Small pop-down list under a calendar icon: hover on the PC, tap on the phone. One reason per line, kept inside the screen.
function DayTip({ title, lines, children }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 8, top: 0, w: 240, room: 200 });
  const ref = useRef(null);
  const show = () => {
    try {
      const r = ref.current.getBoundingClientRect();
      const w = Math.min(240, window.innerWidth - 16);
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const up = below < 200 && above > below; // not enough room underneath: open above instead
      setPos({ w, up, room: Math.max(80, up ? above : below), top: r.bottom + 4, bottom: window.innerHeight - r.top + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
    } catch {}
    setOpen(true);
  };
  // Touch screens fake a hover when tapped, so hover is for a real mouse only; a tap toggles.
  const ptr = useRef("mouse");
  useEffect(() => {
    if (!open) return;
    const away = ev => { try { if (ev.target && ev.target.closest && ev.target.closest("[data-daytip]")) return; if (ref.current && !ref.current.contains(ev.target)) setOpen(false); } catch {} };
    document.addEventListener("pointerdown", away, true);
    const onScr = ev => { try { if (ev.target && ev.target.closest && ev.target.closest("[data-daytip]")) return; } catch {} setOpen(false); window.removeEventListener("scroll", onScr, true); };
    window.addEventListener("scroll", onScr, true);
    return () => { document.removeEventListener("pointerdown", away, true); window.removeEventListener("scroll", onScr, true); };
  }, [open]);
  return (
    <span ref={ref} style={{ position: "relative", display: "inline-block", padding: "4px 6px", margin: "-4px -6px" }}
      onPointerDown={ev => { ptr.current = ev.pointerType || "mouse"; }}
      onPointerEnter={ev => { if (ev.pointerType === "mouse") show(); }}
      onPointerLeave={ev => { if (ev.pointerType === "mouse") setOpen(false); }}
      onClick={ev => { ev.stopPropagation(); if (ptr.current === "mouse") show(); else if (open) setOpen(false); else show(); }}>
      {children}
      {open && createPortal(
        <span data-daytip="1" style={{ position: "fixed", ...(pos.up ? { bottom: pos.bottom } : { top: pos.top }), left: pos.left, zIndex: 130, width: pos.w,
          background: C.panel, color: C.text, border: `1px solid ${C.border}`, borderRadius: 8, padding: "8px 10px", boxShadow: "0 6px 20px rgba(0,0,0,0.3)",
          fontSize: 11, fontWeight: 500, lineHeight: 1.45, textAlign: "left", whiteSpace: "normal", display: "block", textTransform: "none", letterSpacing: 0, fontFamily: "'DM Sans', sans-serif", maxHeight: pos.room, overflowY: "auto", overscrollBehavior: "contain", boxSizing: "border-box", pointerEvents: ptr.current === "mouse" ? "none" : "auto" }}>
          {title && <span style={{ display: "block", fontWeight: 700, marginBottom: 4 }}>{title}</span>}
          {lines.map((t, i) => <span key={i} style={{ display: "block", marginBottom: i < lines.length - 1 ? 4 : 0 }}>{lines.length > 1 ? "• " : ""}{t}</span>)}
        </span>, document.body
      )}
    </span>
  );
}

function CalendarView({ entries: allEntries, settings, onSelectDay, onSelectWeek, initialAcct, onAcctChange }) {
  const now = new Date();
  const [acct, setAcctRaw] = useState(initialAcct || "all");
  const [showKey, setShowKey] = useState(false);
  const setAcct = v => { setAcctRaw(v); if (onAcctChange) onAcctChange(v); };
  const accountsList = settings?.propAccounts || [];
  const entries = acct === "all" ? allEntries : allEntries.filter(e => (acct === "none" ? !e.accountId : e.accountId === acct));
  const selAcct = accountsList.find(a => a.id === acct);
  const bal = selAcct ? accountBalance(selAcct, allEntries) : null;
  const scoreData = useMemo(() => computeScores(allEntries, settings), [allEntries, settings]);
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth()); // 0-indexed
  const narrow = useMedia("(max-width: 900px)");
  const calTip = useTipId(narrow ? ["score"] : ["menu", "score"]);
  // Desktop: size the day boxes so the whole month fits the window with no scrolling (the phone already does).
  const [winH, setWinH] = useState(typeof window !== "undefined" ? window.innerHeight : 800);
  useEffect(() => { const f = () => setWinH(window.innerHeight); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const light = resolveTheme() === "light";
  const calCols = `repeat(7,minmax(0,1fr)) ${narrow ? "40px" : "80px"}`;
  // Goals from Settings (all optional). Loss limits are dollars, targets are points.
  const num = v => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; };
  const effSettings = settingsForAccount(settings, selAcct, allEntries);
  const goals = { dLoss: goalVal(effSettings, "dailyLossLimit"), dPts: goalVal(settings, "dailyPointTarget"), wLoss: goalVal(settings, "weeklyLossLimit"), wPts: goalVal(settings, "weeklyPointTarget"), dProfit: goalVal(settings, "dailyProfitTarget"), wProfit: goalVal(settings, "weeklyProfitTarget"), dPtsLim: goalVal(settings, "dailyPointLimit"), wPtsLim: goalVal(settings, "weeklyPointLimit") };
  const tiltByDay = {};
  detectTilt(entries, effSettings).forEach(d => { if (d.flags.length) tiltByDay[d.day] = d.flags.map(f => f.text); });
  const hasGoals = goals.dLoss || effSettings.dllForDay || goals.dPts || goals.wLoss || goals.wPts || goals.dProfit || goals.wProfit || goals.dPtsLim || goals.wPtsLim;
  // "breach" beats "hit" if both happen
  const goalFlag = (pnl, pts, lossLim, ptsTarget, profitTarget, ptsLimit) =>
    (lossLim && pnl <= -lossLim) || (ptsLimit && pts <= -ptsLimit) ? "breach" : (ptsTarget && pts >= ptsTarget) || (profitTarget && pnl >= profitTarget) ? "hit" : "";

  // Group entries by date string YYYY-MM-DD
  const byDay = {};
  entries.forEach(e => {
    const day = dayOf(e);
    if (!day) return;
    if (!byDay[day]) byDay[day] = [];
    byDay[day].push(e);
  });

  // Dollar P&L per day
  function dayPnL(dayEntries) {
    return dayEntries.reduce((sum, e) => {
      const pts = parseFloat(e.tradePipCount) || 0;
      return sum + entryDollars(e, pts);
    }, 0);
  }

  // Calendar grid
  const firstDay = new Date(year, month, 1).getDay(); // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthName = new Date(year, month).toLocaleString("default", { month: "long" });

  // Weekly totals
  const weeks = [];
  let week = new Array(firstDay).fill(null);
  for (let d = 1; d <= daysInMonth; d++) {
    week.push(d);
    if (week.length === 7) { weeks.push(week); week = []; }
  }
  if (week.length) { while (week.length < 7) week.push(null); weeks.push(week); }
  const cellH = narrow ? 46 : Math.max(54, Math.min(88, Math.floor((winH - 330) / Math.max(5, weeks.length)) - 6));
  const cellPad = !narrow && cellH < 66 ? "5px 8px" : narrow ? "3px 3px" : "10px 8px";

  // Month summary
  const monthEntries = entries.filter(e => {
    const d = e.dateTime || "";
    return d.startsWith(`${year}-${String(month+1).padStart(2,"0")}`);
  });
  const monthPnL = monthEntries.reduce((sum, e) => {
    const pts = parseFloat(e.tradePipCount) || 0;
    return sum + entryDollars(e, pts);
  }, 0);
  const monthWins = monthEntries.filter(e => e.result === "WIN").length;
  const monthLosses = monthEntries.filter(e => e.result === "LOSS").length;

  // Max abs PnL for colour intensity
  const allPnLs = Object.values(byDay).map(dayPnL);
  const maxAbs = Math.max(...allPnLs.map(Math.abs), 1);

  function tileColor(pnl) {
    if (pnl === 0) return "transparent";
    const intensity = Math.min(Math.abs(pnl) / maxAbs, 1);
    if (light) {
      // Light theme: soft tint so dark text stays readable
      if (pnl > 0) return `rgba(0,162,116,${0.12 + intensity * 0.3})`;
      return `rgba(225,29,72,${0.1 + intensity * 0.28})`;
    }
    if (pnl > 0) return `rgba(0,229,160,${0.15 + intensity * 0.55})`;
    return `rgba(255,77,109,${0.15 + intensity * 0.55})`;
  }

  const todayStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;

  return (
    <div>
      {accountsList.length > 0 && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 14 }}>
          <span style={{ fontSize: 12, color: C.muted }}>Account</span>
          <select value={acct} onChange={e => setAcct(e.target.value)} style={{ ...inputStyle, width: "auto", minWidth: 170 }}>
            <option value="all">All accounts</option>
            {accountsList.map(a => <option key={a.id} value={a.id}>{(a.nickname || "Account") + (a.closed ? " (closed)" : "")}</option>)}
            <option value="none">No account</option>
          </select>
        </div>
      )}
      <LimitStrip entries={allEntries} settings={settings} />
      {/* Month summary bar */}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${bal ? 5 : 4},minmax(0,1fr))`, gap: narrow ? 4 : 12, marginBottom: narrow ? 8 : 24 }}>
        {[
          { label: "Month P&L", val: fmtDollar(monthPnL), color: monthPnL >= 0 ? C.accent : C.loss },
          { label: "Trades", val: monthEntries.length, color: C.text },
          { label: "Wins", val: monthWins, color: C.accent },
          { label: "Losses", val: monthLosses, color: C.loss },
          ...(bal ? [{ label: "Balance", val: narrow ? (Math.abs(bal.balance) >= 1000 ? "$" + (bal.balance / 1000).toFixed(Math.abs(bal.balance) >= 100000 ? 0 : 1) + "k" : "$" + Math.round(bal.balance)) : "$" + bal.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), color: C.text }] : []),
        ].map(({ label, val, color }) => (
          <div key={label} style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, padding: narrow ? "6px 6px" : "14px 18px", minWidth: 0 }}>
            <div style={{ fontSize: narrow ? 8 : 10, color: C.muted, textTransform: "uppercase", letterSpacing: narrow ? 0.5 : 2, marginBottom: narrow ? 2 : 6, whiteSpace: "nowrap" }}>{narrow ? label.replace("Month P&L", "Month") : label}</div>
            <div style={{ fontSize: narrow ? 13 : 22, fontWeight: 700, color, fontFamily: "'DM Mono', monospace", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{narrow && label === "Month P&L" ? fmtDollar(Math.round(monthPnL)).replace(".00", "") : val}</div>
          </div>
        ))}
      </div>

      {/* Nav */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: narrow ? 6 : 16 }}>
        <button onClick={() => { if (month === 0) { setMonth(11); setYear(y=>y-1); } else setMonth(m=>m-1); }}
          style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "6px 16px", cursor: "pointer", fontSize: 16 }}>←</button>
        <div style={{ fontWeight: 700, fontSize: 18 }}>{monthName} {year}</div>
        <button onClick={() => { if (month === 11) { setMonth(0); setYear(y=>y+1); } else setMonth(m=>m+1); }}
          style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "6px 16px", cursor: "pointer", fontSize: 16 }}>→</button>
      </div>

      {(() => { const tid = calTip; return tid === "menu" ? (
        <TipNote id="menu"><strong>Finding your way.</strong> The menu on the left opens a list when you click Analytics, Accounts, Settings or Guide; click an item to jump straight to it. The small <strong>ⓘ Key</strong> under the month explains the symbols on this calendar.</TipNote>
      ) : tid === "score" ? (
        <TipNote id="score"><strong>Scores and marks.</strong> Every trade gets a score out of 100 (tap it in the Log to see how it was worked out). The 🏆 marks the best trade of the month and the red <strong>L</strong> the worst, once you have 5 fully scored trades that month.</TipNote>
      ) : null; })()}
      <div style={{ position: "relative", textAlign: "center", marginBottom: 8 }}>
        <button onClick={() => setShowKey(k => !k)} title="What the symbols mean" aria-label="What the symbols mean" style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 14, padding: "2px 10px", cursor: "pointer", fontSize: 11, fontFamily: "inherit", fontWeight: 600 }}>ⓘ Key</button>
        {showKey && (
          <div onClick={() => setShowKey(false)} style={{ position: "fixed", inset: 0, zIndex: 120 }}>
            <div onClick={ev => ev.stopPropagation()} style={{ position: "absolute", left: "50%", transform: "translateX(-50%)", top: "28%", width: "min(92vw, 340px)", background: C.panel, color: C.text, border: `1px solid ${C.border}`, borderRadius: 12, padding: "14px 16px", boxShadow: "0 8px 32px rgba(0,0,0,0.35)", textAlign: "left" }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Calendar key</div>
              {GLOSSARY.filter(g => g.key).map(g => (
                <div key={g.term} style={{ display: "flex", gap: 10, fontSize: 12, lineHeight: 1.5, marginBottom: 6 }}>
                  <span style={{ minWidth: 22, textAlign: "center" }}>{g.term === "L" ? <span style={{ background: C.loss, color: "#fff", borderRadius: 3, padding: "0 4px", fontSize: 10, fontWeight: 700 }}>L</span> : g.term}</span>
                  <span style={{ color: C.muted }}>{g.text.split(" (")[0].replace(/\.$/, "")}</span>
                </div>
              ))}
              <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>Every term is explained in the Guide, Glossary.</div>
            </div>
          </div>
        )}
      </div>
      {(() => {
        const mk = `${year}-${String(month + 1).padStart(2, "0")}`;
        const mo = scoreData.months[mk];
        if (!mo) return null;
        const find = id => allEntries.find(e => e.id === id);
        const be = mo.best && find(mo.best), we = mo.worst && find(mo.worst);
        const line = (e, tag) => e && (
          <span onClick={() => onSelectDay(dayOf(e), allEntries.filter(x => dayOf(x) === dayOf(e)), "all")} style={{ cursor: "pointer", whiteSpace: "nowrap" }}>
            {tag} {(e.dateTime || "").slice(8, 10)}/{(e.dateTime || "").slice(5, 7)} {e.instrument} · score {scoreData.byId[e.id].score}
          </span>
        );
        return (
          <div style={{ fontSize: 11, color: C.muted, marginBottom: 10, display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap" }}>
            {mo.marks ? <>
              {line(be, "🏆")}
              {line(we, <span style={{ background: C.loss, color: "#fff", borderRadius: 3, padding: "0 4px", fontSize: 10, fontWeight: 700 }}>L</span>)}
            </> : <span>Best and worst trade of the month appear once 5 trades are fully scored ({mo.scored} of {mo.total} so far)</span>}
          </div>
        );
      })()}

      {/* Day headers */}
      <div style={{ display: "grid", gridTemplateColumns: calCols, gap: 4, marginBottom: 4 }}>
        {["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d => (
          <div key={d} style={{ textAlign: "center", fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, padding: "4px 0" }}>{d}</div>
        ))}
        <div style={{ textAlign: "center", fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, padding: "4px 0" }}>Week</div>
      </div>

      {/* Weeks */}
      {weeks.map((week, wi) => {
        const weekPnL = week.reduce((sum, d) => {
          if (!d) return sum;
          const key = `${year}-${String(month+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
          return sum + (byDay[key] ? dayPnL(byDay[key]) : 0);
        }, 0);
        const hasWeekTrades = week.some(d => {
          if (!d) return false;
          const key = `${year}-${String(month+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
          return !!byDay[key];
        });

        return (
          <div key={wi} style={{ display: "grid", gridTemplateColumns: calCols, gap: 4, marginBottom: 4 }}>
            {week.map((d, di) => {
              if (!d) return <div key={di} />;
              const key = `${year}-${String(month+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
              const dayEntries = byDay[key] || [];
              const pnl = dayEntries.length ? dayPnL(dayEntries) : 0;
              const netPts = dayEntries.reduce((sum, e) => {
                const pts = parseFloat(e.tradePipCount) || 0;
                return sum + pts;
              }, 0);
              const isToday = key === todayStr;
              const flag = dayEntries.length ? goalFlag(pnl, netPts, effSettings.dllForDay ? effSettings.dllForDay(key) : goals.dLoss, goals.dPts, goals.dProfit, goals.dPtsLim) : "";
              const tilted = tiltByDay[key];

              return (
                <div key={di}
                  onClick={() => onSelectDay(key, dayEntries, acct)}
                  style={{
                    background: dayEntries.length ? tileColor(pnl) : C.panel,
                    border: `1px solid ${isToday ? C.accent : C.border}`,
                    borderRadius: 8, padding: cellPad, minHeight: cellH, minWidth: 0, overflow: "hidden",
                    cursor: "pointer",
                    display: "flex", flexDirection: "column", justifyContent: "space-between",
                    transition: "opacity 0.15s",
                    position: "relative",
                  }}
                  onMouseEnter={e => { if (dayEntries.length) e.currentTarget.style.opacity = "0.8"; }}
                  onMouseLeave={e => { e.currentTarget.style.opacity = "1"; }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <span style={{ fontSize: 13, fontWeight: isToday ? 700 : 400, color: isToday ? C.accent : C.text }}>{d}</span>
                    {dayEntries.length > 0 && (
                      <span style={{
                        background: light ? "rgba(15,23,42,0.12)" : "rgba(0,0,0,0.3)", borderRadius: 10, padding: "1px 6px",
                        fontSize: 10, color: light ? C.text : "#fff", fontWeight: 700,
                      }}>{dayEntries.length}</span>
                    )}
                  </div>
                  {dayEntries.length > 0 && (
                    <div style={{ marginTop: narrow ? 2 : 6 }}>
                      <div style={{ fontSize: narrow ? 9 : 13, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: light ? C.text : "#fff", whiteSpace: "nowrap" }}>
                        {narrow ? (Math.abs(pnl) >= 1000 ? (pnl < 0 ? "-" : "+") + "$" + (Math.abs(pnl) / 1000).toFixed(1) + "k" : fmtDollar(Math.round(pnl)).replace(".00","")) : fmtDollar(pnl)}
                      </div>
                      <div style={{ fontSize: 10, fontFamily: "'DM Mono', monospace", color: light ? C.muted : "rgba(255,255,255,0.7)", marginTop: 2, display: narrow ? "none" : "block" }}>
                        {netPts >= 0 ? "+" : ""}{round2(netPts)} pts
                      </div>
                      {tilted && <DayTip title="Tilt warnings" lines={groupReasons(tilted)}><div style={{ fontSize: narrow ? 10 : 11, marginTop: 2 }}>⚠️</div></DayTip>}
                      {(() => {
                        const mo = scoreData.months[key.slice(0, 7)];
                        if (!mo || !mo.marks) return null;
                        const hb = dayEntries.some(e => e.id === mo.best), hw = dayEntries.some(e => e.id === mo.worst);
                        if (!hb && !hw) return null;
                        return (
                          <div style={{ display: "flex", gap: 3, marginTop: 2, alignItems: "center" }}>
                            {hb && <DayTip lines={["Best trade of the month"]}><span style={{ fontSize: narrow ? 10 : 12 }}>🏆</span></DayTip>}
                            {hw && <DayTip lines={["Worst trade of the month"]}><span style={{ background: C.loss, color: "#fff", borderRadius: 3, padding: narrow ? "0 3px" : "0 5px", fontSize: narrow ? 9 : 11, fontWeight: 700, lineHeight: narrow ? "12px" : "15px" }}>L</span></DayTip>}
                          </div>
                        );
                      })()}
                      {flag && <DayTip lines={[flag === "hit" ? "Daily point target reached" : "Daily loss limit reached"]}><div style={{ fontSize: narrow ? 10 : 11, marginTop: 2 }}>{flag === "hit" ? "🎯" : "🛑"}</div></DayTip>}
                    </div>
                  )}
                </div>
              );
            })}
            {/* Weekly total — clickable */}
            {(() => {
              const weekDays = week.filter(Boolean);
              const weekStart = weekDays[0] ? `${year}-${String(month+1).padStart(2,"0")}-${String(weekDays[0]).padStart(2,"0")}` : null;
              const weekEnd   = weekDays[weekDays.length-1] ? `${year}-${String(month+1).padStart(2,"0")}-${String(weekDays[weekDays.length-1]).padStart(2,"0")}` : null;
              const wEntries  = Object.entries(byDay).filter(([k]) => k >= weekStart && k <= weekEnd).flatMap(([,v]) => v);
              return (
                <div
                  onClick={() => hasWeekTrades && onSelectWeek && onSelectWeek(weekStart, weekEnd, wEntries)}
                  style={{
                    background: C.panel, border: `1px solid ${hasWeekTrades ? C.accent+"33" : C.border}`,
                    borderRadius: 8, padding: narrow ? "3px 1px" : cellPad, minHeight: cellH, minWidth: 0, overflow: "hidden",
                    display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center",
                    cursor: hasWeekTrades ? "pointer" : "default",
                    transition: "opacity 0.15s",
                  }}
                  onMouseEnter={e => { if(hasWeekTrades) e.currentTarget.style.opacity="0.75"; }}
                  onMouseLeave={e => { e.currentTarget.style.opacity="1"; }}
                >
                  <div style={{ fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: narrow ? 0 : 1, marginBottom: narrow ? 1 : 4 }}>{narrow ? "Wk" : "Week"}{(() => {
                    if (!hasWeekTrades) return "";
                    const wPts = wEntries.reduce((sum, e) => sum + (parseFloat(e.tradePipCount) || 0), 0);
                    const f = goalFlag(weekPnL, wPts, goals.wLoss, goals.wPts, goals.wProfit, goals.wPtsLim);
                    return f === "hit" ? " 🎯" : f === "breach" ? " 🛑" : "";
                  })()}</div>
                  {hasWeekTrades ? (
                    <>
                      <div style={{ fontSize: narrow ? 9 : 12, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: weekPnL >= 0 ? C.accent : C.loss, textAlign: "center", whiteSpace: "nowrap" }}>
                        {narrow ? (Math.abs(weekPnL) >= 1000 ? (weekPnL < 0 ? "-" : "+") + "$" + (Math.abs(weekPnL) / 1000).toFixed(1) + "k" : fmtDollar(Math.round(weekPnL)).replace(".00","")) : fmtDollar(weekPnL)}
                      </div>
                      <div style={{ fontSize: 9, color: C.muted, marginTop: 3, display: narrow ? "none" : "block" }}>tap to review</div>
                    </>
                  ) : (
                    <div style={{ fontSize: 11, color: C.border }}>—</div>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })}
    </div>
  );
}

// ── DAY DETAIL MODAL ──────────────────────────────────────────────────────────
function DayModal({ dayKey, dayEntries, settings, onClose, onDelete }) {
  const [dayReplay, setDayReplay] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const date = new Date(dayKey + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const pnl = dayEntries.reduce((sum, e) => {
    const pts = parseFloat(e.tradePipCount) || 0;
    return sum + entryDollars(e, pts);
  }, 0);
  const wins = dayEntries.filter(e => e.result === "WIN").length;
  const losses = dayEntries.filter(e => e.result === "LOSS").length;
  const totalPts = dayEntries.reduce((sum, e) => {
    const pts = parseFloat(e.tradePipCount) || 0;
    return sum + pts;
  }, 0);

  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 200,
      display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
        width: "100%", maxWidth: 780, maxHeight: "88vh", overflow: "auto",
        padding: 28,
      }}>
        {lightbox && <Lightbox screenshots={lightbox} onClose={() => setLightbox(null)} />}

        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{date}</div>
            <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{dayEntries.length} trade{dayEntries.length !== 1 ? "s" : ""}</div>
          </div>
          <button onClick={onClose} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "6px 14px", cursor: "pointer", fontSize: 14 }}>✕ Close</button>
        </div>

        {/* Day stats */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 24 }}>
          {[
            { label: "Day P&L", val: fmtDollar(pnl), color: pnl >= 0 ? C.accent : C.loss },
            { label: "Net Pts", val: (totalPts >= 0 ? "+" : "") + fmt(totalPts), color: totalPts >= 0 ? C.accent : C.loss },
            { label: "Wins", val: wins, color: C.accent },
            { label: "Losses", val: losses, color: C.loss },
          ].map(({ label, val, color }) => (
            <div key={label} style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px" }}>
              <div style={{ fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 4 }}>{label}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color, fontFamily: "'DM Mono', monospace" }}>{val}</div>
            </div>
          ))}
        </div>

        {/* Trade list */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {dayEntries.map(e => {
            const pts = parseFloat(e.tradePipCount) || 0;
            const dollar = entryDollars(e, pts);
            const chartCount = (e.screenshots || []).filter(s => s.data).length;

            return (
              <div key={e.id} style={{
                background: C.bg, border: `1px solid ${e.result === "WIN" ? C.accent + "44" : C.loss + "44"}`,
                borderRadius: 10, padding: "16px 18px",
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                    {/* Result badge */}
                    <div style={{
                      background: e.result === "WIN" ? C.accentDim : C.lossDim,
                      color: e.result === "WIN" ? C.accent : C.loss,
                      border: `1px solid ${e.result === "WIN" ? C.accent : C.loss}`,
                      borderRadius: 4, padding: "2px 10px", fontSize: 11, fontWeight: 700,
                      fontFamily: "'DM Mono', monospace",
                    }}>{e.result || "—"}</div>

                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{e.instrument} {e.direction && <span style={{ color: e.direction === "BUY" ? C.accent : C.loss, fontSize: 12 }}>{e.direction === "BUY" ? "▲" : "▼"} {e.direction}</span>}</div>
                      <div style={{ fontSize: 11, color: C.muted, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>{e.session || "—"}{e.entryType ? " · " + e.entryType : ""}{e.orderEntry ? " · " + e.orderEntry : ""}{e.exitType ? " · " + e.exitType : ""} · {e.timeIsClose ? "closed " : ""}{e.dateTime?.slice(11, 16) || ""}</span>
              {(() => {
                const grade = getEntryGrade(e);
                if (!grade || grade === "F") return null;
                const gc = gradeColor(grade);
                return <span style={{ background: gc+"22", border: `1px solid ${gc}55`, borderRadius: 4, padding: "1px 7px", fontSize: 11, fontWeight: 700, color: gc }}>{grade}</span>;
              })()}
            </div>
                    </div>

                    <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 13 }}>
                      <span style={{ color: C.muted }}>In </span>{e.entryPrice || "—"}
                      {e.tpPrice && <><span style={{ color: C.muted }}> TP </span><span style={e.tpIsDefault ? { color: C.muted, fontStyle: "italic" } : undefined}>{e.tpPrice}{e.tpIsDefault ? " (default)" : ""}</span></>}
                      {e.slPrice && <><span style={{ color: C.muted }}> SL </span><span style={e.slIsDefault ? { color: C.muted, fontStyle: "italic" } : undefined}>{e.slPrice}{e.slIsDefault ? " (default)" : ""}</span></>}
                      <span style={{ color: C.muted }}> → </span>{e.exitPrice || "—"}
                    </div>
                  </div>

                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 20, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: dollar >= 0 ? C.accent : C.loss }}>{fmtDollar(dollar)}</div>
                    <div style={{ fontSize: 12, color: C.muted, fontFamily: "'DM Mono', monospace" }}>{pts > 0 ? "+" : ""}{pts} pts {e.rrRatio ? `· RR 1:${e.rrRatio}` : ""}</div>
                  </div>
                </div>

                {/* Notes */}
                {(e.whatWentWrong || e.whatWentRight || e.htfNotes || e.ltfNotes) && (
                  <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    {e.whatWentWrong && (
                      <div style={{ background: C.lossDim, border: `1px solid ${C.loss}22`, borderRadius: 6, padding: "8px 12px" }}>
                        <div style={{ fontSize: 9, color: C.loss, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Went Wrong</div>
                        <div style={{ fontSize: 12, color: C.text, lineHeight: 1.5 }}>{e.whatWentWrong}</div>
                      </div>
                    )}
                    {e.whatWentRight && (
                      <div style={{ background: C.accentDim, border: `1px solid ${C.accent}22`, borderRadius: 6, padding: "8px 12px" }}>
                        <div style={{ fontSize: 9, color: C.accent, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Went Right</div>
                        <div style={{ fontSize: 12, color: C.text, lineHeight: 1.5 }}>{e.whatWentRight}</div>
                      </div>
                    )}
                  </div>
                )}

                {/* Chart thumbnails */}
                {chartCount > 0 && (
                  <div style={{ display: "flex", gap: 6, marginTop: 10, cursor: "pointer" }} onClick={() => setLightbox(e.screenshots)}>
                    {e.screenshots.filter(s => s.data).map((s, i) => (
                      <div key={i} style={{ position: "relative" }}>
                        <img src={s.data} alt={s.label} style={{ width: 60, height: 40, objectFit: "cover", borderRadius: 5, border: `1px solid ${C.border}` }} />
                        <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "#000000bb", fontSize: 8, color: C.accent, textAlign: "center", borderRadius: "0 0 4px 4px", fontFamily: "'DM Mono', monospace" }}>{s.label.split("—")[0].trim()}</div>
                      </div>
                    ))}
                  </div>
                )}

                {/* AI analysis */}
                {e.aiChartAnalysis && (
                  <div style={{ marginTop: 10, background: C.accentDim, border: `1px solid ${C.accent}22`, borderRadius: 6, padding: "10px 12px", fontSize: 12, color: C.text, lineHeight: 1.6 }}>
                    <div style={{ fontSize: 9, color: C.accent, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>AI Analysis</div>
                    {e.aiChartAnalysis}
                  </div>
                )}

                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <button onClick={() => { if (!isFuturesTrade(e)) setDayReplay(e); }} disabled={isFuturesTrade(e)} title={isFuturesTrade(e) ? NO_FUTURES_REPLAY : "Replay this trade"} style={{ background: "transparent", color: "#3b82f6", border: "1px solid #3b82f644", borderRadius: 6, padding: "5px 12px", cursor: isFuturesTrade(e) ? "not-allowed" : "pointer", fontSize: 11, opacity: isFuturesTrade(e) ? 0.35 : 1 }}>📈 Replay</button>
                  <button onClick={() => exportTradePDF(e)} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11 }}>PDF</button>
                  <button onClick={() => { if (window.confirm("Delete this trade?")) { onDelete(e.id); } }} style={{ background: "transparent", color: C.loss, border: `1px solid ${C.loss}44`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11 }}>✕ Delete</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {dayReplay && <TradeReplayModal entry={dayReplay} onClose={() => setDayReplay(null)} settings={settings} />}
    </div>
  );
}

// ── PASTE IMPORT MODAL ───────────────────────────────────────────────────────
function PasteImportModal({ onImport, onClose }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  async function handleAutoPaste() {
    try {
      const t = await navigator.clipboard.readText();
      setText(t); setError("");
    } catch { setError("Clipboard permission denied — paste manually below."); }
  }

  function handleSubmit() {
    if (!text.trim()) { setError("Paste your JSON text first."); return; }
    onImport(text);
  }

  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 300,
      display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
        padding: 24, width: "100%", maxWidth: 480,
      }}>
        <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>📋 Paste JSON Trade</div>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 18, lineHeight: 1.6 }}>
          Copy the JSON from your Notes app then paste it below, or use Auto-Paste.
        </div>
        <button onClick={handleAutoPaste} style={{
          width: "100%", background: C.accentDim, color: C.accent,
          border: `1px solid ${C.accent}55`, borderRadius: 8, padding: "10px 16px",
          fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit", marginBottom: 12,
        }}>⚡ Auto-Paste from Clipboard</button>
        <textarea value={text} onChange={e => { setText(e.target.value); setError(""); }}
          placeholder="Paste your JSON here..."
          style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8,
            padding: "10px 12px", color: C.text, resize: "vertical", outline: "none",
            minHeight: 140, width: "100%", fontSize: 11, fontFamily: "'DM Mono', monospace",
            marginBottom: 12, boxSizing: "border-box" }} />
        {error && <div style={{ color: C.loss, fontSize: 12, marginBottom: 10 }}>{error}</div>}
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={handleSubmit} style={{
            flex: 1, background: C.accent, color: C.bg, border: "none",
            borderRadius: 8, padding: "12px 0", fontWeight: 700, fontSize: 14,
            cursor: "pointer", fontFamily: "inherit",
          }}>Import Trade</button>
          <button onClick={onClose} style={{
            background: "transparent", color: C.muted, border: `1px solid ${C.border}`,
            borderRadius: 8, padding: "12px 20px", cursor: "pointer", fontFamily: "inherit", fontSize: 13,
          }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ── TRADINGVIEW REPLAY MODAL ─────────────────────────────────────────────────
// Maps instrument names to TradingView symbols
function toCapitalEpic(instrument) {
  const map = {
    "US30":  "US30",
    "XAUUSD":"GOLD",
    "US500": "US500",
    "US100": "USTECH",
    "UK100": "UK100",
    "GER40": "DE30",
    "JP225": "JP225",
    "SILVER":"SILVER",
    "USOIL": "OIL_CRUDE",
    "UKOIL": "OIL",
    "EURUSD":"EURUSD",
    "GBPUSD":"GBPUSD",
    "USDJPY":"USDJPY",
    "USDCHF":"USDCHF",
    "AUDUSD":"AUDUSD",
    "USDCAD":"USDCAD",
    "NZDUSD":"NZDUSD",
    "BTCUSD":"BITCOIN",
    "ETHUSD":"ETHEREUM",
  };
  const fut = futureInfo(instrument);
  if (fut) {
    const x = String(instrument).trim().toUpperCase();
    const exch = { YM: "CBOT_MINI", MYM: "CBOT_MINI", ES: "CME_MINI", MES: "CME_MINI", NQ: "CME_MINI", MNQ: "CME_MINI" }[String(fut.sym).toUpperCase()] || "CME";
    const m = x.match(/^([A-Z]{1,3})([FGHJKMNQUVXZ])(\d{1,2})$/);
    if (m) return `${exch}:${m[1]}${m[2]}${m[3].length === 1 ? "202" + m[3] : "20" + m[3]}`;
    return `${exch}:${fut.sym}1!`;
  }
  return map[instrument] || instrument;
}

// Resolution label → Yahoo Finance interval
const TF_OPTIONS = [
  { label: "1m",  cap: "MINUTE",    seconds: 60 },
  { label: "5m",  cap: "MINUTE_5",  seconds: 300 },
  { label: "15m", cap: "MINUTE_15", seconds: 900 },
  { label: "1H",  cap: "HOUR",      seconds: 3600 },
  { label: "4H",  cap: "HOUR_4",    seconds: 14400 },
];

// Front-month contract for a stock-index future on a given date. These trade March, June, September and December (H M U Z) and expire on the
// third Friday; most traders roll to the next one about 8 days earlier (a Thursday), so that is the cut-off used here. A suggestion, not a promise.
function frontContract(root, dateTime) {
  const sym = String(root || "").toUpperCase();
  const m = String(dateTime || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!sym || !m || !["YM", "MYM", "ES", "MES", "NQ", "MNQ"].includes(sym)) return "";   // only the quarterly stock-index contracts
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const codes = { 3: "H", 6: "M", 9: "U", 12: "Z" };
  const thirdFriday = (y, mo) => { const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay(); return Date.UTC(y, mo - 1, 1 + ((5 - first + 7) % 7) + 14); };
  for (let y = +m[1]; y <= +m[1] + 1; y++) for (const mo of [3, 6, 9, 12]) {
    if (t < thirdFriday(y, mo) - 8 * 86400000) return `${sym}${codes[mo]}${y % 10}`;
  }
  return "";
}
// Open a trade on TradingView in the browser. Uses the chart link saved for that market in Settings (Chart URLs for Replay)
// with the symbol swapped to the trade's own contract; with no link saved it opens a plain chart of that contract.
// Candle replay has no futures data source yet (Oanda is CFD only), so futures trades get a greyed Replay button.
const NO_FUTURES_REPLAY = "No candle data for futures yet. Use the TradingView button.";
const isFuturesTrade = e => !!futureInfo(e?.instrument);
function openTradeOnTradingView(e, settings) {
  const symbol = toTVSymbol(e.contract || (futureInfo(e.instrument) ? frontContract(futureInfo(e.instrument).sym, e.dateTime) : "") || e.instrument);   // exact contract (MYMH7 -> MYMH2027) when imported, otherwise the continuous chart
  const urls = settings?.chartUrls || {};
  const root = String(futureInfo(e.instrument)?.sym || e.instrument || "").toUpperCase();
  const saved = String(urls[root] || "").trim();
  let url = `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}&interval=15`;
  if (/^https:\/\/([a-z]+\.)?tradingview\.com\/chart\/[A-Za-z0-9]+/i.test(saved)) {
    try { const u = new URL(saved); u.searchParams.set("symbol", symbol); url = u.toString(); } catch (_) {}
  }
  if (IS_ELECTRON && window.electronAPI?.openExternal) window.electronAPI.openExternal(url);
  else window.open(url, "_blank");
}

function toTVSymbol(instrument) {
  // Capital.com CFD symbols on TradingView
  const map = {
    "US30":  "CAPITALCOM:US30",
    "XAUUSD":"CAPITALCOM:XAUUSD",
    "US500": "CAPITALCOM:US500",
    "US100": "CAPITALCOM:US100",
    "UK100": "CAPITALCOM:UK100",
    "GER40": "CAPITALCOM:DE40",
    "JP225": "CAPITALCOM:JP225",
    "SILVER":"CAPITALCOM:SILVER",
    "USOIL": "CAPITALCOM:OIL_CRUDE",
    "UKOIL": "CAPITALCOM:OIL",
    "EURUSD":"FX:EURUSD",
    "GBPUSD":"FX:GBPUSD",
    "USDJPY":"FX:USDJPY",
    "USDCHF":"FX:USDCHF",
    "AUDUSD":"FX:AUDUSD",
    "USDCAD":"FX:USDCAD",
    "NZDUSD":"FX:NZDUSD",
    "BTCUSD":"BINANCE:BTCUSDT",
    "ETHUSD":"BINANCE:ETHUSDT",
  };
  const fut = futureInfo(instrument);
  if (fut) {
    const x = String(instrument).trim().toUpperCase();
    const exch = { YM: "CBOT_MINI", MYM: "CBOT_MINI", ES: "CME_MINI", MES: "CME_MINI", NQ: "CME_MINI", MNQ: "CME_MINI" }[String(fut.sym).toUpperCase()] || "CME";
    const m = x.match(/^([A-Z]{1,3})([FGHJKMNQUVXZ])(\d{1,2})$/);
    if (m) return `${exch}:${m[1]}${m[2]}${m[3].length === 1 ? "202" + m[3] : "20" + m[3]}`;   // exact contract, MYMH7 -> MYMH2027
    return `${exch}:${fut.sym}1!`;                                                                    // plain market -> continuous chart
  }
  return map[instrument] || instrument;
}

// ── V2 TRADE REPLAY PANEL ─────────────────────────────────────────────────────
function TradeReplayModal({ entry: initialEntry, onClose, settings }) {
  if (!initialEntry) return null;

  const [prices, setPrices] = useState({
    entryPrice: initialEntry.entryPrice || "",
    tpPrice:    initialEntry.tpPrice    || "",
    slPrice:    initialEntry.slPrice    || "",
    exitPrice:  initialEntry.exitPrice  || "",
  });
  const e = { ...initialEntry, ...prices };

  const [tf, setTf] = useState("5m");
  const tfRef = useRef("5m"); // always up to date, avoids stale closure in fetchCandles
  const [status, setStatus] = useState("idle");
  const [errMsg, setErrMsg] = useState("");
  const [allCandles, setAllCandles] = useState([]);
  const [visibleCount, setVisibleCount] = useState(0);
  const [exitIdx, setExitIdx] = useState(0); // index of candle that hits TP or SL — replay natural end
  const entryIdxRef = useRef(0); // store entry candle index for progress display
  const entryTsRef = useRef(0);  // store entry unix timestamp for time-based comparison
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const chartRef = useRef(null);
  const chartInstanceRef = useRef(null);
  const seriesRef = useRef(null);
  const playIntervalRef = useRef(null);
  const sessionRef = useRef(null);
  const drawPriceLinesRef = useRef(null);
  const allCandlesRef = useRef([]);
  const visibleCountRef = useRef(0);
  const pricesRef = useRef(prices);
  const chartReadyRef = useRef(false); // true once LWC chart + series are initialized
  pricesRef.current = prices;

  const hasCapitalCreds = !!(settings?.oandaApiKey);
  const tfConfig = TF_OPTIONS.find(t => t.label === tf) || TF_OPTIONS[1];
  tfRef.current = tf; // keep ref in sync every render

  useEffect(() => {
    if (!chartRef.current) return;
    let cleanupFn = null;

    function initChart() {
      if (!chartRef.current) return;
      try {
        const LWC = window.LightweightCharts;
        if (!LWC || typeof LWC.createChart !== 'function') {
          setErrMsg("Chart library failed to load.");
          setStatus("error");
          return;
        }
        const w = chartRef.current.clientWidth  || window.innerWidth;
        const h = chartRef.current.clientHeight || (window.innerHeight - 130);
        const chart = LWC.createChart(chartRef.current, {
          width: w > 0 ? w : window.innerWidth,
          height: h > 0 ? h : (window.innerHeight - 130),
          layout: { background: { color: C.bg }, textColor: C.text },
          grid: { vertLines: { color: C.border }, horzLines: { color: C.border } },
          crosshair: { mode: 1 },
          rightPriceScale: { borderColor: C.border },
          timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false },
          localization: {
            timeFormatter: (ts) => {
              // Auto-detect EST (UTC-5) vs EDT (UTC-4) based on US DST rules
              // DST starts: 2nd Sunday of March at 2am
              // DST ends:   1st Sunday of November at 2am
              function isEDT(utcMs) {
                const d = new Date(utcMs);
                const year = d.getUTCFullYear();
                // 2nd Sunday of March
                const mar = new Date(Date.UTC(year, 2, 1));
                const dstStart = new Date(Date.UTC(year, 2, 1 + (7 - mar.getUTCDay()) % 7 + 7, 7)); // 2am UTC = 7am UTC-5
                // 1st Sunday of November
                const nov = new Date(Date.UTC(year, 10, 1));
                const dstEnd = new Date(Date.UTC(year, 10, 1 + (7 - nov.getUTCDay()) % 7, 6)); // 2am UTC-4 = 6am UTC
                return utcMs >= dstStart.getTime() && utcMs < dstEnd.getTime();
              }
              const utcMs = ts * 1000;
              const offsetHrs = isEDT(utcMs) ? -4 : -5;
              const d = new Date(utcMs + offsetHrs * 3600 * 1000);
              const hh = String(d.getUTCHours()).padStart(2, "0");
              const mm = String(d.getUTCMinutes()).padStart(2, "0");
              const label = offsetHrs === -4 ? "EDT" : "EST";
              return `${hh}:${mm} ${label}`;
            },
          },
        });
        const series = chart.addCandlestickSeries({
          upColor: C.accent, downColor: C.loss,
          borderUpColor: C.accent, borderDownColor: C.loss,
          wickUpColor: C.accent, wickDownColor: C.loss,
        });
        chartInstanceRef.current = chart;
        seriesRef.current = series;
        chartReadyRef.current = true; // signal that chart is ready for data
        const ro = new ResizeObserver(entries => {
          const cr = entries[0]?.contentRect;
          if (cr && cr.width > 0 && cr.height > 0) chart.resize(cr.width, cr.height);
        });
        ro.observe(chartRef.current);
        cleanupFn = () => { ro.disconnect(); chart.remove(); chartReadyRef.current = false; };
      } catch (err) {
        setErrMsg("Chart init error: " + (err.message || String(err)));
        setStatus("error");
      }
    }

    // Load LightweightCharts via CDN
    if (window.LightweightCharts) {
      initChart();
    } else {
      const existing = document.getElementById('lwc-script');
      if (existing) {
        // Script already loading — poll until ready
        const poll = setInterval(() => {
          if (window.LightweightCharts) { clearInterval(poll); initChart(); }
        }, 50);
        cleanupFn = () => clearInterval(poll);
      } else {
        const script = document.createElement('script');
        script.id = 'lwc-script';
        script.src = 'https://unpkg.com/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js';
        script.onload = initChart;
        script.onerror = () => {
          setErrMsg("Failed to load chart library. Check internet connection.");
          setStatus("error");
        };
        document.head.appendChild(script);
      }
    }

    return () => { if (cleanupFn) cleanupFn(); };
  }, []);

  const priceLineHandles = useRef([]);

  // Show a fixed window of candles — less zoomed in than fitContent()
  // visibleCandles controls how many candles wide the view is
  function fitView(centerIdx, visibleCandles = 150) {
    const chart = chartInstanceRef.current;
    if (!chart) return;
    const from = Math.max(0, centerIdx - Math.floor(visibleCandles * 0.7));
    const to   = centerIdx + Math.floor(visibleCandles * 0.3);
    try {
      chart.timeScale().setVisibleLogicalRange({ from, to });
    } catch { chart.timeScale().fitContent(); }
  }

  function drawPriceLines() {
    const series = seriesRef.current;
    if (!series) return;
    priceLineHandles.current.forEach(h => { try { series.removePriceLine(h); } catch {} });
    priceLineHandles.current = [];
    const p = pricesRef.current;
    const lines = [
      { price: parseFloat(p.entryPrice), color: "#ffffff", title: "Entry", style: 2 },
      { price: parseFloat(p.tpPrice),    color: C.accent,  title: "TP",    style: 1 },
      { price: parseFloat(p.slPrice),    color: C.loss,    title: "SL",    style: 1 },
      { price: parseFloat(p.exitPrice),  color: e.result === "WIN" ? C.accent : C.loss, title: "Exit", style: 0 },
    ];
    lines.forEach(({ price, color, title, style }) => {
      if (!isNaN(price) && price > 0) {
        const handle = series.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
        priceLineHandles.current.push(handle);
      }
    });
  }
  drawPriceLinesRef.current = drawPriceLines;

  async function fetchCandles(tfOverride) {
    const activeTf = tfOverride || tfRef.current;
    setStatus("loading");
    setErrMsg("");
    setPlaying(false);
    clearInterval(playIntervalRef.current);

    try {
      const date = (e.dateTime || "").slice(0, 10);
      const cacheKey = `${e.instrument}_${date}`;

      // Map TF label to cache key
      const tfCacheKey = { "1m": "m1", "5m": "m5", "15m": "m15", "1H": "h1", "4H": "h4" }[activeTf] || "m5";
      const activeTfConfig = TF_OPTIONS.find(t => t.label === activeTf) || TF_OPTIONS[1];

      // Check cache first
      const cached = _candleCache[cacheKey];
      const cachedTF = cached?.[tfCacheKey];

      let rawCandles = null;

      if (cachedTF?.length) {
        // Use cached candles — convert compact format { t, o, h, l, c } to LWC format
        rawCandles = cachedTF.map(c => ({
          time: c.t,
          open: c.o, high: c.h, low: c.l, close: c.c,
        }));
      } else {
        // Live fetch from Oanda
        const apiKey = settings?.oandaApiKey;
        if (!apiKey) {
          setStatus("idle"); // go back to idle to show the "key needed" message
          return;
        }

        await window.electronAPI.capitalSession({});

        const tradeTime = e.dateTime ? new Date(e.dateTime) : new Date();
        const fromDate = new Date(tradeTime.getTime() - 5 * 24 * 3600 * 1000);
        const toDate   = new Date(Math.min(tradeTime.getTime() + 2 * 24 * 3600 * 1000, Date.now() - 60000)); // cap at now-1min
        const fmt = d => d.toISOString().replace(/\.\d{3}Z$/, "");

        const data = await window.electronAPI.capitalCandles({
          epic:       e.instrument,
          resolution: activeTfConfig.cap,
          from:       fmt(fromDate),
          to:         fmt(toDate),
          apiKey,
        });

        const candleData = data?.prices || [];
        if (!candleData.length) throw new Error("No candle data returned. Check instrument or date range.");

        rawCandles = candleData.map(cd => ({
          time: typeof cd.snapshotTimeUTC === "number" ? cd.snapshotTimeUTC : Math.floor(new Date(cd.snapshotTimeUTC).getTime() / 1000),
          open:  cd.openPrice?.bid  ?? cd.openPrice?.ask,
          high:  cd.highPrice?.bid  ?? cd.highPrice?.ask,
          low:   cd.lowPrice?.bid   ?? cd.lowPrice?.ask,
          close: cd.closePrice?.bid ?? cd.closePrice?.ask,
        }));
      }

      const candles = rawCandles
        .filter(c => c.open != null)
        .sort((a, b) => a.time - b.time);

      if (!candles.length) throw new Error("No candle data available for this trade.");

      setAllCandles(candles);
      allCandlesRef.current = candles;

      // e.dateTime is stored as local time (datetime-local input, no TZ suffix)
      // e.tzOffset = UTC offset in minutes when trade was logged (EST=-300, EDT=-240, MT=-360, MTD=-300)
      // Formula: UTC = midnight_UTC_of_date + local_time_ms - tzOffset_ms
      // This works correctly regardless of what timezone the replay is opened on
      let entryTs;
      const dtStr = e.dateTime || "";
      if (e.tzOffset !== undefined && e.tzOffset !== null && dtStr.length >= 16) {
        const dateOnly = new Date(dtStr.slice(0, 10) + "T00:00:00Z").getTime();
        const [h, m] = dtStr.slice(11, 16).split(":").map(Number);
        const localTimeMs = (h * 60 + m) * 60000;
        entryTs = Math.floor((dateOnly + localTimeMs - e.tzOffset * 60000) / 1000);
      } else {
        // Legacy entries — parse as local time on current machine
        entryTs = Math.floor(new Date(dtStr).getTime() / 1000);
      }
      // console.log('[Replay] entryTs:', entryTs, new Date(entryTs*1000).toISOString(), 'dateTime:', e.dateTime, 'tzOffset:', e.tzOffset);
      // console.log('[Replay] first candle:', candles[0]?.time, new Date((candles[0]?.time||0)*1000).toISOString());
      // console.log('[Replay] last candle:', candles[candles.length-1]?.time, new Date((candles[candles.length-1]?.time||0)*1000).toISOString());

      // Find closest candle to entry time within a 2-hour window (handles TZ offsets)
      let entryIdx = -1;
      let minDiff = Infinity;
      const twoHours = 2 * 3600;
      candles.forEach((c, i) => {
        const diff = Math.abs(c.time - entryTs);
        if (diff < minDiff && diff < twoHours) { minDiff = diff; entryIdx = i; }
      });
      // If still not found, try 6-hour window (for large TZ offsets)
      if (entryIdx === -1) {
        const sixHours = 6 * 3600;
        candles.forEach((c, i) => {
          const diff = Math.abs(c.time - entryTs);
          if (diff < minDiff && diff < sixHours) { minDiff = diff; entryIdx = i; }
        });
      }
      const safeEntryIdx = entryIdx >= 0 ? entryIdx : Math.floor(candles.length * 0.3);
      // console.log('[Replay] entryIdx:', safeEntryIdx, 'candle time:', new Date((candles[safeEntryIdx]?.time||0)*1000).toISOString());

      // Show pre-entry context — start from beginning of cache if less than contextCandles available
      const contextCandles = 20;

      // Find first candle AFTER entry that hits TP, SL, or Exit
      const tp   = parseFloat(pricesRef.current.tpPrice);
      const sl   = parseFloat(pricesRef.current.slPrice);
      const exit = parseFloat(pricesRef.current.exitPrice);
      const isBuy = e.direction === "BUY";
      let naturalEnd = candles.length;

      for (let i = safeEntryIdx + 1; i < candles.length; i++) {
        const c = candles[i];
        const tpHit   = !isNaN(tp)   && tp > 0   && (isBuy ? c.high >= tp  : c.low  <= tp);
        const slHit   = !isNaN(sl)   && sl > 0   && (isBuy ? c.low  <= sl  : c.high >= sl);
        const exitHit = !isNaN(exit) && exit > 0 && c.low <= exit && c.high >= exit;
        if (tpHit || slHit || exitHit) { naturalEnd = i + 1; break; }
      }

      setExitIdx(naturalEnd);
      entryIdxRef.current = safeEntryIdx;
      entryTsRef.current = entryTs;

      // Always start 20 candles before entry so user plays forward to reach it
      // Never skip ahead even if trade exits on first candle after entry
      const startCount = safeEntryIdx > contextCandles ? safeEntryIdx - contextCandles : 0;
      setVisibleCount(startCount);
      visibleCountRef.current = startCount;

      // Wait for chart to be ready (CDN script may still be loading)
      let waited = 0;
      while (!chartReadyRef.current && waited < 5000) {
        await new Promise(r => setTimeout(r, 100));
        waited += 100;
      }
      if (!chartReadyRef.current || !seriesRef.current) {
        throw new Error("Chart failed to initialise. Check your internet connection and try again.");
      }

      seriesRef.current?.setData(candles.slice(0, startCount));
      // Don't draw price lines yet — they appear when playback reaches the entry candle

      // Resize chart in case container was 0x0 at init time
      if (chartInstanceRef.current && chartRef.current) {
        const w = chartRef.current.clientWidth;
        const h = chartRef.current.clientHeight;
        if (w > 0 && h > 0) chartInstanceRef.current.resize(w, h);
      }
      chartInstanceRef.current?.timeScale().fitContent();
      // Zoom to show ~80 candles centered on entry for a better overview
      fitView(safeEntryIdx);
      setStatus("ready");
    } catch (err) {
      const msg = err?.message || String(err) || "Unknown error";
      console.error("TradeReplay fetchCandles error:", err);
      setErrMsg(msg || "Failed to load — check your Oanda API key in Settings");
      setStatus("error");
    }
  }

  useEffect(() => {
    if (status !== "ready" || !allCandles.length) return;
    seriesRef.current?.setData(allCandles.slice(0, visibleCount));
    // Draw price lines only when the latest visible candle is at or after entry time
    const latestCandleTime = allCandles[visibleCount - 1]?.time || 0;
    if (latestCandleTime >= entryTsRef.current && entryTsRef.current > 0) {
      drawPriceLinesRef.current?.();
    } else {
      // Before entry — clear all price lines
      const series = seriesRef.current;
      if (series) {
        priceLineHandles.current.forEach(h => { try { series.removePriceLine(h); } catch {} });
        priceLineHandles.current = [];
      }
    }
  }, [visibleCount, status]);

  useEffect(() => {
    clearInterval(playIntervalRef.current);
    if (!playing) return;
    playIntervalRef.current = setInterval(() => {
      setVisibleCount(prev => {
        const end = exitIdx || allCandles.length;
        const next = prev + speed;
        if (next >= end) {
          setPlaying(false);
          visibleCountRef.current = end;
          return end;
        }
        visibleCountRef.current = next;
        return next;
      });
    }, 400);
    return () => clearInterval(playIntervalRef.current);
  }, [playing, speed, allCandles.length]);

  useEffect(() => {
    // Only auto-fetch if we have cached data for this trade OR an API key
    const cacheKey = `${e.instrument}_${(e.dateTime || "").slice(0, 10)}`;
    const hasCached = !!(_candleCache[cacheKey]);
    const hasKey = !!(settings?.oandaApiKey);
    if (!hasCached && !hasKey) return; // stay on idle — show Load button
    // Delay to allow CDN script to load and chart to init before fetching
    const t = setTimeout(() => fetchCandles(), 1500);
    return () => clearTimeout(t);
  }, []);

  // TF changes are handled directly in the TF button onClick above

  const postEntryCount = Math.max(0, visibleCount - entryIdxRef.current);
  const postEntryTotal = Math.max(1, (exitIdx || allCandles.length) - entryIdxRef.current);
  const progress = Math.round((postEntryCount / postEntryTotal) * 100);
  const canStep = visibleCount < (exitIdx || allCandles.length);

  function openInBrowser() { openTradeOnTradingView(e, settings); }

  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 600,
      background: C.bg, display: "flex", flexDirection: "column",
      fontFamily: "'DM Sans', sans-serif",
    }}>
      {/* Top bar */}
      <div style={{
        height: 52, flexShrink: 0,
        background: C.panel, borderBottom: `1px solid ${C.border}`,
        display: "flex", alignItems: "center", gap: 12, padding: "0 16px",
      }}>
        <button onClick={onClose} style={{
          background: "transparent", border: `1px solid ${C.border}`,
          color: C.muted, borderRadius: 8, padding: "5px 12px",
          cursor: "pointer", fontSize: 13, fontFamily: "inherit", fontWeight: 600,
        }}>← Back</button>

        <div style={{ flex: 1 }}>
          <span style={{ fontWeight: 700, fontSize: 15 }}>📈 {e.instrument}</span>
          <span style={{ color: e.direction === "BUY" ? C.accent : C.loss, fontWeight: 700, marginLeft: 8 }}>
            {e.direction === "BUY" ? "▲" : "▼"} {e.direction}
          </span>
          <span style={{ color: C.muted, fontSize: 12, marginLeft: 10 }}>
            {e.dateTime?.replace("T", " ")?.slice(0, 16)} · {e.session}
          </span>
        </div>
        <button onClick={openInBrowser} title="Open this trade's contract on TradingView in your browser" style={{
          background: "transparent", color: "#3b82f6", border: "1px solid #3b82f666", borderRadius: 8, padding: "5px 12px",
          cursor: "pointer", fontSize: 13, fontFamily: "inherit", fontWeight: 700, flexShrink: 0, whiteSpace: "nowrap",
        }}>↗ TradingView</button>

        {[
          { label: "ENTRY", key: "entryPrice", color: C.text },
          { label: "TP",    key: "tpPrice",    color: C.accent },
          { label: "SL",    key: "slPrice",    color: C.loss },
          { label: "EXIT",  key: "exitPrice",  color: e.result === "WIN" ? C.accent : C.loss },
        ].map(({ label, key, color }) => (
          <div key={key} style={{
            background: C.bg, border: `1px solid ${C.border}`, borderRadius: 6,
            padding: "3px 8px", textAlign: "center", flexShrink: 0,
          }}>
            <div style={{ fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 1 }}>{label}</div>
            <input
              value={prices[key]}
              onChange={ev => {
                const val = ev.target.value;
                setPrices(p => ({ ...p, [key]: val }));
                // Only redraw if we've reached entry candle
                const latestTime = allCandlesRef.current[visibleCountRef.current - 1]?.time || 0;
                if (latestTime >= entryTsRef.current && entryTsRef.current > 0) {
                  setTimeout(() => { drawPriceLinesRef.current?.(); }, 0);
                }
              }}
              style={{
                background: "transparent", border: "none", outline: "none",
                color, fontFamily: "'DM Mono', monospace", fontSize: 13, fontWeight: 700,
                width: 80, textAlign: "center", cursor: "text",
              }}
            />
          </div>
        ))}

        <div style={{
          background: e.result === "WIN" ? C.accentDim : C.lossDim,
          border: `1px solid ${e.result === "WIN" ? C.accent : C.loss}44`,
          borderRadius: 6, padding: "3px 12px", flexShrink: 0,
        }}>
          <span style={{ fontWeight: 700, fontSize: 13, color: e.result === "WIN" ? C.accent : C.loss }}>
            {e.result} {e.tradePipCount ? `· ${parseFloat(e.tradePipCount) > 0 ? "+" : ""}${e.tradePipCount}pts` : ""}
          </span>
        </div>
      </div>

      {/* Chart area */}
      <div style={{ flex: 1, position: "relative", overflow: "hidden" }}>
        <div ref={chartRef} style={{ width: "100%", height: "100%" }} />

        {status === "loading" && (
          <div style={{
            position: "absolute", inset: 0, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", background: C.bg + "cc",
          }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>↻</div>
            <div style={{ color: C.muted, fontSize: 14 }}>
              {_candleCache[`${e.instrument}_${(e.dateTime||"").slice(0,10)}`] ? "Loading from cache…" : "Fetching candles from Oanda…"}
            </div>
          </div>
        )}

        {status === "idle" && (
          <div style={{
            position: "absolute", inset: 0, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", gap: 16,
          }}>
            {hasCapitalCreds ? (
              <>
                <div style={{ fontSize: 48 }}>📈</div>
                <div style={{ color: C.text, fontSize: 16, fontWeight: 700 }}>Ready to replay</div>
                <div style={{ color: C.muted, fontSize: 13 }}>{e.instrument} · {tfConfig.label} candles</div>
                {["US30","US500","US100","UK100","GER40","JP225"].includes(e.instrument) && (
                  <div style={{ fontSize: 11, color: C.muted, textAlign: "center", maxWidth: 360, lineHeight: 1.5 }}>
                    ℹ Data via Oanda practice API — real 24h CFD prices, no gaps.
                  </div>
                )}
                <button onClick={fetchCandles} style={{
                  background: C.accent, color: C.bg, border: "none", borderRadius: 10,
                  padding: "12px 32px", fontWeight: 700, fontSize: 15, cursor: "pointer", fontFamily: "inherit",
                }}>▶ Load Candles</button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 40 }}>⚙️</div>
                <div style={{ color: C.text, fontSize: 15, fontWeight: 700 }}>Oanda API token needed</div>
                <div style={{ color: C.muted, fontSize: 13, textAlign: "center", maxWidth: 340, lineHeight: 1.6 }}>
                  Add your free Oanda practice API token in Settings → Trade Replay to enable candle replay.
                </div>
                <button onClick={openInBrowser} style={{
                  background: "transparent", color: "#3b82f6", border: "1px solid #3b82f644",
                  borderRadius: 8, padding: "10px 24px", fontWeight: 700, fontSize: 13,
                  cursor: "pointer", fontFamily: "inherit",
                }}>↗ Open in TradingView (browser)</button>
              </>
            )}
          </div>
        )}

        {status === "error" && (
          <div style={{
            position: "absolute", inset: 0, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", gap: 12, padding: 32,
          }}>
            <div style={{ fontSize: 36 }}>⚠️</div>
            <div style={{ color: C.loss, fontSize: 15, fontWeight: 700 }}>Failed to load candles</div>
            <div style={{ color: C.muted, fontSize: 12, textAlign: "center", maxWidth: 440, lineHeight: 1.7, background: C.panel, borderRadius: 8, padding: 14 }}>
              {errMsg || "An unknown error occurred. Check your Oanda API key in Settings → Trade Replay."}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={fetchCandles} style={{
                background: C.accent, color: C.bg, border: "none", borderRadius: 8,
                padding: "10px 20px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit",
              }}>↺ Retry</button>
              <button onClick={openInBrowser} style={{
                background: "transparent", color: "#3b82f6", border: "1px solid #3b82f644",
                borderRadius: 8, padding: "10px 20px", fontWeight: 700, fontSize: 13,
                cursor: "pointer", fontFamily: "inherit",
              }}>↗ TradingView (browser)</button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div style={{
        height: 64, flexShrink: 0, background: C.panel,
        borderTop: `1px solid ${C.border}`,
        display: "flex", alignItems: "center", gap: 10, padding: "0 16px",
      }}>
        <div style={{ display: "flex", gap: 4 }}>
          {TF_OPTIONS.map(t => (
            <button key={t.label} onClick={() => { setTf(t.label); tfRef.current = t.label; fetchCandles(t.label).then(() => { setTimeout(() => fitView(entryIdxRef.current), 100); }); }} style={{
              padding: "5px 10px", borderRadius: 6, fontWeight: 700, fontSize: 12,
              cursor: "pointer", fontFamily: "inherit",
              background: tf === t.label ? C.accent : "transparent",
              color: tf === t.label ? C.bg : C.muted,
              border: `1px solid ${tf === t.label ? C.accent : C.border}`,
            }}>{t.label}</button>
          ))}
        </div>

        <div style={{ width: 1, height: 28, background: C.border, margin: "0 4px" }} />

        <button
          onClick={() => setVisibleCount(v => Math.max(entryIdxRef.current + 1, v - 1))}
          disabled={status !== "ready" || visibleCount <= entryIdxRef.current + 1}
          style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
            borderRadius: 6, padding: "5px 10px", cursor: "pointer", fontSize: 14,
            opacity: status !== "ready" ? 0.4 : 1 }}>⏮</button>

        <button
          onClick={() => setPlaying(p => !p)}
          disabled={status !== "ready"}
          style={{
            background: playing ? C.loss : C.accent,
            color: playing ? "#fff" : C.bg,
            border: "none", borderRadius: 8, padding: "7px 20px",
            fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit",
            opacity: status !== "ready" ? 0.4 : 1,
          }}>
          {playing ? "⏸ Pause" : "▶ Play"}
        </button>

        <button
          onClick={() => setVisibleCount(v => Math.min(exitIdx || allCandles.length, v + 1))}
          disabled={status !== "ready" || !canStep}
          style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
            borderRadius: 6, padding: "5px 10px", cursor: "pointer", fontSize: 14,
            opacity: (status !== "ready" || !canStep) ? 0.4 : 1 }}>⏭</button>

        <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 4 }}>
          <span style={{ fontSize: 11, color: C.muted, fontWeight: 600 }}>Speed</span>
          {[1, 2, 5].map(s => (
            <button key={s} onClick={() => setSpeed(s)} style={{
              padding: "4px 8px", borderRadius: 5, fontWeight: 700, fontSize: 11,
              cursor: "pointer", fontFamily: "inherit",
              background: speed === s ? C.blue : "transparent",
              color: speed === s ? "#fff" : C.muted,
              border: `1px solid ${speed === s ? C.blue : C.border}`,
            }}>{s}×</button>
          ))}
        </div>

        <div style={{ flex: 1 }} />

        {status === "ready" && allCandles.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 120, height: 4, background: C.border, borderRadius: 2, overflow: "hidden" }}>
              <div style={{ width: `${progress}%`, height: "100%", background: C.accent, borderRadius: 2, transition: "width 0.3s" }} />
            </div>
            <span style={{ fontSize: 11, color: C.muted, fontFamily: "'DM Mono', monospace", whiteSpace: "nowrap" }}>
              {Math.max(0, visibleCount - entryIdxRef.current)} / {Math.max(0, (exitIdx || allCandles.length) - entryIdxRef.current)} candles after entry
              {exitIdx < allCandles.length && visibleCount >= exitIdx && (
                <span style={{ color: C.accent, marginLeft: 6 }}>✓ exit</span>
              )}
            </span>
          </div>
        )}

        {(status === "ready" || status === "error" || status === "idle") && (
          <button onClick={fetchCandles} disabled={status === "loading"} style={{
            background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
            borderRadius: 6, padding: "5px 10px", cursor: status === "loading" ? "default" : "pointer", fontSize: 12,
            fontFamily: "inherit", opacity: status === "loading" ? 0.4 : 1,
          }}>↺ {status === "idle" ? "Load" : "Reload"}</button>
        )}
        {status === "ready" && (
          <button onClick={() => fitView(entryIdxRef.current)} style={{
            background: "transparent", border: `1px solid ${C.border}`, color: C.muted,
            borderRadius: 6, padding: "5px 10px", cursor: "pointer", fontSize: 12,
            fontFamily: "inherit",
          }}>⊡ Fit</button>
        )}
        {status === "ready" && visibleCount >= (exitIdx || allCandles.length) && exitIdx < allCandles.length && (
          <button onClick={() => setExitIdx(allCandles.length)} style={{
            background: "transparent", border: `1px solid ${C.accent}44`, color: C.accent,
            borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 12,
            fontFamily: "inherit", fontWeight: 600,
          }}>Continue →</button>
        )}
      </div>
    </div>
  );
}

// ── TRADE DETAIL MODAL ───────────────────────────────────────────────────────
function TradeDetailModal({ entry: e, settings, onClose, onSuggest, onViewPlan, onDelete }) {
  if (!e) return null;
  const [showReplay, setShowReplay] = useState(false);
  const pnl = entryDollars(e, parseFloat(e.tradePipCount)||0);
  const grade = (() => {
    return getEntryGrade(e);
  })();
  const gradeColorVal = gradeColor(grade);

  const Row = ({label, val, color}) => val ? (
    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center",
      padding:"8px 0", borderBottom:`1px solid ${C.border}` }}>
      <span style={{ fontSize:12, color:C.muted }}>{label}</span>
      <span style={{ fontSize:13, fontWeight:600, color:color||C.text, fontFamily:"'DM Mono',monospace" }}>{val}</span>
    </div>
  ) : null;

  return (
    <div onClick={onClose} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.75)",
      zIndex:500, display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
      <div onClick={e2=>e2.stopPropagation()} style={{
        background:C.panel, border:`1px solid ${C.border}`, borderRadius:14,
        width:"100%", maxWidth:560, maxHeight:"88vh", overflowY:"auto",
        boxShadow:"0 24px 60px #000a",
      }}>
        {/* Header */}
        <div style={{ padding:"18px 20px 14px", borderBottom:`1px solid ${C.border}`,
          display:"flex", alignItems:"center", justifyContent:"space-between", gap:12 }}>
          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            <div style={{ background:e.result==="WIN"?C.accentDim:C.lossDim,
              color:e.result==="WIN"?C.accent:C.loss,
              border:`1px solid ${e.result==="WIN"?C.accent:C.loss}`,
              borderRadius:4, padding:"2px 10px", fontSize:11, fontWeight:700,
              fontFamily:"'DM Mono',monospace" }}>{e.result||"—"}</div>
            <div>
              <div style={{ fontSize:16, fontWeight:700 }}>{e.instrument} {e.direction && 
                <span style={{ color:e.direction==="BUY"?C.accent:C.loss }}>
                  {e.direction==="BUY"?"▲":"▼"} {e.direction}
                </span>}
              </div>
              <div style={{ fontSize:11, color:C.muted }}>{e.dateTime?.replace("T"," ")} · {e.session||"—"}
                {e.entryType && <span style={{ marginLeft:6, color:C.accent }}>{e.entryType}</span>}
                {grade && <span style={{ marginLeft:6, color:gradeColorVal, fontWeight:700 }}>{grade}</span>}
              </div>
            </div>
          </div>
          <div style={{ textAlign:"right" }}>
            <div style={{ fontSize:22, fontWeight:700, color:pnl>=0?C.accent:C.loss,
              fontFamily:"'DM Mono',monospace" }}>{fmtDollar(pnl)}</div>
            <div style={{ fontSize:11, color:C.muted }}>{e.tradePipCount||"—"} pts · RR 1:{e.rrRatio||"—"}</div>
          </div>
        </div>

        <div style={{ padding:"16px 20px" }}>
          {/* Prices */}
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr 1fr", gap:10, marginBottom:16 }}>
            {[["Entry",e.entryPrice],["TP",e.tpPrice],["SL",e.slPrice],["Exit",e.exitPrice]].map(([l,v])=>(
              <div key={l} style={{ background:C.bg, borderRadius:8, padding:"10px 12px" }}>
                <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:1, marginBottom:4 }}>{l}</div>
                <div style={{ fontSize:14, fontWeight:700, fontFamily:"'DM Mono',monospace" }}>{v||"—"}</div>
              </div>
            ))}
          </div>

          {/* Stats */}
          <Row label="Lot Size" val={e.lotSize ? `${e.lotSize} lots${e.peakSize ? ` traded in total, up to ${e.peakSize} at once` : ""}` : null} />
          <Row label="Risk Points (SL)" val={e.riskPips ? `${e.riskPips} pts` : null} />
          <Row label="HTF Trend" val={e.htfTrend} />
          <Row label="LTF Trend" val={e.ltfTrend} />
          <Row label="Structure" val={(e.structureSupport||e.structureResistance) ? 
            [e.structureSupport&&"Support", e.structureResistance&&"Resistance"].filter(Boolean).join(", ") : null} />
          <Row label="Candle Reason" val={e.candleReason} />
          <Row label="Price Continued?" val={e.priceContinued} />

          {/* Confluence checklist */}
          {e.confluenceChecklist && Object.values(e.confluenceChecklist).some(Boolean) && (
            <div style={{ marginTop:14, marginBottom:14 }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:8 }}>Confluence Checklist</div>
              {[
                  {key:"c1",label:settings?.confluence1||"HTF bias aligned"},
                  {key:"c2",label:settings?.confluence2||"Key level"},
                  {key:"c3",label:settings?.confluence3||"Candlestick confirmation"},
                  // Legacy keys for old trades
                  {key:"htfBias",label:"HTF bias aligned (legacy)"},
                  {key:"keyLevel",label:"Key level (legacy)"},
                  {key:"candleConf",label:"Candlestick confirmation (legacy)"},
                ].filter(c => (e.confluenceChecklist||{})[c.key]).map(c=>(
                <div key={c.key} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                  <span style={{ color:(e.confluenceChecklist||{})[c.key]?C.accent:C.border, fontSize:14 }}>
                    {(e.confluenceChecklist||{})[c.key]?"✓":"○"}
                  </span>
                  <span style={{ fontSize:13, color:(e.confluenceChecklist||{})[c.key]?C.text:C.muted }}>{c.label}</span>
                </div>
              ))}
              {grade && <div style={{ marginTop:8, fontWeight:700, color:gradeColorVal, fontSize:14 }}>Setup Grade: {grade}</div>}
            </div>
          )}

          {/* Discipline score — legacy trades only */}
          {e.disciplineScore && Object.values(e.disciplineScore).some(Boolean) && (
            <div style={{ marginTop:14, marginBottom:14 }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:8 }}>Discipline Score</div>
              {SCORE_RULES.filter(r=>!r.hidden).map(r=>(
                <div key={r.key} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                  <span style={{ color:((e.disciplineScore||{})[r.key]||(r.key==="stoppedConsecLoss"&&(e.disciplineScore||{}).noConsecLosses))?C.accent:C.border, fontSize:14 }}>
                    {((e.disciplineScore||{})[r.key]||(r.key==="stoppedConsecLoss"&&(e.disciplineScore||{}).noConsecLosses))?"✓":"○"}
                  </span>
                  <span style={{ fontSize:13, color:(e.disciplineScore||{})[r.key]?C.text:C.muted }}>{r.label}</span>
                </div>
              ))}
              <div style={{ marginTop:8, fontWeight:700, color:scoreColor(calcScore(e.disciplineScore)/6*100), fontSize:14 }}>
                Score: {calcScore(e.disciplineScore)}/6
              </div>
            </div>
          )}

          {/* Rule compliance — new trades (V3) */}
          {!Object.values(e.disciplineScore || {}).some(Boolean) && (() => {
            const rules = e.snapshotRules?.length ? e.snapshotRules : (settings?.disciplineRules || []);
            if (!rules.length) return null;
            const answered = rules.filter(r => (e.tradeRules||{})[r.id] !== undefined);
            const unanswered = rules.filter(r => (e.tradeRules||{})[r.id] === undefined);
            if (!answered.length && !unanswered.length) return null;
            const yes = answered.filter(r => (e.tradeRules||{})[r.id] === true).length;
            return (
              <div style={{ marginTop:14, marginBottom:14 }}>
                <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:8 }}>Discipline Rules</div>
                {answered.map(r => {
                  const val = (e.tradeRules||{})[r.id];
                  return (
                    <div key={r.id} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                      <span style={{ color: val ? C.accent : C.loss, fontSize:14 }}>{val ? "✓" : "✗"}</span>
                      <span style={{ fontSize:13, color: val ? C.text : C.muted }}>{r.label}</span>
                    </div>
                  );
                })}
                {unanswered.length > 0 && (
                  <details style={{ marginTop:6 }}>
                    <summary style={{ fontSize:11, color:C.muted, cursor:"pointer", userSelect:"none" }}>
                      {unanswered.length} rule{unanswered.length>1?"s":""} not answered
                    </summary>
                    {unanswered.map(r => (
                      <div key={r.id} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4, marginTop:4, opacity:0.5 }}>
                        <span style={{ color:C.muted, fontSize:14 }}>—</span>
                        <span style={{ fontSize:13, color:C.muted }}>{r.label}</span>
                      </div>
                    ))}
                  </details>
                )}
                {answered.length > 0 && (
                  <div style={{ marginTop:8, fontWeight:700, color:scoreColor(yes/answered.length*100), fontSize:14 }}>
                    Score: {yes}/{answered.length}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Notes */}
          {e.whatWentWrong && (
            <div style={{ marginTop:14 }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:6 }}>What Went Wrong</div>
              <div style={{ background:C.bg, borderRadius:8, padding:"10px 14px", fontSize:13, color:C.text, lineHeight:1.7 }}>{e.whatWentWrong}</div>
            </div>
          )}
          {e.whatWentRight && (
            <div style={{ marginTop:12 }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:6 }}>What Went Right</div>
              <div style={{ background:C.bg, borderRadius:8, padding:"10px 14px", fontSize:13, color:C.text, lineHeight:1.7 }}>{e.whatWentRight}</div>
            </div>
          )}
          {e.aiChartAnalysis && (
            <div style={{ marginTop:12 }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:6 }}>AI Chart Analysis</div>
              <div style={{ background:C.accentDim, border:`1px solid ${C.accent}33`, borderRadius:8, padding:"10px 14px", fontSize:13, color:C.text, lineHeight:1.7 }}>{e.aiChartAnalysis}</div>
            </div>
          )}

          {/* Screenshots */}
          {(e.screenshots||[]).some(s=>s.data) && (
            <div style={{ marginTop:14 }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:8 }}>Charts</div>
              <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:8 }}>
                {e.screenshots.filter(s=>s.data).map((s,i)=>(
                  <div key={i} style={{ position:"relative", borderRadius:8, overflow:"hidden", aspectRatio:"16/9" }}>
                    <img src={s.data} alt={s.label} style={{ width:"100%", height:"100%", objectFit:"cover" }}/>
                    <div style={{ position:"absolute", bottom:0, left:0, right:0,
                      background:"#000b", fontSize:9, color:C.accent, textAlign:"center",
                      padding:"2px 0", fontFamily:"'DM Mono',monospace" }}>{s.label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actions */}
          <div style={{ display:"flex", gap:8, marginTop:20, flexWrap:"wrap" }}>
            <button onClick={() => { if (!isFuturesTrade(e)) setShowReplay(true); }} disabled={isFuturesTrade(e)} title={isFuturesTrade(e) ? NO_FUTURES_REPLAY : "Replay this trade"} style={{
              flex:1, background:"transparent", color:"#3b82f6", border:`1px solid #3b82f644`,
              borderRadius:8, padding:"10px 0", fontWeight:700, fontSize:13, opacity: isFuturesTrade(e) ? 0.35 : 1,
              cursor: isFuturesTrade(e) ? "not-allowed" : "pointer", fontFamily:"inherit" }}>📈 Replay</button>
            <button onClick={()=>{onSuggest(e);onClose();}} style={{
              flex:1, background:C.accentDim, color:C.accent, border:`1px solid ${C.accent}44`,
              borderRadius:8, padding:"10px 0", fontWeight:700, fontSize:13,
              cursor:"pointer", fontFamily:"inherit" }}>⚡ Suggest</button>
            {settings.tradingPlanText && (
              <button onClick={()=>{if(onViewPlan)onViewPlan();onClose();}} style={{
                flex:1, background:"transparent", color:C.yellow, border:`1px solid ${C.yellow}44`,
                borderRadius:8, padding:"10px 0", fontWeight:700, fontSize:13,
                cursor:"pointer", fontFamily:"inherit" }}>📋 Plan</button>
            )}
            <button onClick={()=>{onDelete(e.id);onClose();}} style={{
              background:"transparent", color:C.loss, border:`1px solid ${C.loss}44`,
              borderRadius:8, padding:"10px 16px", fontWeight:700, fontSize:13,
              cursor:"pointer", fontFamily:"inherit" }}>🗑 Delete</button>
          </div>
        </div>
      </div>
      {showReplay && <TradeReplayModal entry={e} onClose={() => setShowReplay(false)} settings={settings} />}
    </div>
  );
}


// ── WEEK MODAL ────────────────────────────────────────────────────────────────
// Keeps the page behind a pop-up from scrolling or sliding sideways while it is open
function useBodyLock() {
  useEffect(() => {
    const b = document.body, h = document.documentElement;
    const prev = [b.style.overflow, h.style.overflow, b.style.touchAction];
    b.style.overflow = "hidden"; h.style.overflow = "hidden";
    return () => { b.style.overflow = prev[0]; h.style.overflow = prev[1]; b.style.touchAction = prev[2]; };
  }, []);
}

function WeekModal({ weekStart, weekEnd, weekEntries, settings, onClose, onDelete }) {
  useBodyLock();
  const [lightbox, setLightbox] = useState(null);
  const [reviewText, setReviewText] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [suggestionModal, setSuggestionModal] = useState(null);

  const wins   = weekEntries.filter(e => e.result === "WIN");
  const losses = weekEntries.filter(e => e.result === "LOSS");
  const pnl    = weekEntries.reduce((s, e) => {
    return s + entryDollars(e, parseFloat(e.tradePipCount)||0);
  }, 0);
  const totalPts = weekEntries.reduce((s,e) => {
    return s + (parseFloat(e.tradePipCount)||0);
  }, 0);

  const startLabel = new Date(weekStart+"T12:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"short"});
  const endLabel   = new Date(weekEnd  +"T12:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});

  const CACHE_KEY = `wkreview_${weekStart}`;
  const sig = weekSig(weekEntries);
  const cached = (() => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; } })();
  const [cacheInfo, setCacheInfo] = useState(cached);
  useEffect(() => { if (cached?.text && !reviewText) setReviewText(cached.text); }, []);
  const stale = cacheInfo && cacheInfo.sig !== sig;
  const used = aiUsed(), cap = aiCap(settings);
  const weekFacts = buildWeekFacts(weekEntries, settings);

  const [hideMoney, setHideMoney] = useState(false);
  function saveWeekReport() {
    const debriefs = {};
    weekEntries.forEach(e => { const d = dayOf(e); if (d && !debriefs[d]) { try { const v = localStorage.getItem("debrief_" + d); if (v) debriefs[d] = JSON.parse(v); } catch {} } });
    const html = buildWeekReportHtml({ weekStart, weekEnd, entries: weekEntries, facts: weekFacts, reviewText: reviewText || (cacheInfo && cacheInfo.text) || "", debriefs, money: e => entryDollars(e, parseFloat(e.tradePipCount) || 0), hideMoney });
    if (IS_ELECTRON && window.electronAPI?.printPDF) { window.electronAPI.printPDF(html); return; }
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = `weekly_report_${weekStart}.html`; link.click();
    URL.revokeObjectURL(url);
  }

  async function handleWeekReview() {
    if (aiUsed() >= cap) { notify(`You have used your ${cap} AI reviews for this month. You can raise the limit in Settings, Connections, AI Provider.`); return; }
    setReviewing(true); setReviewText("");
    try {
      const text = await getWeeklyReview(weekEntries, settings.tradingPlanText || null, settings.anthropicApiKey, settings.aiProvider, settings.geminiApiKey, settings);
      setReviewText(text);
      if (text && !/^Error/i.test(text)) {
        aiBump();
        const info = { text, sig, at: new Date().toISOString() };
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(info)); window.dispatchEvent(new Event("tj-debrief-saved")); } catch {}
        setCacheInfo(info);
      }
    } catch(err) { setReviewText("Error: " + (err.message || String(err))); }
    setReviewing(false);
  }

  async function handleTradeSuggest(entry, force = false) {
    const saved = force ? null : loadSuggestion(entry);
    if (saved) { setSuggestionModal({ entry, text: saved.text, loading: false, savedAt: saved.at }); return; }
    setSuggestionModal({ entry, text: "", loading: true });
    try {
      const text = await getPerTradeSuggestion(entry, settings.tradingPlanText || null, settings.anthropicApiKey, settings.aiProvider, settings.geminiApiKey, weekEntries);
      const o = saveSuggestion(entry, text);
      setSuggestionModal({ entry, text, loading: false, savedAt: o.at, fresh: true });
    } catch(err) {
      const reason = String(err && err.message || err || "Unknown problem").replace(/^Error:\s*/, "").slice(0, 300);
      const pts = parseFloat(entry.tradePipCount) || 0;
      const prompt = `Review this trade against my plan. Give specific feedback — rule violations, what was done well, one key improvement. Max 5 bullet points.

TRADING PLAN:
${settings.tradingPlanText || "No plan"}

TRADE:
- ${entry.instrument} ${entry.direction} | ${entry.session} | ${entry.result}
- Entry: ${entry.entryPrice} | Exit: ${entry.exitPrice} | RR: ${entry.rrRatio ? "1:"+entry.rrRatio : "—"}
- Points: ${pts} | HTF: ${entry.htfTrend || "—"} | Candle: ${entry.candleReason || "—"}
- Wrong: ${entry.whatWentWrong || "—"} | Right: ${entry.whatWentRight || "—"}`;
      setSuggestionModal({ entry, text: "__COPY_PROMPT__:" + prompt, loading: false, err: reason });
    }
  }

  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 250, touchAction: "none",
      display: "flex", alignItems: "center", justifyContent: "center", padding: 12,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14, touchAction: "pan-y",
        width: "100%", maxWidth: 800, maxHeight: "calc(100dvh - 24px)", overflowY: "auto", overflowX: "hidden",
        overscrollBehavior: "contain", WebkitOverflowScrolling: "touch", padding: 20, overflowWrap: "anywhere",
      }}>
        {lightbox && <Lightbox screenshots={lightbox} onClose={() => setLightbox(null)} />}

        {/* Trade suggestion sub-modal */}
        {suggestionModal && (
          <div onClick={() => setSuggestionModal(null)} style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 400,
            display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
          }}>
            <div onClick={e => e.stopPropagation()} style={{
              background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
              padding: 24, width: "100%", maxWidth: 520, maxHeight: "80vh", overflow: "auto",
            }}>
              <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>⚡ Trade Suggestion</div>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 16 }}>
                {suggestionModal.entry.instrument} {suggestionModal.entry.direction} · {suggestionModal.entry.dateTime?.slice(0,10)}
                {settings.tradingPlanText ? " · Based on your trading plan" : ""}
              </div>
              {suggestionModal.loading ? (
                <div style={{ textAlign: "center", padding: "30px 0", color: C.muted }}>Analysing…</div>
              ) : (
                <div style={{ background: C.accentDim, border: `1px solid ${C.accent}33`, borderRadius: 10, padding: 16, fontSize: 13, lineHeight: 1.8, whiteSpace: "pre-wrap" }}>
                  {suggestionModal.text}
                </div>
              )}
              {suggestionModal.savedAt && !suggestionModal.loading && (
                <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", fontSize: 11, color: C.muted }}>
                  <span>{suggestionModal.fresh ? "Saved " : "Saved review from "}{new Date(suggestionModal.savedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.</span>
                  <button onClick={() => handleTradeSuggest(suggestionModal.entry, true)} style={{ background: "transparent", color: C.accent, border: `1px solid ${C.accent}55`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11, fontWeight: 700, fontFamily: "inherit" }}>↻ Regenerate</button>
                </div>
              )}
              <button onClick={() => setSuggestionModal(null)} style={{ marginTop: 16, background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 8, padding: "8px 20px", cursor: "pointer", fontFamily: "inherit" }}>Close</button>
            </div>
          </div>
        )}

        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20, position: "sticky", top: -20, zIndex: 5, background: C.panel, padding: "12px 0", marginTop: -12, borderBottom: `1px solid ${C.border}` }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>Week of {startLabel} – {endLabel}</div>
            <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{weekEntries.length} trade{weekEntries.length !== 1 ? "s" : ""}</div>
          </div>
          <button onClick={onClose} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "6px 14px", cursor: "pointer", fontSize: 14 }}>✕ Close</button>
        </div>
        {weekEntries.length > 0 && (
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 18 }}>
            <button onClick={saveWeekReport} style={{ background: "#7c3aed22", border: "1px solid #7c3aed55", color: "#a78bfa", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontFamily: "inherit", fontWeight: 700, fontSize: 13 }}>📄 Save week as PDF</button>
            <label style={{ fontSize: 12, color: C.muted, display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={hideMoney} onChange={e => setHideMoney(e.target.checked)} /> Hide dollar amounts (for sharing)</label>
          </div>
        )}

        {/* Discipline Score */}
        {(() => {
          const ws = calcWeekScore(weekEntries, settings?.disciplineRules);
          if (!ws) return null;
          return (
            <div style={{ background: C.panel, border: `1px solid ${scoreColor(ws.pct)}44`,
              borderRadius: 10, padding: "14px 18px", marginBottom: 14,
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>⭐ Week Discipline Score</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px" }}>
                  {(() => {
                    const legacyTrades = weekEntries.filter(e => Object.values(e.disciplineScore || {}).some(Boolean));
                    const v3Trades = weekEntries.filter(e => !Object.values(e.disciplineScore || {}).some(Boolean));
                    const rows = [];

                    // Legacy rows
                    if (legacyTrades.length) {
                      SCORE_RULES.filter(r => !r.hidden && r.key !== "noConsecLosses").forEach(r => {
                        const cnt = r.key === "stoppedConsecLoss"
                          ? legacyTrades.filter(e => (e.disciplineScore||{}).stoppedConsecLoss || (e.disciplineScore||{}).noConsecLosses).length
                          : legacyTrades.filter(e => (e.disciplineScore||{})[r.key]).length;
                        const label = r.key === "stoppedConsecLoss" ? "B2B losses rule" : r.label;
                        rows.push(
                          <span key={"leg_"+r.key} style={{ fontSize: 11, color: C.muted }}>
                            {label}: <span style={{ fontWeight: 700, color: cnt===legacyTrades.length ? C.accent : cnt>0 ? "#f59e0b" : C.loss }}>{cnt}/{legacyTrades.length}</span>
                          </span>
                        );
                      });
                    }

                    // V3 rows — per-trade snapshotRules
                    if (v3Trades.length) {
                      const ruleMap = new Map();
                      v3Trades.forEach(e => {
                        const tradeRules = e.snapshotRules?.length ? e.snapshotRules : (settings?.disciplineRules || []);
                        tradeRules.forEach(r => {
                          if (!ruleMap.has(r.id)) ruleMap.set(r.id, { label: r.label, yes: 0, total: 0 });
                          const val = (e.tradeRules||{})[r.id];
                          if (val !== undefined) {
                            ruleMap.get(r.id).total++;
                            if (val === true) ruleMap.get(r.id).yes++;
                          }
                        });
                      });
                      ruleMap.forEach((data, id) => {
                        if (!data.total) return;
                        rows.push(
                          <span key={"v3_"+id} style={{ fontSize: 11, color: C.muted }}>
                            {data.label}: <span style={{ fontWeight: 700, color: data.yes===data.total ? C.accent : data.yes>0 ? "#f59e0b" : C.loss }}>{data.yes}/{data.total}</span>
                          </span>
                        );
                      });
                    }

                    return rows;
                  })()}
                </div>
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 28, fontWeight: 700, color: scoreColor(ws.pct), fontFamily: "'DM Mono', monospace" }}>{ws.total}/{ws.max}</div>
                <div style={{ fontSize: 12, color: scoreColor(ws.pct) }}>{ws.pct}% compliance</div>
              </div>
            </div>
          );
        })()}

        {/* Week stats */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 20 }}>
          {[
            { label: "Week P&L",  val: fmtDollar(pnl),    color: pnl >= 0 ? C.accent : C.loss },
            { label: "Net Pts",   val: (totalPts>=0?"+":"")+round2(totalPts), color: totalPts>=0?C.accent:C.loss },
            { label: "Wins",      val: wins.length,        color: C.accent },
            { label: "Losses",    val: losses.length,      color: C.loss },
          ].map(({ label, val, color }) => (
            <div key={label} style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px" }}>
              <div style={{ fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 4 }}>{label}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color, fontFamily: "'DM Mono', monospace" }}>{val}</div>
            </div>
          ))}
        </div>

        {/* Counted facts (free, no AI) */}
        {weekFacts.length > 0 && (
          <div style={{ marginBottom: 20, background: C.bg, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px" }}>
            <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10, fontWeight: 600 }}>This week, counted (no AI)</div>
            {weekFacts.map(f => (
              <div key={f.title} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 3 }}>{f.title}</div>
                {f.lines.map((l, i) => <div key={i} style={{ fontSize: 12, color: C.muted, lineHeight: 1.6 }}>· {l}</div>)}
              </div>
            ))}
          </div>
        )}

        {/* AI Weekly Review button */}
        <div style={{ marginBottom: 20 }}>
          <button onClick={handleWeekReview} disabled={reviewing} style={{
            background: reviewing ? C.muted : C.accent, color: C.bg, border: "none",
            borderRadius: 8, padding: "11px 24px", fontWeight: 700, fontSize: 13,
            cursor: reviewing ? "not-allowed" : "pointer", fontFamily: "inherit",
            boxShadow: reviewing ? "none" : "0 2px 12px rgba(0,229,160,0.3)",
          }}>
            {reviewing ? "Reviewing week…" : cacheInfo ? "⚡ Run the AI review again" : `⚡ AI Weekly Review${settings.tradingPlanText ? " (vs Your Plan)" : ""}`}
          </button>
          <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>
            Optional. Uses your AI key (Claude credits or Gemini). {used} of {cap} used this month. {cacheInfo ? `Saved review from ${(cacheInfo.at || "").slice(0, 10)}${stale ? ". Your trades changed since then." : ". Showing it again costs nothing."}` : ""}
          </div>
          {!settings.tradingPlanText && (
            <span style={{ fontSize: 11, color: C.muted, marginLeft: 12, fontStyle: "italic" }}>Upload your plan in Settings for plan-specific feedback</span>
          )}
        </div>

        {/* Review result */}
        {reviewText && (
          <div style={{ background: C.accentDim, border: `1px solid ${C.accent}33`, borderRadius: 10, padding: 18, fontSize: 13, color: C.text, lineHeight: 1.8, whiteSpace: "pre-wrap", marginBottom: 20 }}>
            <div style={{ fontSize: 10, color: C.accent, textTransform: "uppercase", letterSpacing: 2, marginBottom: 10, fontWeight: 600 }}>AI Weekly Review</div>
            {reviewText}
          </div>
        )}

        {/* Trade list */}
        <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 2, marginBottom: 12, fontWeight: 600 }}>Trade Log</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {weekEntries.map(e => {
            const pts = parseFloat(e.tradePipCount)||0;
            const dollar = entryDollars(e, pts);
            const chartCount = (e.screenshots||[]).filter(s=>s.data).length;
            return (
              <div key={e.id} style={{
                background: C.bg, border: `1px solid ${e.result==="WIN"?C.accent+"44":C.loss+"44"}`,
                borderRadius: 10, padding: "14px 16px",
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <div style={{ background: e.result==="WIN"?C.accentDim:C.lossDim, color: e.result==="WIN"?C.accent:C.loss, border: `1px solid ${e.result==="WIN"?C.accent:C.loss}`, borderRadius: 4, padding: "2px 8px", fontSize: 11, fontWeight: 700, fontFamily: "'DM Mono', monospace" }}>{e.result||"—"}</div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{e.instrument} {e.direction && <span style={{ color: e.direction==="BUY"?C.accent:C.loss, fontSize: 12 }}>{e.direction==="BUY"?"▲":"▼"} {e.direction}</span>}</div>
                      <div style={{ fontSize: 11, color: C.muted }}>{e.session||"—"}{e.entryType ? " · " + e.entryType : ""}{e.orderEntry ? " · " + e.orderEntry : ""}{e.exitType ? " · " + e.exitType : ""} · {e.dateTime?.slice(0,10)} {e.timeIsClose ? "closed " : ""}{e.dateTime?.slice(11,16)}</div>
                    </div>
                    <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 12 }}>
                      <span style={{ color: C.muted }}>In </span>{e.entryPrice||"—"}
                      {e.tpPrice && <><span style={{ color: C.muted }}> TP </span><span style={e.tpIsDefault ? { color: C.muted, fontStyle: "italic" } : undefined}>{e.tpPrice}{e.tpIsDefault ? " (default)" : ""}</span></>}
                      {e.slPrice && <><span style={{ color: C.muted }}> SL </span><span style={e.slIsDefault ? { color: C.muted, fontStyle: "italic" } : undefined}>{e.slPrice}{e.slIsDefault ? " (default)" : ""}</span></>}
                      <span style={{ color: C.muted }}> → </span>{e.exitPrice||"—"}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 18, fontWeight: 700, fontFamily: "'DM Mono', monospace", color: dollar>=0?C.accent:C.loss }}>{fmtDollar(dollar)}</div>
                    <div style={{ fontSize: 11, color: C.muted, fontFamily: "'DM Mono', monospace" }}>{pts>0?"+":""}{pts} pts{e.rrRatio?` · RR 1:${e.rrRatio}`:""}</div>
                  </div>
                </div>

                {/* Notes */}
                {(e.whatWentWrong||e.whatWentRight) && (
                  <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    {e.whatWentWrong && <div style={{ background: C.lossDim, border: `1px solid ${C.loss}22`, borderRadius: 6, padding: "8px 10px" }}><div style={{ fontSize: 9, color: C.loss, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Went Wrong</div><div style={{ fontSize: 12, lineHeight: 1.5 }}>{e.whatWentWrong}</div></div>}
                    {e.whatWentRight && <div style={{ background: C.accentDim, border: `1px solid ${C.accent}22`, borderRadius: 6, padding: "8px 10px" }}><div style={{ fontSize: 9, color: C.accent, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Went Right</div><div style={{ fontSize: 12, lineHeight: 1.5 }}>{e.whatWentRight}</div></div>}
                  </div>
                )}

                {/* Chart thumbnails */}
                {chartCount > 0 && (
                  <div style={{ display: "flex", gap: 6, marginTop: 10, cursor: "pointer" }} onClick={() => setLightbox(e.screenshots)}>
                    {e.screenshots.filter(s=>s.data).map((s,i) => (
                      <div key={i} style={{ position: "relative" }}>
                        <img src={s.data} alt={s.label} style={{ width: 52, height: 36, objectFit: "cover", borderRadius: 4, border: `1px solid ${C.border}` }} />
                        <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "#000000bb", fontSize: 8, color: C.accent, textAlign: "center", fontFamily: "'DM Mono', monospace" }}>{s.label.split("—")[0].trim()}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button onClick={() => handleTradeSuggest(e)} style={{ background: "transparent", color: C.accent, border: `1px solid ${C.accent}44`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11, fontFamily: "inherit" }}>⚡ Suggest</button>
                  <button onClick={() => exportTradePDF(e)} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11 }}>PDF</button>
                  <button onClick={() => { if(window.confirm("Delete this trade?")) { onDelete(e.id); } }} style={{ background: "transparent", color: C.loss, border: `1px solid ${C.loss}44`, borderRadius: 6, padding: "5px 12px", cursor: "pointer", fontSize: 11 }}>✕</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── INSTRUCTIONS VIEW ────────────────────────────────────────────────────────
// Welcome card (new users) and What's new card (after an update)
function NoticeCard({ kind, seen, onClose, onLink, onGuide }) {
  const list = kind === "news" ? RELEASES.filter(r => newer(r.v, seen)) : [];
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: C.panel, color: C.text, border: `1px solid ${C.border}`, borderRadius: 14, maxWidth: 480, width: "100%", maxHeight: "86vh", overflowY: "auto", padding: 22, fontFamily: "inherit" }}>
        <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>{kind === "welcome" ? "Welcome to Trading Journal" : `What's new in ${APP_VERSION}`}</div>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 16 }}>{kind === "welcome" ? "A quick look at what you can do. You can reopen this from the Guide tab." : "Here is what changed since you last opened the app."}</div>
        {kind === "welcome" ? WELCOME.map(([i, t, d]) => (
          <div key={t} style={{ display: "flex", gap: 12, marginBottom: 12 }}>
            <div style={{ fontSize: 22, width: 30, flexShrink: 0 }}>{i}</div>
            <div><div style={{ fontWeight: 700, fontSize: 14 }}>{t}</div><div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{d}</div></div>
          </div>
        )) : list.map(r => (
          <div key={r.v} style={{ marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{r.title} <span style={{ fontSize: 11, color: C.muted, fontFamily: "'DM Mono', monospace" }}>v{r.v}</span></div>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{r.items.map((x, n) => <li key={n}>{x}</li>)}</ul>
          </div>
        ))}
        {kind === "welcome" && onGuide && <button onClick={() => { onClose(); onGuide(); }} style={{ width: "100%", marginTop: 6, padding: 13, borderRadius: 10, border: "none", background: C.accent, color: C.onAccent, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>📖 Show me how to start</button>}
        {kind === "welcome" && onLink && <button onClick={() => { onClose(); onLink(); }} style={{ width: "100%", marginTop: 6, padding: 12, borderRadius: 10, border: `1px solid ${C.accent}`, background: "transparent", color: C.accent, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>I already have a cloud: link this phone</button>}
        <button onClick={onClose} style={kind === "welcome" && onGuide ? { width: "100%", marginTop: 6, padding: 12, borderRadius: 10, border: `1px solid ${C.border}`, background: "transparent", color: C.muted, fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit" } : { width: "100%", marginTop: 6, padding: 12, borderRadius: 10, border: "none", background: C.accent, color: C.onAccent, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>{kind === "welcome" ? (onGuide ? "Skip for now" : "Get started") : "Got it"}</button>
      </div>
    </div>
  );
}

function InstructionsView({ nav, hideTabs }) {
  const [tab, setTab] = useState((nav && nav.view === "instructions" && nav.key) || "start");
  useEffect(() => { if (nav && nav.view === "instructions" && nav.key) setTab(nav.key); }, [nav && nav.n]);

  const TABS = [
    ["start",    "🚀 Getting Started"],
    ["phone",    "📱 Phone App"],
    ["cloud",    "☁️ Cloud Sync"],
    ["tips",     "💡 Tips & Backups"],
    ["glossary", "📚 Glossary"],
    ["news",     "🆕 What's new"],
  ];

  const Step = ({ n, children }) => (
    <div style={{ display: "flex", gap: 14, marginBottom: 18, alignItems: "flex-start" }}>
      <div style={{
        minWidth: 28, height: 28, borderRadius: "50%", background: C.accentDim,
        border: `1px solid ${C.accent}55`, display: "flex", alignItems: "center",
        justifyContent: "center", fontSize: 13, fontWeight: 700, color: C.accent,
        fontFamily: "'DM Mono', monospace", flexShrink: 0, marginTop: 2,
      }}>{n}</div>
      <div style={{ fontSize: 14, color: C.text, lineHeight: 1.7, flex: 1, minWidth: 0 }}>{children}</div>
    </div>
  );

  const Code = ({ children }) => (
    <code style={{
      background: "#0d1117", border: `1px solid ${C.border}`, borderRadius: 4,
      padding: "2px 8px", fontSize: 12, color: C.accent,
      fontFamily: "'DM Mono', monospace", display: "inline-block", margin: "2px 0",
    }}>{children}</code>
  );

  const Section = ({ title, children }) => (
    <div style={{ marginBottom: 28 }}>
      <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 2, fontWeight: 600, marginBottom: 14, borderBottom: `1px solid ${C.border}`, paddingBottom: 8 }}>{title}</div>
      {children}
    </div>
  );

  const Note = ({ children }) => (
    <div style={{ background: C.accentDim, border: `1px solid ${C.accent}33`, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.text, lineHeight: 1.6, marginBottom: 14 }}>
      💡 {children}
    </div>
  );

  const Warn = ({ children }) => (
    <div style={{ background: C.lossDim, border: `1px solid ${C.loss}33`, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.text, lineHeight: 1.6, marginBottom: 14 }}>
      ⚠️ {children}
    </div>
  );

  const SQL = SETUP_SQL;

  const views = {
    "start": (
      <div>
        <Section title="Start here (about 10 minutes)">
          <Note>This app is a private trading journal. Your trades stay on this device. Nothing is sent anywhere unless you turn on Cloud Sync later, and you do not need it to use the app.</Note>
          <Step n="1"><strong>Add your account.</strong> Open <Code>Settings</Code>, then <Code>Trading Accounts</Code> (tap a title to open it, everything in Settings starts closed), then <Code>+ Add account</Code>. Use a nickname such as "Eval 50K", never a real account number. Choose eval, funded or live and enter the start balance.</Step>
          <Step n="2"><strong>Set what you trade.</strong> In Settings, open <Code>Futures Contracts</Code> or <Code>Dollars per point</Code> and check the instruments and lot sizes. The defaults work for most people, so you can skip this and come back later.</Step>
          <Step n="3"><strong>Write your rules.</strong> In Settings, <Code>Discipline Rules</Code> are the rules you want to follow on every trade. <Code>Daily &amp; Weekly Goals</Code> are limits such as a daily loss limit or a maximum number of trades. The app uses them to flag tilt and to score each trade. Both can wait until you have a few trades.</Step>
          <Step n="4"><strong>Log your first trade.</strong> Tap <Code>+ New</Code> and fill in the form. Only the basics are needed, so the rest can be added later. Or tap <Code>Import</Code> to bring in a CSV file from your broker.</Step>
          <Step n="5"><strong>Look at your results.</strong> <Code>Calendar</Code> shows each day and week. <Code>Log</Code> lists every trade. <Code>Analytics</Code> shows what is working and what is costing you. If a word is new, <Code>Guide</Code>, <Code>Glossary</Code> explains it.</Step>
          <Step n="6"><strong>Make a backup now and then.</strong> Settings, <Code>Backup &amp; Restore</Code>, <Code>Export Desktop</Code>. Keep that file somewhere else, such as a USB drive.</Step>
          <Step n="7"><strong>Optional: use it on your phone.</strong> Open the <Code>Phone App</Code> tab above. To keep phone and PC the same, follow <Code>Cloud Sync</Code> after that. It uses your own free account and takes about 15 minutes.</Step>
        </Section>
        <Section title="Welcome card">
          <button onClick={() => { try { window.dispatchEvent(new Event("tj-show-welcome")); } catch {} }} style={{ background: C.panel, color: C.accent, border: `1px solid ${C.accent}55`, borderRadius: 8, padding: "9px 14px", cursor: "pointer", fontFamily: "inherit", fontWeight: 700, fontSize: 13 }}>Show the welcome card again</button>
        </Section>
        <Section title="For the person sharing the app: giving it to a friend">
          <Step n="1">On their Windows PC, click <a href="https://github.com/chrisdavis670/trading-journal/releases/latest/download/Trading-Journal-Setup.exe" target="_blank" rel="noopener noreferrer" style={{ color: C.accent, fontWeight: 600 }}>Download the Windows installer</a>. It always gives the newest version. If the download does not start, the <a href="https://github.com/chrisdavis670/trading-journal/releases/latest" target="_blank" rel="noopener noreferrer" style={{ color: C.accent, fontWeight: 600 }}>newest release page</a> has the same file.</Step>
          <Step n="2">Run it. Windows may warn about an unknown publisher: click More info, then Run anyway.</Step>
          <Step n="3">It starts empty, with none of your data. Phone: open <a href="https://chrisdavis670.github.io/trading-journal/" target="_blank" rel="noopener noreferrer" style={{ color: C.accent, fontWeight: 600 }}>chrisdavis670.github.io/trading-journal</a> and Add to Home Screen.</Step>
          <Step n="4">To make their phone and PC match, they follow the Cloud Sync tab with their own free Supabase project.</Step>
          <Note>There is no Mac installer yet. A Mac user can use the phone app in a browser.</Note>
        </Section>
        <Section title="Updates">
          <Step n="→">The Windows app updates itself. When it says "Update ready", click Restart.</Step>
          <Note>Your trades are saved on this computer only, until you turn on Cloud Sync.</Note>
        </Section>
                <Section title="Optional: AI features">
          <Note>The AI buttons are optional and only run when you click them. They need your own Gemini or Claude key in Settings, and Claude keys cost money per use. The journal works fully without them.</Note>
        </Section>
      </div>
    ),

    "phone": (
      <div>
        <Section title="Put the journal on your phone">
          <Step n="1">On the phone, open <Code>https://chrisdavis670.github.io/trading-journal/</Code> in Safari (iPhone) or Chrome (Android).</Step>
          <Step n="2">iPhone: tap the Share button, then Add to Home Screen. Android: menu, then Install app.</Step>
          <Step n="3">Open it from the home screen icon. It starts empty and keeps its data on that phone.</Step>
          <Step n="4">To connect it to your cloud: on the PC app go to Settings, Cloud Sync, Link my phone. Then on the phone, go to Settings, Cloud Sync and tap Scan QR code (or paste the link). Do this inside the home screen app, not in Safari, because on iPhone they keep separate data.</Step>
          <Note>Phone and PC do not share trades until you set up Cloud Sync (next tab). Without it, they are two separate journals.</Note>
        </Section>
      </div>
    ),

    "cloud": (
      <div>
        <Section title="What Cloud Sync does">
          <Step n="→">It keeps your trades, screenshots and main settings the same on your PC and phone, using your own free Supabase project. Nobody else can see it.</Step>
          <Step n="→">The newest edit wins. Edits and deletes are sent about 4 seconds after you make them. The phone updates when you open it or switch back to it. The ☁ button syncs right now.</Step>
          <Step n="→">Screenshots are shrunk and synced. Your keys and password stay on each device and are never synced.</Step>
          <Step n="→">Free Supabase is plenty for a journal, but check supabase.com for current limits.</Step>
        </Section>
        <Section title="Easy way (Windows app): let the app do the setup">
          <Step n="1">Make a free account at <Code>supabase.com</Code> and sign in.</Step>
          <Step n="2">Go to <Code>supabase.com/dashboard/account/tokens</Code>, click Generate new token, give it any name, and copy it.</Step>
          <Step n="3">In this app: Settings, Cloud Sync, "Set up my cloud for me". Paste the token, type the email and password you want for your journal login, and press the button. It takes 1 to 3 minutes. The token is used once and never saved.</Step>
          <Step n="4">When it says your cloud is ready, it shows a QR code. On your phone, open the journal app from the home screen, go to Settings, Cloud Sync, tap Scan QR code, and point the camera at the PC screen. The phone signs itself in. (No camera? Press Copy link, send it to yourself, and paste it into the same screen.) You can show the code again later with Settings, Cloud Sync, Link my phone.</Step>
          <Note>Free Supabase accounts can have 2 active projects, and free projects can pause after a week without use. If sync stops working after a long break, open the project in the Supabase dashboard and press Restore. If the easy way ever fails, use the manual steps below.</Note>
        </Section>
        <Section title="Manual way, part 1: Make your Supabase project (once, on a computer)">
          <Step n="1">Go to <Code>supabase.com</Code> and click Start your project. Sign up with an email or GitHub. A free account is enough.</Step>
          <Step n="2">Click New project. Give it any name (for example Trading Journal). Make up a database password and save it somewhere (you will not need it in the app). Pick the region closest to you. Click Create. Wait 1 to 2 minutes until the project page loads.</Step>
          <Step n="3">In the left menu, click SQL Editor, then New query. Paste the code below into the big box and click Run. You should see "Success. No rows returned". If you see an error mentioning "already exists", you ran it twice, which is harmless.</Step>
          <pre style={{ background: "#0d1117", border: `1px solid ${C.border}`, borderRadius: 8, padding: 12, fontSize: 11, color: C.accent, whiteSpace: "pre-wrap", wordBreak: "break-word", marginBottom: 14 }}>{SQL}</pre>
          <Step n="4">Left menu, Authentication, then Sign In / Providers (it may be called Providers). Click Email. Make sure Email is turned ON. Turn OFF "Allow new users to sign up" so nobody else can make an account. Save. Do not turn off the whole Email provider, or sign-in will fail with "Email logins are disabled".</Step>
          <Step n="5">Authentication, then Users, then Add user, then Create new user. Type your email and a password you will remember. Tick Auto Confirm User. Click Create user. This is the login you will type into the app.</Step>
          <Step n="6">Left menu, Project Settings (the gear), then API Keys. Copy two things: the Project URL (it looks like https://something.supabase.co) and the Publishable key (it starts with sb_publishable_). Do not use the secret key. Never share these with anyone or post them online.</Step>
        </Section>
        <Section title="Manual way, part 2: Connect each device (PC and phone)">
          <Step n="1">In the app, open Settings, then open the Cloud Sync section (sections are closed until you tap them).</Step>
          <Step n="2">Paste the Project URL into Project URL. Paste the Publishable key into the box called Anon Key (the name is old, the publishable key goes there).</Step>
          <Step n="3">Under Your sign in, type the email and password from Part 1 step 5 and press the sign-in button. It says you are signed in. The password is not saved, only a sign-in token.</Step>
          <Step n="4">Press the ☁ Sync button at the top (or Sync now). The first time it may say "0 synced, 0 received". That is normal when there is nothing to move yet.</Step>
          <Step n="5">Do the same on the other device. Log one trade on the PC, press Sync, then open the phone app. The trade should appear.</Step>
          <Note>Type the key and password only into the app. On a phone, copy the key and URL to yourself in Notes first, then paste.</Note>
        </Section>
        <Section title="If something goes wrong">
          <Step n="→"><strong>"Email logins are disabled"</strong>: the Email provider is off. Turn it back on in Authentication, Providers, Email (keep sign-ups off).</Step>
          <Step n="→"><strong>"Invalid login credentials"</strong>: wrong email or password, or the user was not created with Auto Confirm. Re-check Authentication, Users.</Step>
          <Step n="→"><strong>"Not signed in", "row-level security" or error 42501</strong>: you are not signed in on this device, or the SQL in Part 1 step 3 was not run. Sign in again, and re-run the SQL if needed.</Step>
          <Step n="→"><strong>"Settings were NOT compared"</strong>: this device and the cloud both have settings. Trades synced fine. In Settings, Cloud Sync, pick the one with the right settings (see the warning below).</Step>
          <Step n="→"><strong>The other device does not show a trade</strong>: press Sync on both devices. On the calendar, check the account filter, which can hide trades.</Step>
          <Step n="→"><strong>Phone shows a black screen</strong>: close the app fully and reopen it. If it persists, remove it from the home screen and add it again.</Step>
        </Section>
        <Section title="A new device that already has trades">
          <Warn>Do not use "Use this device's settings everywhere" on a device that has old or empty settings. It overwrites the cloud's. Use "Use the cloud's settings on this device" instead, or "Match the cloud, keep my screenshots".</Warn>
        </Section>
      </div>
    ),

    "glossary": (() => {
      const GlossaryTab = () => {
        const [q, setQ] = useState("");
        const list = GLOSSARY.filter(g => !q.trim() || (g.term + " " + g.text).toLowerCase().includes(q.trim().toLowerCase()));
        return (
          <div>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a word or symbol" style={{ width: "100%", boxSizing: "border-box", background: C.panel, color: C.text, border: `1px solid ${C.border}`, borderRadius: 8, padding: "9px 12px", fontSize: 14, fontFamily: "inherit", marginBottom: 14 }} />
            {list.length === 0 && <div style={{ color: C.muted, fontSize: 13 }}>Nothing matches.</div>}
            {list.map(g => (
              <div key={g.term} style={{ display: "flex", gap: 14, padding: "10px 0", borderBottom: `1px solid ${C.border}`, alignItems: "baseline" }}>
                <div style={{ minWidth: 130, maxWidth: 130, fontWeight: 700, fontSize: 13, color: C.accent, overflowWrap: "anywhere" }}>{g.term === "L" ? <span style={{ background: C.loss, color: "#fff", borderRadius: 3, padding: "0 6px", fontSize: 12 }}>L</span> : g.term}</div>
                <div style={{ fontSize: 13, color: C.text, lineHeight: 1.6, minWidth: 0 }}>{g.text}</div>
              </div>
            ))}
          </div>
        );
      };
      return <GlossaryTab />;
    })(),

    "news": (
      <div>
        {RELEASES.map(r => (
          <Section key={r.v} title={`v${r.v} · ${r.title}`}>
            {r.items.map((x, n) => <Step key={n} n="→">{x}</Step>)}
          </Section>
        ))}
      </div>
    ),

    "tips": (
      <div>
        <Section title="Backups">
          <Step n="→">The Windows app saves copies by itself: a copy of your trades once a day (the last 7 are kept) and copies of your settings (the last 25 are kept). They are in <Code>%APPDATA%\\trading-journal</Code>, in the data_backups and settings_backups folders. The phone app does not make copies, so it relies on Cloud Sync.</Step>
          <Step n="→">Restore points: the first time a new version opens, the app saves a full copy of your trades and settings (newest 12 kept). To go back, open Settings, Backup & Restore, Restore points, and press Restore. Your current data is saved first, so a restore can be undone.</Step>
          <Step n="→">Those copies sit on the same computer. Now and then, use Settings → Backup & Restore → Export Desktop and keep that file somewhere else too, such as a USB drive or cloud storage. It holds trades only, not settings.</Step>
        </Section>
        <Section title="AI features (optional)">
          <Step n="→">The journal works fully without AI. The coaching profile, the Tilt tab, the weekly review facts and the reports are all built in and free.</Step>
          <Step n="→">AI is only used when you press a button that says AI, for things like the written weekly review or "Make this more personal". It needs a key for the AI company. Keys are never synced, so each device needs its own, typed in Settings → Connections → AI Provider.</Step>
          <Step n="→">Free option: a Google Gemini key. Go to <Code>aistudio.google.com/apikey</Code>, sign in with a Google account, press Create API key, copy it, and paste it in the Gemini box in the app. Google has a free allowance, but its limits can change, so check the page. Claude keys use paid credits.</Step>
          <Step n="→">When you use AI, the trade details in that one request go to Google or Anthropic. Nothing is sent unless you press an AI button. A monthly limit in Settings stops runaway use.</Step>
        </Section>
        <Section title="Handy things">
          <Step n="→">Futures contract month fills in from the trade date if you leave it empty.</Step>
          <Step n="→">Settings → Trading Accounts has a panel for trades not attached to any account.</Step>
          <Step n="→">The calendar's account filter can hide trades that sync in. If a trade is missing, check the filter.</Step>
          <Step n="→">Settings, Errors lists problems the app caught. If something looks wrong, check it first.</Step>
        </Section>
      </div>
    ),
  };

  return (
    <div style={{ maxWidth: 680 }}>
      <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>📖 Setup Guide</div>
      <div style={{ fontSize: 13, color: C.muted, marginBottom: 24 }}>How to start, put it on your phone, and keep your devices in sync.</div>

      {/* Tab bar */}
      <div style={{ display: hideTabs ? "none" : "flex", gap: 6, marginBottom: 28, flexWrap: "wrap" }}>
        {TABS.map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} style={{
            background: tab === key ? C.accent : C.panel,
            color: tab === key ? C.bg : C.muted,
            border: `1px solid ${tab === key ? C.accent : C.border}`,
            borderRadius: 20, padding: "7px 16px", cursor: "pointer",
            fontFamily: "inherit", fontWeight: 700, fontSize: 12,
            transition: "all 0.15s",
          }}>{label}</button>
        ))}
      </div>

      {views[tab]}
    </div>
  );
}

// ── AI SUGGESTION HELPERS ────────────────────────────────────────────────────
const GEMINI_BUSY = /high demand|overloaded|unavailable|try again later|exhausted/i;
async function callGemini(prompt, apiKey, parts) {
  try { return await callGeminiOnce(prompt, apiKey, parts); }
  catch (e) {
    if (!GEMINI_BUSY.test(String(e.message))) throw e;
    await new Promise(r => setTimeout(r, 4000));          // busy servers usually clear in seconds: one more try
    try { return await callGeminiOnce(prompt, apiKey, parts); }
    catch (e2) { throw new Error(GEMINI_BUSY.test(String(e2.message)) ? "Google's AI is busy right now. Wait a minute and press the button again." : e2.message); }
  }
}
async function callGeminiOnce(prompt, apiKey, parts) {
  // Try models in order until one works for this account
  const ALL_MODELS = [
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-2.5-flash",
  ];
  let lastGood = ""; try { lastGood = localStorage.getItem("gemini_model_ok") || ""; } catch {}
  const MODELS = lastGood && ALL_MODELS.includes(lastGood) ? [lastGood, ...ALL_MODELS.filter(m => m !== lastGood)] : ALL_MODELS;   // start with the one that worked last time
  const body = parts
    ? JSON.stringify({ contents: [{ parts }] })
    : JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });

  let lastError = "";
  const cleanKey = encodeURIComponent(String(apiKey || "").replace(/\s+/g, ""));   // a phone paste often adds a space or line break, which breaks the web address
  for (const model of MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${cleanKey}`;
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const rawText = await res.text();
      let d;
      try { d = JSON.parse(rawText); } catch(e) { continue; }
      if (d.error) {
        lastError = d.error.message || JSON.stringify(d.error);
        const skipErrors = ["no longer available", "not found for API version", "not supported for generateContent", "deprecated", "invalid model", "high demand", "overloaded", "unavailable", "try again later", "resource has been exhausted"];
        if (skipErrors.some(s => lastError.toLowerCase().includes(s.toLowerCase()))) continue;
        throw new Error(lastError);
      }
      const text = d.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) { try { localStorage.setItem("gemini_model_ok", model); } catch {} return text; }
    } catch(e) {
      const skipErrors = ["no longer available", "not found for API version", "not supported for generateContent", "deprecated", "invalid model", "high demand", "overloaded", "unavailable", "try again later", "resource has been exhausted"];
      if (skipErrors.some(s => e.message?.toLowerCase().includes(s.toLowerCase()))) { lastError = e.message; continue; }
      if (/load failed|failed to fetch|networkerror|network request failed/i.test(String(e.message))) throw new Error("This device could not reach Google (" + e.message + "). Check the internet connection, turn off any VPN, private relay or ad blocker for this app, and make sure the key was pasted with no extra characters. Then try again.");
      throw e;
    }
  }
  throw new Error("No Gemini model worked. Tried: " + MODELS.join(", ") + ". Last error: " + lastError);
}

async function callClaude(prompt, apiKey, maxTokens = 900) {
  if (IS_ELECTRON && window.electronAPI?.aiCall) {
    const d = await window.electronAPI.aiCall({
      model: CLAUDE_MODEL, max_tokens: maxTokens,
      messages: [{ role: "user", content: prompt }],
      apiKey: apiKey || "",
    });
    if (d.error) throw new Error(d.error.message || JSON.stringify(d.error));
    return d.content.map(i => i.text || "").join("");
  }
  // Browser/artifact fallback
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }),
  });
  const rawText = await res.text();
  let d;
  try { d = JSON.parse(rawText); } catch(e) { throw new Error("HTTP " + res.status + ": " + rawText.slice(0, 200)); }
  if (d.error) throw new Error(d.error.message || JSON.stringify(d.error));
  return d.content.map(i => i.text || "").join("");
}

function parseAIJson(text, open = "[", close = "]") {
  const s = String(text || "").replace(/```json|```/g, "");
  const i = s.indexOf(open), j = s.lastIndexOf(close);
  if (i < 0 || j < i) throw new Error("The AI answer was cut off or not in the expected format. Try again.");
  try { return JSON.parse(s.slice(i, j + 1)); } catch { throw new Error("The AI answer was cut off or not in the expected format. Try again."); }
}

async function callAI(model, max_tokens, messages, apiKey, provider, geminiKey) {
  const prompt = messages.map(m => m.content).join("\n");
  const mt = Math.max(900, max_tokens || 0);
  if (provider === "claude" && apiKey) return callClaude(prompt, apiKey, mt);
  if (geminiKey) return callGemini(prompt, geminiKey);
  if (apiKey) return callClaude(prompt, apiKey, mt);
  throw new Error("No API key set. Add your Gemini or Claude key in Settings.");
}

// Saved AI trade reviews: the same trade gets the same review until the trade is edited or you press Regenerate.
function suggestionSig(e) { return JSON.stringify([e.entryPrice, e.exitPrice, e.tpPrice, e.slPrice, e.result, e.tradePipCount, e.direction, e.instrument, e.entryType, e.candleReason, e.whatWentWrong, e.whatWentRight, e.htfTrend, e.ltfTrend]); }
function loadSuggestion(e) { try { const o = JSON.parse(localStorage.getItem("sugg_" + e.id) || "null"); return o && o.sig === suggestionSig(e) && o.text ? o : null; } catch { return null; } }
function saveSuggestion(e, text) { const o = { text, sig: suggestionSig(e), at: new Date().toISOString() }; try { localStorage.setItem("sugg_" + e.id, JSON.stringify(o)); window.dispatchEvent(new Event("tj-debrief-saved")); } catch {} return o; }

async function getPerTradeSuggestion(entry, planText, apiKey, provider, geminiKey, allEntries) {
  const discScore = calcScore(entry.disciplineScore);
  const rulesMissed = SCORE_RULES.filter(r => !(entry.disciplineScore||{})[r.key]).map(r => r.label);

  const tradeContext = `${entry.instrument} ${entry.direction} | ${entry.session} | ${entry.result}
Entry ${entry.entryPrice} → Exit ${entry.exitPrice} | ${entry.tradePipCount||"—"} pts | RR ${entry.rrRatio ? "1:"+entry.rrRatio : "—"}
HTF: ${entry.htfTrend||"—"} | LTF: ${entry.ltfTrend||"—"} | Type: ${entry.entryType||"—"} | Candle: ${entry.candleReason||"—"}
Discipline: ${discScore}/6 | Missed: ${rulesMissed.length ? rulesMissed.join(", ") : "none"}
Wrong: ${entry.whatWentWrong||"—"} | Right: ${entry.whatWentRight||"—"}`;

  // Build pattern context from recent history (exclude this trade)
  let historyContext = "";
  if (allEntries && allEntries.length > 1) {
    const history = allEntries.filter(e => e.id !== entry.id).slice(-20); // last 20 trades
    const wins = history.filter(e => e.result === "WIN");
    const losses = history.filter(e => e.result === "LOSS");
    const winRate = history.length ? Math.round(wins.length / history.length * 100) : 0;

    // Pattern: recurring missed rules
    const missedRuleCounts = {};
    history.forEach(e => {
      SCORE_RULES.filter(r => !(e.disciplineScore||{})[r.key]).forEach(r => {
        missedRuleCounts[r.label] = (missedRuleCounts[r.label] || 0) + 1;
      });
    });
    const topMissed = Object.entries(missedRuleCounts).sort((a,b) => b[1]-a[1]).slice(0,3).map(([r,c]) => `${r} (${c}x)`);

    // Pattern: win rate by entry type
    const entryTypeStats = {};
    history.forEach(e => {
      if (!e.entryType) return;
      if (!entryTypeStats[e.entryType]) entryTypeStats[e.entryType] = { w:0, t:0 };
      entryTypeStats[e.entryType].t++;
      if (e.result === "WIN") entryTypeStats[e.entryType].w++;
    });
    const entryTypeStr = Object.entries(entryTypeStats).map(([t,s]) => `${t}: ${Math.round(s.w/s.t*100)}% WR (${s.t} trades)`).join(", ");

    // Recurring mistakes from loss notes
    const lossNotes = losses.map(e => e.whatWentWrong).filter(Boolean).slice(-5).join(" | ");

    // Same mistake pattern on this trade
    const sameWrong = entry.whatWentWrong && losses.filter(e =>
      e.id !== entry.id && e.whatWentWrong &&
      e.whatWentWrong.toLowerCase().split(" ").filter(w => w.length > 4)
        .some(w => entry.whatWentWrong.toLowerCase().includes(w))
    ).length;

    historyContext = `
TRADER HISTORY (last ${history.length} trades):
Win rate: ${winRate}% | ${wins.length}W ${losses.length}L
Top missed rules: ${topMissed.length ? topMissed.join(", ") : "none recurring"}
Entry type performance: ${entryTypeStr || "not enough data"}
Recent loss notes: ${lossNotes || "none"}
${sameWrong > 0 ? `⚠️ This mistake appears in ${sameWrong} previous loss(es)` : ""}`.trim();
  }

  const prompt = planText
    ? `Coach me on this trade vs my plan. 3 bullets, 1 sentence each.

PLAN:
${planText.slice(0,600)}

${historyContext ? historyContext + "\n\n" : ""}TRADE: ${tradeContext}

✓ what I did well | ✗ what to improve | → one key takeaway`
    : `Coach me on this trade. 3 bullets, 1 sentence each.

${historyContext ? historyContext + "\n\n" : ""}TRADE: ${tradeContext}

✓ what went well | ✗ what to improve | → one key takeaway`;

  return callAI(CLAUDE_MODEL, 300, [{ role: "user", content: prompt }], apiKey, provider, geminiKey);
}

// Facts for a week, counted without AI. Shown in the week window and sent along with the AI review.
function buildWeekFacts(weekEntries, settings) {
  const money = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
  const out = [];
  const tagMap = new Map();
  weekEntries.forEach(e => (e.whatWentWrong || "").split(",").map(x => x.trim()).filter(Boolean).forEach(t => {
    const known = new Set([...WRONG_CHIPS, ...(settings?.mistakeTags || []), ...(settings?.retiredTags || [])]);
    if (!known.has(t)) return;
    if (!tagMap.has(t)) tagMap.set(t, { n: 0, pnl: 0 }); const r = tagMap.get(t); r.n++; r.pnl += money(e);
  }));
  if (tagMap.size) out.push({ title: "Mistakes this week", lines: [...tagMap.entries()].sort((a, b) => a[1].pnl - b[1].pnl).map(([t, r]) => `${t}: ${r.n}× (${fmtDollar(r.pnl)})`) });
  const broken = new Map();
  weekEntries.forEach(e => {
    const rules = e.snapshotRules?.length ? e.snapshotRules : (settings?.disciplineRules || []);
    rules.forEach(r => { if ((e.tradeRules || {})[r.id] === false && r.label) broken.set(r.label, (broken.get(r.label) || 0) + 1); });
  });
  if (broken.size) out.push({ title: "Rules broken", lines: [...broken.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l}: ${n}×`) });
  const tilt = detectTilt(weekEntries, settings).filter(d => d.flags.length);
  if (tilt.length) out.push({ title: "Tilt / overtrading", lines: tilt.flatMap(d => d.flags.map(f => `${d.day}: ${f.text}`)).slice(0, 8) });
  const cnt = key => { const m = {}; weekEntries.forEach(e => { if (e[key]) m[e[key]] = (m[e[key]] || 0) + 1; }); return Object.entries(m).map(([k, n]) => `${k}: ${n}×`); };
  const ex = [...cnt("exitAfter").map(x => "After exit, price… " + x), ...cnt("exitWhy").map(x => "Exited because: " + x)];
  if (ex.length) out.push({ title: "How you exited", lines: ex });
  const dLoss = goalVal(settings, "dailyLossLimit");
  const dPts = goalVal(settings, "dailyPointTarget");
  if (dLoss || dPts) {
    const days = {}; weekEntries.forEach(e => { const d = dayOf(e); days[d] = days[d] || { pnl: 0, pts: 0 }; days[d].pnl += money(e); days[d].pts += parseFloat(e.tradePipCount) || 0; });
    const hit = Object.values(days).filter(d => dPts && d.pts >= dPts).length, lim = Object.values(days).filter(d => dLoss && d.pnl <= -dLoss).length;
    out.push({ title: "Goals", lines: [`${Object.keys(days).length} trading days`, dPts ? `Reached the ${dPts} pt target: ${hit} day${hit === 1 ? "" : "s"}` : null, dLoss ? `Hit the $${dLoss} loss limit: ${lim} day${lim === 1 ? "" : "s"}` : null].filter(Boolean) });
  }
  return out;
}
const factsToText = facts => facts.map(f => f.title + ":\n" + f.lines.map(l => "- " + l).join("\n")).join("\n");

// Cap and cache for the paid AI review
const aiMonthKey = () => "ai_usage_" + new Date().toISOString().slice(0, 7);
const aiUsed = () => { try { return parseInt(localStorage.getItem(aiMonthKey()) || "0", 10) || 0; } catch { return 0; } };
const aiBump = () => { try { localStorage.setItem(aiMonthKey(), String(aiUsed() + 1)); } catch {} };
const aiCap = settings => { const n = parseInt(settings?.aiMonthlyCap, 10); return n > 0 ? n : 10; };
const weekSig = entries => entries.map(e => `${e.id}:${e.tradePipCount}:${e.whatWentWrong || ""}:${e.exitWhy || ""}`).join("|");

async function getWeeklyReview(weekEntries, planPDF, apiKey, provider, geminiKey, settings) {
  const factsText = factsToText(buildWeekFacts(weekEntries, settings));
  const wins = weekEntries.filter(e => e.result === "WIN");
  const losses = weekEntries.filter(e => e.result === "LOSS");
  const winRate = weekEntries.length ? Math.round(wins.length/weekEntries.length*100) : 0;
  const totalPnL = weekEntries.reduce((s, e) => s + entryDollars(e, parseFloat(e.tradePipCount)||0), 0);
  const avgDisc = weekEntries.length
    ? Math.round(weekEntries.reduce((s,e) => s + calcScore(e.disciplineScore || {}), 0) / weekEntries.length * 10) / 10
    : 0;

  const tradeSummary = weekEntries.map((e, i) => {
    const missed = SCORE_RULES.filter(r=>!(e.disciplineScore||{})[r.key]).map(r=>r.label);
    return `${e.instrument} ${e.direction} | ${e.session} | ${e.result} | ${e.tradePipCount||"—"}pts | RR ${e.rrRatio?"1:"+e.rrRatio:"—"} | Wrong: ${e.whatWentWrong||"—"} | Missed rules: ${missed.length?missed.join(", "):"none"}`;
  }).join("\n");

  const prompt = planPDF
    ? `Trading coach. Weekly review vs plan. Max 200 words, be direct.

PLAN: ${planPDF}

WEEK: ${weekEntries.length} trades | ${wins.length}W ${losses.length}L | ${winRate}% WR | ${fmtDollar(totalPnL)} | Avg discipline ${avgDisc}/6
${tradeSummary}
${factsText ? "\nCOUNTED FACTS (not guesses):\n" + factsText + "\n" : ""}
Format:
📊 [1 sentence summary]
✓ [what worked]
✗ [main problem]
🎯 [one focus for next week]`
    : `Trading coach. Weekly review, max 150 words.

WEEK: ${weekEntries.length} trades | ${wins.length}W ${losses.length}L | ${winRate}% WR | ${fmtDollar(totalPnL)}
${tradeSummary}
${factsText ? "\nCOUNTED FACTS (not guesses):\n" + factsText + "\n" : ""}
📊 Summary ✓ Worked ✗ Didn't work 🎯 Next week focus`;

  return callAI(CLAUDE_MODEL, 400, [{ role: "user", content: prompt }], apiKey, provider, geminiKey);
}

// ── DISCIPLINE SCORE ─────────────────────────────────────────────────────────
const SCORE_RULES = [
  { key: "followedEntry",    label: "Followed entry rules"                    },
  { key: "followedRisk",     label: "Followed risk rules"                     },
  { key: "predefinedTP",     label: "Predefined all TPs"                      },
  { key: "noSizeEscalation", label: "No size escalation"                      },
  { key: "stoppedMaxLosses", label: "Appropriate SL (50–80 pts)"              },
  { key: "stoppedConsecLoss",label: "Stopped after B2B losses"                },
  { key: "noConsecLosses",   label: "No B2B losses today", hidden: true       },
];

// For scoring, either stoppedConsecLoss OR noConsecLosses counts as the 6th point
function calcScore(disciplineScore) {
  if (!disciplineScore) return 0;
  const base = SCORE_RULES.filter(r => !r.hidden && r.key !== "stoppedConsecLoss" && disciplineScore[r.key]).length;
  const b2b = (disciplineScore.stoppedConsecLoss || disciplineScore.noConsecLosses) ? 1 : 0;
  return base + b2b;
}

// Unified score for any entry — uses V3 rules if new trade, legacy calcScore if old
// Uses snapshotRules (rules at time of logging) if available, falls back to current settings rules
function calcEntryScore(entry, disciplineRules) {
  const isLegacy = Object.values(entry.disciplineScore || {}).some(Boolean);
  if (isLegacy) {
    const pts = calcScore(entry.disciplineScore);
    return { pts, max: 6 };
  }
  const rules = entry.snapshotRules || disciplineRules || [];
  if (!rules.length) return { pts: 0, max: 0 };
  // Only count rules that were actually answered (yes or no) — unanswered don't count
  const answered = rules.filter(r => (entry.tradeRules || {})[r.id] !== undefined);
  if (!answered.length) return { pts: 0, max: 0 };
  const yes = answered.filter(r => (entry.tradeRules || {})[r.id] === true).length;
  return { pts: yes, max: answered.length };
}

function calcWeekScore(weekEntries, disciplineRules) {
  if (!weekEntries.length) return null;
  const totals = weekEntries.reduce((s, e) => {
    const { pts, max } = calcEntryScore(e, disciplineRules);
    return { pts: s.pts + pts, max: s.max + max };
  }, { pts: 0, max: 0 });
  if (!totals.max) return null;
  return { total: totals.pts, max: totals.max, pct: Math.round(totals.pts / totals.max * 100) };
}

function scoreColor(pct) {
  if (pct >= 80) return "#22c55e";
  if (pct >= 60) return "#f59e0b";
  return "#ef4444";
}

// ── DAILY DEBRIEF MODAL ───────────────────────────────────────────────────────
function DailyDebriefModal({ date, entries, settings, onClose }) {
  const rules = settings.disciplineRules || [];
  const confluences = settings.confluenceList && settings.confluenceList.length > 0
    ? settings.confluenceList
    : [
        { id: "c1", label: settings.confluence1 || "HTF bias aligned" },
        { id: "c2", label: settings.confluence2 || "Key level" },
        { id: "c3", label: settings.confluence3 || "Candlestick confirmation" },
      ].filter(c => c.label);

  // Load saved debrief or init fresh
  const STORAGE_KEY_DEBRIEF = `debrief_${date}`;
  const [debrief, setDebrief] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_DEBRIEF);
      if (saved) return JSON.parse(saved);
    } catch {}
    return {
      marketBias: "", sessionFeel: "", newsEvents: "",
      psychScores: {}, // weakPointId -> 1-5
      coachingQ: { q1: "", q2: "", q3: "", q4: "", q5: "" },
      sessionGrade: "", tomorrowFocus: "",
      tradeNotes: {}, // tradeId -> { confluenceReasons, entryRationale, learned }
    };
  });

  function setD(k, v) {
    setDebrief(p => {
      const updated = { ...p, [k]: v, _at: new Date().toISOString() };
      try { localStorage.setItem(STORAGE_KEY_DEBRIEF, JSON.stringify(updated)); window.dispatchEvent(new Event("tj-debrief-saved")); } catch {}
      return updated;
    });
  }
  function setNested(k, sub, v) {
    setDebrief(p => {
      const updated = { ...p, [k]: { ...p[k], [sub]: v }, _at: new Date().toISOString() };
      try { localStorage.setItem(STORAGE_KEY_DEBRIEF, JSON.stringify(updated)); window.dispatchEvent(new Event("tj-debrief-saved")); } catch {}
      return updated;
    });
  }

  useEffect(() => {                                   // a sync brought in a newer copy of this day
    const on = () => { try { const s = localStorage.getItem(STORAGE_KEY_DEBRIEF); if (s) setDebrief(JSON.parse(s)); } catch {} };
    window.addEventListener("tj-debrief-synced", on);
    return () => window.removeEventListener("tj-debrief-synced", on);
  }, [STORAGE_KEY_DEBRIEF]);

  // Rule compliance per rule across all trades
  function ruleCompliance(ruleId) {
    const tradeCount = entries.length;
    if (!tradeCount) return null;
    const yesCount = entries.filter(e => (e.tradeRules || {})[ruleId] === true).length;
    const noCount  = entries.filter(e => (e.tradeRules || {})[ruleId] === false).length;
    const answered = yesCount + noCount;
    if (!answered) return null;
    return { yes: yesCount, no: noCount, total: answered, tradeCount };
  }

  // Confluence compliance per confluence across all trades
  function confluenceCompliance(confId) {
    return entries.map(e => !!(e.confluenceChecklist || {})[confId]);
  }

  const dayPnL = entries.reduce((s, e) => s + entryDollars(e, parseFloat(e.tradePipCount) || 0), 0);
  const dayPts = entries.reduce((s, e) => s + (parseFloat(e.tradePipCount) || 0), 0);

  const WEAK_POINTS = [
    { id: "wp1", label: "Cutting Winners Early" },
    { id: "wp2", label: "Overtrading / Boredom Trades" },
    { id: "wp3", label: "Hesitating on Valid Setups" },
    { id: "wp4", label: "Revenge Trading After Losses" },
  ];

  const COACHING_QUESTIONS = [
    { id: "q1", label: "Was there a moment today where you felt the urge to deviate from your plan? What happened?" },
    { id: "q2", label: "If you cut a winner early — what was the fear? Write it out." },
    { id: "q3", label: "Did you hesitate on a valid setup? What would you do differently next time?" },
    { id: "q4", label: "Did you take any trade you cannot fully justify with your confluences?" },
    { id: "q5", label: "What is the ONE thing you will do differently in tomorrow's session?" },
  ];

  const psychTotal = Object.values(debrief.psychScores).reduce((s, v) => s + (v || 0), 0);
  const psychMax = WEAK_POINTS.length * 5;

  const sectionStyle = { marginBottom: 28, paddingBottom: 28, borderBottom: `1px solid ${C.border}` };
  const labelStyle = { fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 12 };
  const inputSt = { background: C.bg, border: `1px solid ${C.border}`, borderRadius: 6, color: C.text, padding: "8px 12px", fontSize: 13, fontFamily: "inherit", outline: "none", width: "100%", boxSizing: "border-box", colorScheme: "dark" };

  async function exportPDF() {
    const dateStr = new Date(date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const instruments = [...new Set(entries.map(e => e.instrument).filter(Boolean))].join(", ") || "—";
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body { font-family: 'Segoe UI', sans-serif; color: #1a1a1a; max-width: 800px; margin: 0 auto; padding: 32px; font-size: 13px; }
      h1 { font-size: 22px; font-weight: 800; margin-bottom: 4px; }
      h2 { font-size: 13px; color: #555; font-weight: 400; margin-bottom: 32px; }
      h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #7c3aed; font-weight: 700; margin: 24px 0 12px; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
      th, td { border: 1px solid #ddd; padding: 8px 12px; text-align: left; font-size: 12px; }
      th { background: #f5f5f5; font-weight: 700; }
      .win { color: #16a34a; font-weight: 700; }
      .loss { color: #dc2626; font-weight: 700; }
      .pnl { font-size: 20px; font-weight: 800; }
      .grade-box { display: inline-block; padding: 4px 16px; border-radius: 6px; font-weight: 700; background: #7c3aed22; color: #7c3aed; font-size: 16px; }
      textarea-val { white-space: pre-wrap; background: #f9f9f9; border: 1px solid #ddd; border-radius: 6px; padding: 10px 14px; min-height: 40px; }
      .qa { background: #f9f9f9; border-left: 3px solid #7c3aed; padding: 10px 14px; margin-bottom: 10px; border-radius: 0 6px 6px 0; }
    </style></head><body>
      <h1>📋 Daily Trading Debrief</h1>
      <h2>${dateStr} · ${instruments} · ${entries.length} trade${entries.length !== 1 ? "s" : ""}</h2>

      <h3>1. Session Overview</h3>
      <table><tr><th>Market Bias (HTF)</th><td>${debrief.marketBias || "—"}</td><th>Session Feel</th><td>${debrief.sessionFeel || "—"}</td></tr>
      <tr><th>News Events</th><td>${debrief.newsEvents || "—"}</td><th>Total Trades</th><td>${entries.length}</td></tr></table>

      <h3>2. Trade Log</h3>
      <table><tr><th>Time</th><th>Instrument</th><th>Direction</th><th>Entry</th><th>TP</th><th>SL (pts)</th><th>Result</th><th>P&L</th></tr>
      ${entries.map(e => `<tr>
        <td>${fmtTime12(e.dateTime)}</td>
        <td>${e.instrument||"—"}</td>
        <td>${e.direction||"—"}</td>
        <td>${e.entryPrice||"—"}</td>
        <td>${e.tpPrice||"—"}</td>
        <td>${e.riskPips||"—"}</td>
        <td class="${e.result==="WIN"?"win":"loss"}">${e.result||"—"}</td>
        <td class="${entryDollars(e, parseFloat(e.tradePipCount)||0)>=0?"win":"loss"}">${fmtDollar(entryDollars(e, parseFloat(e.tradePipCount)||0))}</td>
      </tr>`).join("")}</table>

      <h3>3. Confluence Check</h3>
      <table><tr><th>Confluence</th>${entries.map((_,i)=>`<th>Trade ${i+1}</th>`).join("")}</tr>
      ${confluences.map(c=>`<tr><td><strong>${c.label}</strong></td>${entries.map(e=>`<td style="text-align:center">${(e.confluenceChecklist||{})[c.id]?"✓":"✗"}</td>`).join("")}</tr>`).join("")}</table>

      <h3>4. Psychological Check-In</h3>
      <table><tr><th>Weak Point</th><th>Score (1–5)</th></tr>
      ${WEAK_POINTS.map(w=>`<tr><td>${w.label}</td><td>${debrief.psychScores[w.id]||"—"}/5</td></tr>`).join("")}
      <tr><td><strong>Total Discipline Score</strong></td><td><strong>${psychTotal}/${psychMax}</strong></td></tr></table>

      <h3>5. Rule Compliance</h3>
      <table><tr><th>Rule</th><th>Compliance</th></tr>
      ${rules.map(r=>{ const c=ruleCompliance(r.id); return `<tr><td>${r.label}</td><td>${c?`${c.yes}/${c.total} trades`:"—"}</td></tr>`; }).join("")}</table>

      <h3>6. Coaching Questions</h3>
      ${COACHING_QUESTIONS.map(q=>`<div style="margin-bottom:12px"><strong style="font-size:11px;color:#555">Q: ${q.label}</strong><div class="qa">${(debrief.coachingPick||{})[q.id] ? "<strong>" + (debrief.coachingPick||{})[q.id] + "</strong><br>" : ""}${debrief.coachingQ[q.id]||"—"}</div></div>`).join("")}

      <h3>7. Daily Summary</h3>
      <table>
        <tr><th>Net P&L</th><td class="${dayPnL>=0?"win":"loss"} pnl">${fmtDollar(dayPnL)}</td></tr>
        <tr><th>Discipline Score</th><td>${psychTotal}/${psychMax}</td></tr>
        <tr><th>Session Grade</th><td>${debrief.sessionGrade?"<span class='grade-box'>"+debrief.sessionGrade+"</span>":"—"}</td></tr>
        <tr><th>Tomorrow's Focus</th><td>${debrief.tomorrowFocus||"—"}</td></tr>
      </table>
      ${entries.length > 0 ? `
      <h3>8. Trade Deep Dive</h3>
      ${[...entries].sort((a,b)=>(a.dateTime||"").localeCompare(b.dateTime||"")).map((e, i) => {
        const pnl = entryDollars(e, parseFloat(e.tradePipCount)||0);
        const tn = (debrief.tradeNotes||{})[e.id] || {};
        const tradeConfs = confluences.filter(c => !!(e.confluenceChecklist||{})[c.id]);
        const tradeScreenshots = (e.screenshots||[]).filter(s => s.data);
        return `
          <div style="border:1px solid ${pnl>=0?"#00e5a0":"#ff4d6d"}33;border-radius:10px;margin-bottom:20px;overflow:hidden;">
            <div style="background:${pnl>=0?"#00e5a011":"#ff4d6d11"};padding:12px 16px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                <strong>Trade ${i+1}: ${e.instrument} ${e.direction} · ${fmtTime12(e.dateTime)}</strong>
                <span style="font-weight:800;color:${pnl>=0?"#16a34a":"#dc2626"}">${fmtDollar(pnl)} · RR ${e.rrRatio?"1:"+e.rrRatio:"—"}</span>
              </div>
              <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
                <div style="background:#fff;border-radius:6px;padding:6px 10px;text-align:center"><div style="font-size:9px;color:#888;text-transform:uppercase;letter-spacing:1px">Entry</div><div style="font-weight:700;font-size:13px">${e.entryPrice||"—"}</div></div>
                <div style="background:#fff;border-radius:6px;padding:6px 10px;text-align:center"><div style="font-size:9px;color:#888;text-transform:uppercase;letter-spacing:1px">TP</div><div style="font-weight:700;font-size:13px;color:#16a34a">${e.tpPrice||"—"}</div></div>
                <div style="background:#fff;border-radius:6px;padding:6px 10px;text-align:center"><div style="font-size:9px;color:#888;text-transform:uppercase;letter-spacing:1px">SL</div><div style="font-weight:700;font-size:13px;color:#dc2626">${e.slPrice||"—"}</div></div>
                <div style="background:#fff;border-radius:6px;padding:6px 10px;text-align:center"><div style="font-size:9px;color:#888;text-transform:uppercase;letter-spacing:1px">Exit</div><div style="font-weight:700;font-size:13px;color:${pnl>=0?"#16a34a":"#dc2626"}">${e.exitPrice||"—"}</div></div>
              </div>
            </div>
            <div style="padding:14px 16px;">
              ${tradeScreenshots.length ? `
                <div style="margin-bottom:16px">
                  <strong style="font-size:11px;color:#7c3aed;text-transform:uppercase;letter-spacing:2px">Chart Screenshots</strong>
                  <div style="display:grid;grid-template-columns:repeat(${Math.min(tradeScreenshots.length, 2)}, 1fr);gap:8px;margin-top:8px">
                    ${tradeScreenshots.map(s => `
                      <div style="position:relative;border-radius:6px;overflow:hidden;border:1px solid #e5e7eb">
                        <img src="${s.data}" style="width:100%;display:block;max-height:200px;object-fit:contain;background:#000" />
                        <div style="background:rgba(0,0,0,0.6);color:#fff;font-size:10px;padding:3px 8px;text-align:center">${s.label}</div>
                      </div>
                    `).join("")}
                  </div>
                </div>
              ` : ""}
              ${tradeConfs.length ? `
                <div style="margin-bottom:12px">
                  <strong style="font-size:11px;color:#7c3aed;text-transform:uppercase;letter-spacing:2px">Confluence Reasoning</strong>
                  ${tradeConfs.map(c => `
                    <div style="margin-top:8px">
                      <div style="font-size:12px;font-weight:700;color:#16a34a">✓ ${c.label}</div>
                      <div style="background:#f9f9f9;border-radius:6px;padding:8px 12px;margin-top:4px;font-size:12px;min-height:30px">${((tn.confluenceReasons||{})[c.id])||"—"}</div>
                    </div>
                  `).join("")}
                </div>
              ` : ""}
              ${tn.entryRationale ? `<div style="margin-bottom:10px"><strong style="font-size:11px;color:#7c3aed;text-transform:uppercase;letter-spacing:2px">Entry Rationale</strong><div style="background:#f9f9f9;border-radius:6px;padding:8px 12px;margin-top:4px;font-size:12px">${tn.entryRationale}</div></div>` : ""}
              ${tn.learned ? `<div><strong style="font-size:11px;color:#7c3aed;text-transform:uppercase;letter-spacing:2px">What I Learned</strong><div style="background:#f9f9f9;border-radius:6px;padding:8px 12px;margin-top:4px;font-size:12px">${tn.learned}</div></div>` : ""}
            </div>
          </div>
        `;
      }).join("")}
      ` : ""}

      <p style="font-size:11px;color:#888;text-align:center;margin-top:32px">Generated by Trading Journal · ${dateStr}</p>
    </body></html>`;

    if (IS_ELECTRON && window.electronAPI?.printPDF) {
      window.electronAPI.printPDF(html);
    } else {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `debrief_${date}.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }

  function exportHTML() {
    const dateStr = new Date(date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const sortedEntries = [...entries].sort((a, b) => (a.dateTime || "").localeCompare(b.dateTime || ""));
    const rules = settings?.disciplineRules || [];

    // Section 1 — Session Overview
    const sec1 = `
      <div class="section">
        <div class="sec-title">1. Session Overview</div>
        <table class="info-table">
          <tr><th>Date</th><td>${dateStr}</td><th>Market Bias</th><td>${debrief.marketBias||"—"}</td></tr>
          <tr><th>Session Feel</th><td>${debrief.sessionFeel||"—"}</td><th>News Events</th><td>${debrief.newsEvents||"—"}</td></tr>
        </table>
      </div>`;

    // Section 2 — Trade Log
    const sec2 = `
      <div class="section">
        <div class="sec-title">2. Trade Log</div>
        <table class="data-table">
          <tr><th>#</th><th>Time</th><th>Instrument</th><th>Direction</th><th>Result</th><th>Pts</th><th>P&L</th><th>RR</th></tr>
          ${sortedEntries.map((e,i) => {
            const pnl = entryDollars(e, parseFloat(e.tradePipCount)||0);
            return `<tr>
              <td>${i+1}</td><td>${fmtTime12(e.dateTime)}</td><td>${e.instrument}</td>
              <td style="color:${e.direction==='BUY'?'#22c55e':'#ef4444'};font-weight:700">${e.direction}</td>
              <td style="color:${e.result==='WIN'?'#22c55e':'#ef4444'};font-weight:700">${e.result||"—"}</td>
              <td style="font-family:monospace">${e.tradePipCount?(parseFloat(e.tradePipCount)>0?"+":"")+e.tradePipCount:"—"}</td>
              <td style="font-family:monospace;color:${pnl>=0?'#22c55e':'#ef4444'};font-weight:700">${fmtDollar(pnl)}</td>
              <td>${e.rrRatio?"1:"+e.rrRatio:"—"}</td>
            </tr>`;
          }).join("")}
          <tr style="font-weight:800;border-top:2px solid #333">
            <td colspan="5">Total</td>
            <td style="font-family:monospace">${dayPts>=0?"+":""}${round2(dayPts)}</td>
            <td style="font-family:monospace;color:${dayPnL>=0?'#22c55e':'#ef4444'}">${fmtDollar(dayPnL)}</td>
            <td>—</td>
          </tr>
        </table>
      </div>`;

    // Section 3 — Confluence Check
    const sec3 = confluences.length ? `
      <div class="section">
        <div class="sec-title">3. Confluence Check</div>
        <table class="data-table">
          <tr><th>Confluence</th>${sortedEntries.map((_,i)=>`<th>T${i+1}</th>`).join("")}</tr>
          ${confluences.map(c=>`<tr><td>${c.label}</td>${sortedEntries.map(e=>{
            const v = !!(e.confluenceChecklist||{})[c.id];
            return `<td style="text-align:center;color:${v?'#22c55e':'#555'}">${v?"✓":"✗"}</td>`;
          }).join("")}</tr>`).join("")}
        </table>
      </div>` : "";

    // Section 4 — Psychological Check-In
    const sec4 = `
      <div class="section">
        <div class="sec-title">4. Psychological Check-In</div>
        <table class="data-table">
          ${WEAK_POINTS.map(wp => {
            const score = debrief.psychScores[wp.id] || 0;
            return `<tr><td>${wp.label}</td><td><span class="score-pill" style="background:${score>=4?'#16a34a33':score>=2?'#92400033':'#7c1d1d33'};color:${score>=4?'#22c55e':score>=2?'#f59e0b':'#ef4444'}">${score}/5</span></td></tr>`;
          }).join("")}
          <tr style="font-weight:700"><td>Total</td><td>${psychTotal}/${psychMax}</td></tr>
        </table>
      </div>`;

    // Section 5 — Rule Compliance
    const sec5 = rules.length ? `
      <div class="section">
        <div class="sec-title">5. Rule Compliance</div>
        <table class="data-table">
          ${rules.map(r => {
            const c = ruleCompliance(r.id);
            const pct = c ? Math.round(c.yes/c.total*100) : null;
            return `<tr><td>${r.label}</td><td>${c ? `<span class="score-pill" style="background:${pct>=80?'#16a34a33':pct>=50?'#92400033':'#7c1d1d33'};color:${pct>=80?'#22c55e':pct>=50?'#f59e0b':'#ef4444'}">${c.yes}/${c.total} trades</span>` : "—"}</td></tr>`;
          }).join("")}
        </table>
      </div>` : "";

    // Section 6 — Coaching Questions
    const sec6 = `
      <div class="section">
        <div class="sec-title">6. Coaching Questions</div>
        ${COACHING_QUESTIONS.map(q => `
          <div class="q-block">
            <div class="q-label">${q.label}</div>
            <div class="q-answer">${((debrief.coachingPick||{})[q.id]) ? "<strong>" + (debrief.coachingPick||{})[q.id] + "</strong><br>" : ""}${(debrief.coachingQ||{})[q.id] || "<em style='color:#555'>No answer entered</em>"}</div>
          </div>
        `).join("")}
      </div>`;

    // Section 7 — Daily Summary
    const sec7 = `
      <div class="section">
        <div class="sec-title">7. Daily Summary</div>
        <div class="summary-grid">
          <div class="summary-box"><div class="summary-label">Net P&L</div><div class="summary-val" style="color:${dayPnL>=0?'#22c55e':'#ef4444'}">${fmtDollar(dayPnL)}</div></div>
          <div class="summary-box"><div class="summary-label">Net Pts</div><div class="summary-val" style="color:${dayPts>=0?'#22c55e':'#ef4444'}">${dayPts>=0?"+":""}${round2(dayPts)}</div></div>
          <div class="summary-box"><div class="summary-label">Psych Score</div><div class="summary-val" style="color:#a78bfa">${psychTotal}/${psychMax}</div></div>
          <div class="summary-box"><div class="summary-label">Session Grade</div><div class="summary-val" style="color:#a78bfa">${debrief.sessionGrade||"—"}</div></div>
        </div>
        ${debrief.tomorrowFocus ? `<div class="q-block" style="margin-top:12px"><div class="q-label">Tomorrow's Focus</div><div class="q-answer">${debrief.tomorrowFocus}</div></div>` : ""}
      </div>`;

    // Section 8 — Trade Deep Dive
    const sec8 = `
      <div class="section">
        <div class="sec-title">8. Trade Deep Dive</div>
        ${sortedEntries.map((e, i) => {
          const pnl = entryDollars(e, parseFloat(e.tradePipCount)||0);
          const tn = (debrief.tradeNotes||{})[e.id] || {};
          const tradeConfs = confluences.filter(c => !!(e.confluenceChecklist||{})[c.id]);
          const screenshots = (e.screenshots||[]).filter(s => s.data);
          const pnlColor = pnl >= 0 ? "#22c55e" : "#ef4444";
          return `
            <div class="trade-block">
              <div class="trade-header">
                <div class="trade-header-top">
                  <div style="display:flex;align-items:center;gap:12px">
                    <div class="trade-num" style="background:${pnl>=0?"#dcfce720":"#fee2e220"};color:${pnlColor}">${i+1}</div>
                    <div>
                      <div class="trade-title">${e.instrument} <span style="color:${e.direction==="BUY"?"#22c55e":"#ef4444"}">${e.direction}</span></div>
                      <div class="trade-meta">${fmtTime12(e.dateTime)} · ${e.session||"—"} · <span style="color:${e.result==="WIN"?"#22c55e":"#ef4444"};font-weight:700">${e.result||"—"}</span></div>
                    </div>
                  </div>
                  <div style="text-align:right">
                    <div class="trade-pnl" style="color:${pnlColor}">${fmtDollar(pnl)}</div>
                    <div class="trade-meta">RR ${e.rrRatio?"1:"+e.rrRatio:"—"} · ${e.tradePipCount?(parseFloat(e.tradePipCount)>0?"+":"")+e.tradePipCount+" pts":"—"}</div>
                  </div>
                </div>
                <div class="price-grid">
                  <div class="price-box"><div class="price-label">Entry</div><div class="price-val">${e.entryPrice||"—"}</div></div>
                  <div class="price-box"><div class="price-label">TP</div><div class="price-val" style="color:#22c55e">${e.tpPrice||"—"}</div></div>
                  <div class="price-box"><div class="price-label">SL</div><div class="price-val" style="color:#ef4444">${e.slPrice||"—"}</div></div>
                  <div class="price-box"><div class="price-label">Exit</div><div class="price-val" style="color:${pnlColor}">${e.exitPrice||"—"}</div></div>
                </div>
              </div>
              <div class="trade-body">
                ${screenshots.length ? `
                  <div class="dl-label">Chart Screenshots</div>
                  <div class="screenshot-grid">
                    ${screenshots.map((s,si) => `
                      <div class="screenshot-wrap" onclick="openLightbox('lb_${i}_${si}')">
                        <img src="${s.data}" class="screenshot-thumb" />
                        <div class="screenshot-label">${s.label} <span class="zoom-hint">🔍 click to enlarge</span></div>
                      </div>
                      <div id="lb_${i}_${si}" class="lightbox" onclick="this.style.display='none'">
                        <div class="lightbox-inner" onclick="event.stopPropagation()">
                          <button class="lb-close" onclick="document.getElementById('lb_${i}_${si}').style.display='none'">✕</button>
                          <div class="lb-label">${s.label}</div>
                          <img src="${s.data}" class="lightbox-img" />
                        </div>
                      </div>
                    `).join("")}
                  </div>
                ` : ""}
                ${tradeConfs.length ? `
                  <div class="dl-label">Confluence Reasoning</div>
                  ${tradeConfs.map(c => `
                    <div class="conf-block">
                      <div class="conf-label">✓ ${c.label}</div>
                      <div class="conf-text">${((tn.confluenceReasons||{})[c.id])||"<em style='color:#555'>No notes entered</em>"}</div>
                    </div>`).join("")}
                ` : ""}
                ${tn.entryRationale ? `<div class="dl-label">Entry Rationale</div><div class="note-box">${tn.entryRationale}</div>` : ""}
                ${tn.learned ? `<div class="dl-label">What I Learned</div><div class="note-box">${tn.learned}</div>` : ""}
              </div>
            </div>`;
        }).join("")}
      </div>`;

    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Trading Debrief — ${dateStr}</title>
<style>
  * { box-sizing:border-box; margin:0; padding:0; }
  body { font-family:'Segoe UI',sans-serif; background:#0a0c10; color:#e2e8f0; padding:32px; max-width:960px; margin:0 auto; font-size:13px; }
  h1 { font-size:24px; font-weight:800; margin-bottom:4px; }
  .date-sub { font-size:13px; color:#888; margin-bottom:32px; margin-top:4px; }
  .section { background:#13151c; border:1px solid #1e2130; border-radius:12px; padding:20px 24px; margin-bottom:20px; }
  .sec-title { font-size:10px; color:#a78bfa; text-transform:uppercase; letter-spacing:2px; font-weight:700; margin-bottom:14px; }
  .info-table, .data-table { width:100%; border-collapse:collapse; }
  .info-table th, .info-table td { padding:8px 12px; border:1px solid #1e2130; font-size:12px; }
  .info-table th { background:#1a1d27; color:#888; width:100px; }
  .data-table th { background:#1a1d27; color:#888; font-size:11px; padding:8px 12px; border:1px solid #1e2130; text-align:left; }
  .data-table td { padding:8px 12px; border:1px solid #1e2130; font-size:12px; }
  .score-pill { display:inline-block; padding:2px 10px; border-radius:20px; font-weight:700; font-size:11px; }
  .summary-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; }
  .summary-box { background:#1a1d27; border-radius:8px; padding:12px; text-align:center; }
  .summary-label { font-size:10px; color:#888; text-transform:uppercase; letter-spacing:1px; margin-bottom:4px; }
  .summary-val { font-size:22px; font-weight:800; font-family:monospace; }
  .q-block { margin-bottom:14px; }
  .q-label { font-size:11px; color:#888; margin-bottom:5px; line-height:1.5; }
  .q-answer { background:#1a1d27; border-radius:8px; padding:10px 14px; font-size:13px; color:#ccc; line-height:1.6; }
  .trade-block { background:#1a1d27; border:1px solid #2a2d3a; border-radius:12px; margin-bottom:16px; overflow:hidden; }
  .trade-header { background:#13151c; padding:16px 20px; border-bottom:1px solid #2a2d3a; }
  .trade-header-top { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:14px; }
  .trade-num { width:34px; height:34px; border-radius:8px; display:flex; align-items:center; justify-content:center; font-weight:800; font-size:15px; flex-shrink:0; }
  .trade-title { font-weight:700; font-size:15px; }
  .trade-meta { font-size:11px; color:#888; margin-top:2px; }
  .trade-pnl { font-size:20px; font-weight:800; font-family:monospace; }
  .price-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; }
  .price-box { background:#0a0c10; border-radius:8px; padding:8px 12px; text-align:center; }
  .price-label { font-size:9px; color:#888; text-transform:uppercase; letter-spacing:1px; margin-bottom:3px; }
  .price-val { font-weight:700; font-size:13px; font-family:monospace; color:#e2e8f0; }
  .trade-body { padding:16px 20px; }
  .dl-label { font-size:10px; color:#7c3aed; text-transform:uppercase; letter-spacing:2px; font-weight:700; margin:14px 0 8px; }
  .dl-label:first-child { margin-top:0; }
  .screenshot-grid { display:grid; grid-template-columns:repeat(2,1fr); gap:10px; margin-bottom:4px; }
  .screenshot-wrap { border-radius:8px; overflow:hidden; border:1px solid #2a2d3a; cursor:pointer; transition:border-color 0.2s; }
  .screenshot-wrap:hover { border-color:#7c3aed; }
  .screenshot-thumb { width:100%; height:220px; object-fit:contain; background:#000; display:block; }
  .screenshot-label { background:rgba(0,0,0,0.8); color:#ccc; font-size:11px; padding:5px 10px; display:flex; justify-content:space-between; align-items:center; }
  .zoom-hint { color:#7c3aed; font-size:10px; }
  .lightbox { display:none; position:fixed; inset:0; background:rgba(0,0,0,0.95); z-index:9999; align-items:center; justify-content:center; }
  .lightbox-inner { position:relative; max-width:95vw; max-height:95vh; }
  .lb-close { position:absolute; top:-38px; right:0; background:#333; color:#fff; border:none; border-radius:6px; padding:5px 14px; cursor:pointer; font-size:16px; }
  .lb-label { color:#aaa; font-size:12px; margin-bottom:8px; text-align:center; }
  .lightbox-img { max-width:95vw; max-height:88vh; object-fit:contain; border-radius:8px; display:block; }
  .conf-block { margin-bottom:10px; }
  .conf-label { font-size:12px; font-weight:700; color:#22c55e; margin-bottom:4px; }
  .conf-text, .note-box { background:#0a0c10; border-radius:8px; padding:10px 14px; font-size:13px; color:#ccc; line-height:1.6; }
  .note-box { margin-bottom:4px; }
</style>
</head>
<body>
  <h1>Trading Day Review</h1>
  <div class="date-sub">${dateStr} · ${entries.length} trade${entries.length!==1?"s":""} · <span style="color:${dayPnL>=0?"#22c55e":"#ef4444"};font-weight:700">${fmtDollar(dayPnL)}</span></div>
  ${sec1}${sec2}${sec3}${sec4}${sec5}${sec6}${sec7}${sec8}
  <p style="text-align:center;color:#333;font-size:11px;margin-top:24px">Generated by Trading Journal · ${dateStr}</p>
  <script>
    function openLightbox(id) { document.getElementById(id).style.display='flex'; }
    document.addEventListener('keydown', e => { if(e.key==='Escape') document.querySelectorAll('.lightbox').forEach(lb=>lb.style.display='none'); });
  </script>
</body></html>`;

    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `debrief_${date}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "#000c", zIndex: 2000, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 16px" }}>
      <div style={{ background: C.bg, border: `1px solid #7c3aed55`, borderRadius: 16, width: "100%", maxWidth: 760, padding: 32, position: "relative" }}>

        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 28 }}>
          <div>
            <div style={{ fontSize: 11, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 4 }}>📋 Daily Trading Debrief</div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{new Date(date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</div>
            <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>{entries.length} trade{entries.length !== 1 ? "s" : ""} · <span style={{ color: dayPnL >= 0 ? C.accent : C.loss, fontWeight: 700 }}>{fmtDollar(dayPnL)}</span></div>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button onClick={exportPDF} style={{ background: "#7c3aed22", border: "1px solid #7c3aed55", color: "#a78bfa", borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>⬇ Export PDF</button>
            <button onClick={exportHTML} style={{ background: C.accentDim, border: `1px solid ${C.accent}55`, color: C.accent, borderRadius: 8, padding: "8px 16px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>⬇ Export HTML</button>
            <button onClick={onClose} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontSize: 13, fontFamily: "inherit" }}>✕ Close</button>
          </div>
        </div>

        {/* 1. Session Overview */}
        <div style={sectionStyle}>
          <div style={labelStyle}>1. Session Overview</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 5 }}>Market Bias (HTF)</div>
              <input value={debrief.marketBias} onChange={e => setD("marketBias", e.target.value)} placeholder="Bullish / Bearish / Ranging" style={inputSt} /></div>
            <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 5 }}>Session Feel</div>
              <select value={debrief.sessionFeel} onChange={e => setD("sessionFeel", e.target.value)} style={{ ...inputSt, cursor: "pointer" }}>
                <option value="">Select...</option>
                {["Trending", "Choppy", "Slow", "Volatile", "Clean"].map(v => <option key={v}>{v}</option>)}
              </select></div>
            <div style={{ gridColumn: "1 / -1" }}><div style={{ fontSize: 11, color: C.muted, marginBottom: 5 }}>News Events</div>
              <input value={debrief.newsEvents} onChange={e => setD("newsEvents", e.target.value)} placeholder="CPI, FOMC, NFP..." style={inputSt} /></div>
          </div>
        </div>

        {/* 2. Trade Log */}
        <div style={sectionStyle}>
          <div style={labelStyle}>2. Trade Log</div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead><tr style={{ borderBottom: `1px solid ${C.border}` }}>
                {["Time", "Instrument", "Direction", "Entry", "TP", "SL (pts)", "Result", "P&L"].map(h => (
                  <th key={h} style={{ padding: "8px 10px", textAlign: "left", color: C.muted, fontWeight: 600, fontSize: 11 }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {entries.map((e, i) => {
                  const pnl = entryDollars(e, parseFloat(e.tradePipCount) || 0);
                  return (
                    <tr key={i} style={{ borderBottom: `1px solid ${C.border}22` }}>
                      <td style={{ padding: "8px 10px" }}>{fmtTime12(e.dateTime)}</td>
                      <td style={{ padding: "8px 10px" }}>{e.instrument}</td>
                      <td style={{ padding: "8px 10px", color: e.direction === "BUY" ? C.accent : C.loss }}>{e.direction}</td>
                      <td style={{ padding: "8px 10px", fontFamily: "'DM Mono',monospace" }}>{e.entryPrice}</td>
                      <td style={{ padding: "8px 10px", fontFamily: "'DM Mono',monospace" }}>{e.tpPrice}</td>
                      <td style={{ padding: "8px 10px", fontFamily: "'DM Mono',monospace" }}>{e.riskPips}</td>
                      <td style={{ padding: "8px 10px", color: e.result === "WIN" ? C.accent : C.loss, fontWeight: 700 }}>{e.result}</td>
                      <td style={{ padding: "8px 10px", color: pnl >= 0 ? C.accent : C.loss, fontWeight: 700, fontFamily: "'DM Mono',monospace" }}>{fmtDollar(pnl)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 3. Confluence Check */}
        {confluences.length > 0 && entries.length > 0 && (
          <div style={sectionStyle}>
            <div style={labelStyle}>3. Confluence Check</div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead><tr style={{ borderBottom: `1px solid ${C.border}` }}>
                  <th style={{ padding: "8px 10px", textAlign: "left", color: C.muted, fontWeight: 600, fontSize: 11, minWidth: 160 }}>Confluence</th>
                  {entries.map((_, i) => <th key={i} style={{ padding: "8px 10px", textAlign: "center", color: C.muted, fontWeight: 600, fontSize: 11 }}>Trade {i + 1}</th>)}
                </tr></thead>
                <tbody>
                  {confluences.map(c => (
                    <tr key={c.id} style={{ borderBottom: `1px solid ${C.border}22` }}>
                      <td style={{ padding: "8px 10px", fontWeight: 600 }}>{c.label}</td>
                      {entries.map((e, i) => {
                        const checked = !!(e.confluenceChecklist || {})[c.id];
                        return <td key={i} style={{ padding: "8px 10px", textAlign: "center", color: checked ? C.accent : C.loss, fontWeight: 700, fontSize: 15 }}>{checked ? "✓" : "✗"}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. Psychological Check-In */}
        <div style={sectionStyle}>
          <div style={labelStyle}>4. Psychological Check-In</div>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 16 }}>Rate each weak point 1–5. 1 = failed completely, 5 = fully disciplined.</div>
          {WEAK_POINTS.map(wp => {
            const score = debrief.psychScores[wp.id] || 0;
            return (
              <div key={wp.id} style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, background: C.panel, borderRadius: 8, padding: "12px 16px" }}>
                <div style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{wp.label}</div>
                <div style={{ display: "flex", gap: 6 }}>
                  {[1, 2, 3, 4, 5].map(n => (
                    <button key={n} onClick={() => setNested("psychScores", wp.id, score === n ? 0 : n)}
                      style={{ width: 32, height: 32, borderRadius: 6, border: `1px solid ${score >= n ? "#7c3aed" : C.border}`, background: score >= n ? "#7c3aed33" : "transparent", color: score >= n ? "#a78bfa" : C.muted, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
                      {n}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: C.muted, width: 36, textAlign: "right" }}>{score}/5</div>
              </div>
            );
          })}
          <div style={{ textAlign: "right", fontSize: 14, fontWeight: 700, color: "#a78bfa", marginTop: 8 }}>
            Total: {psychTotal}/{psychMax}
          </div>
        </div>

        {/* 5. Rule Compliance */}
        {rules.length > 0 && (
          <div style={sectionStyle}>
            <div style={labelStyle}>5. Rule Compliance</div>
            <div style={{ fontSize: 12, color: C.muted, marginBottom: 16 }}>Auto-filled from your trade entries. Shows how many trades each rule was followed on.</div>
            {rules.map(r => {
              const c = ruleCompliance(r.id);
              const allGood = c && c.yes === c.total;
              return (
                <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8, background: C.panel, borderRadius: 8, padding: "10px 16px" }}>
                  <div style={{ flex: 1, fontSize: 13 }}>{r.label}</div>
                  {c ? (
                    <div style={{ fontSize: 13, fontWeight: 700, color: allGood ? C.accent : c.yes > 0 ? "#f59e0b" : C.loss, fontFamily: "'DM Mono',monospace" }}>
                      {allGood ? "✓" : "✗"} {c.yes}/{c.total} trades
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: C.muted }}>Not logged</div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 6. Coaching Questions */}
        <div style={sectionStyle}>
          <div style={labelStyle}>6. Coaching Questions</div>
          {COACHING_QUESTIONS.map(q => (
            <div key={q.id} style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 8, lineHeight: 1.6 }}><strong style={{ color: C.text }}>Q:</strong> {q.label}</div>
              {(() => {
                const opts = ((settings?.debriefPicks || DEBRIEF_PICKS_DEFAULT)[q.id]) || [];
                if (!opts.length) return null;
                const cur = (debrief.coachingPick || {})[q.id] || "";
                return (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                    {opts.map(o => (
                      <button key={o} onClick={() => setNested("coachingPick", q.id, cur === o ? "" : o)} style={{
                        padding: "6px 12px", borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                        border: `1px solid ${cur === o ? "#a78bfa" : C.border}`, background: cur === o ? "#a78bfa22" : "transparent", color: cur === o ? "#a78bfa" : C.muted,
                      }}>{o}</button>
                    ))}
                  </div>
                );
              })()}
              <textarea value={debrief.coachingQ[q.id] || ""} onChange={e => setNested("coachingQ", q.id, e.target.value)}
                placeholder="Write honestly..." rows={3}
                spellCheck={true} style={{ ...inputSt, resize: "vertical", lineHeight: 1.6 }} />
            </div>
          ))}
        </div>

        {/* 7. Daily Summary */}
        <div>
          <div style={labelStyle}>7. Daily Summary</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div style={{ background: C.panel, borderRadius: 10, padding: 16, gridColumn: "1 / -1" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div><div style={{ fontSize: 11, color: C.muted }}>Net P&L</div><div style={{ fontSize: 24, fontWeight: 800, fontFamily: "'DM Mono',monospace", color: dayPnL >= 0 ? C.accent : C.loss }}>{fmtDollar(dayPnL)}</div></div>
                <div><div style={{ fontSize: 11, color: C.muted }}>Net Pts</div><div style={{ fontSize: 24, fontWeight: 800, fontFamily: "'DM Mono',monospace", color: dayPts >= 0 ? C.accent : C.loss }}>{dayPts >= 0 ? "+" : ""}{round2(dayPts)}</div></div>
                <div><div style={{ fontSize: 11, color: C.muted }}>Psych Score</div><div style={{ fontSize: 24, fontWeight: 800, fontFamily: "'DM Mono',monospace", color: "#a78bfa" }}>{psychTotal}/{psychMax}</div></div>
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Session Grade</div>
              <div style={{ display: "flex", gap: 8 }}>
                {["A", "B", "C", "D"].map(g => (
                  <button key={g} onClick={() => setD("sessionGrade", debrief.sessionGrade === g ? "" : g)}
                    style={{ flex: 1, padding: "10px 0", borderRadius: 8, fontWeight: 700, fontSize: 16, cursor: "pointer", fontFamily: "inherit",
                      background: debrief.sessionGrade === g ? "#7c3aed33" : "transparent",
                      color: debrief.sessionGrade === g ? "#a78bfa" : C.muted,
                      border: `1px solid ${debrief.sessionGrade === g ? "#7c3aed" : C.border}` }}>
                    {g}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Tomorrow's Focus</div>
              <input value={debrief.tomorrowFocus} onChange={e => setD("tomorrowFocus", e.target.value)}
                placeholder="One specific intention for tomorrow..." style={inputSt} />
            </div>
          </div>
          <div style={{ marginTop: 20, background: "#7c3aed11", border: "1px solid #7c3aed33", borderRadius: 10, padding: "14px 18px", fontSize: 12, color: C.muted, lineHeight: 1.7, fontStyle: "italic", textAlign: "center" }}>
            The goal of this debrief is not to judge yourself — it is to collect data. Patterns reveal themselves across sessions. Every honest entry makes you a better trader.
          </div>
        </div>

        {/* 8. Trade Deep Dive */}
        {entries.length > 0 && (
          <div style={{ marginTop: 28 }}>
            <div style={{ ...labelStyle, fontSize: 12, marginBottom: 20 }}>8. Trade Deep Dive</div>
            <div style={{ fontSize: 12, color: C.muted, marginBottom: 20 }}>A detailed review of each trade — reasoning behind confluences, what you saw, and what you learned.</div>

            {[...entries].sort((a, b) => (a.dateTime || "").localeCompare(b.dateTime || "")).map((e, tradeIdx) => {
              const pnl = entryDollars(e, parseFloat(e.tradePipCount) || 0);
              const tradeNotes = (debrief.tradeNotes || {})[e.id] || {};
              const confs = confluences.filter(c => !!(e.confluenceChecklist || {})[c.id]);
              const screenshots = (e.screenshots || []).filter(s => s.data);

              return (
                <div key={e.id} style={{ background: C.panel, border: `1px solid ${pnl >= 0 ? C.accent+"33" : C.loss+"33"}`, borderRadius: 14, marginBottom: 20, overflow: "hidden" }}>
                  {/* Trade header */}
                  <div style={{ padding: "16px 20px", borderBottom: `1px solid ${C.border}` }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div style={{ width: 32, height: 32, borderRadius: 8, background: pnl >= 0 ? C.accentDim : C.lossDim, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 14, color: pnl >= 0 ? C.accent : C.loss, flexShrink: 0 }}>
                          {tradeIdx + 1}
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 15 }}>{e.instrument} <span style={{ color: e.direction === "BUY" ? C.accent : C.loss }}>{e.direction}</span></div>
                          <div style={{ fontSize: 12, color: C.muted }}>{fmtTime12(e.dateTime)} · {e.session}</div>
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 18, fontWeight: 800, fontFamily: "'DM Mono',monospace", color: pnl >= 0 ? C.accent : C.loss }}>{fmtDollar(pnl)}</div>
                        <div style={{ fontSize: 12, color: C.muted }}>RR {e.rrRatio ? "1:"+e.rrRatio : "—"} · {e.tradePipCount ? (parseFloat(e.tradePipCount) > 0 ? "+" : "")+e.tradePipCount+" pts" : "—"}</div>
                      </div>
                    </div>
                    {/* Price levels */}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                      {[
                        { label: "Entry", val: e.entryPrice, color: C.text },
                        { label: "TP",    val: e.tpPrice,    color: C.accent },
                        { label: "SL",    val: e.slPrice,    color: C.loss },
                        { label: "Exit",  val: e.exitPrice,  color: e.result === "WIN" ? C.accent : C.loss },
                      ].map(({ label, val, color }) => (
                        <div key={label} style={{ background: C.bg, borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
                          <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 3 }}>{label}</div>
                          <div style={{ fontSize: 14, fontWeight: 700, fontFamily: "'DM Mono',monospace", color }}>{val || "—"}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div style={{ padding: "16px 20px" }}>
                    {/* Screenshots */}
                    {screenshots.length > 0 && (
                      <div style={{ marginBottom: 18 }}>
                        <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 10 }}>Chart Screenshots</div>
                        <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(screenshots.length, 4)}, 1fr)`, gap: 8 }}>
                          {screenshots.map((s, si) => (
                            <div key={si} style={{ position: "relative", borderRadius: 8, overflow: "hidden", aspectRatio: "16/9", background: "#000" }}>
                              <img src={s.data} alt={s.label} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                              <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.6)", padding: "3px 8px", fontSize: 10, color: "#fff" }}>{s.label}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Confluence reasoning */}
                    {confs.length > 0 && (
                      <div style={{ marginBottom: 18 }}>
                        <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 12 }}>Confluence Reasoning</div>
                        {confs.map(c => (
                          <div key={c.id} style={{ marginBottom: 12 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: C.accent, marginBottom: 5, display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ color: C.accent }}>✓</span> {c.label}
                            </div>
                            <textarea
                              value={(tradeNotes.confluenceReasons || {})[c.id] || ""}
                              onChange={ev => setNested("tradeNotes", e.id, {
                                ...tradeNotes,
                                confluenceReasons: { ...(tradeNotes.confluenceReasons || {}), [c.id]: ev.target.value }
                              })}
                              spellCheck={true}
                              placeholder={`Why was ${c.label} present? What did you see?`}
                              rows={2}
                              style={{ ...inputSt, resize: "vertical", lineHeight: 1.6, fontSize: 12 }}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Entry rationale */}
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 6 }}>Entry Rationale</div>
                      <textarea
                        value={tradeNotes.entryRationale || ""}
                        onChange={ev => setNested("tradeNotes", e.id, { ...tradeNotes, entryRationale: ev.target.value })}
                        spellCheck={true}
                        placeholder="Why did you take this trade? What was the setup story?"
                        rows={2}
                        style={{ ...inputSt, resize: "vertical", lineHeight: 1.6, fontSize: 12 }}
                      />
                    </div>

                    {/* What I learned */}
                    <div>
                      <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 6 }}>What I Learned</div>
                      <textarea
                        value={tradeNotes.learned || ""}
                        onChange={ev => setNested("tradeNotes", e.id, { ...tradeNotes, learned: ev.target.value })}
                        spellCheck={true}
                        placeholder="What does this trade teach you? What would you do differently?"
                        rows={2}
                        style={{ ...inputSt, resize: "vertical", lineHeight: 1.6, fontSize: 12 }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── PSYCHOLOGY VIEW ───────────────────────────────────────────────────────────
// "What your journal says": plain facts from your own trades for each built-in weak point. No AI.
function coachFacts(entries, settings) {
  const money = e => entryDollars(e, parseFloat(e.tradePipCount) || 0);
  const tags = e => (e.whatWentWrong || "").split(",").map(x => x.trim()).filter(Boolean);
  const tagStat = names => { let n = 0, pnl = 0; entries.forEach(e => { if (tags(e).some(t => names.includes(t))) { n++; pnl += money(e); } }); return { n, pnl }; };
  const dollars = v => fmtDollar(v);
  const tilt = detectTilt(entries, settings);
  const flagCount = code => tilt.reduce((s, d) => s + d.flags.filter(f => f.code === code).length, 0);
  const flagCost = code => { const ids = new Set(); tilt.forEach(d => d.flags.forEach(f => { if (f.code === code && f.tradeId != null) ids.add(String(f.tradeId)); })); let pnl = 0; entries.forEach(e => { if (ids.has(String(e.id))) pnl += money(e); }); return { n: ids.size, pnl }; };
  const out = {};
  if (!entries.length) return out;
  const early = tagStat(["Early exit"]), fear = entries.filter(e => e.exitWhy === "Fear of giving back profit").length, short = entries.filter(e => e.exitAfter === "Went my way, short of TP").length;
  out.q_cut = [early.n && `You tagged ${early.n} trade${early.n === 1 ? "" : "s"} as an early exit (${dollars(early.pnl)} on those trades).`, fear && `You said fear of giving back profit was the reason for ${fear} exit${fear === 1 ? "" : "s"}.`, short && `After ${short} of your exits, price kept going your way but did not reach your target.`].filter(Boolean);
  const over = tagStat(["Overtraded"]), overDays = tilt.filter(d => d.flags.some(f => f.code === "over")).length;
  out.q_over = [over.n && `${over.n} trade${over.n === 1 ? "" : "s"} tagged Overtraded (${dollars(over.pnl)}).`, overDays && `${overDays} day${overDays === 1 ? "" : "s"} went over your trade cap.`].filter(Boolean);
  const rev = tagStat(["Revenge trade"]), quick = flagCost("quick");
  out.q_rev = [quick.n && `${quick.n} trade${quick.n === 1 ? " was" : "s were"} taken within your cooldown after a loss (${dollars(quick.pnl)} on those trades).`, rev.n && `${rev.n} trade${rev.n === 1 ? "" : "s"} tagged Revenge trade (${dollars(rev.pnl)}).`, flagCount("streak") && `You traded again after a losing streak ${flagCount("streak")} time${flagCount("streak") === 1 ? "" : "s"}.`].filter(Boolean);
  const fo = tagStat(["FOMO entry", "Chased price"]);
  out.q_fomo = [fo.n && `${fo.n} trade${fo.n === 1 ? "" : "s"} tagged FOMO entry or Chased price (${dollars(fo.pnl)}).`].filter(Boolean);
  const sz = flagCost("size");
  out.q_size = [sz.n && `${sz.n} trade${sz.n === 1 ? "" : "s"} used a bigger size right after a loss (${dollars(sz.pnl)} on those trades).`, flagCount("limit") && `You traded after hitting your daily loss limit ${flagCount("limit")} time${flagCount("limit") === 1 ? "" : "s"}.`].filter(Boolean);
  out.q_hes = ["Your journal does not record trades you skipped. When you miss a valid setup, add a quick note in the Daily Debrief (\"Hesitated on a setup\") so this section can show a pattern."];
  return out;
}

const WEAK_POINT_QUESTIONS = [
  { id: "q_cut", text: "Do you sometimes close winning trades before they hit your target, driven by fear of giving back profit?" },
  { id: "q_over", text: "Do you find yourself taking trades out of boredom, or when there isn't a clear setup?" },
  { id: "q_hes", text: "Do you hesitate on valid setups that meet all your criteria, then regret not taking them?" },
  { id: "q_rev", text: "After a loss, do you feel the urge to immediately take another trade to 'get it back'?" },
  { id: "q_fomo", text: "Do you chase price after missing an entry, entering at a worse level?" },
  { id: "q_size", text: "Do you ever increase your position size after a loss, hoping to recover faster?" },
];

function PsychologyView({ entries, settings }) {
  const PSYCH_KEY = "psychology_profile";
  const INTRO_KEY = "psychology_redline_intro";
  const DEFAULT_INTRO = "I trade with discipline and a defined edge. My edge only exists when I follow my rules. Everything outside my plan, or driven by emotion — is not my edge. This statement is a contract with myself. These are not guidelines. They are rules I have already agreed to.";

  const [redLineIntro, setRedLineIntro] = useState(() => {
    try { return localStorage.getItem(INTRO_KEY) || DEFAULT_INTRO; } catch { return DEFAULT_INTRO; }
  });
  function saveIntro(text) {
    setRedLineIntro(text);
    try { localStorage.setItem(INTRO_KEY, text); } catch {}
  }

  const [profile, setProfile] = useState(() => {
    try { const s = localStorage.getItem(PSYCH_KEY); if (s) return JSON.parse(s); } catch {}
    return null;
  });
  useEffect(() => {                                   // a sync brought a newer coaching profile from another device
    const on = () => { try { const s = localStorage.getItem(PSYCH_KEY); if (s) { setProfile(JSON.parse(s)); setShowQuestionnaire(false); } } catch {} };
    window.addEventListener("tj-debrief-synced", on);
    return () => window.removeEventListener("tj-debrief-synced", on);
  }, []);
  const [showQuestionnaire, setShowQuestionnaire] = useState(!profile);
  const [showRedLine, setShowRedLine] = useState(false);
  const [answers, setAnswers] = useState({});
  const [generating, setGenerating] = useState(false);
  const hasAIKey = !!(settings.geminiApiKey || settings.anthropicApiKey);
  const [useAI, setUseAI] = useState(false);
  const [refining, setRefining] = useState(-1);
  const facts = useMemo(() => coachFacts(entries, settings), [entries, settings]);
  const [activeWp, setActiveWp] = useState(null);
  const [addingWp, setAddingWp] = useState(false);
  const [customWpInput, setCustomWpInput] = useState("");
  const [generatingWp, setGeneratingWp] = useState(false);

  function saveProfile(p) {
    const stamped = { ...p, _at: new Date().toISOString() };
    setProfile(stamped);
    try { localStorage.setItem(PSYCH_KEY, JSON.stringify(stamped)); window.dispatchEvent(new Event("tj-debrief-saved")); } catch {}
  }

  async function generateWeakPoints() {
    const yesAnswers = WEAK_POINT_QUESTIONS.filter(q => answers[q.id] === true);
    if (!yesAnswers.length) { notify("Please answer Yes to at least one question to identify your weak points."); return; }
    if (!useAI) { saveProfile({ weakPoints: builtinProfile(yesAnswers.map(q => q.id)), createdAt: new Date().toISOString() }); setShowQuestionnaire(false); return; }
    setGenerating(true);
    try {
      const prompt = `You are a professional trading coach. A trader has identified these psychological weak points through a questionnaire:

${yesAnswers.map(q => `- ${q.text}`).join("\n")}

For each weak point identified, generate a coaching profile in JSON format. Return ONLY a JSON array with no markdown or explanation.

Format:
[{
  "id": "unique_id",
  "label": "Short name (3-5 words)",
  "rootCause": "2-3 sentences explaining the psychological root cause",
  "warningSigns": ["sign 1", "sign 2", "sign 3", "sign 4"],
  "coachingResponse": "3-4 paragraphs of specific, actionable coaching advice",
  "mantra": "A short powerful phrase (under 15 words) the trader can repeat"
}]`;

      const result = await callAI(
        CLAUDE_MODEL, 4000,
        [{ role: "user", content: prompt }],
        settings.anthropicApiKey,
        settings.aiProvider,
        settings.geminiApiKey
      );
      const weakPoints = parseAIJson(result, "[", "]");
      saveProfile({ weakPoints, createdAt: new Date().toISOString() });
      setShowQuestionnaire(false);
      setGenerating(false);
    } catch (e) {
      setGenerating(false);
      notify("Could not generate coaching profile: " + String(e.message || e).replace(/^Error:\s*/, "").slice(0, 160));
    }
  }

  async function refineWithAI(i) {
    const wp = (profile.weakPoints || [])[i]; if (!wp) return;
    const cap = aiCap(settings);
    if (aiUsed() >= cap) { notify(`You have used your ${cap} AI uses for this month. You can raise the limit in Settings, Connections, AI Provider.`); return; }
    setRefining(i);
    try {
      const facts1 = (facts[wp.qid || wp.id] || []).join("\n- ");
      const prompt = `You are a professional trading coach. Rewrite this trader's coaching for the weak point "${wp.label}" so it speaks to their real numbers.

Facts from their journal:
- ${facts1 || "No trades logged for this yet."}

Current coaching:
${wp.coachingResponse}

Return ONLY a JSON object with no markdown: {"rootCause": "2-3 sentences", "coachingResponse": "3-4 short paragraphs, specific and actionable, mention their numbers where useful", "mantra": "under 12 words"}`;
      const res = await callAI(CLAUDE_MODEL, 2500, [{ role: "user", content: prompt }], settings.anthropicApiKey, settings.aiProvider, settings.geminiApiKey);
      const o = parseAIJson(res, "{", "}");
      if (!o.coachingResponse) throw new Error("The AI answer was missing the coaching text. Try again.");
      aiBump();
      const list = (profile.weakPoints || []).map((w, k) => k === i ? { ...w, rootCause: o.rootCause || w.rootCause, coachingResponse: o.coachingResponse, mantra: o.mantra || w.mantra, aiRefined: true } : w);
      saveProfile({ ...profile, weakPoints: list });
    } catch (e) { notify("Could not rewrite with AI: " + String(e.message || e).replace(/^Error:\s*/, "").slice(0, 160)); }
    setRefining(-1);
  }

  async function addCustomWeakPoint() {
    if (!customWpInput.trim()) return;
    setGeneratingWp(true);
    try {
      const prompt = `You are a professional trading coach. A trader has described a psychological weak point:

"${customWpInput.trim()}"

Generate a coaching profile for this specific weak point in JSON format. Return ONLY a JSON object with no markdown or explanation.

Format:
{
  "id": "custom_${Date.now()}",
  "label": "Short name (3-5 words)",
  "rootCause": "2-3 sentences explaining the psychological root cause",
  "warningSigns": ["sign 1", "sign 2", "sign 3", "sign 4"],
  "coachingResponse": "3-4 paragraphs of specific, actionable coaching advice tailored to this weak point",
  "mantra": "A short powerful phrase (under 15 words) the trader can repeat"
}`;

      const result = await callAI(
        CLAUDE_MODEL, 2500,
        [{ role: "user", content: prompt }],
        settings.anthropicApiKey,
        settings.aiProvider,
        settings.geminiApiKey
      );
      const newWp = parseAIJson(result, "{", "}");
      const updated = {
        ...profile,
        weakPoints: [...(profile?.weakPoints || []), newWp],
      };
      saveProfile(updated);
      setCustomWpInput("");
      setAddingWp(false);
      setActiveWp((profile?.weakPoints || []).length); // open the new one
      setGeneratingWp(false);
    } catch (e) {
      setGeneratingWp(false);
      notify("Could not generate coaching for this weak point: " + String(e.message || e).replace(/^Error:\s*/, "").slice(0, 160));
    }
  }

  function removeWeakPoint(i) {
    if (!window.confirm("Remove this weak point from your profile?")) return;
    const updated = {
      ...profile,
      weakPoints: (profile?.weakPoints || []).filter((_, idx) => idx !== i),
    };
    saveProfile(updated);
    setActiveWp(null);
  }

  if (showQuestionnaire) {
    return (
      <div style={{ maxWidth: 640, margin: "0 auto", padding: "0 16px" }}>
        <div style={{ marginBottom: 32 }}>
          <div style={{ fontSize: 26, fontWeight: 800, marginBottom: 8 }}>🧠 Psychology Setup</div>
          <div style={{ fontSize: 14, color: C.muted, lineHeight: 1.7 }}>
            Answer honestly — this questionnaire identifies your psychological weak points and generates a personalised coaching profile. It only takes 2 minutes.
          </div>
        </div>
        {WEAK_POINT_QUESTIONS.map(q => (
          <div key={q.id} style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12, padding: 20, marginBottom: 14 }}>
            <div style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>{q.text}</div>
            <div style={{ display: "flex", gap: 10 }}>
              {[true, false].map(v => (
                <button key={String(v)} onClick={() => setAnswers(p => ({ ...p, [q.id]: answers[q.id] === v ? undefined : v }))}
                  style={{ flex: 1, padding: "10px 0", borderRadius: 8, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit",
                    background: answers[q.id] === v ? (v ? C.accentDim : C.lossDim) : "transparent",
                    color: answers[q.id] === v ? (v ? C.accent : C.loss) : C.muted,
                    border: `1px solid ${answers[q.id] === v ? (v ? C.accent : C.loss) : C.border}` }}>
                  {v ? "Yes" : "No"}
                </button>
              ))}
            </div>
          </div>
        ))}
        <button onClick={generateWeakPoints} disabled={generating || !Object.values(answers).some(v => v === true)}
          style={{ width: "100%", padding: "14px 0", background: C.accent, color: C.bg, border: "none", borderRadius: 10, fontWeight: 700, fontSize: 15, cursor: generating ? "wait" : "pointer", fontFamily: "inherit", marginTop: 8, opacity: generating ? 0.7 : 1 }}>
          {generating ? "⚡ Generating your coaching profile..." : useAI ? "⚡ Generate with AI" : "⚡ Generate My Coaching Profile"}
        </button>
        {hasAIKey ? (
          <label style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "center", fontSize: 12, color: C.muted, margin: "12px 0", cursor: "pointer" }}>
            <input type="checkbox" checked={useAI} onChange={e => setUseAI(e.target.checked)} /> Write it with AI instead (uses your AI key)
          </label>
        ) : (
          <div style={{ fontSize: 12, color: C.muted, textAlign: "center", margin: "12px 0", lineHeight: 1.6 }}>Free and instant: built-in coaching, no AI key needed. Your own numbers are added once you have trades logged.</div>
        )}
        {profile && (
          <button onClick={() => setShowQuestionnaire(false)} style={{ width: "100%", padding: "12px 0", background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 10, fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit", marginTop: 10 }}>
            ← Back to my profile
          </button>
        )}
      </div>
    );
  }

  if (!profile) return (
    <div style={{ textAlign: "center", padding: "80px 16px" }}>
      <div style={{ fontSize: 48, marginBottom: 16 }}>🧠</div>
      <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Set Up Your Psychology Profile</div>
      <div style={{ color: C.muted, marginBottom: 24 }}>Answer a short questionnaire to get a personalised coaching profile.</div>
      <button onClick={() => setShowQuestionnaire(true)} style={{ background: C.accent, color: C.bg, border: "none", borderRadius: 10, padding: "12px 32px", fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>
        Start Questionnaire
      </button>
    </div>
  );

  function exportRedLinePDF() {
    const rules = settings?.disciplineRules || [];
    const wps = profile?.weakPoints || [];
    const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      ${INTER_FACE}
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: 'Inter', 'Segoe UI', sans-serif; color: #1a1a2e; background: #fff; padding: 48px; max-width: 820px; margin: 0 auto; font-size: 13px; line-height: 1.6; }
      h1 { font-size: 28px; font-weight: 800; letter-spacing: -0.5px; margin-bottom: 4px; }
      .subtitle { font-size: 12px; color: #888; font-style: italic; margin-bottom: 8px; }
      .intro-box { background: #f8f5ff; border-left: 4px solid #7c3aed; padding: 14px 18px; border-radius: 0 8px 8px 0; margin: 20px 0 32px; font-size: 13px; color: #444; line-height: 1.7; }
      h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 3px; color: #7c3aed; font-weight: 700; margin: 28px 0 14px; border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; }
      .rule-block { background: #f8f5ff; border: 1px solid #e9d5ff; border-radius: 10px; padding: 16px 20px; margin-bottom: 12px; display: flex; gap: 16px; align-items: flex-start; }
      .rule-num { background: #7c3aed; color: #fff; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 13px; flex-shrink: 0; margin-top: 1px; }
      .rule-text { font-weight: 700; font-size: 13px; color: #1a1a2e; text-transform: uppercase; letter-spacing: 0.3px; }
      .wp-block { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 18px 20px; margin-bottom: 14px; }
      .wp-title { font-weight: 800; font-size: 14px; color: #1a1a2e; margin-bottom: 10px; }
      .wp-label { font-size: 10px; text-transform: uppercase; letter-spacing: 2px; color: #7c3aed; font-weight: 700; margin: 10px 0 5px; }
      .wp-text { font-size: 12px; color: #444; line-height: 1.7; }
      .warning { display: flex; gap: 8px; align-items: flex-start; margin-bottom: 5px; }
      .warning::before { content: "⚠"; color: #dc2626; flex-shrink: 0; }
      .mantra-box { background: #7c3aed22; border: 1px solid #7c3aed55; border-radius: 8px; padding: 12px 16px; text-align: center; margin-top: 12px; font-style: italic; font-weight: 700; color: #7c3aed; font-size: 14px; }
      .spiral-box { background: #fff3f3; border: 1px solid #fca5a5; border-radius: 10px; padding: 16px 20px; margin-bottom: 14px; }
      .commitment-box { background: #f0fdf4; border: 1px solid #86efac; border-radius: 10px; padding: 18px 20px; margin-top: 28px; }
      .commitment-box p { font-style: italic; color: #166534; margin-bottom: 6px; font-size: 13px; }
      .sig-line { display: flex; gap: 32px; margin-top: 20px; }
      .sig-field { flex: 1; }
      .sig-label { font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 6px; }
      .sig-line-draw { border-bottom: 1px solid #ccc; height: 28px; }
      @media print { body { padding: 32px; } }
    </style></head><body>

      <h1>MY RED LINE STATEMENT</h1>
      <div class="subtitle">Read this before every session. Read it again before any trade you are unsure about.</div>
      <div class="subtitle">Print it. Keep it on your desk. These are the lines you do not cross.</div>

      <div class="intro-box">${redLineIntro}</div>

      <h2>The Non-Negotiables</h2>
      ${rules.map((r, i) => `
        <div class="rule-block">
          <div class="rule-num">${i + 1}</div>
          <div>
            <div class="rule-text">${r.label}</div>
          </div>
        </div>
      `).join("")}

      <div class="spiral-box">
        <strong>IF I FEEL THE URGE TO SPIRAL — I STOP.</strong> I close the platform. I walk away for at least 10 minutes. I return and ask: <em>"Am I trading my plan, or am I trading my feelings?"</em> If the answer is my feelings — the session is over. Spiralling is not a character flaw. It is a signal that something in my process needs attention. The review is the work.
      </div>

      ${wps.length ? `
      <h2>My Psychological Weak Points & Coaching</h2>
      ${wps.map(wp => `
        <div class="wp-block">
          <div class="wp-title">${wp.label}</div>
          <div class="wp-label">Root Cause</div>
          <div class="wp-text">${wp.rootCause}</div>
          <div class="wp-label">Warning Signs</div>
          ${(wp.warningSigns || []).map(s => `<div class="warning wp-text">${s}</div>`).join("")}
          <div class="wp-label">Coaching Response</div>
          <div class="wp-text" style="white-space:pre-wrap">${wp.coachingResponse}</div>
          ${wp.mantra ? `<div class="mantra-box">"${wp.mantra}"</div>` : ""}
        </div>
      `).join("")}
      ` : ""}

      <h2>My Commitment</h2>
      <div class="commitment-box">
        <p>I did not build this trading plan to ignore it.</p>
        <p>I built it when I was thinking clearly, and it represents the best version of my process.</p>
        <p>When the market is moving and my emotions are loud — this plan is still right.</p>
        <p style="font-weight:700;font-style:normal;color:#166534">I come back to it. Every time.</p>
        <div class="sig-line">
          <div class="sig-field">
            <div class="sig-label">Signature</div>
            <div class="sig-line-draw"></div>
          </div>
          <div class="sig-field">
            <div class="sig-label">Date</div>
            <div class="sig-line-draw" style="display:flex;align-items:flex-end;padding-bottom:2px;font-size:12px;color:#555">${today}</div>
          </div>
        </div>
      </div>

      <p style="text-align:center;color:#aaa;font-size:10px;margin-top:32px">Generated by Trading Journal · ${today}</p>
    </body></html>`;

    if (IS_ELECTRON && window.electronAPI?.printPDF) {
      window.electronAPI.printPDF(html);
    } else {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `red_line_statement_${new Date().toISOString().slice(0,10)}.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "0 16px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 28 }}>
        <div>
          <div style={{ fontSize: 26, fontWeight: 800, marginBottom: 4 }}>🧠 Psychology</div>
          <div style={{ fontSize: 13, color: C.muted }}>Your personalised coaching profile · {profile.weakPoints?.length || 0} weak points identified</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setShowRedLine(true)}
            style={{ background: "#7c3aed22", border: "1px solid #7c3aed55", color: "#a78bfa", borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>
            📄 Red Line Statement
          </button>
          <button onClick={exportRedLinePDF}
            style={{ background: "transparent", border: "1px solid #7c3aed55", color: "#a78bfa", borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>
            ⬇ PDF
          </button>
          <button onClick={() => setAddingWp(true)}
            style={{ background: C.accentDim, border: `1px solid ${C.accent}55`, color: C.accent, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>
            + Add Weak Point
          </button>
          <button onClick={() => { setAnswers({}); setShowQuestionnaire(true); }}
            style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "8px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit" }}>
            ↺ Reset
          </button>
        </div>
      </div>

      {/* Add Custom Weak Point Modal */}
      {addingWp && (
        <div style={{ position: "fixed", inset: 0, background: "#000c", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
          onClick={() => setAddingWp(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: C.bg, border: `1px solid #7c3aed55`, borderRadius: 16, padding: 28, width: "100%", maxWidth: 480 }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 6 }}>+ Add a Weak Point</div>
            <div style={{ fontSize: 13, color: C.muted, marginBottom: 20, lineHeight: 1.6 }}>
              Describe a psychological challenge you face in trading. Be specific — the AI will generate personalised Root Cause, Warning Signs, Coaching Response, and a Mantra.
            </div>
            <textarea
              value={customWpInput}
              onChange={e => setCustomWpInput(e.target.value)}
              spellCheck={true}
              placeholder="e.g. I always move my stop loss when price gets close to it, hoping it won't get hit..."
              rows={4}
              style={{ width: "100%", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: "12px 14px", color: C.text, fontSize: 13, fontFamily: "inherit", resize: "vertical", outline: "none", boxSizing: "border-box", lineHeight: 1.6, marginBottom: 16 }}
            />
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => setAddingWp(false)}
                style={{ flex: 1, padding: "10px 0", background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, cursor: "pointer", fontFamily: "inherit", fontSize: 13 }}>
                Cancel
              </button>
              <button onClick={addCustomWeakPoint} disabled={generatingWp || !customWpInput.trim()}
                style={{ flex: 2, padding: "10px 0", background: C.accent, color: C.bg, border: "none", borderRadius: 8, cursor: generatingWp ? "wait" : "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700, opacity: generatingWp || !customWpInput.trim() ? 0.7 : 1 }}>
                {generatingWp ? "⚡ Generating..." : "⚡ Generate Coaching"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Red Line Statement Modal */}
      {showRedLine && (
        <div style={{ position: "fixed", inset: 0, background: "#000c", zIndex: 2000, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 16px" }}
          onClick={() => setShowRedLine(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: C.bg, border: "1px solid #7c3aed55", borderRadius: 16, width: "100%", maxWidth: 680, padding: 32, position: "relative" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24 }}>
              <div>
                <div style={{ fontSize: 11, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 4 }}>📄 My Red Line Statement</div>
                <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>Read this before every session. These are the lines you do not cross.</div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={exportRedLinePDF} style={{ background: "#7c3aed22", border: "1px solid #7c3aed55", color: "#a78bfa", borderRadius: 8, padding: "7px 14px", cursor: "pointer", fontSize: 12, fontFamily: "inherit", fontWeight: 700 }}>⬇ Export PDF</button>
                <button onClick={() => setShowRedLine(false)} style={{ background: "transparent", border: `1px solid ${C.border}`, color: C.muted, borderRadius: 8, padding: "7px 12px", cursor: "pointer", fontSize: 13 }}>✕</button>
              </div>
            </div>

            {/* Intro — editable */}
            <textarea
              value={redLineIntro}
              onChange={e => saveIntro(e.target.value)}
              spellCheck={true}
              rows={4}
              style={{ width: "100%", background: "#7c3aed11", border: "1px solid #7c3aed33", borderRadius: 10, padding: "14px 18px", marginBottom: 24, fontSize: 13, color: C.text, lineHeight: 1.7, fontStyle: "italic", resize: "vertical", outline: "none", fontFamily: "inherit", boxSizing: "border-box" }}
            />

            {/* Rules */}
            <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 14 }}>The Non-Negotiables</div>
            {(settings?.disciplineRules || []).map((r, i) => (
              <div key={r.id} style={{ display: "flex", gap: 14, alignItems: "flex-start", marginBottom: 12, background: C.panel, borderRadius: 10, padding: "14px 16px" }}>
                <div style={{ width: 28, height: 28, borderRadius: "50%", background: "#7c3aed", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 13, flexShrink: 0 }}>{i + 1}</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: C.text, textTransform: "uppercase", letterSpacing: 0.3, paddingTop: 4 }}>{r.label}</div>
              </div>
            ))}

            {/* Spiral */}
            <div style={{ background: C.lossDim, border: `1px solid ${C.loss}44`, borderRadius: 10, padding: "14px 18px", margin: "20px 0", fontSize: 13, color: C.text, lineHeight: 1.7 }}>
              <strong>IF I FEEL THE URGE TO SPIRAL — I STOP.</strong> I close the platform. I walk away for at least 10 minutes. I return and ask: <em>"Am I trading my plan, or am I trading my feelings?"</em> If the answer is my feelings — the session is over.
            </div>

            {/* Weak points */}
            {(profile?.weakPoints || []).length > 0 && (
              <>
                <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 14, marginTop: 24 }}>My Psychological Weak Points</div>
                {(profile.weakPoints || []).map((wp, i) => (
                  <div key={i} style={{ background: C.panel, borderRadius: 12, marginBottom: 12, overflow: "hidden" }}>
                    <div style={{ padding: "14px 16px", fontWeight: 700, fontSize: 14, borderBottom: `1px solid ${C.border}` }}>{wp.label}</div>
                    <div style={{ padding: "14px 16px" }}>
                      <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 6 }}>Root Cause</div>
                      <div style={{ fontSize: 13, color: C.text, lineHeight: 1.7, marginBottom: 12 }}>{wp.rootCause}</div>
                      <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 6 }}>Warning Signs</div>
                      {(wp.warningSigns || []).map((s, j) => (
                        <div key={j} style={{ display: "flex", gap: 8, marginBottom: 5 }}>
                          <span style={{ color: C.loss, flexShrink: 0 }}>⚠</span>
                          <span style={{ fontSize: 13, color: C.muted }}>{s}</span>
                        </div>
                      ))}
                      <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, margin: "12px 0 6px" }}>Coaching Response</div>
                      <div style={{ fontSize: 13, color: C.text, lineHeight: 1.8, whiteSpace: "pre-wrap", marginBottom: 10 }}>{wp.coachingResponse}</div>
                      {wp.mantra && <div style={{ background: "#7c3aed22", border: "1px solid #7c3aed44", borderRadius: 8, padding: "10px 14px", fontSize: 13, fontStyle: "italic", fontWeight: 700, color: "#a78bfa", textAlign: "center" }}>"{wp.mantra}"</div>}
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* Commitment */}
            <div style={{ background: "#00e5a011", border: `1px solid ${C.accent}33`, borderRadius: 10, padding: "18px 20px", marginTop: 24 }}>
              <div style={{ fontSize: 13, color: C.text, lineHeight: 1.8, fontStyle: "italic" }}>
                <p style={{ marginBottom: 6 }}>I did not build this trading plan to ignore it.</p>
                <p style={{ marginBottom: 6 }}>I built it when I was thinking clearly, and it represents the best version of my process.</p>
                <p style={{ marginBottom: 6 }}>When the market is moving and my emotions are loud — this plan is still right.</p>
                <p style={{ fontWeight: 700, fontStyle: "normal", color: C.accent }}>I come back to it. Every time.</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {(profile.weakPoints || []).map((wp, i) => (
        <div key={wp.id || i} style={{ background: C.panel, border: `1px solid ${activeWp === i ? "#7c3aed" : C.border}`, borderRadius: 14, marginBottom: 16, overflow: "hidden", transition: "border-color 0.2s" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <button onClick={() => setActiveWp(activeWp === i ? null : i)}
              style={{ flex: 1, display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 20px", background: "transparent", border: "none", cursor: "pointer", color: C.text, fontFamily: "inherit" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: "#7c3aed33", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700, color: "#a78bfa" }}>{i + 1}</div>
                <span style={{ fontWeight: 700, fontSize: 15 }}>{wp.label}</span>
              </div>
              <span style={{ color: C.muted, fontSize: 12, transform: activeWp === i ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}>▼</span>
            </button>
            <button onClick={e => { e.stopPropagation(); removeWeakPoint(i); }}
              style={{ padding: "8px 14px", marginRight: 8, background: "transparent", border: `1px solid ${C.loss}33`, color: C.loss, borderRadius: 6, cursor: "pointer", fontSize: 11, fontFamily: "inherit" }}>
              Remove
            </button>
          </div>

          {activeWp === i && (
            <div style={{ padding: "0 20px 20px" }}>
              <div style={{ marginBottom: 20, background: "#7c3aed11", borderRadius: 10, padding: 16 }}>
                <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 8 }}>Root Cause</div>
                <div style={{ fontSize: 13, color: C.text, lineHeight: 1.7 }}>{wp.rootCause}</div>
              </div>

              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 10 }}>Warning Signs</div>
                {(wp.warningSigns || []).map((s, j) => (
                  <div key={j} style={{ display: "flex", gap: 10, marginBottom: 8, alignItems: "flex-start" }}>
                    <span style={{ color: C.loss, marginTop: 2, flexShrink: 0 }}>⚠</span>
                    <span style={{ fontSize: 13, color: C.muted, lineHeight: 1.6, flex: 1, minWidth: 0 }}>{s}</span>
                  </div>
                ))}
              </div>

              {(facts[wp.qid || wp.id] || []).length > 0 && (
                <div style={{ marginBottom: 20, background: C.accentDim, border: `1px solid ${C.accent}44`, borderRadius: 10, padding: 16 }}>
                  <div style={{ fontSize: 10, color: C.accent, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 8 }}>What your journal says</div>
                  {facts[wp.qid || wp.id].map((l, j) => <div key={j} style={{ fontSize: 13, color: C.text, lineHeight: 1.7, marginBottom: 4 }}>• {l}</div>)}
                </div>
              )}
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 10 }}>Coaching Response{wp.aiRefined ? " · AI-written" : ""}</div>
                <div style={{ fontSize: 13, color: C.text, lineHeight: 1.8, whiteSpace: "pre-wrap" }}>{wp.coachingResponse}</div>
                {hasAIKey && wp.builtin && !wp.aiRefined && (
                  <button onClick={() => refineWithAI(i)} disabled={refining === i}
                    style={{ marginTop: 12, background: "transparent", border: "1px solid #7c3aed55", color: "#a78bfa", borderRadius: 8, padding: "7px 14px", cursor: refining === i ? "wait" : "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 700 }}>
                    {refining === i ? "Writing…" : "✨ Make this more personal with AI (uses your AI key)"}
                  </button>
                )}
              </div>

              {wp.mantra && (
                <div style={{ background: "#7c3aed22", border: "1px solid #7c3aed55", borderRadius: 10, padding: "14px 18px", textAlign: "center" }}>
                  <div style={{ fontSize: 10, color: "#a78bfa", textTransform: "uppercase", letterSpacing: 2, fontWeight: 700, marginBottom: 6 }}>Mantra</div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "#a78bfa", fontStyle: "italic" }}>"{wp.mantra}"</div>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}



const EMBEDDED_PLAN_TEXT = 'Trading Plan\n\nForex Session Times (EST)\n- Asian Session: 7:00 PM - 4:00 AM\n- London Session: 3:00 AM - 11:00 AM\n- New York Session: 8:00 AM - 5:00 PM\n\nStyle of Trading\nIntraday execution using 1M/5M entries with HTF bias (4H/Daily), with 15M used to identify intraday S/R and Fibonacci confluence zones.\n\nTimeframes Used\n- Daily & 4H: Identify major support/resistance and draw Fibonacci retracements to determine high-probability zones.\n- 15M: Intraday S/R and fib retracement zones used to fine-tune entries.\n- 5M & 1M: Execution based on structure break or retest and candlestick confirmation.\n\nSession Traded\nNew York Session only (9:00 AM - 5:00 PM EST).\n\nEntry Requirements\n- Price must be at or near HTF (4H/Daily) or 15M S/R zone.\n- Entry must align with structure break or candlestick pattern (engulfing, tweezer, double top/bottom, morning/evening star).\n- Preferably a clean body close without wick for breakout confirmation.\n- Entry may be taken without retest if candle close is clean.\n\n3 Confluences Required\n1. Trend: Is the market making higher highs/lows (uptrend) or lower highs/lows (downtrend)?\n2. Structure: Is price reacting to a key S/R zone or fib level?\n3. Candlestick Confirmation: Presence of reversal pattern (engulfing, star, tweezer, etc.) or strong breakout candle close.\n\nStop Loss Strategy\n- Place stop just beyond minor broken structure.\n- Maximum stop size: 100 points.\n- Avoid unnecessary exposure by using relevant structure.\n\nTake Profit Strategy\n- Minimum R:R = 2:1\n- Target at opposing structure zone (15M or HTF).\n\nTrade Management\n- Risk per trade is determined by stop loss and trade positioning within the move.\n- Use the highest lot size in your range if entering at the beginning of a move.\n- Use the middle lot size if entering mid-move.\n- Do not enter if price is near the end of a move.\n- SL placement controls total risk; trades are sized accordingly.\n- Maximum 5 trades per day.\n- Stop trading after 3 total losses in a session.\n- After 2 consecutive losses, reduce to lower lot size.\n- Be aware of the 3:00 AM EST London open candle and its potential volatility.\n- All trades must be journaled with rationale and screenshots.\n- Avoid overtrading - focus only on high-quality setups.\n- Stay aware of news events but do not avoid trades solely due to them.';
const DEFAULT_SETTINGS = {
  defaultUS30Lots: 10, defaultXAULots: 0.20,
  futuresContracts: DEFAULT_FUTURES, defaultFuturesContracts: 1,
  defaultStopsOn: true, defaultStops: [{ sym: "US30", sl: 50, tp: 100 }, { sym: "YM", sl: 50, tp: 100 }, { sym: "MYM", sl: 50, tp: 100 }],
  mistakeTags: WRONG_CHIPS, rightTags: RIGHT_CHIPS, retiredTags: [],
  propAccounts: [], lastAccountId: "", startScreen: true,
  exitAfterOptions: EXIT_AFTER_DEFAULT, exitWhyOptions: EXIT_WHY_DEFAULT, debriefPicks: DEBRIEF_PICKS_DEFAULT,
  anthropicApiKey: "", geminiApiKey: "", aiProvider: "gemini",
  tradingPlanText: EMBEDDED_PLAN_TEXT, tradingPlanName: 'Final_Revised_Trading_Plan.pdf',
  customPipValues: {},
  supabaseUrl: "", supabaseKey: "",
  oandaApiKey: "",
  // Custom confluences — up to 3 user-defined labels (legacy)
  confluence1: "HTF bias aligned",
  confluence2: "Key level (HTF or 15M)",
  confluence3: "Candlestick confirmation",
  // V3 dynamic confluence list
  confluenceList: [
    { id: "c1", label: "HTF bias aligned" },
    { id: "c2", label: "Key level (HTF or 15M)" },
    { id: "c3", label: "Candlestick confirmation" },
  ],
  // V3 discipline rules
  disciplineRules: [
    { id: "r1", label: "Stopped after 2 consecutive losses" },
    { id: "r2", label: "Max 3 trades observed" },
    { id: "r3", label: "No boredom or revenge trades" },
    { id: "r4", label: "SL placed beyond structure (max 70 pts)" },
    { id: "r5", label: "Minimum 2:1 R:R targeted" },
    { id: "r6", label: "Journaled with screenshots" },
  ],
  // Grade descriptions
  gradeAPlus: "3 confluences — perfect setup",
  gradeBPlus: "2 confluences — good setup",
  gradeCPlus: "1 confluence — marginal setup",
  gradeF: "0 confluences — no setup",
  // Custom chart URLs per instrument — paste your saved TradingView chart link
  chartUrls: {},
};

// ── MAIN ──────────────────────────────────────────────────────────────────────
// ── ERROR LOG MODAL ──────────────────────────────────────────────────────────
function ErrorLogModal({ errors, onClose, onClear }) {
  return (
    <div onClick={onClose} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.8)",
      zIndex:600, display:"flex", alignItems:"flex-end", justifyContent:"center", padding:16 }}>
      <div onClick={e=>e.stopPropagation()} style={{
        background:C.panel, border:`1px solid ${C.border}`, borderRadius:14,
        width:"100%", maxWidth:600, maxHeight:"75vh", display:"flex", flexDirection:"column",
      }}>
        <div style={{ padding:"16px 20px", borderBottom:`1px solid ${C.border}`,
          display:"flex", alignItems:"center", justifyContent:"space-between" }}>
          <div style={{ fontWeight:700, fontSize:15 }}>🔴 Error Log</div>
          <div style={{ display:"flex", gap:8 }}>
            {errors.length > 0 && (
              <button onClick={onClear} style={{ background:"transparent", color:C.loss,
                border:`1px solid ${C.loss}44`, borderRadius:6, padding:"4px 12px",
                cursor:"pointer", fontSize:12, fontFamily:"inherit" }}>Clear All</button>
            )}
            <button onClick={onClose} style={{ background:"transparent", color:C.muted,
              border:`1px solid ${C.border}`, borderRadius:6, padding:"4px 12px",
              cursor:"pointer", fontSize:13 }}>✕</button>
          </div>
        </div>
        <div style={{ overflowY:"auto", flex:1, padding:"12px 20px" }}>
          {errors.length === 0 ? (
            <div style={{ color:C.accent, textAlign:"center", padding:"40px 0", fontSize:14 }}>
              ✅ No errors — everything is running fine!
            </div>
          ) : [...errors].reverse().map((err, i) => (
            <div key={i} style={{ marginBottom:14, padding:"12px 14px",
              background:C.bg, border:`1px solid ${C.loss}33`, borderRadius:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", marginBottom:6 }}>
                <span style={{ fontSize:11, color:C.loss, fontWeight:700 }}>{err.source}</span>
                <span style={{ fontSize:11, color:C.muted }}>{err.time}</span>
              </div>
              <div style={{ fontSize:13, color:C.text, fontFamily:"'DM Mono',monospace",
                wordBreak:"break-all", lineHeight:1.6 }}>{err.message}</div>
              {err.stack && (
                <details style={{ marginTop:8 }}>
                  <summary style={{ fontSize:11, color:C.muted, cursor:"pointer" }}>Stack trace</summary>
                  <pre style={{ fontSize:10, color:C.muted, marginTop:6, overflowX:"auto",
                    whiteSpace:"pre-wrap", wordBreak:"break-all" }}>{err.stack}</pre>
                </details>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function App() {
  const [view, setView] = useState("calendar");
  const [navItem, setNavItem] = useState(null);
  const [menuOpen, setMenuOpen] = useState({});
  const [grpOpen, setGrpOpen] = useState({});
  const [showStart, setShowStart] = useState(true);
  const [linkOpen, setLinkOpen] = useState(false);
  const [installEvt, setInstallEvt] = useState(null);
  const [installHide, setInstallHide] = useState(() => { try { return !!localStorage.getItem("tj_install_dismissed"); } catch { return true; } });
  const pausedToast = useRef(false);
  const [notice, setNotice] = useState(null); // { kind: "welcome" | "news", seen }
  const [entries, setEntries] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const saveSettingsRef = useRef(null);
  const settingsSyncT = useRef(null);
  saveSettingsRef.current = saveSettings;
  setFuturesTable(settings.futuresContracts);
  setCustomPips(settings.customPipValues);
  setTradingDay(settings.tradingDay);
  setAccountCfg(settings.propAccounts);
  const settingsLive = useRef(settings); settingsLive.current = settings;
  const entriesLive = useRef([]); entriesLive.current = entries;
  useEffect(() => {
    const h = () => {
      const changed = {};
      entriesLive.current.forEach(e => {
        if (!e.imported || (e.tpPrice && e.slPrice)) return;
        const out = applyDefaultStops(e, settingsLive.current);
        if (out !== e) changed[e.id] = { ...out, updatedAt: new Date().toISOString() };
      });
      const ids = Object.keys(changed);
      if (!ids.length) { showToast("Nothing to fill"); return; }
      setEntries(prev => prev.map(e => changed[e.id] || e));
      if (_supaSettings.url && _supaSettings.key) ids.forEach(id => sbUpsert(changed[id]).catch(err => logError("Supabase fill defaults", err)));
      showToast(`✓ Filled defaults on ${ids.length} trade${ids.length === 1 ? "" : "s"}`);
    };
    window.addEventListener("tj-fill-defaults", h);
    return () => window.removeEventListener("tj-fill-defaults", h);
  }, []);
  useEffect(() => {
    const h = ev => {
      const name = String(ev.detail || "").trim();
      if (!name) return;
      setSettings(prev => {
        const cur = (prev.mistakeTags && prev.mistakeTags.length) ? prev.mistakeTags : WRONG_CHIPS;
        if (cur.includes(name)) return prev;
        const next = { ...prev, mistakeTags: [...cur, name], retiredTags: (prev.retiredTags || []).filter(t => t !== name) };
        setTimeout(() => saveSettingsRef.current && saveSettingsRef.current(next), 0);
        return next;
      });
    };
    window.addEventListener("tj-add-tag", h);
    return () => window.removeEventListener("tj-add-tag", h);
  }, []);
  const [candleCache, setCandleCache] = useState({}); // { "INSTRUMENT_YYYY-MM-DD": { m1, m5, m15, h1 } }
  const candleCacheRef = useRef({});
  const [filterDay, setFilterDay] = useState(null);
  const [logNeeds, setLogNeeds] = useState(false);
  const [calAcctKeep, setCalAcctKeep] = useState("all");   // the account picked on the calendar, kept when you open a day
  const [logAcctKeep, setLogAcctKeep] = useState("all");
  const [analyticsFilter, setAnalyticsFilter] = useState(null); // { label, ids }
  const [planViewerOpen, setPlanViewerOpen] = useState(false);
  const [weekModal, setWeekModal] = useState(null);
  const [showImportMenu, setShowImportMenu] = useState(false);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [showTvImport, setShowTvImport] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [errorLog, setErrorLog] = useState([]);
  const [showErrorLog, setShowErrorLog] = useState(false);
  useEffect(() => { const f = () => setShowErrorLog(true); window.addEventListener("tj-errorlog", f); return () => window.removeEventListener("tj-errorlog", f); }, []);
  const [syncStatus, setSyncStatus] = useState("idle"); // idle | syncing | ok | error
  // The red dot counts only errors that happened after the list was last opened (or a sync problem that is still happening)
  const [errSeenAt, setErrSeenAt] = useState(0);
  useEffect(() => { if (showErrorLog) setErrSeenAt(Date.now()); }, [showErrorLog, errorLog.length]);
  const unseenErrs = errorLog.filter(e => (e.at || 0) > errSeenAt).length + (syncStatus === "error" ? 1 : 0);
  const [toast, setToast] = useState(null);

  function showToast(msg, isError = false) {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), Math.min(14000, (isError ? 6000 : 3000) + String(msg).length * 40));
  }

  // Messages sent from anywhere in the app (replaces alert() popups)
  useEffect(() => {
    const onToast = e => showToast(e.detail.msg, e.detail.isError);
    window.addEventListener("tj-toast", onToast);
    return () => window.removeEventListener("tj-toast", onToast);
  }, []);

  // Window size (menu on top for a wide window, bottom tab bar for a narrow one) and color theme
  const phone = useMedia("(max-width: 900px)");
  const compact = useMedia("(max-width: 1100px)");
  const [theme, setTheme] = useState(() => resolveTheme());
  const [, setThemeTick] = useState(0); // lets the Appearance buttons update even when the resolved theme is the same
  useEffect(() => {
    const on = () => { setTheme(resolveTheme()); setThemeTick(t => t + 1); };
    window.addEventListener("tj-theme", on);
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    const sys = () => { if (themeChoice() === "system") { applyTheme(); on(); } };
    mq?.addEventListener?.("change", sys);
    return () => { window.removeEventListener("tj-theme", on); mq?.removeEventListener?.("change", sys); };
  }, []);

  // Self-update status from the desktop app (Update ready · Restart)
  const [updateInfo, setUpdateInfo] = useState({ state: "idle" });
  useEffect(() => {
    if (!IS_ELECTRON || !window.electronAPI?.onUpdateStatus) return;
    window.electronAPI.updateGetStatus?.().then(s => s && setUpdateInfo(s)).catch(() => {});
    return window.electronAPI.onUpdateStatus(setUpdateInfo);
  }, []);

  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = `@keyframes fadeInUp { from { opacity: 0; transform: translateX(-50%) translateY(12px); } to { opacity: 1; transform: translateX(-50%) translateY(0); } }`;
    document.head.appendChild(style);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        if (IS_ELECTRON) {
          const e = await window.electronAPI.storageGet();
          if (Array.isArray(e)) setEntries(e);
          const s = await window.electronAPI.settingsGet();
          if (s) {
            setSettings(prev => ({ ...prev, ...s }));
            _supaSettings = { url: s.supabaseUrl || "", key: s.supabaseKey || "", session: s.supabaseSession || null };
          }
          // Load candle cache
          if (window.electronAPI.candleCacheGet) {
            const cc = await window.electronAPI.candleCacheGet();
            if (cc && typeof cc === "object") { _candleCache = cc; setCandleCache(cc); candleCacheRef.current = cc; }
          }
        } else {
          const r = await window.storage.get(STORAGE_KEY, SHARED);
          if (r) setEntries(JSON.parse(r.value));
          const s = await window.storage.get(SETTINGS_KEY, SHARED);
          if (s) {
            const parsed = JSON.parse(s.value);
            setSettings(prev => ({ ...prev, ...parsed }));
            _supaSettings = { url: parsed.supabaseUrl || "", key: parsed.supabaseKey || "", session: parsed.supabaseSession || null };
          }
        }
      } catch (err) { logError("Storage Load", err); }
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (!loaded) return;
    if (IS_ELECTRON) window.electronAPI.storageSet(entries).catch(()=>{});
    else window.storage.set(STORAGE_KEY, JSON.stringify(entries), SHARED).catch(()=>{});
  }, [entries, loaded]);

  // ── Cloud sync (newest edit wins, deletes stay deleted; see sync.js) ──
  const syncBusy = useRef(false), resyncSoon = useRef(false), lastSyncAt = useRef(0), lightToast = useRef(false), lastActive = useRef(Date.now());
  const [lastSyncState, setLastSyncState] = useState(0);
  async function syncNow(manual) {
    if (!supaReady()) { if (manual) showToast("Add your Supabase address and key in Settings, Cloud Sync", true); return; }
    if (!_supaSettings.session) { setSyncStatus("signin"); if (manual) showToast("Sign in first: Settings, Cloud Sync, Your sign in", true); return; }
    if (syncBusy.current) { resyncSoon.current = true; return; }       // busy: run again right after
    syncBusy.current = true; setSyncStatus("syncing");
    let readIds = [];
    const full = !!_supaSettings.full, pullState = full ? null : ((settingsLive.current.syncState || {}).pull || null);
    const mkCtx = () => ({ ...supaCtx(), pull: pullState, full, rowState: rowStateGet() });      // light sync: only ask the cloud for what changed since last time
    try {
      let snap = null;
      const r = await Sync.runSync(mkCtx(), { readLocal: () => {
        snap = entriesLive.current; const st = settingsLive.current;
        readIds = ((st.syncState && st.syncState.deleted) || []).map(d => String(d.id));
        return { entries: snap, settings: st, deletedLog: (st.syncState && st.syncState.deleted) || [] };
      } });
      if (entriesLive.current === snap) {
        const next = r.entries.map(normaliseEntry);
        const same = next.length === snap.length && next.every((e, i) => e === snap[i]);
        if (!same) { fromSync.current = true; setEntries(next); }
      } else resyncSoon.current = true;              // you edited while syncing: run again in a moment
      const patch = {};
      if (r.settings) Object.assign(patch, r.settings);
      if (r.settingsStamp) patch.settingsUpdatedAt = r.settingsStamp;
      {
        const cur = settingsLive.current.syncState || {};
        const gone = new Set(readIds);
        patch.syncState = { ...cur, seen: cur.seen || (r.summary.settings !== "none" && r.summary.settings !== "conflict") || !!r.settingsStamp, deleted: (cur.deleted || []).filter(d => !gone.has(String(d.id))) };   // seen = this device has exchanged settings with the cloud once
        if (r.summary.pull) patch.syncState.pull = r.summary.pull;          // where to continue from next time
        else if (r.summary.lightSync === false) delete patch.syncState.pull;
      }
      if (Object.keys(patch).length) saveSettingsQuiet(patch);
      try {                                                    // daily debriefs: newest edit per day wins
        const local = {};
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("debrief_")) { try { local[k.slice(8)] = JSON.parse(localStorage.getItem(k)); } catch {} } }
        const dr = await Sync.syncDebriefs(mkCtx(), local);
        if (dr && dr.changedLocal.length) {
          dr.changedLocal.forEach(d => { try { localStorage.setItem("debrief_" + d, JSON.stringify(dr.merged[d])); } catch {} });
          window.dispatchEvent(new Event("tj-debrief-synced"));
        }
      } catch (e) { logError("Debrief sync", e); }
      try {                                                    // coaching profile, weekly AI reviews and saved trade reviews: newest copy wins
        const local = {}, get = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
        const ps = get("psychology_profile"); if (ps) local.psych = ps;
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i); if (!k) continue;
          if (k.startsWith("wkreview_")) { const v = get(k); if (v) local["wk:" + k.slice(9)] = v; }
          else if (k.startsWith("sugg_")) { const v = get(k); if (v) local["sg:" + k.slice(5)] = v; }
        }
        const ex = await Sync.syncDebriefs(mkCtx(), local, "extras", Sync.extrasAt);
        if (ex && ex.changedLocal.length) {
          ex.changedLocal.forEach(k => {
            const key = k === "psych" ? "psychology_profile" : k.startsWith("wk:") ? "wkreview_" + k.slice(3) : k.startsWith("sg:") ? "sugg_" + k.slice(3) : null;
            if (key) try { localStorage.setItem(key, JSON.stringify(ex.merged[k])); } catch {}
          });
          window.dispatchEvent(new Event("tj-debrief-synced"));
        }
      } catch (e) { logError("Extras sync", e); }
      lastSyncAt.current = Date.now(); setLastSyncState(lastSyncAt.current); pausedToast.current = false;
      rowStateSave();
      setSyncStatus("ok");
      const sm = r.summary;
      if (sm.lightSync === false && !lightToast.current) { lightToast.current = true; showToast("Your Supabase project needs a one-time update so syncing uses far less data. Open the Guide, Cloud Sync, and run the setup SQL again.", true); }
      if (sm.warnings.length) showToast("Sync note: " + sm.warnings[0], true);
      else if (sm.adopted) showToast(`✓ This device now matches the cloud (${sm.pulled} trades${sm.dropped ? `, ${sm.dropped} local-only removed` : ""}, ${sm.shotsUp || 0} screenshots uploaded)`);
      else if (sm.settings === "conflict" && manual) showToast("Trades synced. Settings were NOT compared: this device and the cloud both have settings. In Settings, Cloud Sync, use \"Use this device's settings everywhere\" if this is the right device.", true);
      else if (manual || sm.pulled || sm.deleted) {
        const si = sm.settingsInfo, tm = v => { const d = new Date(v); return isNaN(d) ? "none" : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }); };
        const setTxt = sm.settings === "pushed" ? "settings SENT to the cloud" : sm.settings === "pulled" ? "settings RECEIVED from the cloud" : si ? `settings already match (this device ${tm(si.local)}, cloud ${tm(si.cloud)})` : "";
        showToast(`✓ Synced (${sm.pushed} trades sent, ${sm.pulled} received${sm.deleted ? `, ${sm.deleted} deleted elsewhere` : ""})${setTxt ? " · " + setTxt : ""}`);
      }
    } catch (err) {
      logError("Supabase Sync", err); setSyncStatus("error");
      const em = String(err.message || err);
      const friendly = friendlySyncProblem(em, navigator.onLine);
      if (friendly) { if (manual || !pausedToast.current) { showToast(friendly, true); if (!manual) pausedToast.current = true; } }
      else if (manual) showToast(/42501|row-level security|permission denied|JWT/i.test(em) ? "Not signed in (or sign-in expired). Open Settings, Cloud Sync and sign in again." : "Sync problem: " + em.slice(0, 180), true);
    } finally {
      syncBusy.current = false;
      if (resyncSoon.current) { resyncSoon.current = false; setTimeout(() => syncNowRef.current(false), 1500); }
    }
  }
  const syncNowRef = useRef(syncNow); syncNowRef.current = syncNow;
  const fromSync = useRef(false);
  // Any edit, save or delete you make is sent a few seconds later, so the other devices can pick it up.
  useEffect(() => {
    if (!loaded) return;
    if (fromSync.current) { fromSync.current = false; return; }       // this change came from a sync: do not sync again
    const t = setTimeout(() => syncNowRef.current(false), 4000);
    return () => clearTimeout(t);
  }, [entries, loaded]);
  useEffect(() => {                                   // Windows app: keep a copy of debriefs/profile/reviews in the app folder so restore points include them
    if (!loaded || !IS_ELECTRON || !window.electronAPI?.extrasGet) return;
    let timer = null, last = "", dead = false;
    const flush = () => { try { const s = JSON.stringify(collectExtras(localStorage)); if (s !== last) { last = s; window.electronAPI.extrasSet(JSON.parse(s)); } } catch {} };
    (async () => {
      try {
        const { data, restored } = await window.electronAPI.extrasGet();
        if (data && restored) { applyExtras(localStorage, data, "replace"); window.dispatchEvent(new Event("tj-debrief-synced")); await window.electronAPI.extrasAck(); }
        else if (data) applyExtras(localStorage, data, "newer");   // fills in anything this device lost
      } catch {}
      if (!dead) { flush(); timer = setInterval(flush, 5000); }
    })();
    return () => { dead = true; clearInterval(timer); };
  }, [loaded]);
  useEffect(() => {
    if (!loaded) return;
    let t = null;
    const onDeb = () => { clearTimeout(t); t = setTimeout(() => syncNowRef.current(false), 5000); };
    window.addEventListener("tj-debrief-saved", onDeb);
    return () => { clearTimeout(t); window.removeEventListener("tj-debrief-saved", onDeb); };
  }, [loaded]);
  useEffect(() => {
    if (!loaded) return;
    const first = setTimeout(() => syncNowRef.current(false), 600);
    const act = () => { lastActive.current = Date.now(); };
    ["mousemove", "keydown", "touchstart", "click"].forEach(ev => window.addEventListener(ev, act, { passive: true }));
    // Every 2 minutes while you are using the app; every 15 minutes when it is minimized or you have been away for 10 minutes. Coming back syncs at once.
    const iv = setInterval(() => {
      const quiet = document.hidden || Date.now() - lastActive.current > 10 * 60 * 1000;
      if (quiet && Date.now() - lastSyncAt.current < 15 * 60 * 1000) return;
      syncNowRef.current(false);
    }, 2 * 60 * 1000);
    const onFocus = () => { lastActive.current = Date.now(); if (Date.now() - lastSyncAt.current > 20000) syncNowRef.current(false); };
    const onVisible = () => { if (document.visibilityState === "visible") onFocus(); };      // phones do not fire "focus" when you switch back to the app
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(first); clearInterval(iv); ["mousemove", "keydown", "touchstart", "click"].forEach(ev => window.removeEventListener(ev, act)); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onVisible); };
  }, [loaded]);
  // Link this phone: the code holds the project address, the public key and a sign-in for this device only
  async function linkFromCode(text) {
    const d = decodeLink(text);
    if (!d) throw new Error("That is not a link from your Trading Journal.");
    _supaSettings = { url: d.url, key: d.anon, session: d.session };
    saveSettingsQuiet({ supabaseUrl: d.url, supabaseKey: d.anon, supabaseSession: d.session });
    setLinkOpen(false);
    showToast("✓ Phone linked. Syncing…");
    setTimeout(() => syncNowRef.current(true), 300);
  }
  async function supaSignIn(email, password, url, anon) {
    const session = await Sync.signIn(String(url || "").replace(/\/+$/, ""), anon, email, password);   // throws a plain message on failure
    _supaSettings = { url: url, key: anon, session };
    saveSettingsQuiet({ supabaseUrl: url, supabaseKey: anon, supabaseSession: session });
    setTimeout(() => syncNowRef.current(true), 200);
  }
  async function pushMySettings() {
    if (!window.confirm("Use THIS device's settings (accounts, dollars per point, chart links, rules) for all your devices? Other devices will take these on their next sync. The cloud keeps one undo copy of what it replaces.")) return;
    _supaSettings.forceSettings = true;
    try { await syncNow(true); } finally { _supaSettings.forceSettings = false; }
  }
  async function fullCheckNow() {
    _supaSettings.full = true;          // one sync that downloads everything, to double-check nothing was missed
    try { await syncNow(true); } finally { _supaSettings.full = false; }
  }
  async function adoptCloudNow() {
    if (!window.confirm("Make THIS device match the cloud?\n\nTrades and settings are replaced by the cloud's. The only thing kept from this device is your screenshots on trades the cloud already has (they are uploaded). Trades that exist only on this device are removed from it.\n\nMake a Backup first if you have not.")) return;
    _supaSettings.adopt = true;
    try { await syncNow(true); } finally { _supaSettings.adopt = false; }
  }
  async function pullCloudSettings() {
    if (!window.confirm("Replace THIS device's settings (accounts, fees, rules, chart links) with the ones saved in the cloud? Your trades are not affected. The desktop app keeps a safety copy of the settings it replaces.")) return;
    _supaSettings.forceSettings = "pull";
    try { await syncNow(true); } finally { _supaSettings.forceSettings = false; }
  }
  function supaSignOut() { _supaSettings.session = null; saveSettingsQuiet({ supabaseSession: null }); setSyncStatus("idle"); showToast("Signed out of cloud sync"); }
  _supaOnSession = s => saveSettingsQuiet({ supabaseSession: s });

  // Settings screens send back a whole copy; the sign-in session and the pending-deletes list must always come from the live copy.
  function saveSettings(s) {
    saveSettingsRef.current = saveSettings;
    const cur = settingsLive.current || {};
    const changed = JSON.stringify(Sync.syncableSettings(s)) !== JSON.stringify(Sync.syncableSettings(cur));   // typing a key or password is not a settings change
    persistSettings({ ...s, supabaseSession: cur.supabaseSession || null, syncState: cur.syncState, settingsUpdatedAt: changed ? new Date().toISOString() : cur.settingsUpdatedAt });
    if (changed) { clearTimeout(settingsSyncT.current); settingsSyncT.current = setTimeout(() => { try { syncNowRef.current && syncNowRef.current(false); } catch {} }, 4000); }   // a settings change goes to the cloud within seconds
  }
  function saveSettingsQuiet(patch) { persistSettings({ ...settingsLive.current, ...patch }); }   // internal changes: no edit stamp
  function persistSettings(s) {
    settingsLive.current = s;
    setSettings(s);
    _supaSettings = { url: s.supabaseUrl || "", key: s.supabaseKey || "", session: s.supabaseSession || null };
    const { tradingPlanText, ...settingsWithoutPDF } = s;
    if (IS_ELECTRON) {
      window.electronAPI.settingsSet(s).catch(()=>{});
      if (tradingPlanText) window.electronAPI.tradingPlanSet(tradingPlanText).catch(()=>{});
      else window.electronAPI.tradingPlanSet(null).catch(()=>{});
    } else {
      window.storage.set(SETTINGS_KEY, JSON.stringify(settingsWithoutPDF), SHARED).catch(()=>{});
      if (tradingPlanText) window.storage.set(PDF_KEY, tradingPlanText, SHARED).catch(()=>{});
      else window.storage.delete(PDF_KEY, SHARED).catch(()=>{});
    }
  }

  function saveSettingsWithAlert(s) {
    try {
      saveSettings(s);
    } catch(e) {
      console.error('saveSettings error:', e);
    }
    showToast(s.tradingPlanText ? "✓ Settings saved — plan updated" : "✓ Settings saved");
  }

  // Move trades from an account tag that no longer exists onto a current account.
  function retagAccount(fromId, toId) {
    if (!toId || fromId === toId) return 0;
    const now = new Date().toISOString(); let n = 0;
    setEntries(prev => prev.map(e => { if (String(e.accountId) === String(fromId)) { n++; return { ...e, accountId: toId, updatedAt: now }; } return e; }));
    const cur = settingsLive.current || {};
    const am = {}; Object.entries(cur.accountMap || {}).forEach(([k, v]) => { am[k] = v === fromId ? toId : v; });
    saveSettings({ ...cur, accountMap: am, lastAccountId: cur.lastAccountId === fromId ? toId : cur.lastAccountId });
    showToast("✓ Trades attached to the account");
    return n;
  }
  // Accounts made before "market" existed get it filled in once (guessed from their trades), so it stays fixed from then on.
  useEffect(() => {
    if (!loaded) return;
    const cur = settingsLive.current || {};
    const accts = cur.propAccounts || [];
    if (!accts.some(a => a.kind && !a.market && !a.fresh)) return;
    saveSettings({ ...cur, propAccounts: accts.map(a => (a.kind && !a.market && !a.fresh) ? { ...a, market: acctMarket(a, entries) } : a) });
  }, [loaded]);
  // Keep every saved trade on the session hours (from its entry time, Eastern). Trades already right are left alone, so this settles after one pass.
  useEffect(() => {
    if (!loaded) return;
    const to = {};
    entries.forEach(e => { const ns = sessionFromTime(e.dateTime); if (ns && ns !== (e.session || "")) to[e.id] = ns; });
    const n = Object.keys(to).length;
    if (!n) return;
    const now = new Date().toISOString();
    setEntries(prev => prev.map(e => to[e.id] ? { ...e, session: to[e.id], updatedAt: now } : e));
    showToast(`✓ ${n} trade${n === 1 ? "" : "s"} moved to the new session hours`);
  }, [loaded, entries]);
  function restoreBackup(restoredEntries) {
    setEntries(restoredEntries);               // the caller has already stamped restored trades as fresh edits
    window.storage.set(STORAGE_KEY, JSON.stringify(restoredEntries), SHARED).catch(()=>{});
  }

  // Fetch and cache candles for a trade's instrument/date in the background
  async function fetchAndCacheCandles(instrument, dateTime) {
    if (!IS_ELECTRON || !window.electronAPI?.fetchCandlesForDay) return;
    const date = (dateTime || "").slice(0, 10);
    if (!date || !instrument) return;
    const apiKey = settings.oandaApiKey;
    if (!apiKey) return; // no key set — skip silently
    const cacheKey = `${instrument}_${date}`;
    if (candleCacheRef.current[cacheKey]) return;
    try {
      const candles = await window.electronAPI.fetchCandlesForDay({ instrument, date, apiKey });
      if (candles && (candles.m1?.length || candles.m5?.length)) {
        const updated = { ...candleCacheRef.current, [cacheKey]: candles };
        candleCacheRef.current = updated;
        _candleCache = updated;
        setCandleCache(updated);
        window.electronAPI.candleCacheSet(updated).catch(() => {});
      }
    } catch (err) {
      logError("Candle Cache", err);
    }
  }

  function saveEntry(e) {
    { const warn = priceLooksOff(e, entries); if (warn && !window.confirm(warn)) return; }
    // Snapshot current rules at save time so future settings changes don't affect this trade
    const fut = futureInfo(e.instrument);
    const entryWithRules = {
      ...e,
      contract: e.contract || (fut ? frontContract(fut.sym, e.dateTime) : "") || e.contract,
      snapshotRules: settings.disciplineRules ? [...settings.disciplineRules] : [],
      updatedAt: new Date().toISOString(),
    };
    setEntries(p => [...p, entryWithRules]);
    if (e.accountId && e.accountId !== settings.lastAccountId) saveSettings({ ...settings, lastAccountId: e.accountId });
    setView("calendar");
    fetchAndCacheCandles(e.instrument, e.dateTime);
    if (_supaSettings.url && _supaSettings.key) {
      setSyncStatus("syncing");
      sbUpsert(entryWithRules).then(() => setSyncStatus("ok")).catch(err => { logError("Supabase Save", err); setSyncStatus("error"); });
    }
  }
  function updateEntry(updated) {
    { const was = entries.find(e => e.id === updated.id); if (updated.timeIsClose && was && was.dateTime !== updated.dateTime) updated = { ...updated, timeIsClose: false }; }   // you changed the time: it is no longer the close time
    { const warn = priceLooksOff(updated, entries); if (warn && !window.confirm(warn)) return; }
    // Preserve snapshotRules on edit — don't overwrite with current settings
    if (!updated.contract && futureInfo(updated.instrument)) updated = { ...updated, contract: frontContract(futureInfo(updated.instrument).sym, updated.dateTime) || updated.contract };
    const withRules = { ...(updated.snapshotRules ? updated : {
      ...updated,
      snapshotRules: settings.disciplineRules ? [...settings.disciplineRules] : [],
    }), updatedAt: new Date().toISOString() };
    setEntries(p => p.map(e => e.id === withRules.id ? withRules : e));
    setEditingEntry(null);
    setView("log");
    if (_supaSettings.url && _supaSettings.key) {
      setSyncStatus("syncing");
      sbUpsert(withRules).then(() => setSyncStatus("ok")).catch(err => { logError("Supabase Update", err); setSyncStatus("error"); });
    }
  }
  function logError(source, err) {
    setErrorLog(prev => [...prev.slice(-49), {
      time: new Date().toLocaleTimeString(),
      at: Date.now(),
      source,
      message: err?.message || String(err),
      stack: err?.stack || "",
    }]);
  }
  function deleteEntry(id) {
    setEntries(p => p.filter(e => e.id !== id));
    { const cur = settingsLive.current.syncState || {};                      // remember the delete until the cloud has been told
      saveSettingsQuiet({ syncState: { ...cur, deleted: [...(cur.deleted || []).filter(d => String(d.id) !== String(id)), { id, at: new Date().toISOString() }] } }); }
    if (_supaSettings.url && _supaSettings.key) {
      setSyncStatus("syncing");
      sbDelete(id).then(() => setSyncStatus("ok")).catch(err => { logError("Supabase Delete", err); setSyncStatus("error"); });
    }
  }

  function deleteEntries(ids) {
    const gone = new Set(ids.map(String));
    if (!gone.size) return;
    setEntries(p => p.filter(e => !gone.has(String(e.id))));
    { const cur = settingsLive.current.syncState || {}; const at = new Date().toISOString();
      saveSettingsQuiet({ syncState: { ...cur, deleted: [...(cur.deleted || []).filter(d => !gone.has(String(d.id))), ...ids.map(id => ({ id, at }))] } }); }
    if (_supaSettings.url && _supaSettings.key) {
      setSyncStatus("syncing");
      Promise.all(ids.map(id => sbDelete(id))).then(() => setSyncStatus("ok")).catch(err => { logError("Supabase Delete", err); setSyncStatus("error"); });
    }
  }

  async function handleImport(e) {
    if (IS_ELECTRON) {
      try {
        const results = await window.electronAPI.importJSON();
        const all = results.flatMap(r => Array.isArray(r) ? r : (r.entries || []));
        if (all.length) setEntries(prev => {
          const ids = new Set(prev.map(x => x.id));
          return [...prev, ...all.filter(x => !ids.has(x.id))].map(normaliseEntry);
        });
      } catch(err) { logError("Import", err); }
      return;
    }
    const files = Array.from(e?.target?.files || []);
    if (!files.length) return;
    const texts = await Promise.all(files.map(f => f.text()));
    const all = texts.flatMap(t => { try { const p = JSON.parse(t); return Array.isArray(p) ? p : (p.entries||[]); } catch { return []; } });
    if (all.length) setEntries(prev => {
      const ids = new Set(prev.map(x => x.id));
      return [...prev, ...all.filter(x => !ids.has(x.id))].map(normaliseEntry);
    });
  }

  function normaliseEntry(entry) {
    if (!entry.id) entry.id = Date.now().toString() + Math.random();
    if (entry.data && typeof entry.data === "object" && !Array.isArray(entry.data)) delete entry.data;    // an old nested copy of the trade (with pictures inside) is never kept
    if (!entry.screenshots) entry.screenshots = TIMEFRAMES.map(label => ({ label, data: null }));
    entry.direction      = entry.direction      || "";
    entry.tpPrice        = entry.tpPrice        || "";
    entry.slPrice        = entry.slPrice        || "";
    entry.riskPips       = entry.riskPips       || "";
    entry.rrRatio        = entry.rrRatio        || "";
    entry.priceContinued = entry.priceContinued || "";
    entry.entryType      = entry.entryType      || "";
    entry.confluenceChecklist = entry.confluenceChecklist || {};
    entry.lotSize        = entry.lotSize        || "";
    entry.linkedTradeId  = entry.linkedTradeId  || "";
    // tzOffset: only set for legacy entries that don't have it — use current machine's offset
    if (entry.tzOffset === undefined || entry.tzOffset === null) {
      entry.tzOffset = -new Date().getTimezoneOffset();
    }
    return entry;
  }

  function addEntries(newEntries) {
    let imported = 0, skipped = 0;
    setEntries(prev => {
      const existing = new Set(prev.map(e => e.id));
      const toAdd = newEntries.filter(e => {
        if (!e) return false;
        if (existing.has(e.id)) { skipped++; return false; }
        imported++;
        return true;
      });
      return [...prev, ...toAdd];
    });
    setView("log");
    setTimeout(() => {
      const parts = [];
      if (imported) parts.push(`✓ ${imported} trade${imported > 1 ? "s" : ""} imported`);
      if (skipped) parts.push(`${skipped} already existed`);
      if (parts.length) notify(parts.join(" · "));
    }, 100);
  }

  function handlePasteImport(text) {
    try {
      const cleaned = text.trim().replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
      const parsed = JSON.parse(cleaned);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      if (!arr.length || !arr[0].instrument) {
        notify("✗ Couldn't read the trade — make sure you copied the full JSON.");
        return false;
      }
      addEntries(arr.map(e => normaliseEntry({...e})));
      return true;
    } catch(err) {
      notify("✗ Invalid JSON — " + err.message);
      return false;
    }
  }

  const SIDE_W = 200;
  const limWarn = useMemo(() => { try { return computeLimitWarnings(entries, settings); } catch { return []; } }, [entries, settings]);
  const acctLevel = name => { const w = limWarn.filter(x => x.name === name); return w.some(x => x.level === "red") ? "red" : w.length ? "yellow" : "ok"; };
  const goNav = (v, key) => {
    const d = { view: v, key: key || null, n: Date.now(), t: Date.now() };
    window.__tjNav = d; setNavItem(d); setView(v);
    if (v !== "log") setFilterDay(null);
    setTimeout(() => { try { window.dispatchEvent(new CustomEvent("tj-nav", { detail: d })); } catch {} if (key && key.startsWith("acct:")) { const el = document.getElementById("acct-" + key.slice(5)); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); } }, 120);
  };
  const MENU_SUB = {
    analytics: [
      ["Performance", [["overview", "Overview"], ["pnl", "P&L Curve"], ["monthly", "Monthly"], ["edge", "Edge Check"]]],
      ["When and where", [["sessions", "Sessions"], ["timeofday", "Time of Day"], ["winloss", "Win / Loss"]]],
      ["Quality", [["setups", "Setups"], ["grades", "Setup Grades"], ["rscore", "R & Score"], ["rules", "Rule Following"]]],
      ["Behavior", [["mistakes", "Mistakes"], ["tilt", "Tilt"], ["debriefs", "Debrief vs Results"]]],
    ],
    settings: [
      ["Trading setup", [["Trading Accounts", "Trading Accounts"], ["Futures Contracts", "Futures Contracts"], ["Default lot sizes", "Default lot sizes"], ["Dollars per point", "Dollars per point"], ["Default SL and TP", "Default SL and TP"]]],
      ["Your rules", [["Trading Plan", "Trading Plan"], ["Confluences", "Confluences"], ["Discipline Rules", "Discipline Rules"], ["Mistake Tags", "Mistake Tags"], ["Right Tags", "Right Tags"], ["Setup Grade Descriptions", "Grade Descriptions"], ["Daily & Weekly Goals", "Daily & Weekly Goals"]]],
      ["Quick picks and replay", [["Exit & Debrief Quick Picks", "Exit & Debrief Quick Picks"], ["Chart URLs", "Chart URLs for Replay"], ["Trade Replay", "Trade Replay"]]],
      ["Connections", [["Cloud Sync", "Cloud Sync"], ["AI Provider", "AI Provider"]]],
      ["This app", [["First-use tips", "First-use tips"], ["Start Screen", "Start Screen"], ["Appearance", "Appearance"], ["Sessions", "Sessions"], ["Errors", "Errors"], ["Backup & Restore", "Backup & Restore"]]],
    ],
    instructions: [
      [null, [["start", "Getting Started"], ["phone", "Phone App"], ["cloud", "Cloud Sync"], ["tips", "Tips & Backups"], ["glossary", "Glossary"], ["news", "What's new"]]],
    ],
  };
  const NAV_TABS = [
    ["calendar",     "📅", "Calendar"],
    ["log",          "📋", "Log"],
    ["analytics",    "📊", "Analytics"],
    ["accounts",     "🏦", "Accounts"],
    ["psychology",   "🧠", "Psychology"],
    ["settings",     "⚙️", "Settings"],
    ["instructions", "📖", "Guide"],
  ];

  // A link opened on the phone (#link=...) signs this phone in, then the address is cleaned up
  useEffect(() => {
    if (!loaded) return;
    const h = window.location.hash || "";
    if (h.startsWith("#link=")) {
      const code = h;
      try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch {}
      linkFromCode(code).catch(e => showToast(String(e.message || e), true));
    }
  }, [loaded]);
  useEffect(() => {
    const f = e => { e.preventDefault(); setInstallEvt(e); };
    window.addEventListener("beforeinstallprompt", f);
    return () => window.removeEventListener("beforeinstallprompt", f);
  }, []);
  // First launch shows the welcome card. After an update, a short What's new card. Remembered per device.
  useEffect(() => {
    if (!loaded || APP_VERSION === "dev") return;
    let seen = null;
    try { seen = localStorage.getItem("tj_seen_version"); } catch { return; }
    if (seen === APP_VERSION) return;
    const isNew = !seen && entries.length === 0 && !(settings.propAccounts || []).length;
    if (isNew) setNotice({ kind: "welcome", seen: "0" });
    else if (!newer(RELEASES[0].v, seen || "1.3.43")) { try { localStorage.setItem("tj_seen_version", APP_VERSION); } catch {} }
    else setNotice({ kind: "news", seen: seen || "1.3.43" });
  }, [loaded]);
  useEffect(() => {
    const f = () => setNotice({ kind: "welcome", seen: "0" });
    window.addEventListener("tj-show-welcome", f);
    return () => window.removeEventListener("tj-show-welcome", f);
  }, []);
  const closeNotice = () => { try { localStorage.setItem("tj_seen_version", APP_VERSION); } catch {} setNotice(null); };

  return (
    <div data-theme={theme} style={{
      background: C.bg, minHeight: "100vh", color: C.text,
      fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
      paddingBottom: phone && view !== "new" && view !== "edit" ? "calc(72px + env(safe-area-inset-bottom, 0px))" : 0, // room for the bottom tab bar
    }}>
      {!IS_ELECTRON && phone && !installHide && !(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) && !window.navigator.standalone && (installEvt || /iPhone|iPad|iPod/i.test(navigator.userAgent)) && (
        <div style={{ background: C.accentDim, borderBottom: `1px solid ${C.accent}44`, padding: "10px 14px", fontSize: 12, lineHeight: 1.5, display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ flex: 1 }}>{installEvt ? "Install this app on your phone so it opens like a normal app." : "Install this app: tap the Share button, then Add to Home Screen."}</div>
          {installEvt && <button onClick={() => { installEvt.prompt(); setInstallEvt(null); }} style={{ background: C.accent, color: C.onAccent, border: "none", borderRadius: 8, padding: "7px 12px", fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Install</button>}
          <button onClick={() => { try { localStorage.setItem("tj_install_dismissed", "1"); } catch {} setInstallHide(true); }} style={{ background: "transparent", border: "none", color: C.muted, fontSize: 18, cursor: "pointer" }} aria-label="Close">×</button>
        </div>
      )}
      {linkOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ background: C.panel, color: C.text, border: `1px solid ${C.border}`, borderRadius: 14, maxWidth: 440, width: "100%", maxHeight: "86vh", overflowY: "auto", padding: 22 }}>
            <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Link this phone to your cloud</div>
            <LinkPhone onCode={linkFromCode} onClose={() => setLinkOpen(false)} />
          </div>
        </div>
      )}
      {notice && !(showStart && settings.startScreen !== false) && <NoticeCard kind={notice.kind} seen={notice.seen} onClose={closeNotice} onGuide={() => goNav("instructions", "start")} onLink={!IS_ELECTRON && phone && !(settings.supabaseUrl && settings.supabaseKey) ? () => setLinkOpen(true) : null} />}
      {!loaded && <div aria-hidden="true" style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 9999 }} />}
      {showStart && loaded && settings.startScreen !== false && <StartScreen settings={settings} entries={entries} onOpen={() => setShowStart(false)} />}
      <style>{`
        *, *::before, *::after { box-sizing: border-box; }
        html, body, #root { margin: 0; padding: 0; background: ${C.bg}; }
        ::-webkit-scrollbar { width: 6px; height: 6px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${C.border}; border-radius: 3px; }
        ::-webkit-scrollbar-thumb:hover { background: ${C.muted}; }
        select option { background: ${C.panel}; color: ${C.text}; }
        .tj-nav::-webkit-scrollbar { display: none; }
        /* iPhone zooms into any text box smaller than 16px: stop that */
        @media (max-width: 900px) {
          input:not([type=checkbox]):not([type=radio]), select, textarea { font-size: 16px !important; }
          /* Button rows and card rows wrap instead of running off the side */
          html, body { overflow-x: clip; overscroll-behavior-x: none; }
          .tj-main { overflow-x: clip; }
          .tj-main > * { min-width: 0; max-width: 100%; }
          .tj-main [style*="display: flex"]:not(.no-wrap):not([style*="flex-direction: column"]) { flex-wrap: wrap; }
        }
      `}</style>
      <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js" crossOrigin="anonymous" />

      {/* Top Header — logo + action buttons only */}
      <div style={{
        borderBottom: `1px solid ${C.border}`, padding: phone ? "0 12px" : compact ? "0 14px" : "0 24px",
        display: "flex", alignItems: "center", justifyContent: "space-between", height: 54, gap: 12,
        position: "sticky", top: 0, background: C.panel, zIndex: 100,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: compact ? 10 : 18, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, whiteSpace: "nowrap", flexShrink: 0 }}>
            <span style={{ fontWeight: 800, fontSize: phone ? 14 : 16, letterSpacing: 0.2, whiteSpace: "nowrap", flexShrink: 1, minWidth: 0 }}><span style={{ color: C.accent }}>●</span> {phone ? "Journal" : "Trading Journal"}</span>
            {!phone && !compact && <span title="Version of the app that's open" style={{ fontSize: 10, fontWeight: 600, color: C.muted, fontFamily: "'DM Mono', monospace" }}>v{APP_VERSION}</span>}
            {!phone && IS_ELECTRON && updateInfo.state === "ready" && (
              <button onClick={() => window.electronAPI.updateInstall()} title="Installs the new version and reopens the app. Your data isn't touched." style={{
                marginLeft: 6, background: C.accent, color: C.onAccent, border: "none", borderRadius: 8, padding: "5px 10px",
                fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", alignSelf: "center",
              }}>Update {updateInfo.version ? `v${updateInfo.version} ` : ""}ready · Restart</button>
            )}
            {!phone && IS_ELECTRON && updateInfo.state === "downloading" && (
              <span style={{ marginLeft: 6, fontSize: 11, color: C.muted }}>Downloading update…</span>
            )}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {supaReady() && (
            <button onClick={() => syncNow(true)} title={lastSyncState ? `Last synced ${new Date(lastSyncState).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Click to sync now.` : "Click to sync now"} style={{
              fontSize: 11, padding: "4px 10px", borderRadius: 20, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
              background: syncStatus === "error" ? C.lossDim : C.accentDim,
              color: syncStatus === "error" ? C.loss : C.accent,
              border: `1px solid ${syncStatus === "error" ? C.loss + "33" : C.accent + "33"}`,
            }}>{phone ? (syncStatus === "syncing" ? "↻" : syncStatus === "error" ? "⚠ Sync" : syncStatus === "ok" ? "☁ ✓" : syncStatus === "signin" ? "☁ Sign in" : "☁ Sync") : (syncStatus === "syncing" ? "↻ Syncing…" : syncStatus === "error" ? "⚠ Sync error, tap to retry" : syncStatus === "ok" ? "☁ Synced" : syncStatus === "signin" ? "☁ Sign in to sync" : "☁ Sync")}</button>
          )}
          <button onClick={() => setShowImportMenu(m => !m)} style={{
            background: "transparent", color: C.accent, border: `1px solid ${C.accent}55`,
            borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 12,
            fontFamily: "'DM Sans', sans-serif", fontWeight: 600, whiteSpace: "nowrap",
          }}>↑ Import ▾</button>
          {showImportMenu && (
            <div onClick={() => setShowImportMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 150 }}>
              <div onClick={e => e.stopPropagation()} style={{
                position: "absolute", top: 54, right: 16,
                background: C.panel, border: `1px solid ${C.border}`,
                borderRadius: 10, overflow: "hidden", minWidth: 200, zIndex: 151,
                boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
              }}>
                <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 18px", cursor: "pointer", fontSize: 13, fontWeight: 600, color: C.text, borderBottom: `1px solid ${C.border}` }}
                  onMouseEnter={e => e.currentTarget.style.background = C.border}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  📂 Import JSON File
                  <input type="file" accept=".json,application/json" multiple style={{ display: "none" }} onChange={ev => { setShowImportMenu(false); handleImport(ev); }} />
                </label>
                <button onClick={() => { setShowImportMenu(false); setShowTvImport(true); }} style={{
                  display: "flex", alignItems: "center", gap: 10, width: "100%",
                  padding: "14px 18px", cursor: "pointer", fontSize: 13, fontWeight: 600,
                  color: C.text, background: "transparent", border: "none", fontFamily: "inherit", textAlign: "left",
                }}
                  onMouseEnter={e => e.currentTarget.style.background = C.border}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  📊 Broker CSV (any platform)
                </button>
                <button onClick={() => { setShowImportMenu(false); setShowPasteModal(true); }} style={{
                  display: "flex", alignItems: "center", gap: 10, width: "100%",
                  padding: "14px 18px", cursor: "pointer", fontSize: 13, fontWeight: 600,
                  color: C.text, background: "transparent", border: "none", fontFamily: "inherit", textAlign: "left",
                }}
                  onMouseEnter={e => e.currentTarget.style.background = C.border}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  📋 Paste JSON Text
                </button>
              </div>
            </div>
          )}
          <button onClick={() => setView("new")} style={{
            background: C.accent, color: C.onAccent, border: "none",
            borderRadius: 8, padding: "6px 14px", cursor: "pointer", fontSize: 13,
            fontFamily: "'DM Sans', sans-serif", fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0,
          }}>+ New</button>
        </div>
      </div>

      {/* Content */}
      {/* Side menu (desktop). The phone keeps its bottom bar. */}
      {!phone && (
        <nav className="tj-side" style={{ position: "fixed", left: 0, top: 54, bottom: 0, width: SIDE_W, background: C.panel, borderRight: `1px solid ${C.border}`, padding: "12px 8px", display: "flex", flexDirection: "column", gap: 2, overflowY: "auto", zIndex: 90 }}>
          {NAV_TABS.map(([v, , label]) => {
            const active = view === v;
            const hasSub = !!MENU_SUB[v] || v === "accounts";
            const open = hasSub && active && menuOpen[v] !== false;
            const subBtn = { display: "flex", alignItems: "center", gap: 8, textAlign: "left", background: "transparent", color: C.muted, border: "none", borderRadius: 6, padding: "6px 10px 6px 38px", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", width: "100%" };
            const dot = lv => <span style={{ width: 8, height: 8, borderRadius: 4, flexShrink: 0, background: lv === "red" ? C.loss : lv === "yellow" ? C.yellow : C.accent }} />;
            return (
              <div key={v}>
                <button onClick={() => {
                    if (v === "errors") { setShowErrorLog(true); return; }
                    if (hasSub && active) setMenuOpen(m => ({ ...m, [v]: m[v] === false }));
                    else { setMenuOpen(m => ({ ...m, [v]: true })); goNav(v, { analytics: "overview", instructions: "start", accounts: "acct:all" }[v] || null); if (v === "log" && !filterDay) setLogAcctKeep("all"); }
                  }}
                  style={{ display: "flex", alignItems: "center", gap: 10, textAlign: "left", background: active ? C.accentDim : "transparent", color: active ? C.accent : C.muted, border: "none", borderRadius: 8, width: "100%",
                    padding: "10px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap", fontFamily: "inherit" }}>
                  <span style={{ position: "relative", display: "flex" }}><NavIcon v={v} />
                    {v === "settings" && unseenErrs > 0 && <span style={{ position: "absolute", top: -3, right: -5, width: 8, height: 8, borderRadius: 4, background: C.loss }} />}
                  </span>
                  <span style={{ flex: 1 }}>{label}</span>
                  {hasSub && <span style={{ fontSize: 9, transition: "transform 0.15s", transform: open ? "rotate(180deg)" : "none" }}>▼</span>}
                </button>
                {open && MENU_SUB[v] && MENU_SUB[v].map(([g, items]) => {
                  const gk = v + ":" + g;
                  const hasCur = !!(navItem && navItem.view === v && items.some(([k]) => k === navItem.key));
                  const gOpen = !g || (grpOpen[gk] !== undefined ? grpOpen[gk] : hasCur);
                  return (
                    <div key={g || "x"} style={{ marginBottom: 2 }}>
                      {g && <button onClick={() => setGrpOpen(m => ({ ...m, [gk]: !gOpen }))} style={{ ...subBtn, fontWeight: 700, color: hasCur ? C.accent : C.text, justifyContent: "space-between", paddingLeft: 30 }}>
                        <span>{g}</span><span style={{ fontSize: 8, transition: "transform 0.15s", transform: gOpen ? "rotate(180deg)" : "none", color: C.muted }}>▼</span>
                      </button>}
                      {gOpen && items.map(([k, lbl]) => {
                        const cur = navItem && navItem.view === v && navItem.key === k;
                        return <button key={k} onClick={() => goNav(v, k)} style={{ ...subBtn, paddingLeft: g ? 46 : 38, color: cur ? C.accent : C.muted, background: cur ? C.accentDim : "transparent" }}>{lbl}</button>;
                      })}
                    </div>
                  );
                })}
                {open && v === "accounts" && (
                  <div style={{ marginBottom: 4 }}>
                    <button onClick={() => goNav("accounts", "acct:all")} style={{ ...subBtn, color: navItem && navItem.view === "accounts" && (!navItem.key || navItem.key === "acct:all") ? C.accent : C.muted, background: navItem && navItem.view === "accounts" && (!navItem.key || navItem.key === "acct:all") ? C.accentDim : "transparent" }}>All accounts</button>
                    {(settings?.propAccounts || []).slice().sort((x, y) => (x.closed ? 1 : 0) - (y.closed ? 1 : 0)).map(ac => (
                      <button key={ac.id} onClick={() => goNav("accounts", "acct:" + ac.id)} style={{ ...subBtn, opacity: ac.closed ? 0.6 : 1, color: navItem && navItem.key === "acct:" + ac.id ? C.accent : C.muted, background: navItem && navItem.key === "acct:" + ac.id ? C.accentDim : "transparent" }}>
                        {dot(ac.closed ? "ok" : acctLevel(ac.nickname || "Account"))}<span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{ac.nickname || "Account"}</span>
                      </button>
                    ))}
                    <button onClick={() => goNav("settings", "Trading Accounts")} style={{ ...subBtn, color: C.accent }}>+ Add account</button>
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      )}
      <TipsCtx.Provider value={{ seen: settings.tipsOff ? new Proxy({}, { get: () => true }) : (settings.tipsSeen || {}), dismiss: id => { const cur = settingsLive.current || settings; saveSettings({ ...cur, tipsSeen: { ...(cur.tipsSeen || {}), [id]: true } }); } }}>
      <div className="tj-main" style={{ padding: "20px 16px", maxWidth: 1040, margin: "0 auto", ...(phone ? {} : { marginLeft: "max(200px, calc(50vw - 420px))", marginRight: "auto" }) }}>
        {view === "new"       && <EntryForm onSave={saveEntry} onCancel={() => setView("calendar")} settings={settings} entries={entries} />}
        {view === "edit"      && editingEntry && <EntryForm onSave={updateEntry} onCancel={() => { setEditingEntry(null); setView("log"); }} settings={settings} initialEntry={editingEntry} entries={entries} />}
        {view === "calendar"  && <CalendarView entries={entries} settings={settings} initialAcct={calAcctKeep} onAcctChange={setCalAcctKeep} onSelectDay={(key, _d, acct) => { setFilterDay(key); setLogAcctKeep(acct || "all"); setView("log"); }} onSelectWeek={(start, end, wEntries) => setWeekModal({ weekStart: start, weekEnd: end, weekEntries: wEntries })} />}
        {view === "log"       && <TradeLog key={logAcctKeep + (filterDay || "")} needsKeep={logNeeds} onNeedsChange={setLogNeeds} initialAcct={logAcctKeep} entries={entries} onEditEntry={(e) => { setEditingEntry(e); setView("edit"); }} onDelete={deleteEntry} onDeleteMany={deleteEntries} settings={settings} filterDay={filterDay} onClearFilter={() => { setFilterDay(null); setAnalyticsFilter(null); setView("calendar"); }} onViewPlan={() => setPlanViewerOpen(true)} analyticsFilter={analyticsFilter} onClearAnalyticsFilter={() => { setAnalyticsFilter(null); setView("analytics"); }} />}
        {view === "analytics" && <Analytics hideTabs={!phone} nav={navItem} entries={entries} settings={settings} onDrillDown={(filter) => { setAnalyticsFilter(filter); setFilterDay(null); setLogAcctKeep("all"); setView("log"); }} />}
        {view === "accounts"     && <AccountsView nav={navItem} entries={entries} settings={settings} />}
        {view === "psychology"   && <PsychologyView entries={entries} settings={settings} />}
        {view === "settings"      && <SettingsView settings={settings} onSave={saveSettingsWithAlert} onSaveSilent={saveSettings} entries={entries} onRestore={restoreBackup} onRetag={retagAccount} sync={{ linkCode: linkFromCode, signIn: supaSignIn, signOut: supaSignOut, syncNow, pushMySettings, pullCloudSettings, adoptCloudNow, fullCheckNow, lastSync: lastSyncState }} />}
        {view === "instructions"  && <InstructionsView hideTabs={!phone} nav={navItem} />}
      </div>
      </TipsCtx.Provider>

      {/* Paste JSON Modal */}
      {showTvImport && (
        <ImportModal settings={settings} entries={entries} onClose={() => setShowTvImport(false)} onImport={(list, accMap, newAccts, pv, maps) => {
          const withRules = list.map(e => ({ ...e, snapshotRules: settings.disciplineRules ? [...settings.disciplineRules] : [] }));
          setEntries(p => [...p, ...withRules]);
          saveSettings({ ...settings, accountMap: { ...(settings.accountMap || {}), ...accMap }, csvMappings: { ...(settings.csvMappings || {}), ...maps }, propAccounts: [...(settings.propAccounts || []), ...newAccts], customPipValues: { ...(settings.customPipValues || {}), ...pv } });
          if (_supaSettings.url && _supaSettings.key) {
            setSyncStatus("syncing");
            Promise.all(withRules.map(e => sbUpsert(e))).then(() => setSyncStatus("ok")).catch(err => { logError("Supabase Import", err); setSyncStatus("error"); });
          }
          setShowTvImport(false);
          showToast(`✓ Imported ${withRules.length} trade${withRules.length === 1 ? "" : "s"}`);
        }} />
      )}
      {showPasteModal && (
        <PasteImportModal
          onImport={text => { if (handlePasteImport(text)) setShowPasteModal(false); }}
          onClose={() => setShowPasteModal(false)}
        />
      )}

      {/* Error Log Modal */}
      {showErrorLog && <ErrorLogModal errors={errorLog} onClose={()=>setShowErrorLog(false)} onClear={()=>setErrorLog([])} />}

      {/* Toast notification */}
      {IS_ELECTRON && phone && (updateInfo.state === "ready" || updateInfo.state === "downloading") && (
        <div style={{
          position: "fixed", bottom: 76, left: 14, zIndex: 9999, display: "flex", alignItems: "center", gap: 10,
          background: C.panel, border: `1px solid ${C.accent}`, borderRadius: 10, padding: "8px 12px",
          fontSize: 12, color: C.text, boxShadow: "0 4px 18px rgba(0,0,0,0.4)",
        }}>
          {updateInfo.state === "ready" ? (
            <>
              <span>Update ready{updateInfo.version ? ` · v${updateInfo.version}` : ""}</span>
              <button onClick={() => window.electronAPI.updateInstall()} style={{
                background: C.accent, color: C.onAccent, border: "none", borderRadius: 6, padding: "5px 10px",
                fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
              }}>Restart</button>
            </>
          ) : (
            <span>Downloading update{updateInfo.version ? ` v${updateInfo.version}` : ""}…</span>
          )}
        </div>
      )}
      {toast && (
        <div style={{
          position: "fixed", bottom: 90, left: "50%", transform: "translateX(-50%)",
          background: toast.isError ? C.loss : C.accent, color: "#000",
          borderRadius: 10, padding: "14px 24px", fontWeight: 700, fontSize: 15,
          boxShadow: "0 8px 32px #000c", zIndex: 99999,
          whiteSpace: "normal", textAlign: "center", lineHeight: 1.45, width: "max-content", maxWidth: "min(560px, calc(100vw - 32px))", pointerEvents: "none",
        }}>
          {toast.msg}
        </div>
      )}

      {/* Week Modal */}
      {weekModal && (
        <WeekModal
          weekStart={weekModal.weekStart}
          weekEnd={weekModal.weekEnd}
          weekEntries={weekModal.weekEntries}
          settings={settings}
          onClose={() => setWeekModal(null)}
          onDelete={deleteEntry}
        />
      )}

      {/* Trading Plan Viewer */}
      {planViewerOpen && settings.tradingPlanText && (
        <div onClick={() => setPlanViewerOpen(false)} style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 500,
          display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
            width: "100%", maxWidth: 680, height: "90vh",
            display: "flex", flexDirection: "column", overflow: "hidden",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 20px", borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>📄 Trading Plan</div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{settings.tradingPlanName}</div>
              </div>
              <button onClick={() => setPlanViewerOpen(false)} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: 6, padding: "6px 14px", cursor: "pointer", fontSize: 14 }}>✕ Close</button>
            </div>
            <div style={{ flex: 1, overflow: "auto", padding: "20px 24px" }}>
              <pre style={{
                fontFamily: "'DM Sans', sans-serif", fontSize: 13, color: C.text,
                lineHeight: 1.8, whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0,
              }}>{settings.tradingPlanText}</pre>
            </div>
          </div>
        </div>
      )}

      {planViewerOpen && !settings.tradingPlanText && (
        <div onClick={() => setPlanViewerOpen(false)} style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 500,
          display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14,
            padding: 32, maxWidth: 400, textAlign: "center",
          }}>
            <div style={{ fontSize: 36, marginBottom: 14 }}>📄</div>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>No Trading Plan Uploaded</div>
            <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.7, marginBottom: 20 }}>
              Upload your trading plan PDF in Settings for plan-specific AI suggestions.
            </div>
            <button onClick={() => { setPlanViewerOpen(false); setView("settings"); }} style={{
              background: C.accent, color: C.bg, border: "none", borderRadius: 8,
              padding: "10px 24px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit",
            }}>Go to Settings</button>
          </div>
        </div>
      )}

      {/* Bottom tab bar (narrow window / phone only) */}
      {phone && view !== "new" && view !== "edit" && (
        <nav style={{
          position: "fixed", bottom: 0, left: 0, right: 0, height: "calc(64px + env(safe-area-inset-bottom, 0px))", boxSizing: "border-box", background: C.tabBar,
          borderTop: `1px solid ${C.border}`, display: "flex", zIndex: 200, backdropFilter: "blur(12px)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}>
          {NAV_TABS.map(([v, , label]) => {
            const active = view === v;
            return (
              <button key={v} onClick={() => { if (v === "errors") { setShowErrorLog(true); return; } setView(v); if (v !== "log") setFilterDay(null); else if (!filterDay) setLogAcctKeep("all"); }} style={{
                flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3,
                background: "transparent", border: "none", cursor: "pointer", padding: "8px 0", fontFamily: "inherit",
                color: active ? C.accent : C.muted, fontSize: 9, fontWeight: 600, letterSpacing: -0.2, whiteSpace: "nowrap", lineHeight: 1.2,
              }}>
                <span style={{ position: "relative", display: "flex" }}>
                  <NavIcon v={v} />
                  {v === "settings" && unseenErrs > 0 && (
                    <span style={{ position: "absolute", top: -4, right: -8, background: C.loss, color: "#fff", borderRadius: "50%", width: 14, height: 14,
                      fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>{unseenErrs > 9 ? "9+" : unseenErrs}</span>
                  )}
                </span>
                {label}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

export default App;


