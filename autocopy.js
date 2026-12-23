// Weekly automatic copy: while the app is open, saves a full backup file into a folder the person chose.
// Off until they turn it on. The folder path lives in the app folder on this computer only (never synced).
const fs = require('fs');
const path = require('path');

const CFG = 'auto_copy.json', KEEP = 8, DAYS = 7;
const read = base => { try { return JSON.parse(fs.readFileSync(path.join(base, CFG), 'utf8')); } catch { return {}; } };
const write = (base, c) => fs.writeFileSync(path.join(base, CFG), JSON.stringify(c));

function get(base) { const c = read(base); return { enabled: !!c.enabled, folder: c.folder || '', last: c.last || '', lastError: c.lastError || '' }; }
function set(base, patch) { const c = { ...read(base), ...patch }; write(base, c); return get(base); }

function isDue(c, now) { return !!(c.enabled && c.folder && (!c.last || now - new Date(c.last).getTime() >= DAYS * 86400000)); }

function run(base, src, version, now = new Date()) {
  const c = read(base);
  if (!c.folder) return { ok: false, error: 'No folder chosen' };
  try {
    if (!fs.existsSync(c.folder)) throw new Error('The folder is not available right now: ' + c.folder);
    let entries = []; try { entries = JSON.parse(fs.readFileSync(src.trades, 'utf8')); } catch {}
    let extras = null; try { extras = JSON.parse(fs.readFileSync(src.extras, 'utf8')); } catch {}
    const name = 'trading_journal_auto_' + now.toISOString().slice(0, 10) + '.json';
    const body = JSON.stringify({ app: 'trading-journal', version: 2, exportedAt: now.toISOString(), appVersion: version || '', entries, extras }, null, 2);
    fs.writeFileSync(path.join(c.folder, name + '.tmp'), body);
    fs.renameSync(path.join(c.folder, name + '.tmp'), path.join(c.folder, name));
    fs.readdirSync(c.folder).filter(n => /^trading_journal_auto_\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse().slice(KEEP)
      .forEach(n => { try { fs.unlinkSync(path.join(c.folder, n)); } catch {} });
    write(base, { ...c, last: now.toISOString(), lastError: '' });
    return { ok: true, file: name, trades: entries.length };
  } catch (e) {
    write(base, { ...c, lastError: String(e.message || e) });
    return { ok: false, error: String(e.message || e) };
  }
}

module.exports = { get, set, isDue, run, KEEP, DAYS };
