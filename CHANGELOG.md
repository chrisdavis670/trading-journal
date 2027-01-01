# Changelog

## 1.5.24
- Cloud sync is incremental: rows carry a server-set synced_at; each device asks only for rows newer than its last sync (trades, deletions, settings, debriefs). First sync on a device and the new Full re-check button still download everything.
- Idle and minimized devices sync every 15 minutes instead of 2.
- Never sends junk local rows (ids starting with __), a nested data copy, or rows over 150 KB; database guard strips them for old app versions too.
- Setup SQL adds synced_at, triggers and idempotent policies.

## 1.5.23
- Replaced window.prompt (not available in the desktop app) with an inline name box for + New tag and Start next stage.

## 1.5.22
- Accounts: the one-day cap bar follows today, not the best day; best day shown in the note; warning text separates best day from today.

## 1.5.21
- Opening the app no longer flashes the calendar before the start screen (blank cover until the journal has loaded).

## 1.5.20
- Log: Select trades mode with tick boxes, Select all shown, and one-step delete with confirmation (syncs the deletes).

## 1.5.19
- Importer: a remembered column choice from an older import no longer forces the rounded "Avg Fill Price" column; the exact "avgPrice" column is used when present.

## 1.5.18
- Import: a trade you scaled into or out of (several buys, several sells) now uses everything you bought for its dollar result and commission, not the biggest position held. Fixes results that were too low on scaled trades. The most held at once is kept separately (peak size) for the contract-limit rule and the tilt size check. The trade form and details show a note on scaled trades. Only affects trades imported from now on.

## 1.5.17
- Trading day: a trade placed after 6:00 PM Eastern now counts on the next day everywhere days are grouped (Calendar, Analytics, daily and weekly goals, account limits, tilt, weekly review and report), matching futures brokers. The trade keeps its real time. Switch off in Settings, Sessions.
- Import: the CSV's exact average price (avgPrice) is used when the file has one, instead of the price rounded to the tick. Fixes small dollar differences from the broker. Only affects trades imported from now on.

## 1.5.16
- First launch: the welcome card now has a "Show me how to start" button that opens the Guide. The Guide's Getting Started tab begins with a 7-step Start here list written for someone who has never seen the app. The notes for whoever shares the app moved below it.

## 1.5.15
- When a broker file only has the time a trade closed, the trade form now shows that time under Close time, leaves the open time box empty and says "Add the open time". Entering the open time clears the note. The "hide this" button from 1.5.14 is gone. A broker file with an open time shows no note and the close time stays optional.

## 1.5.14
- The yellow "this time is when the trade closed" note now clears when you change the time, when you leave the time box with a new time, and when you save with a different time. It also has a "This time is right, hide this" button, and the wording says to change the time box.

## 1.5.13
- Fix (phone): when you open a saved trade, the bottom menu bar covered the floating Back and Save Trade bar. The menu is now hidden while editing a trade, as it already was for a new trade, so Back and Save stay visible at the bottom.

## 1.5.12
- Fix: Analytics Overview showed breakdown cards only for US30 and XAUUSD, so a trade in any other instrument (MYM, say) was counted in the total but had no card. It now shows a card for every instrument in your trades, most-traded first.

## 1.5.11
- Fix: a goal you add from the list now starts with its suggested number as a real saved value. Before, the box only showed a grey suggestion, so the goal never saved or synced until you typed a number.

## 1.5.10
- The Sync message now also says what happened with settings (sent, received, or already match with both times), so a goal that does not travel can be traced.

## 1.5.9
- Settings changes (goals, rules, accounts) now go to the cloud about 4 seconds after you make them, and every device checks for new settings every 2 minutes (was 5).

## 1.5.8
- Fix: the Settings screen no longer overwrites newer settings (such as goals added on another device) with an old copy. It now saves only what you changed and shows settings that arrive from a sync.

## 1.5.7
- `TILT_NAMES.streak` no longer hard-codes 2.

## 1.5.6
- Candle Setup Distribution pie: slice labels removed (they overlapped and clipped), clickable colour legend with % beside it.
- Analytics remembers sub-tab, account and month in module `_anMem` (a new side-menu click still wins), so Back from the Log returns to the P&L curve. `chronoCmp` (date, then id): P&L curve ordering and click lookup use it; Log cards show `#N` = chronological rank within the selected account filter. Glossary: Trade number.

## 1.5.5
- Guide, Giving the app to a friend: step 1 links to `releases/latest/download/Trading-Journal-Setup.exe` (stable asset name uploaded by the workflow) plus the latest-release page as fallback; phone address is a link.

## 1.5.4
- Fonts bundled: @fontsource dm-sans (400/600/700), dm-mono (400/500) latin CSS imported in main.jsx; Inter (400/600/700/800) woff2 imported in App.jsx and embedded as `INTER_FACE` data URIs in the printed report; Google Fonts link and @import removed; vite `assetsInlineLimit: 30000`. Only remaining googleapis URL is the optional Gemini AI call.

## 1.5.3
- Removed the `minTradeScore` goal (and its second scoring pass in `computeScores`): a low score must not add tilt-point penalties.

