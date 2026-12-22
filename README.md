# Trading Journal — Desktop App

A standalone desktop app for logging and reviewing your US30 & XAUUSD trades.
No Claude required once built.

---

## Requirements

- **Node.js** (free): https://nodejs.org — download the LTS version and install it

That's it. One-time install.

---

## Build Instructions

### Windows
1. Double-click **BUILD_WINDOWS.bat**
2. Wait ~2 minutes
3. Find `release/Trading Journal Setup.exe`
4. Run the installer — done!

### Mac
1. Open Terminal in this folder
2. Run: `chmod +x BUILD_MAC.sh && ./BUILD_MAC.sh`
3. Find `release/Trading Journal.dmg`
4. Open the DMG and drag to Applications

---

## Features

- Log trades with full details (instrument, direction, session, entry/TP/SL/exit)
- Auto-calculated pip count, risk pips, and RR ratio
- Upload chart screenshots (1m, 5m, 15m, 4H) per trade
- AI chart analysis (requires internet)
- Analytics dashboard: win rate, pip P&L curve, session breakdown
- Import JSON files from the mobile capture form
- Export CSV
- Print/PDF individual trades
- All data saved locally to your computer

---

## Mobile Workflow

1. Open the **trade-capture-artifact** in Claude on your phone
2. Fill in your trade and tap **Download Trade Entry (.json)**
3. Transfer the .json file to your PC (email, AirDrop, etc.)
4. In the desktop app, click **↑ Import JSON** and select the file

---

## Data Location

Your trade data is saved at:
- **Windows**: `%APPDATA%\trading-journal\journal_entries.json`
- **Mac**: `~/Library/Application Support/trading-journal/journal_entries.json`

Back this file up occasionally to keep your trade history safe.
