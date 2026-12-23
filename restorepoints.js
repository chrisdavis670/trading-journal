// Restore points: full copies (trades + settings) kept in the person's own app folder.
// One is made automatically the first time a new version opens, so an update can always be rolled back.
const fs = require('fs');
const path = require('path');

const KEEP = 12;
const T = 'journal_entries.json', S = 'journal_settings.json', X = 'journal_extras.json';
const dirOf = base => path.join(base, 'restore_points');
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function countTrades(file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(j) ? j.length : 0; } catch { return 0; } }

function createPoint(base, src, label, version) {
  if (!fs.existsSync(src.trades) && !fs.existsSync(src.settings) && !(src.extras && fs.existsSync(src.extras))) return null;
  const root = dirOf(base); fs.mkdirSync(root, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = stamp + '_' + (slug(label) || 'copy');
  const d = path.join(root, id); fs.mkdirSync(d);
  if (fs.existsSync(src.trades)) fs.copyFileSync(src.trades, path.join(d, T));
  if (fs.existsSync(src.settings)) fs.copyFileSync(src.settings, path.join(d, S));
  if (src.extras && fs.existsSync(src.extras)) fs.copyFileSync(src.extras, path.join(d, X));
  fs.writeFileSync(path.join(d, 'info.json'), JSON.stringify({ label, createdAt: new Date().toISOString(), version: version || '', trades: countTrades(path.join(d, T)) }));
  prune(base);
  return id;
}

function list(base) {
  const root = dirOf(base);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter(n => fs.existsSync(path.join(root, n, 'info.json'))).map(n => {
    let info = {}; try { info = JSON.parse(fs.readFileSync(path.join(root, n, 'info.json'), 'utf8')); } catch {}
    return { id: n, label: info.label || n, createdAt: info.createdAt || '', version: info.version || '', trades: info.trades || 0 };
  }).sort((a, b) => (a.id < b.id ? 1 : -1));
}

function prune(base) {
  const all = list(base);
  all.slice(KEEP).forEach(p => { try { fs.rmSync(path.join(dirOf(base), p.id), { recursive: true, force: true }); } catch {} });
}

// Call once at startup, after the app folder paths are known.
function versionCheck(base, current, src) {
  const vf = path.join(base, 'version.json');
  let last = ''; try { last = JSON.parse(fs.readFileSync(vf, 'utf8')).last || ''; } catch {}
  let made = null;
  if (last !== current) {
    made = createPoint(base, src, last ? `Before updating from ${last} to ${current}` : `Before ${current} (first copy)`, last || current);
    try { fs.writeFileSync(vf, JSON.stringify({ last: current })); } catch {}
  }
  return made;
}

// Puts a restore point back. The current data is saved as a new restore point first, so a restore can be undone.
function restorePoint(base, id, src, version) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(id))) throw new Error('Bad restore point');
  const d = path.join(dirOf(base), id);
  if (!fs.existsSync(path.join(d, 'info.json'))) throw new Error('That restore point was not found');
  createPoint(base, src, 'Before restoring a copy', version);
  if (fs.existsSync(path.join(d, T))) fs.copyFileSync(path.join(d, T), src.trades);
  if (fs.existsSync(path.join(d, S))) fs.copyFileSync(path.join(d, S), src.settings);
  if (src.extras) {                         // debriefs, coaching profile and saved reviews live in the extras file; flag it so the app swaps them in at next start
    if (fs.existsSync(path.join(d, X))) { fs.copyFileSync(path.join(d, X), src.extras); fs.writeFileSync(src.extras + '.restored', '1'); }
  }
  return true;
}

module.exports = { createPoint, list, versionCheck, restorePoint, KEEP };