## 1.5.2
- Goals list: `GOAL_TYPES` / `GOAL_DEFAULTS` / `goalVal` (exported); `GoalsEditor` in Settings (+ Add a goal select, ✕ delete). Deleted goal = value cleared and `settings.goalsOff[key] = true` (defaults: maxTradesPerDay 4, reentryMinutes 1, lossStreakStop 2, sizeAfterLoss 1 apply only while not off). New detectTilt codes: dprofit, dpl, wprofit, wpl, wover, wstreak, bigloss, lowrules; streak and size now adjustable. `minTradeScore` handled in computeScores (second scoring pass; not in Analytics Tilt list). Calendar marks use dollar targets and point loss limits. Tests: /tmp/synctest/t_goals.mjs, cmp/t_goalsui.py.

## 1.5.1
- `DayTip`: opens above the day when there is less than 200px below, `maxHeight` = available room, scrolls inside on touch (`data-daytip` so taps and scrolls inside it do not close it). Test: cmp/t_tip.py (4 window sizes, all fit).

## 1.5.0
- `detectTilt` (now exported) adds codes `dtarget` (running day points >= dailyPointTarget), `wlimit` (week $ <= -weeklyLossLimit), `wtarget` (week points >= weeklyPointTarget), checked before each trade; weeks Sunday-Saturday; per account group like the other flags. `TILT_NAMES` extended; Settings goals text and Glossary Tilt updated. Score effect unchanged (flat 10 tilt points per flagged trade). Test: /tmp/synctest/t_goals.mjs (8).

## 1.4.9
- Trade form: instrument chips (US30 / XAUUSD / + Other and the futures grid) replaced by one select per market (forex list incl. 'Your usual' US30, XAUUSD; futures list from FUTURES_TABLE). Current value not in the list is added as an option so imported trades stay pre-selected. Lot size still uses `pickLot`. Tests: cmp/t_inst.py, t_inst2.py; t_qol.py updated to selects.

## 1.4.8
- FormFold takes `done`/`total` and shows a status tag (Not filled in / n of N / Done). Market read counts 5 fields (htfTrend, ltfTrend, structureReason, entryType, candleReason); Chart screenshots counts 4 slots. Test: cmp/t_fold.py.

## 1.4.7
- Log 'Needs journaling': counts trades in the current scope only (`scopedList`: day / analytics filter / date range / account); hidden when 0; `needsActive` ignores the saved filter when nothing needs journaling. Test: cmp/t_need.py.

## 1.4.6
- Quality of life: All Yes button on rule compliance (only unanswered rules); last-used lot size per instrument/account (`pickLot`, `lotTouched` ref); Log 'Needs journaling' filter (`needsJournaling`, state `logNeeds` kept in App) with 'Open the newest one'; price sanity prompt on save/update (`priceLooksOff`: 8+ earlier trades, more than 20% from median entry, window.confirm). Fixed `entry.screenshots.some` crash for trades without a screenshots list. Glossary: Needs journaling, All Yes. Tests: /tmp/synctest/t_qol.mjs (12), cmp/t_qol.py.

## 1.4.5
- Error dot: errors carry `at`; `errSeenAt` is set when the error list is open; the Settings dot/badge counts only errors newer than that plus `syncStatus === "error"`. Per device, not synced.

## 1.4.4
- Phone: duplicate inline Save/Cancel hidden on the new trade form (`!formPhone`); the fixed bar is the only one. Bar bottom padding trimmed to the safe area minus 10px.

## 1.4.3
- Phone: new trade form Back/Save bar sits at the bottom (was 64px up, overlapping the last fields). Week review pop-up (WeekModal) locks the page behind it (`useBodyLock`), scrolls inside itself (dvh, overscroll contain), has a sticky header with Close, sits above the tab bar; html/body no longer pan sideways on phone widths.

## 1.4.2
- New trade default `dateTime` is the New York clock (`easternNowLocal`), not UTC; session is set at creation. Found by looking at the real app: the form showed 5:36 AM at 12:36 AM Eastern.
- The automatic re-session now includes trades flagged `timeIsClose` (24 trades stayed on "London/NY Overlap").

## 1.4.1
- New accounts ask for Market (futures/forex) as step 2 (`needMarket`); existing accounts without one get the guessed value saved once on load, so it no longer changes with their trades.

## 1.4.0
- Trade form: account first; instruments filtered by account Market (futures/forex, acctMarket); minis/micros label; session is automatic (no picker); Market read and screenshots in FormFold.
- Sessions read the entry time as Eastern wall clock: Asian 17-03, London 03-08, New York 08-17 (no overlap bucket). Saved trades are re-sessioned automatically on load. Analytics shows "Old overlap" only if legacy values remain.
- Settings: account Market select, Right Tags (settings.rightTags), Sessions info section. Glossary: Session, Market (account).

## 1.3.99
- Removed the AI chart analysis button and analyzeCharts; saved reviews still display.

## 1.3.98
- Errors tab removed from the menus; "Errors" section in Settings (This app) opens the error list; red dot on Settings when errors exist.

## 1.3.97
- Removed the old forex-era "↓ CSV" export button and exportCSV (import is unchanged).

## 1.3.96
- Analytics menu: Setups moved from "When and where" to Quality.
- Removed the AI Fill tab (and parseTradeFromText) from the new-trade form; it opens on the manual form.

## 1.3.95
- Calendar, account selected: removed the balance text and the drawdown/most-in-a-day/daily-limit line; a "Balance" stat square (5th) shows next to the month squares (compact $49.1k on the phone). The "add a starting balance" note was removed too.

## 1.3.94
- Log "Sort by": newest/oldest now sort by each trade's own dateTime (the stored list order is not reliable); the other sorts start from newest first.

