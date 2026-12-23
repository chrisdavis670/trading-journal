# Trading Journal

A free, private trading journal for futures and CFD traders. It runs as a Windows desktop app and as an installable phone app, and your trades stay in your own storage.

## Get it

- **Windows:** download the installer from the latest release:
  https://github.com/chrisdavis670/trading-journal/releases/latest/download/Trading-Journal-Setup.exe
  The app updates itself. A "What's new" card shows after each update.
- **Phone (iPhone or Android):** open https://chrisdavis670.github.io/trading-journal/ in the phone's browser and use "Add to Home Screen". On iPhone, use Safari.

No GitHub account is needed to use the app.

## What it does

- Log trades with screenshots, notes, exits, mistakes and rules followed
- Calendar, analytics, weekly review, and a shareable weekly PDF report
- Psychology tab: daily debrief, tilt detector, and a built-in coaching profile
- Restore points and backup files, plus automatic daily safety copies
- Optional AI suggestions with your own free Gemini key or a Claude key

## Your data and privacy

- Everything is stored on your own device. Nothing is sent anywhere unless you turn on Cloud Sync.
- Cloud Sync uses **your own** free Supabase project, so your trades live in your account only. The app can set it up for you with one button (Settings, Cloud Sync, "Set up my cloud for me"), then link your phone with a QR code.
- AI keys and login sessions stay on each device and are never uploaded. AI is only used when you press an AI button, and then the trade details in that request go to the AI company you chose.
- The author of this app cannot see your data.

## Build it yourself

You need Node.js 20 or newer.

```
npm install
npm run vite       # web version in your browser (http://localhost:5173)
npm run dev        # desktop app with live reload
npm run build      # production build of the web version
npm run dist:win   # Windows installer (run on Windows)
```

The Windows installer and the phone app are built automatically by GitHub Actions when `package.json` or `src/` changes on `main`.

## Notes for developers

- Electron 31, React 18, Vite 5, Recharts. Main process in `main.js`, bridge in `preload.js`, interface in `src/App.jsx`.
- Sync engine: `src/sync.js` (newest edit wins, deleted trades stay deleted, mass-delete guard).
- Release notes shown to users: `src/whatsnew.js`. Technical history: `CHANGELOG.md`.
- This is a personal tool shared as is. It is not financial advice.
