const { app, BrowserWindow, ipcMain, dialog, shell, Menu, MenuItem } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0a0c10',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  const isDev = process.env.NODE_ENV === 'development' || !require('fs').existsSync(path.join(__dirname, 'dist', 'index.html'));
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Spellcheck context menu — must be attached directly to webContents after creation
  mainWindow.webContents.on('context-menu', (e, params) => {
    const menu = new Menu();
    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions) {
        menu.append(new MenuItem({
          label: suggestion,
          click: () => mainWindow.webContents.replaceMisspelling(suggestion),
        }));
      }
      if (params.dictionarySuggestions.length > 0) {
        menu.append(new MenuItem({ type: 'separator' }));
      }
      menu.append(new MenuItem({
        label: `Add "${params.misspelledWord}" to dictionary`,
        click: () => mainWindow.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      }));
    }
    // Always show a basic context menu with cut/copy/paste even without misspelling
    if (params.isEditable) {
      if (menu.items.length > 0) menu.append(new MenuItem({ type: 'separator' }));
      menu.append(new MenuItem({ label: 'Cut',   role: 'cut' }));
      menu.append(new MenuItem({ label: 'Copy',  role: 'copy' }));
      menu.append(new MenuItem({ label: 'Paste', role: 'paste' }));
    }
    if (menu.items.length > 0) menu.popup();
  });
}

// ── Self-update from this app's public GitHub releases ───────────────────────
// Downloads quietly in the background, then the app shows "Update ready · Restart".
let autoUpdater = null;
let lastUpdateStatus = { state: 'idle' };
function sendUpdateStatus(payload) {
  lastUpdateStatus = payload;
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-status', payload); } catch {}
}
function setupAutoUpdate() {
  if (!app.isPackaged) return; // not when running from source
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdateStatus({ state: 'checking' }));
  autoUpdater.on('update-available',    (i) => sendUpdateStatus({ state: 'downloading', version: i.version }));
  autoUpdater.on('update-not-available',()  => sendUpdateStatus({ state: 'uptodate' }));
  autoUpdater.on('update-downloaded',   (i) => sendUpdateStatus({ state: 'ready', version: i.version }));
  autoUpdater.on('error',               (e) => sendUpdateStatus({ state: 'error', message: String((e && e.message) || e).slice(0, 200) }));
  autoUpdater.checkForUpdates().catch(() => {});
}
ipcMain.handle('update-get-status', () => lastUpdateStatus);
ipcMain.handle('update-check', async () => {
  if (!autoUpdater) return { state: 'unavailable' };
  try { await autoUpdater.checkForUpdates(); } catch {}
  return lastUpdateStatus;
});
ipcMain.handle('update-install', () => { if (autoUpdater) autoUpdater.quitAndInstall(); });