## 1.3.93
- Desktop side menu: group titles are collapsible (`grpOpen`; the group holding the current page opens by itself), Analytics opens "overview", Guide opens "start", Accounts opens "All accounts"; Analytics and Guide pill tabs are hidden on desktop (`hideTabs`, shown on phone). AccountsView takes `nav` and shows only the chosen account (`acct:<id>`) or all (`acct:all`).

## 1.3.92
- First-use tips: `TipNote` + `TipsCtx` (App provider), dismissed ids in `settings.tipsSeen` (syncs), `settings.tipsOff` hides all. Tips: menu + score (Calendar, one at a time), score (Log), limits (Accounts), rules, debriefs, edge (Analytics). Settings, "First-use tips": Show all tips again, Turn tips off completely (menu item under This app).

## 1.3.91
- `src/edgecheck.js` (`edgeCheck`): last 20 trades vs the trades before; verdict from average R (0.25R gap, needs 10+ trades with a stop on both sides) else average dollars (half of the usual); rolling 20-trade win rate and average result. Analytics tab "Edge Check" (menu: Performance). Needs 30 trades. Glossary entry. Node tests 9.
- Monthly scorecard shows three months (selected, previous, the one before) with an arrow between each pair.

## 1.3.90
- Account field `minTradingDays` (optional, Settings, Trading Accounts, Edit). Accounts card shows "Trading days (minimum N)" with a plain progress bar (days with at least one trade on that account) only when set. Glossary entry added.

## 1.3.89
- `detectTilt`: default `reentryMinutes` 15 to 1; the gap is measured from the previous trade's `exitDateTime` when it is saved (and sits between its entry and this entry), else from its entry time. Max trades per day default stays 4 (setting `maxTradesPerDay`).

## 1.3.88
- `DayTip`: hover only for a real mouse (pointer events); touch taps toggle, a tap elsewhere or a scroll closes it, larger tap area. Before, a phone tap fired a fake hover plus a click and closed it at once.

## 1.3.87
- Desktop side menu has dropdowns (`MENU_SUB` in App.jsx, `goNav`, `window.__tjNav` + `tj-nav` event): Analytics (4 groups), Settings (5 groups, opens and scrolls to the matching `CollapsibleSection` by title), Guide pages, Accounts (one item per account with a limit-status dot from `computeLimitWarnings`, plus + Add account). Analytics and InstructionsView take a `nav` prop. Phone unchanged.
- Removed the duplicate "Accounts" sub-tab from Analytics (the view code `accounts:` stays unused in `views`); Accounts tab gets a "Worst day" row.

## 1.3.86
- Calendar (desktop): `cellH` from window height and number of weeks so the month fits without scrolling (54 to 88 px boxes); phone unchanged.
- Log: "Sort by" select (`tj_log_sort` in localStorage, per device): newest, oldest, biggest win/loss, highest/lowest score.

## 1.3.85
- Calendar icons use `DayTip` (portal, fixed position clamped to the screen, hover on PC, tap on phone). Tilt reasons are one line each, repeats grouped by `groupReasons`. `tiltByDay` now holds arrays of texts.

## 1.3.84
- `src/glossary.js` (`GLOSSARY`): one list for the Guide tab "Glossary" (searchable) and the calendar ⓘ Key popup (entries with `key: true`). The wordy symbol legend under the calendar was removed.

## 1.3.83
- Desktop (width over 900 px): top nav replaced by a fixed left side menu (`.tj-side`, 176 px, same `NAV_TABS` and icons as the phone bar); main column shifts right. Phone bottom bar unchanged. Start screen unchanged.

