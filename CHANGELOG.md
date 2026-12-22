# Changelog

## 1.3.1 (Dec 22, 2026)
- The app now updates itself. On open it checks this repo's public GitHub Releases, downloads a newer version quietly, and shows "Update ready · Restart". Settings has a "Check for updates" button. Nothing about you or your trades is sent.

## 1.3.0 (Dec 22, 2026)
- Gemini AI now tries current models first (gemini-flash-latest, gemini-flash-lite-latest, then gemini-2.5-flash). The old 2.0 models were retired.
- Claude model name is now set in one place (CLAUDE_MODEL at the top of src/App.jsx) instead of nine.
- The 11 browser alert() popups now show as the in-app message at the bottom of the screen.
- Cloud Sync guide text rewritten to describe how sync works today (no more Firebase / "coming soon").
- Version number shown at the bottom of Settings.
- Real app icon (assets/icon.png and icon.ico). This fixes the "image: unknown format" build error.

## 1.2 (Apr 22, 2026 build)
Starting point: the source found inside the built app.