app.whenReady().then(() => {
  createWindow();
  setupAutoUpdate();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

const DATA_FILE     = path.join(app.getPath('userData'), 'journal_entries.json');
const SETTINGS_FILE = path.join(app.getPath('userData'), 'journal_settings.json');
const PDF_FILE      = path.join(app.getPath('userData'), 'trading_plan.pdf.b64');
const CANDLE_FILE   = path.join(app.getPath('userData'), 'candle_cache.json');

function readCandleCache() {
  try { if (fs.existsSync(CANDLE_FILE)) return JSON.parse(fs.readFileSync(CANDLE_FILE, 'utf8')); } catch {}
  return {};
}
function writeCandleCache(cache) { fs.writeFileSync(CANDLE_FILE, JSON.stringify(cache)); }

function readData() {
  try { if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch {}
  return [];
}
// One safety copy of the trades file per day (newest 7 kept), taken just before the first save of the day.
const DATA_BACKUP_DIR = path.join(app.getPath('userData'), 'data_backups');
function backupDataBeforeWrite() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    fs.mkdirSync(DATA_BACKUP_DIR, { recursive: true });
    const daily = path.join(DATA_BACKUP_DIR, `journal_entries_${new Date().toISOString().slice(0, 10)}.json`);
    if (!fs.existsSync(daily)) fs.copyFileSync(DATA_FILE, daily);
    const files = fs.readdirSync(DATA_BACKUP_DIR).filter(f => f.endsWith('.json')).sort();
    files.slice(0, Math.max(0, files.length - 7)).forEach(f => { try { fs.unlinkSync(path.join(DATA_BACKUP_DIR, f)); } catch {} });
  } catch {}
}
function writeData(entries) { backupDataBeforeWrite(); fs.writeFileSync(DATA_FILE, JSON.stringify(entries, null, 2)); }

function readSettings() {
  try { if (fs.existsSync(SETTINGS_FILE)) return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch {}
  return null;
}
// Safety copies of the settings file (accounts, fees, rules): one per day, plus one whenever a save would shrink the account list.
// They live next to the settings file in the "settings_backups" folder; the newest 25 are kept.
const SETTINGS_BACKUP_DIR = path.join(app.getPath('userData'), 'settings_backups');
function backupSettingsBeforeWrite(next) {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return;
    const old = fs.readFileSync(SETTINGS_FILE, 'utf8');
    if (!old || old.length < 3) return;
    fs.mkdirSync(SETTINGS_BACKUP_DIR, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const daily = path.join(SETTINGS_BACKUP_DIR, `journal_settings_${day}.json`);
    if (!fs.existsSync(daily)) fs.writeFileSync(daily, old);
    let shrink = false;
    try {
      const o = JSON.parse(old);
      const count = x => (Array.isArray(x && x.propAccounts) ? x.propAccounts.length : 0) + Object.keys((x && x.customPipValues) || {}).length + Object.keys((x && x.chartUrls) || {}).length;
      shrink = count(o) > count(next);
    } catch {}
    if (shrink) fs.writeFileSync(path.join(SETTINGS_BACKUP_DIR, `journal_settings_before_change_${Date.now()}.json`), old);
    const files = fs.readdirSync(SETTINGS_BACKUP_DIR).filter(f => f.endsWith('.json')).sort();
    files.slice(0, Math.max(0, files.length - 25)).forEach(f => { try { fs.unlinkSync(path.join(SETTINGS_BACKUP_DIR, f)); } catch {} });
  } catch {}
}
function writeSettings(s) { backupSettingsBeforeWrite(s); fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2)); }