## 1.3.82
- `src/rulefollow.js`: `classifyTrade` (broke = a discipline rule answered No, using the trade's snapshot rules, or a tilt flag with its id; followed = rules answered, none No; unknown otherwise), `ruleFollowReport` (counts, win rate, average R, totals, two running-total lines), `debriefReport` (average day result per debrief answer). Tags are not used.
- Analytics tabs "Rule Following" and "Debrief vs Results".

## 1.3.81
- Accounts cards: `Row` takes a `bar` fraction; daily loss limit, drawdown (or biggest drop from a peak) and most-in-one-day rows show a bar, green under 70%, yellow from 70%, red at 100%.

## 1.3.80
- `src/limits.js` (`buildWarnings`, yellow at 70% used, red at 100%) and `LimitStrip` at the top of Calendar and Log: daily loss limit, drawdown room (against the max drawdown amount), consistency cap (largest day vs target x consistency %). Open accounts only. Fixed thresholds, nothing to set.

## 1.3.79
- `src/scoring.js`: `tradeR` (from saved entry/stop/exit prices), 0-100 trade score (rules 60: setup grade 15, checks 10, mistakes 15, tilt 10, exit 10; money 40 from R, or from the trade's rank within its month when no stop), partial rule (missing pieces are not counted, trade can't be best/worst), best/worst per month (needs 5 fully scored trades, ties go to bigger win/loss), `monthStats`, `rReport`. `exitWhyKinds` setting (good/neutral/bad per "Why I exited" option; new options neutral).
- UI: score badge, R and breakdown in the Log; 🏆 and red L on the calendar and month line; Analytics tabs "R & Score" and "Monthly".

## 1.3.78
- Weekly automatic copy: `autocopy.js` (listed in electron-builder files), config `auto_copy.json` in userData (folder path never synced), IPC auto-copy-get/choose/set/now, hourly due-check plus one a minute after start. Writes `trading_journal_auto_YYYY-MM-DD.json` (backup v2), keeps newest 8 of that pattern only, never creates the folder, records lastError. UI: AutoCopy in Settings, Backup & Restore (Windows app only, off by default).
- README rewritten (current install, privacy, build commands).

## 1.3.77
- Backups: file format v2 `{app, version, exportedAt, entries, extras}` (old array / `{entries}` files still read). `src/extras.js`: collectExtras/applyExtras/parseBackup/buildBackup/mergeEntries.
- Restore points include `journal_extras.json` (debriefs, psychology_profile, wkreview_*, sugg_*), mirrored from localStorage every 5 s by the renderer (IPC extras-get/set/ack). After a restore the file carries a `.restored` flag so the next start replaces the device's extras with the restored set.
- Fix: Settings "Restore from Backup File" called handleRestore(clickEvent) and never read a file. Now: pick file, confirm, merge (missing trades, newer copies), apply extras newer-wins; restored trades stamped as fresh edits so they sync. Removed the blanket restamp in App.restoreBackup.

## 1.3.76
- Sync: journal_settings row "extras" carries the coaching profile (psychology_profile), weekly reviews (wkreview_<week>) and trade reviews (sugg_<id>); newest timestamp wins (syncDebriefs generalised with row id and timestamp accessor). Profile gets `_at` on save.
- pages.yml: deploy step retries once after 90 s inside the same run when GitHub's Pages service fails.

## 1.3.75
- Per-trade AI review cached in localStorage (sugg_<id>, keyed by a signature of the trade fields); Regenerate button; not synced between devices.
- Gemini: key stripped of whitespace and URL-encoded; network failures ("Load failed") give a plain explanation.

## 1.3.74
- Settings: AI Provider section no longer hidden on the phone/web build.

## 1.3.73
- Gemini: busy/overloaded errors skip to the next model; whole list retried once after 4 s; friendly "busy" message; last working model remembered (localStorage gemini_model_ok) and tried first.

## 1.3.72
- Log and week-review trade Suggest: the copy-prompt fallback now shows the actual error (err field on suggestionModal) instead of always saying "blocked on this device".

## 1.3.71
- Psychology: built-in coaching (src/coaching.js) for the six questionnaire weak points, generated with no AI. coachFacts() adds a "What your journal says" box from the user's own trades (tags, tilt flags, exit answers). Optional per-weak-point AI rewrite (counts toward aiCap). "Write it with AI instead" checkbox appears only when a key exists. Guide: AI features section. Phone: warning-sign rows wrap properly.

## 1.3.70
- AI: callClaude used a fixed max_tokens of 900 regardless of what callAI was asked for, which truncated the coaching-profile JSON. callAI now passes max(900, requested); profile asks for 4000, single weak point 2500. parseAIJson extracts the JSON array/object from the reply; errors show the real reason.

## 1.3.69
- Daily debriefs sync: stored in the existing journal_settings table as row id "debriefs" (no new SQL needed). Per-day newest `_at` wins; saved debriefs get an `_at` stamp, a debrief save triggers a sync after 5 s, open debrief reloads when a sync brings a newer copy. sync.js: mergeDebriefs, syncDebriefs. Not part of backups or restore points yet.

## 1.3.68
- Week report: "Save week as PDF" in the week window (weekreport.js). Totals, day table with short debrief notes (read from localStorage debrief_<date>), weekly review facts, cached AI review if present, trade list. Optional "Hide dollar amounts". Electron prints a PDF; the browser downloads an .html file.
- Phone layout: calendar compact so a month fits one screen; Analytics two-column cards stack on narrow screens; Log card width guard.

## 1.3.67
- Windows app: Restore points. A full copy of trades and settings is saved the first time each new version opens (restorepoints.js, in the app's own folder, newest 12 kept), plus a Save now button. Settings, Backup & Restore lists them with a Restore button; a restore first saves the current data and restarts the app.
- Fix: long notice messages were cut off at both edges. They now wrap and stay up longer.

## 1.3.66
- Phone link: QR code (PC, after one-click setup or Settings, Cloud Sync, Link my phone; asks for the password again, hides after 2 minutes) and Scan QR / paste link on the phone. The code holds the project address, the public key and a sign-in for the phone only, never the password.
- Install helper banner on phone browsers (iPhone: Share, Add to Home Screen; Android: Install button).
- Plain message when a free Supabase project has paused or the cloud cannot be reached.
- Layout fixes at phone width: Log card buttons no longer clip; Analytics summary numbers no longer overlap.
- Full click-through check of every tab at desktop and phone size: no errors.

## 1.3.65
- Windows app: Settings, Cloud Sync, "Set up my cloud for me". Creates the person's own Supabase project, runs the table setup, creates their login and locks sign-ups. Token used once, never stored. Works with a retry that continues the same project.
- Release workflow also publishes a fixed-name Trading-Journal-Setup.exe for a stable download link.

## 1.3.64
- New users see a short welcome card on first launch (reopen from Guide, Getting Started).
- After an update, a short What's new card appears once. The full history is in Guide, What's new. Notes live in src/whatsnew.js: add an entry at the top for each release.

## 1.3.63
- Guide, Cloud Sync tab: much more detailed step-by-step setup (making the Supabase project, connecting each device) plus a short list of common messages and their fixes.

## 1.3.62
- Guide: backups now lead with the automatic daily copies; the steps for giving the app to a friend are back, under their own heading.

## 1.3.61
- Guide: removed the "install on Windows" steps, since you only see the Guide once the app is installed.

## 1.3.60
- The Guide tab is rewritten to match the app today: install, phone app, cloud sync setup (with the setup code), backups and tips. The old steps about Claude artifacts, zip files and the mobile capture form are gone.

## 1.3.59
- Every save, edit or delete is now sent to the cloud about 4 seconds later by itself (no need to press Sync first). If a sync is already running, another one follows right after.

## 1.3.58
- Contract month is now filled in from the trade's date for YM, MYM, ES, MES, NQ and MNQ when left empty (March, June, September, December; rolls 8 days before the third Friday). You can still type your own. The TradingView button uses it too, including for older trades with no contract.
- Phone: sync now also runs when you switch back to the app (phones do not send the old "window focus" signal), at most every 20 seconds. This is what makes a delete or new trade from the PC show up without tapping Sync.

## 1.3.57
- Settings, Cloud Sync: new button "Match the cloud, keep my screenshots", for a second PC. Trades and settings come from the cloud; the only thing this PC adds is its screenshots (on trades the cloud already has). Trades that exist only on that PC are removed from it, so make a Backup first.

## 1.3.56
- Settings, Cloud Sync: new button "Use the cloud's settings on this device" (the safe way for a second PC to take your settings).
- Desktop: one automatic safety copy of the trades file per day (newest 7 kept) in `%APPDATA%\trading-journal\data_backups`.

## 1.3.55
- Each account can now have its own "Dollars per point per 1 lot, index CFDs like US30". Tag a trade to that account and it is priced that way, whether imported or typed by hand. Empty means use Settings, Dollars per point. An imported broker profit still wins.

## 1.3.54
- Trades imported with the broker's own profit (for example Plexy) now always use that exact profit, whatever dollars-per-point value is set. Prop trades without a broker profit still use the dollars-per-point settings, so a live account and a prop account can price a lot differently.

## 1.3.53
- Settings, Trading Accounts: new "Trades not attached to any account" panel. If trades are tagged to an account that no longer exists (for example after re-creating accounts), pick which current account each group belongs to and tap Attach.

## 1.3.52
- Desktop: automatic safety copies of your settings (accounts, fees, rules). One per day, plus one whenever a save would remove accounts, chart links or dollars-per-point values. Folder: `%APPDATA%\trading-journal\settings_backups` (newest 25 kept).

## 1.3.51
- Fix: settings sync could overwrite your real settings (trading accounts, dollars per point, chart links) with a new phone's empty ones. Now: typing a Supabase key or password no longer counts as a settings change; a device that has never compared settings with the cloud takes the cloud's if it has none of its own, and asks you if both have settings; the cloud keeps one undo copy of whatever it replaces; new button "Use this device's settings everywhere" in Settings, Cloud Sync.
- Existing trades and screenshots were never affected.

## 1.3.50
- Phone: the title reads "Journal" so the Sync button no longer overlaps it, and the bottom tab labels are no longer clipped.

## 1.3.49
- Phone: the bottom tab bar now makes room for the phone's own bottom edge (home bar), so the icons and labels are not cut off.

## 1.3.48
- Fix: the phone/web version opened to a black screen because it had no place to save data. It now saves in the browser's own storage (IndexedDB). The desktop app is unchanged.

## 1.3.47
- Phone app: the journal can now be installed on a phone from a web address (GitHub Pages) with "Add to Home screen". Works with a weak signal, opens full screen, has its own icon. No keys or trades are stored on the web page itself; you type your Supabase address, key and password once on the phone.
- Phone bottom menu and the Sync button tidied to fit small screens.

## 1.3.46
- Deleting a screenshot (or a whole trade) now also deletes its picture file from your Supabase storage on the next sync.

## 1.3.45
- Screenshots now sync. New screenshots are shrunk (about 1600 px) and uploaded to a private "screenshots" folder in your own Supabase, then show on every device. Needs one extra step in Supabase (storage folder). Until it exists, trades still sync and the app says so.
- Removing a screenshot removes it on every device.
- Sync now waits until you are signed in and shows a plain message instead of a database error.

## 1.3.44
- Cloud sync rebuilt. Sign in once with your own Supabase email and password (Settings, Cloud Sync). The password is never saved; only a sign-in token stays on that device.
- Newest edit wins between your PC and phone. Deleted trades stay deleted on every device. Screenshots stay on the device they were taken on.
- Safe settings (not keys, not the sign-in) now sync too.
- Header button "Sync" shows the state and syncs on tap. Syncs on start, after saves, when you come back to the window, and every 5 minutes.
- Safety guard: a sync will not remove a large share of your trades on a device; it stops and tells you instead.
- Cloud Sync settings now also appear outside the desktop app.

## 1.3.43
- Removed the old "Partial Close, link to parent trade" picker from the trade form (order imports already join partial exits into one trade). Trades that were already linked keep working, and show an Unlink button when edited.

## 1.3.42
- Replay is greyed out for futures trades (there is no futures candle data yet). Hover text points to the TradingView button. CFD trades such as US30 replay as before.

## 1.3.41
- New "↗ TradingView" button on each Log ticket, next to Replay. It opens the trade's contract in your browser (your saved layout for that market if you saved one).
- The Replay screen also has a "↗ TradingView" button in the top bar, so it no longer depends on the chart state.

## 1.3.40
- The TradingView button uses only the link saved for that trade's own market (MYM trade uses the MYM link, YM trade the YM link). With no link saved it opens a plain chart of that market on the trade's contract.

## 1.3.39
- Fixed the TradingView button for futures: it opened a bare symbol and no chart. It now opens the exact contract (MYMH7 becomes CBOT_MINI:MYMH2027).
- If you saved a chart link in Settings, Chart URLs for Replay, the button opens that saved layout (with your indicators) on the trade's contract. New boxes for YM, MYM, ES, MES, NQ, MNQ. Micros use the mini link if their own box is empty.

## 1.3.38
- The TradingView button (inside Replay) opens the exact contract the trade used (for example MYMH7 opens CBOT_MINI:MYMH2027). Hand-entered trades still open the continuous chart.

## 1.3.37
- Clicking a calendar day with one account picked now opens only that account's trades in the Log. Going back to the calendar keeps the account.
- The Log shows how each imported trade ended: "SL+ (stop moved into profit)", "SL hit", "TP hit", "SL moved", "Manual exit".

## 1.3.36
- Each open account in Settings has a "Done" button at the bottom that closes it (changes were already saved as you type). "Hide" at the top still works.

## 1.3.35
- Trade dollars are now whole cents with halves rounded up, like the broker (32.07 points x 0.5 lot x $5 = 80.175 shows as $80.18, not $80.17).
- When an imported file has the broker's own profit column and it matches our math within 5 cents, the broker's exact cents are used, so balances match the broker.

## 1.3.34
- Adding an account now asks for the type first (prop evaluation, prop funded, or live), then shows only the fields that fit.
- Live accounts no longer show account size, profit target, consistency rule, winning days, drawdown or "Start next stage".
- Each account in Settings is collapsed to one line (name, type, size, daily limit). Tap Edit to open it.

## 1.3.33
- The Settings section is now called "Trading Accounts" (it holds live, prop and eval accounts). The "no accounts yet" hints say the same.

## 1.3.32
- Prop payouts are typed as a normal positive number and come off the balance automatically. A negative number works too.

## 1.3.31
- Live accounts no longer have a starting balance. The first deposit is the start, and later deposits and withdrawals move the balance.
- Prop accounts keep a starting balance (the account size). They have no deposits, only payouts, which you enter as negative numbers.
- The percent-of-balance daily loss limit uses the same rule.

## 1.3.30 (Dec 22, 2026)
- The Log has an Account filter next to the date filter.
- Daily loss limit per account can be $, % of the starting balance, or % of the balance at the start of each day. With the last one a $968 account at 10% starts at $96.80 and shrinks or grows with the account. Past days are judged against the limit they had that day. It drives the 🛑 on the calendar, the tilt warnings, the Accounts tab and the pre-trade reminder, and the calendar header shows today's limit in dollars.

## 1.3.29 (Dec 22, 2026)
- With "All accounts" the calendar and Analytics use your general rules. With one account picked they use that account's own: its daily loss limit drives the 🛑 and the tilt warnings (Calendar and Analytics, Tilt), and the calendar header shows its drawdown floor with the room left, the most you can make in one day (consistency) with what is left today, and its daily loss limit. An account without its own limit falls back to the general one.

## 1.3.28 (Dec 22, 2026)
- Drawdown types per account (Settings, Prop Firm Accounts): Fixed (start minus the amount, for example 48,000 on a 50k), Trailing (follows your highest balance), or Trailing then locks (trails until profit reaches the drawdown amount, then stays at starting balance plus a lock amount, for example 50,100). The Accounts tab shows the floor, your balance and the room left, and turns red at the floor. It counts closed trades only. Leave the type blank to keep the old "biggest drop" line.
- Every rule on an account is optional and only shows on its card when filled in (consistency, winning days, drawdown, limits).

## 1.3.27 (Dec 22, 2026)
- New Accounts tab (between Analytics and Psychology) with one card per account: type and size, balance now, net P&L, today, progress to profit target, daily loss limit used, biggest drop vs max drawdown, consistency (best day as a plain % of total profit, the one-day cap and room left today), winning-days progress, and max contracts. "Show closed accounts" brings back old stages.
- New per-account rule: "Winning days needed" and "A winning day = at least $" (for example 5 days of $150 on a funded stage). Each stage is its own account, so eval can have the consistency rule and funded the winning-days rule.

## 1.3.26 (Dec 22, 2026)
- Consistency rule is now forward-looking. With a profit target and a consistency % on the account (for example $3,000 and 50%), Analytics, Accounts shows the most you can make in one day ($1,500), the room left today, and your best day so far, and warns only if a day goes over the cap. "Best day as % of total profit" is still shown, greyed with "counts only once you reach the target", so an early 100% no longer looks like a failure. The pre-trade reminder shows the one-day cap too.

## 1.3.25 (Dec 22, 2026)
- Analytics has the same Account filter as the calendar. The Accounts tab always lists every account.
- Accounts: optional consistency rule (best day at most X% of total profit). Analytics, Accounts shows the best day against it and warns, with how much more profit would meet it.
- "Start next stage" button on each account (eval, funded, live): copies limits and fees into a new account starting today and marks the old one closed, so each stage keeps its own balance and stats.
- Removed the Lucid-specific fee button. Fees are typed once per account, and "Copy fees from another account" reuses them.

## 1.3.24 (Dec 22, 2026)
- Calendar has an Account filter (All accounts, each account, No account). Month totals, days and weeks follow it. Pick one account and its balance shows above the calendar.
- Accounts (Settings, Prop Firm Accounts) now have a type (prop evaluation, prop funded, live), a starting balance, an optional "count trades from" date, a list of deposits, withdrawals and payouts, and a "closed account" switch that hides it from the trade form. Balance = starting balance + deposits and withdrawals + that account's trades. Analytics, Accounts shows "Balance now".
- Commission per account (per side, per contract), with a "Use Lucid Trading rates" button. An account's fees replace the shared Futures Contracts fees for its own trades; an account with none uses the shared ones. All screens use them.

## 1.3.23 (Dec 22, 2026)
- Prop accounts: new "Account size $" and separate max contracts for minis (YM, ES, NQ) and micros (MYM, MES, MNQ). Leave the micro box blank and it is 10 times the minis. Example: Lucid 50k = 50000, 4 minis, 40 micros. The account size shows in Analytics, Accounts and the pre-trade reminder, and trades over the right limit are flagged. An old single "Max contracts" number still works as the mini limit.

## 1.3.22 (Dec 22, 2026)
- Settings: every section starts closed, including Appearance.

## 1.3.21 (Dec 22, 2026)
- Settings: "Futures Contracts" starts closed like the other sections.
- Clicking a default TP or SL on the trade form selects the whole number, so typing replaces it with no deleting.

## 1.3.20 (Dec 22, 2026)
- Order-list imports (Tradovate Orders and similar) now read cancelled and replaced stop and target orders. The first stop placed after your entry becomes the trade's original SL, even if you later moved it to breakeven and were stopped out there. Those trades are tagged "SL moved". If a target was never hit, its original TP is kept too.
- Built from sample files only. It has not been tried on a real Tradovate export. Trades without such orders still get your default SL/TP.

## 1.3.19 (Dec 22, 2026)
- The trade form (new and edit) has a Back and Save Trade bar that stays on screen while you scroll, on desktop and phone. The old buttons at the bottom are still there.

## 1.3.18 (Dec 22, 2026)
- Default SL and TP for imported trades whose file has none. Settings, "Default SL and TP": distance in points per market (US30, YM and MYM start at SL 50 and TP 100; add your own, or switch it off). They are filled in from your entry price, shown greyed and italic with "(default)", with a note on the trade form, and they count in risk and R:R stats. Typing the real price replaces the default.
- Button "Fill missing SL/TP on trades I already imported" for trades imported earlier. It only fills empty SL or TP fields.

## 1.3.17 (Dec 22, 2026)
- Settings: "Default lot sizes" and "Dollars per point or pip" are now collapsible sections like the others, closed until you open them.

## 1.3.16 (Dec 22, 2026)
- Import preview: one P&L column. It shows the profit from your file when it has one, so it matches your broker. (Before, a second "File P&L" column sat next to a number worked out with the old dollar value.)

## 1.3.15 (Dec 22, 2026)
- Fix: the dollars-per-point values in Settings (US30, gold, forex) now apply on every screen (calendar, log, analytics, reports). Before, many screens ignored them. Your imported US30 trades now add up to the broker's dollars.
- The trade form has an optional "Close time" next to the open time. On a trade imported with only a close time, type your entry time in the Date & Time box and the warning goes away; the close time stays. Trades that have an open time get no warning.
- Log cards show the time, and "closed 09:46" when the time is a close time.

## 1.3.14 (Dec 22, 2026)
- Import sets the dollars per point by itself when your file's own profit gives one steady value (for example US30 at $5 per lot). No box to tick. You can still change it in Settings.
- Times are always shown in New York time. The import works out whether the file is already New York time or UTC (and handles daylight saving), shows its guess, and lets you correct it. The choice is remembered for files with the same columns.
- Trades from files with no open time are marked "closed 09:46" in the log and carry a warning on the trade form until you edit the time, so a close time is never mistaken for your entry.

## 1.3.13 (Dec 22, 2026)
- Import now accepts files with only a close time (like the Plexy trade_history file). Each trade is dated by when it closed, with a note.
- New "Times in this file need to move by" choice (for example -5 hours for UTC to New York). It is remembered with the column choices.
- New optional "Profit in money" column. The preview shows the file's own P&L next to the journal's P&L.
- If the file's profit implies a different dollar value per point than the journal uses (Plexy US30 is $5 per point per lot), a ticked box offers to set it in Settings. It changes older trades of that market too.
- Settings, "Dollars per point or pip, per 1 lot" now also covers US30, US500, US100 and XAUUSD.

## 1.3.12 (Dec 22, 2026)
- The CSV import now works with any broker's file, not only Tradovate (menu: Import, Broker CSV). It finds the columns by name and works out whether each row is an order (joined into trades, flat to flat) or a finished trade (NinjaTrader and many others). "Check how I read your columns" lets you pick any column yourself, and your choice is remembered for files with the same columns.
- Every trade goes under its own account. If the file has an account column, each account in it is matched to one of your accounts or a new one (you type a nickname). If not, you pick one account for the whole file. The real account number is never saved.
- Prices keep up to 5 decimals, so forex files work (points only, no dollar value unless the symbol is a futures contract in Settings).
- Tested with Tradovate-style orders (two accounts), NinjaTrader-style trades, and a file with odd column names. Still not tried on a real export.

## 1.3.11 (Dec 22, 2026)
- Import from Tradovate: Import, Tradovate Orders CSV. Choose the Orders export, see every trade before it is added, untick any you don't want. A trade runs from flat back to flat, so scaling in or out is one trade. Entries are named Market / Limit / Stop entry. Exits are TP (limit), SL (stop at a loss), Stop in profit (stop at a gain) or Manual exit (market). Trades you already imported are skipped, and the account in the file is matched to your nickname once and remembered (the account number itself is never saved). This was built and tested with sample files that follow Tradovate's published layout. It has not been tried on a real export yet. If a column is not recognised it lists the column names it found.
- Log rows show the entry and exit names for imported trades.
- Security: removed an unused web-fetch handler from the desktop app, and links opened from the app are limited to http and https.

## 1.3.10 (Dec 22, 2026)
- Weekly review: a free "This week, counted (no AI)" block with your mistake tags and what they cost, rules you broke, tilt or overtrading flags, how you exited, and goal days.
- The AI weekly review now gets those counted facts too, saves each review so opening it again is free, and stops at a monthly limit (default 10, change it in Settings, Connections, AI Provider). It shows how many you have used.

## 1.3.9 (Dec 22, 2026)
- Start screen when you open the app: "Pre-trade reminder" or "Open journal". The reminder shows your limits, your rules as a checklist (not saved), your Psychology focus points and mantras, and your trading plan. Turn the screen off in Settings, This app, Start Screen.
- Optional prop firm accounts (Settings, Your trading, Prop Firm Accounts): nickname, daily loss limit, max drawdown, profit target, max contracts. Never the account number. New trades get an account picker (it remembers the last one you used).
- Analytics, Accounts: net P&L, progress to target, worst day, biggest drop from a peak, days past the daily loss limit, and trades over the max contracts for each account. This is a review after trading, not a live alert.

## 1.3.8 (Dec 22, 2026)
- Tilt and overtrading detector (plain rules, no AI, no cost). Analytics, Tilt shows the days flagged and why: more trades than your cap, re-entry within a few minutes of a loss, bigger size right after a loss, trading after 2 losses in a row, and trading past your daily loss limit. It compares your trades taken after a trigger with your other trades, and shows the focus points and mantras from your Psychology tab.
- Calendar shows ⚠️ on a flagged day.
- Settings, Daily & Weekly Goals: max trades per day (default 4) and the re-entry window (default 15 minutes).

## 1.3.7 (Dec 22, 2026)
- Quick picks on a new trade: "After I exited, price…" (Reached my TP / Went my way, short of TP / Went against me / Chopped sideways) and "Why I exited" (Hit my plan target / Plan reason / Fear of giving back profit / Impatience / Other). Old trades that already have a Continue / Reverse answer keep showing it.
- Daily Debrief: quick-pick buttons above the first four questions. The text boxes are still there. Picks are included in the PDF.
- Settings, Your journal, Exit & Debrief Quick Picks: edit the wording of every option, one per line.
- Analytics, Mistakes: new "How I exit" (count and P&L for each pick) and "Debrief patterns" (how many days you picked each answer).

## 1.3.6 (Dec 22, 2026)
- Calendar goals. Settings, Your journal, Daily & Weekly Goals: set a daily loss limit ($), daily point target, weekly loss limit and weekly point target (all optional). Days and weeks on the calendar show 🎯 when the target is reached and 🛑 when the loss limit is reached.

## 1.3.5 (Dec 22, 2026)
- Mistake tags are now your own list. "+ New tag" on a trade adds one. Settings, Your journal, Mistake Tags lets you delete tags (with a confirmation). Trades that already have a deleted tag keep it and it still counts in Analytics.
- Analytics, Mistakes: new "What each mistake cost" (total and average P&L of the trades carrying each tag, tap a row to see them).
- Analytics, Mistakes: new "Rules: followed vs broken" (your P&L when you answered Yes versus No to each rule).

## 1.3.4 (Dec 22, 2026)
- Settings is grouped: Your trading, Your journal, Connections, This app. Wider on a computer screen. Every setting is still there.
- Settings now save by themselves a moment after you stop typing. "Save now" is still there.

## 1.3.3 (Dec 22, 2026)
- Futures: YM, MYM, ES, MES, NQ and MNQ buttons on the new-trade form, with the right dollars per point ($5, $0.50, $50, $5, $20, $2). The size box says "Contracts" for these.
- New Settings section "Futures Contracts": edit dollars per point, set your round-trip fee per contract, add or remove contracts, and set the default number of contracts.
- P&L is shown after fees for futures (fees start at 0 until you set them), with a gross / fees / net line on the trade form.
- Optional contract month (for example YMH7) so the TradingView link opens the exact contract. Without it the link uses the continuous contract (YM1!).
- CFD trades (US30, Gold, forex) are calculated exactly as before.

## 1.3.2 (Dec 22, 2026)
- New look to match Budget Assistant: same colors, fonts and top menu on the computer, bottom tab bar on a phone-sized window.
- Light / Dark / Match my device choice at the top of Settings (saved on this computer only).
- Layout adapts to window size: calendar, stat cards and button rows fit narrow windows.
- Every screen and feature is unchanged.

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