// Restore points: a full copy of trades and settings, made the first time a new version opens, or on request.
const RP = require('./restorepoints.js');
const EXTRAS_FILE = path.join(app.getPath('userData'), 'journal_extras.json');
const AC = require('./autocopy.js');
const RP_SRC = { trades: DATA_FILE, settings: SETTINGS_FILE, extras: EXTRAS_FILE };
try { RP.versionCheck(app.getPath('userData'), app.getVersion(), RP_SRC); } catch (e) { console.error('restore point failed', e); }
ipcMain.handle('restore-points-list', () => { try { return RP.list(app.getPath('userData')); } catch { return []; } });
ipcMain.handle('restore-points-create', () => { try { return RP.createPoint(app.getPath('userData'), RP_SRC, 'Saved by you', app.getVersion()); } catch (e) { return null; } });
ipcMain.handle('restore-points-restore', (_, id) => {
  try { RP.restorePoint(app.getPath('userData'), id, RP_SRC, app.getVersion()); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  setTimeout(() => { app.relaunch(); app.exit(0); }, 300);   // restart so the app loads the restored files
  return { ok: true };
});

function readPDF() {
  try { if (fs.existsSync(PDF_FILE)) return fs.readFileSync(PDF_FILE, 'utf8'); } catch {}
  return null;
}
function writePDF(data) {
  if (data) { fs.writeFileSync(PDF_FILE, data); }
  else { try { fs.unlinkSync(PDF_FILE); } catch {} }
}

ipcMain.handle('extras-get', () => {                 // debriefs, coaching profile, saved reviews: a copy kept in the app folder so restore points can include it
  try { return { data: fs.existsSync(EXTRAS_FILE) ? JSON.parse(fs.readFileSync(EXTRAS_FILE, 'utf8')) : null, restored: fs.existsSync(EXTRAS_FILE + '.restored') }; } catch { return { data: null, restored: false }; }
});
ipcMain.handle('extras-set', (_, data) => { try { fs.writeFileSync(EXTRAS_FILE, JSON.stringify(data)); return true; } catch { return false; } });
ipcMain.handle('extras-ack', () => { try { fs.unlinkSync(EXTRAS_FILE + '.restored'); } catch {} return true; });
ipcMain.handle('auto-copy-get', () => AC.get(app.getPath('userData')));
ipcMain.handle('auto-copy-choose', async () => {
  const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'Choose a folder for the weekly copy', properties: ['openDirectory', 'createDirectory'] });
  if (!filePaths || !filePaths.length) return AC.get(app.getPath('userData'));
  return AC.set(app.getPath('userData'), { folder: filePaths[0], lastError: '' });
});
ipcMain.handle('auto-copy-set', (_, enabled) => AC.set(app.getPath('userData'), { enabled: !!enabled }));
ipcMain.handle('auto-copy-now', () => { const r = AC.run(app.getPath('userData'), RP_SRC, app.getVersion()); return { ...r, state: AC.get(app.getPath('userData')) }; });
function autoCopyTick() { try { const base = app.getPath('userData'); if (AC.isDue(AC.get(base), Date.now())) AC.run(base, RP_SRC, app.getVersion()); } catch {} }
setTimeout(autoCopyTick, 60 * 1000);                 // a minute after start, so the app has finished saving its extras file
setInterval(autoCopyTick, 60 * 60 * 1000);           // then check hourly while the app stays open
ipcMain.handle('storage-get',       ()           => readData());
ipcMain.handle('storage-set',       (_, entries) => { writeData(entries); return true; });
ipcMain.handle('settings-get',      ()           => readSettings());
ipcMain.handle('settings-set',      (_, s)       => { writeSettings(s); return true; });
ipcMain.handle('trading-plan-get',  ()           => readPDF());
ipcMain.handle('trading-plan-set',  (_, data)    => { writePDF(data); return true; });
ipcMain.handle('candle-cache-get',  ()           => readCandleCache());
ipcMain.handle('candle-cache-set',  (_, cache)   => { writeCandleCache(cache); return true; });

ipcMain.handle('import-json', async () => {
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Trade Entries',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile', 'multiSelections'],
  });
  const results = [];
  for (const fp of filePaths) {
    try { results.push(JSON.parse(fs.readFileSync(fp, 'utf8'))); } catch {}
  }
  return results;
});

ipcMain.handle('export-csv', async (_, csvContent) => {
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Trading Journal CSV',
    defaultPath: `trading_journal_${new Date().toISOString().slice(0,10)}.csv`,
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (filePath) { fs.writeFileSync(filePath, csvContent); return true; }
  return false;
});

ipcMain.handle('export-backup', async (_, extras) => {
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Journal Backup',
    defaultPath: `trading_journal_backup_${new Date().toISOString().slice(0,10)}.json`,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
  if (filePath) { fs.writeFileSync(filePath, JSON.stringify({ app: 'trading-journal', version: 2, exportedAt: new Date().toISOString(), entries: readData(), extras: extras || null }, null, 2)); return true; }
  return false;
});

ipcMain.handle('import-backup', async () => {
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Restore Journal Backup',
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (!filePaths.length) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    const entries = Array.isArray(parsed) ? parsed : parsed.entries;
    if (!Array.isArray(entries)) return null;
    return { entries, extras: (!Array.isArray(parsed) && parsed.extras && typeof parsed.extras === 'object') ? parsed.extras : null };   // the app merges these in and saves them
  } catch { return null; }
});

ipcMain.handle('open-data-folder', () => { shell.openPath(app.getPath('userData')); });

ipcMain.handle('open-external', (_, url) => { if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url); });

// ── Print PDF: opens a hidden BrowserWindow with the HTML and triggers print ──
ipcMain.handle('print-pdf', async (_, htmlContent) => {
  // Write to temp file — avoids IPC size limits with large base64 images
  const tmpFile = path.join(app.getPath('temp'), `debrief_print_${Date.now()}.html`);
  fs.writeFileSync(tmpFile, htmlContent, 'utf8');

  const pdfWin = new BrowserWindow({
    width: 900, height: 1100,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  await pdfWin.loadFile(tmpFile);
  pdfWin.show();
  pdfWin.webContents.print({ silent: false, printBackground: true }, (success) => {
    pdfWin.close();
    try { fs.unlinkSync(tmpFile); } catch {} // clean up temp file
  });
  return true;
});

// ── Oanda API proxy ───────────────────────────────────────────────────────────
const https = require('https');

const OANDA_SYMBOLS = {
  'US30':  'US30_USD',   'US500': 'SPX500_USD', 'US100': 'NAS100_USD',
  'UK100': 'UK100_GBP',  'GER40': 'DE30_EUR',   'JP225': 'JP225_USD',
  'XAUUSD': 'XAU_USD',   'SILVER': 'XAG_USD',   'USOIL': 'WTICO_USD', 'UKOIL': 'BCO_USD',
  'EURUSD': 'EUR_USD',   'GBPUSD': 'GBP_USD',   'USDJPY': 'USD_JPY',
  'USDCHF': 'USD_CHF',   'AUDUSD': 'AUD_USD',   'USDCAD': 'USD_CAD',
  'NZDUSD': 'NZD_USD',   'BTCUSD': 'BTC_USD',   'ETHUSD': 'ETH_USD',
};

const OANDA_GRANULARITY = {
  'MINUTE': 'M1', 'MINUTE_5': 'M5', 'MINUTE_15': 'M15', 'HOUR': 'H1', 'HOUR_4': 'H4',
};

function oandaGet(instrument, granularity, from, to, apiKey) {
  return new Promise((resolve, reject) => {
    const params = `granularity=${granularity}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&price=M`;
    const options = {
      hostname: 'api-fxpractice.oanda.com',
      path: `/v3/instruments/${instrument}/candles?${params}`,
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    };
    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch(e) { reject(new Error('Parse error: ' + data.slice(0, 300))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Timeout')); });
    req.end();
  });
}

function oandaCandlesToCache(candles) {
  return candles
    .filter(c => c.complete)
    .map(c => ({
      t: Math.floor(new Date(c.time).getTime() / 1000),
      o: parseFloat(c.mid.o), h: parseFloat(c.mid.h),
      l: parseFloat(c.mid.l), c: parseFloat(c.mid.c),
    }));
}

// ── Fetch and cache a full trading day's candles (all timeframes) ─────────────
// Intraday (1m/5m/15m): 7:30am–12:00pm EST = 12:30–17:00 UTC
// 1H: 7 days before to 3 days after for context
ipcMain.handle('fetch-candles-for-day', async (_, { instrument, date, apiKey }) => {
  if (!apiKey) throw new Error('No Oanda API key. Add it in Settings → Trade Replay.');
  const oandaInstrument = OANDA_SYMBOLS[instrument] || instrument;

  const now = new Date(Date.now() - 60000); // cap all end dates at now-1min

  // Session end = 5pm EST on trade date (22:00 UTC)
  const tradeDateObj = new Date(`${date}T22:00:00Z`);
  const sessionEnd   = new Date(Math.min(tradeDateObj.getTime(), now.getTime()));

  // 1m: 8:00am EST/9:00am EDT to 4:00pm EST/5:00pm EDT = 13:00-21:00 UTC (480 candles exactly)
  const m1Start = new Date(`${date}T13:00:00Z`);
  const m1End   = new Date(Math.min(new Date(`${date}T21:00:00Z`).getTime(), now.getTime()));

  // 5m/15m: full 23h trading day 6pm prev day to 5pm trade day
  const sessionStart = new Date(sessionEnd.getTime() - 23 * 3600 * 1000);

  // H1: 10 days back (~150 H1 candles of context)
  const h1Start = new Date(sessionStart.getTime() - 9 * 24 * 3600 * 1000);
  const h1End   = new Date(Math.min(sessionEnd.getTime() + 24 * 3600 * 1000, now.getTime()));
  // H4: 30 days back (~150 H4 candles of context)
  const h4Start = new Date(sessionStart.getTime() - 21 * 24 * 3600 * 1000);
  const h4End   = h1End;

  async function fetchTF(gran, from, to) {
    try {
      const res = await oandaGet(oandaInstrument, gran, from.toISOString(), to.toISOString(), apiKey);
      if (res.status !== 200 || !res.body.candles?.length) return [];
      return oandaCandlesToCache(res.body.candles);
    } catch { return []; }
  }

  const [m1, m5, m15, h1, h4] = await Promise.all([
    fetchTF('M1',  m1Start,      m1End),
    fetchTF('M5',  sessionStart, sessionEnd),
    fetchTF('M15', sessionStart, sessionEnd),
    fetchTF('H1',  h1Start,      h1End),
    fetchTF('H4',  h4Start,      h4End),
  ]);

  return { m1, m5, m15, h1, h4 };
});

// No session needed — kept for API compatibility with App.jsx
ipcMain.handle('capital-session', async () => {
  return { cst: 'oanda', securityToken: 'oanda' };
});

ipcMain.handle('capital-candles', async (_, { epic, resolution, from, to, apiKey }) => {
  if (!apiKey) throw new Error('No Oanda API key set. Add it in Settings → Trade Replay.');
  const instrument  = OANDA_SYMBOLS[epic] || epic;
  const granularity = OANDA_GRANULARITY[resolution] || 'M5';

  // For M1, narrow window to 8h to stay within Oanda's candle count limit
  let fromStr = from + 'Z';
  let toStr   = to   + 'Z';
  if (granularity === 'M1') {
    const toTime   = new Date(toStr);
    const fromTime = new Date(Math.max(new Date(fromStr).getTime(), toTime.getTime() - 8 * 3600 * 1000));
    fromStr = fromTime.toISOString();
    toStr   = toTime.toISOString();
  }

  const res = await oandaGet(instrument, granularity, fromStr, toStr, apiKey);
  if (res.status !== 200) throw new Error(`Oanda API error ${res.status}: ${JSON.stringify(res.body).slice(0,200)}`);
  if (!res.body.candles?.length) throw new Error(`No candle data for ${instrument} in this date range.`);

  const prices = res.body.candles
    .filter(c => c.complete)
    .map(c => ({
      snapshotTimeUTC: Math.floor(new Date(c.time).getTime() / 1000),
      openPrice:  { bid: parseFloat(c.mid.o), ask: parseFloat(c.mid.o) },
      highPrice:  { bid: parseFloat(c.mid.h), ask: parseFloat(c.mid.h) },
      lowPrice:   { bid: parseFloat(c.mid.l), ask: parseFloat(c.mid.l) },
      closePrice: { bid: parseFloat(c.mid.c), ask: parseFloat(c.mid.c) },
    }));

  return { prices };
});


// ── AI API proxy (Electron can't use browser CORS bypass) ──────────────────

// One-click Supabase setup: talks only to Supabase's own setup address. The token is used for this call and not stored.
ipcMain.handle('supabase-mgmt', async (_, { token, method, path, body }) => {
  try {
    if (typeof path !== 'string' || !path.startsWith('/v1/') || path.includes('..')) return { status: 400, json: { message: 'Bad path' } };
    const res = await fetch('https://api.supabase.com' + path, {
      method: method || 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { json = { message: text.slice(0, 300) }; }
    return { status: res.status, json };
  } catch (e) { return { status: 0, json: { message: String(e.message || e) } }; }
});

ipcMain.handle('ai-call', async (_, { model, max_tokens, messages, apiKey }) => {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ model, max_tokens, messages });
    const options = {
      hostname: 'api.anthropic.com',
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'x-api-key': apiKey || process.env.ANTHROPIC_API_KEY || '',
        'Content-Length': Buffer.byteLength(body),
      },
    };
    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch(e) { reject(new Error('Parse error: ' + data.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
});
