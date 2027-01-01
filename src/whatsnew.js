// Plain-language notes shown to people in the app.
// To add a release: put a new entry at the TOP of RELEASES with the new version and 2 to 4 short lines.

export const WELCOME = [
  ["📅", "Calendar and Log", "Every trade with its dollars and points, by day, week and month."],
  ["📝", "Fast logging", "Tap + New, or import a CSV from your broker."],
  ["🏦", "Accounts", "Track eval, funded and live accounts with their rules and balances."],
  ["🧠", "Mistakes and rules", "Tag mistakes, see what they cost, and get a weekly review."],
  ["📸", "Screenshots", "Attach chart pictures to each trade."],
  ["☁️", "Phone and cloud sync (optional)", "Use the same journal on your phone and computer. Setup steps are in the Guide tab."],
  ["🔒", "Private by default", "Your trades stay on this device unless you turn on your own cloud sync."],
];

export const RELEASES = [
  { v: "1.5.24", title: "Cloud sync uses far less data", items: ["Syncing now downloads only what changed since the last sync, instead of every trade each time. An idle sync is a few KB.", "The app syncs less often when it is minimized or you have been away for a while, and catches up the moment you come back.", "Fixed a junk row that was re-sent to the cloud every 2 minutes, and stopped trades from carrying a hidden copy of themselves with pictures inside.", "New in Settings, Cloud Sync: Full re-check, which downloads everything once if you ever want to double-check."] },
  { v: "1.5.23", title: "+ New tag works on the PC", items: ["The \"+ New tag\" button in a trade (What Went Wrong) did nothing in the desktop app. It now opens a small box: type the tag and press Enter. \"Start next stage\" on an account had the same problem and is fixed too."] },
  { v: "1.5.22", title: "Clearer one-day limit bar", items: ["The \"Most in one day\" bar on an account now shows today only, so it is empty on a day you haven't traded. Your best day so far is written under it. The warning says which is which."] },
  { v: "1.5.21", title: "No calendar flash on opening", items: ["When you open the app, it now waits until your journal has loaded before showing anything, so the calendar no longer flashes before the start screen."] },
  { v: "1.5.20", title: "Select and delete several trades", items: ["On the Log, tap \"Select trades\", tick the trades you want gone (or \"Select all shown\"), then tap Delete. One confirmation, and they are removed from your other devices too. Handy for clearing a bad import before importing again."] },
  { v: "1.5.19", title: "Exact prices on re-import", items: ["If you imported a broker file before, the app remembered the old rounded price column and kept using it. It now switches to the exact average price column when the file has one, so imported dollars match your broker to the cent."] },
  { v: "1.5.18", title: "Scaled trades get the right dollars", items: ["If you add to or take off part of a position, the imported trade now counts everything you bought, so the dollars and commission match your broker. Applies to trades imported from now on."] },
  { v: "1.5.17", title: "Calendar follows the broker's trading day", items: ["A trade placed after 6 PM Eastern now counts on the next day, the same as your broker. You can turn this off in Settings, Sessions.", "CSV import now uses the exact average price when the file has one, so dollars match the broker more closely."] },
  { v: "1.5.16", title: "Easier first start", items: ["New users now get a \"Show me how to start\" button on the welcome card, and the Guide starts with a simple 7-step list."] },
  { v: "1.5.15", title: "Close time goes in Close time", items: ["If the broker only gives the closing time, it now sits under Close time and the form asks you to add the open time. Add it and the note goes away."] },
  { v: "1.5.14", title: "The closed-time warning clears reliably", items: ["Change the time and the yellow warning goes away (also after Save). New button: \"This time is right, hide this\"."] },
  { v: "1.5.13", title: "Back and Save stay visible on saved trades", items: ["On the phone, opening a saved trade now shows the floating Back and Save Trade bar, just like a new trade."] },
  { v: "1.5.12", title: "Every instrument gets a breakdown", items: ["Analytics Overview now shows a breakdown card for every instrument you trade (MYM, futures, anything), not just US30 and gold."] },
  { v: "1.5.11", title: "New goals now save right away", items: ["A goal you add starts with a real number (you can change it), so it saves and shows up on your other devices straight away."] },
  { v: "1.5.10", title: "Sync says what happened to settings", items: ["The sync message now tells you if your settings (goals, rules) were sent, received or already matched."] },
  { v: "1.5.9", title: "Settings reach your other devices faster", items: ["A goal or setting you change is sent to the cloud a few seconds later, and your other devices check for changes every 2 minutes."] },
  { v: "1.5.8", title: "Goals no longer disappear", items: ["Fixed: goals or settings added on one device could be wiped by another device that had Settings open. Settings now saves only what you change, and new settings from a sync appear on the screen."] },
  { v: "1.5.7", title: "Tilt label follows your streak setting", items: [
    "Analytics, Tilt: the losing-streak line no longer says \"2+\" now that you can change that number. It reads \"Traded after hitting your losing-streak limit\".",
  ] },
  { v: "1.5.6", title: "Candle setup chart is readable", items: [
    "Analytics, Candle Setup Distribution: the names no longer pile on top of each other or get cut off. The pie stays, and a list next to it shows each setup with its colour and percentage. The bar chart above it now shows every setup name too. Tap a setup in the list or a slice to see those trades.",
    "Fixed: after tapping a trade on the P&L curve and pressing Back to Analytics, you land on the P&L curve again (same account and month too), not on another tab. This works from every Analytics tab.",
    "Every trade card in the Log now shows its trade number (#1 is the oldest). It is the same number as on the P&L curve, and it renumbers itself when you add or delete trades. The curve now follows date order too.",
  ] },
  { v: "1.5.5", title: "Guide links you can click", items: [
    "Guide, Giving the app to a friend: step 1 is now a link that downloads the newest Windows installer straight away, and the phone address is a link too.",
  ] },
  { v: "1.5.4", title: "Fonts now live inside the app", items: [
    "The app's fonts are now built in. It no longer contacts Google when it opens, so nothing leaves your device unless you turn on your own cloud sync. Looks are the same, and text no longer flickers on first load.",
    "The printed weekly report has its font built in as well.",
  ] },
  { v: "1.5.3", title: "Minimum trade score removed", items: [
    "Removed the \"Minimum trade score\" goal. A trade that scored low should not lose more score points for being flagged. The other goals are unchanged.",
  ] },
  { v: "1.5.2", title: "Add and delete your own goals", items: [
    "Settings, Daily & Weekly Goals is now a list. Tap \"+ Add a goal\" to pick from daily, weekly, streak and per-trade goals, type a number, and you are done. Tap the ✕ to delete any goal, including the ones that were there before.",
    "New goals: daily and weekly profit targets in dollars, point loss limits, max trades per week, stop after N wins in a row, max loss on one trade, minimum share of your rules followed, and minimum trade score.",
    "Every tilt trigger is now on the list so you can change it or turn it off: stop after N losses in a row (it was fixed at 2), bigger size after a loss, wait time after a loss, and max trades per day. Tilt, the calendar 🎯/🛑 marks and the Analytics Tilt page follow whatever is on your list.",
    "Delete a goal and its flag disappears everywhere, including on old trades.",
  ] },
  { v: "1.5.1", title: "Pop-ups fit small windows", items: [
    "The warning pop-up on calendar days (tilt, goals and so on) now always fits the window. If there is not enough room below the day it opens above it, and a long one scrolls inside itself when you tap it.",
  ] },
  { v: "1.5.0", title: "Tilt now follows all your goals", items: [
    "Tilt now watches every goal in Settings, Your rules, Daily & Weekly Goals. A trade taken after you reached the daily point target, or after you hit the weekly loss limit or weekly point target, is flagged as tilt, just like trading past the daily loss limit.",
    "Flagged trades lose the tilt points in their score, the same as the other tilt flags. Leave a goal empty to switch its flag off. Weeks run Sunday to Saturday, like the calendar.",
    "The Tilt page in Analytics lists the new flags by name.",
  ] },
  { v: "1.4.9", title: "Instrument is now a dropdown", items: [
    "On the trade form, the big instrument buttons are replaced by one dropdown per market: Forex (US30 and XAUUSD at the top, then pairs, indices, commodities, crypto) and Futures (YM, MYM, ES, MES, NQ, MNQ with the dollars per point).",
    "A futures account shows only the futures dropdown and a forex account only the forex dropdown. When a trade comes from a file or you edit it, its instrument is already selected.",
  ] },
  { v: "1.4.8", title: "Folded sections show if they are filled in", items: [
    "On the trade form, Market read and Chart screenshots now show a tag in their header: \"Not filled in\" (amber), \"2 of 5\", or \"✓ Done\", so a folded section can't be skipped by accident.",
  ] },
  { v: "1.4.7", title: "Needs journaling follows what you're viewing", items: [
    "The 📝 Needs journaling button now counts only the trades inside the day or date range you are looking at, and it disappears when there are none there.",
  ] },
  { v: "1.4.6", title: "Faster journaling", items: [
    "New trade form: an ✓ All Yes button answers every rule with Yes in one tap. Tap No on the ones you broke.",
    "Contracts / lot size now start from what you used last time on that instrument (same account first). Type your own number and it stays.",
    "Log: a 📝 Needs journaling button shows trades with no rule answers yet, and Open the newest one jumps straight to it.",
    "Saving a trade whose entry or exit price is far from your usual for that instrument now asks \"Save it anyway?\" first (needs 8 earlier trades on that instrument).",
    "Fixed: opening the edit screen for a trade with no screenshot list could crash.",
  ] },
  { v: "1.4.5", title: "Red dot clears once you've looked", items: [
    "After you open the error list, the red dot on Settings goes away. It comes back only for a new error, or while a cloud sync problem is still happening.",
  ] },
  { v: "1.4.4", title: "One Save button on the phone", items: [
    "On the phone, the new trade form now has just one Save and Back bar at the bottom. The extra Save and Cancel buttons above it are gone on the phone (the computer keeps both).",
  ] },
  { v: "1.4.3", title: "Phone scrolling fixed", items: [
    "The Back and Save buttons on the new trade form now sit at the very bottom of the phone screen instead of floating over the last fields.",
    "The week review pop-up scrolls on its own, keeps its Close button at the top, covers the tab bar, and the page behind it no longer slides sideways or gets stuck.",
  ] },
  { v: "1.4.2", title: "New trade time and sessions fixed", items: [
    "A new trade now starts at the current New York time. It was starting at universal time, hours ahead of your clock.",
    "Trades that only have a close time are now moved to the new session hours too, so the Old overlap bar in Analytics, Sessions empties out.",
  ] },
  { v: "1.4.1", title: "Market chosen when you make an account", items: [
    "A new account now asks Futures or Forex right after its type, so it is fixed from the start. Accounts you already had were filled in once from their trades and stay that way. You can still change it any time in Settings, Trading Accounts.",
  ] },
  { v: "1.4.0", title: "New trade form and sessions", items: [
    "Pick the account first. A futures account shows only your futures contracts, a forex account shows only forex. Set each account's Market in Settings, Trading Accounts. Futures sizes say minis or micros.",
    "Sessions follow your entry time in Eastern time, the same hours all year: Asian 5pm to 3am, London 3 to 8am, New York 8am to 5pm. A trade counts in one session only (your 9:30 open is New York). Older trades were moved to these hours automatically.",
    "Market read and Chart screenshots are folded away on the form until you open them. Rules, tags, confluences and grade stay visible.",
    "\"What went right\" tags are now editable in Settings, Right Tags.",
  ] },
  { v: "1.3.99", title: "AI chart review removed", items: [
    "The \"AI Analyze Charts\" button is gone from New trade (AI could not read exact prices from screenshots). Your screenshots are unchanged, and any review already saved on a trade is still shown.",
  ] },
  { v: "1.3.98", title: "Errors moved to Settings", items: [
    "The Errors tab is now a section in Settings (under This app). If the app catches a problem, a small red dot shows on Settings.",
  ] },
  { v: "1.3.97", title: "CSV export button removed", items: [
    "The ↓ CSV button is gone. Backup & Restore keeps your data safe, and the weekly PDF is for sharing. Importing a broker CSV still works.",
  ] },
  { v: "1.3.96", title: "Tidier menu, AI Fill removed", items: [
    "Setups now sits in the Quality group of the Analytics menu, next to Setup Grades.",
    "The AI Fill tab on New trade is gone (it did not work and was built for forex). New trade opens straight to the form.",
  ] },
  { v: "1.3.95", title: "Calendar: just the balance", items: [
    "When you pick an account on the Calendar, the long line of account details is gone. The balance now shows as a square next to Month P&L, Trades, Wins and Losses. (The full details are on the Accounts tab.)",
  ] },
  { v: "1.3.94", title: "Log sorting fixed", items: [
    "Newest first now really puts the newest trade at the top, and Oldest first puts the oldest at the top. Before, they were the wrong way round.",
  ] },
  { v: "1.3.93", title: "Side menu is now the navigation", items: [
    "On the computer, the left menu groups are now folders: click Performance, Quality and so on to open or close them, then click a page.",
    "Clicking Analytics opens Overview, and the row of tabs across the top of Analytics and the Guide is gone on the computer because the menu does that job. The phone keeps its tabs.",
    "Under Accounts, All accounts shows every card, and clicking one account shows only that account.",
  ] },
  { v: "1.3.92", title: "First-use tips (you can turn them off)", items: [
    "Small notes now appear once on a screen with something new (the side menu and ⓘ Key, scores and the 🏆 / L marks, the limit bars on Accounts, and the Rule Following, Debrief vs Results and Edge Check tabs). Tap Got it and it stays hidden on all your devices.",
    "Settings, First-use tips: Show all tips again (acts like the first time), or turn tips off completely. Try them and keep or drop them.",
  ] },
  { v: "1.3.91", title: "Edge Check, and three months in Monthly", items: [
    "New in Analytics: Edge Check. It compares your last 20 trades with all the trades before them (win rate, average R, average result) and tells you if you are doing worse, better or about the same as usual, with two charts of how it has moved. Needs at least 30 trades.",
    "The Monthly scorecard now shows three months side by side: the one you pick, the month before, and the month before that. Each arrow compares a month with the one on its right.",
  ] },
  { v: "1.3.90", title: "Minimum trading days", items: [
    "New optional box on each account (Settings, Trading Accounts, Edit): Minimum trading days needed. A trading day is any day with a trade.",
    "If you fill it in, the Accounts card shows a Trading days line with a progress bar, for example 2 of 5. Leave it blank and nothing shows.",
  ] },
  { v: "1.3.89", title: "Quick re-entry is now 1 minute", items: [
    "The tilt check for jumping back in after a loss now starts at 1 minute instead of 15, and counts from when the losing trade closed (if its exit time is saved). You can still change it in Settings, Daily & Weekly Goals.",
    "If you had typed your own number there before, that number stays; change it to 1 if you want the new setting.",
  ] },
  { v: "1.3.88", title: "Calendar icons work by tap on the phone", items: [
    "On the phone, tap a ⚠️ (or 🎯, 🛑, 🏆, L) on the calendar to see its list. Tap it again, or tap anywhere else, to close it. On the computer you still just hover.",
  ] },
  { v: "1.3.87", title: "Side menu with lists", items: [
    "On the computer, Analytics, Accounts, Settings and the Guide now open a short list in the left menu. Click an item to jump straight to it (Analytics is grouped as Performance, When and where, Quality, Behavior; Settings as Trading setup, Your rules, Quick picks and replay, Connections, This app).",
    "Under Accounts, each of your accounts is listed with a dot: green is fine, yellow is close to a limit, red is at a limit. Click a name to jump to its card, or choose + Add account.",
    "The old Accounts page inside Analytics is gone because the Accounts tab already shows the same numbers. The Accounts tab gained a Worst day line.",
  ] },
  { v: "1.3.86", title: "Calendar fits the screen, Log sorting", items: [
    "On the computer, the calendar now sizes itself so the whole month fits the window with no scrolling, for months with five or six weeks.",
    "The Log has a Sort by box: newest first (as before), oldest first, biggest win, biggest loss, highest score, lowest score. It remembers your choice on each device.",
  ] },
  { v: "1.3.85", title: "Calendar icons show a short list", items: [
    "Hover over (or tap) the ⚠️ on a calendar day and the reasons drop down as a short list, one per line, instead of one long line. Repeats are combined, for example \"Re-entered within 15 min of a losing trade (9 times)\".",
    "The 🎯, 🛑, 🏆 and L icons use the same small pop-down.",
  ] },
  { v: "1.3.84", title: "Glossary and a cleaner calendar", items: [
    "The long line of symbol meanings under the calendar is gone. A small ⓘ Key button now opens a short list when you want it.",
    "New in the Guide: Glossary. A searchable list of every symbol and word the journal uses (R, score, tilt, drawdown, and more).",
  ] },
  { v: "1.3.83", title: "Side menu on the computer", items: [
    "On the computer, the tabs that ran across the top are now a menu down the left side (Calendar, Log, Analytics, Accounts, Psychology, Settings, Guide, Errors).",
    "The phone is unchanged: it keeps the bar along the bottom. The app still opens on the same screen as before.",
  ] },
  { v: "1.3.82", title: "Rule following and debrief results", items: [
    "New in Analytics: Rule Following. It compares the trades where you followed your rules with the trades where you broke one: number of trades, win rate, average R, and total result, plus a chart with a running total for each.",
    "A trade counts as rule-breaking if you answered No to a discipline rule on it, or the tilt detector flagged it. Mistake tags are not used. Trades with no rule answers are left out, and the page tells you how many.",
    "New in Analytics: Debrief vs Results. For each answer in your daily debrief (grade, how it felt, the four questions) it shows how many days you gave it and what you made on average on those days. Nothing new to type.",
  ] },
  { v: "1.3.81", title: "Limit bars on the Accounts cards", items: [
    "On each Accounts card, the daily loss limit, drawdown and most-in-one-day rows now have a progress bar. Green under 70%, yellow from 70%, red at 100%, the same as the warning bar on the Calendar and Log.",
  ] },
  { v: "1.3.80", title: "Early warnings before you hit a limit", items: [
    "A yellow or red bar now shows at the top of the Calendar and the Log when an account is getting close to a limit. Yellow starts when 70% is used, red at 100%.",
    "It watches three things for each open account: today's loss against the daily loss limit, how close the balance is to the drawdown floor, and today's profit against the most you can make in one day (the consistency rule).",
    "Nothing shows when you're not close to anything. The limits come from each account's settings.",
  ] },
  { v: "1.3.79", title: "Trade scores, best and worst of the month, R, monthly scorecard", items: [
    "Every trade now gets a score out of 100 that looks at your rules (setup grade, checks, mistake tags, tilt warnings, why you exited) and its result. Tap the score on a trade in the Log to see exactly how it was worked out.",
    "The best trade of each month gets a 🏆 and the worst gets a red L, on the calendar day and in the Log. A trade with something missing shows a * and can't win either mark.",
    "New in Analytics: R & Score (results in R, average R by setup grade, results by weekday, highest and lowest scores) and Monthly (this month against last month, with up and down arrows).",
    "R compares a result with what you risked, using the stop price saved on the trade. Trades with no stop price are listed so you can add it.",
    "Settings, Exit & Debrief Quick Picks: an optional Good / Neutral / Bad switch for each \"Why I exited\" reason. You never have to touch it; new reasons count as neutral.",
  ] },
  { v: "1.3.78", title: "Weekly copy to a folder (Windows)", items: [
    "New in Settings, Backup & Restore: \"Weekly copy to a folder\". Pick a folder (a OneDrive or Dropbox folder gives you an off-computer copy) and turn it on. About once a week, while the app is open, it saves a full backup file there and keeps the newest 8.",
    "It is off until you turn it on, and each computer has its own choice. You can also press \"Copy now\".",
  ] },
  { v: "1.3.77", title: "Backups now include your notes", items: [
    "Backup files and Restore points now include your daily debriefs, Psychology coaching profile and saved AI reviews, not only your trades.",
    "Fixed: \"Restore from Backup File\" in Settings did not actually restore anything. It now asks first, adds back whatever is missing (and any trade the backup has a newer copy of), and never deletes what you have now. It also reads your older backup files.",
  ] },
  { v: "1.3.76", title: "More things sync between devices", items: [
    "Your saved AI trade reviews, weekly AI reviews and Psychology coaching profile now sync between your phone and computer, like trades and debriefs do.",
    "The AI key and the monthly AI count still stay on each device on purpose, so keys are never uploaded.",
  ] },
  { v: "1.3.75", title: "Saved trade reviews, phone AI fix", items: [
    "AI trade reviews are now saved. Press Suggest on the same trade later and you get the same review straight away, without using AI again. If you edit the trade, or press Regenerate, it asks the AI for a fresh one.",
    "Phone: a key pasted with a stray space or line break no longer breaks the AI call. If the phone really cannot reach Google, you now get a clear message saying so.",
  ] },
  { v: "1.3.74", title: "AI key box on the phone", items: [
    "The phone app now has the AI Provider box in Settings (under Connections), so you can add your Gemini or Claude key on the phone. The key stays on that phone only.",
  ] },
  { v: "1.3.73", title: "Gemini AI handles busy times", items: [
    "If Google's AI says it is busy, the app now tries another Gemini model and waits a few seconds to try again, instead of giving up. If it is still busy you get a plain message to try again in a minute.",
    "The app remembers which Gemini model worked last and tries it first, so answers come back faster.",
  ] },
  { v: "1.3.72", title: "Clearer AI errors", items: [
    "When the AI can't answer a trade suggestion, the app now tells you the real reason (for example a bad key or a used-up free limit) instead of just saying it was blocked.",
  ] },
  { v: "1.3.71", title: "Coaching profile with no AI key", items: [
    "The Psychology coaching profile now builds instantly from coaching that is built into the app. No AI key, no internet, no cost.",
    "Each weak point also shows \"What your journal says\": real numbers from your own trades (for example how many trades were taken right after a loss and what they cost).",
    "If you have an AI key, a button on each weak point can rewrite it with AI. It is optional and counts toward your monthly AI limit.",
    "The Guide has a new section about AI keys, including how to get a free Gemini key.",
  ] },
  { v: "1.3.70", title: "Coaching profile fix", items: [
    "Fixed \"Generate My Coaching Profile\" (Psychology tab) failing: the AI answer was being cut short when you picked several weak points. It now gets enough room, and still works if the AI wraps its answer in extra text.",
    "If it can't generate, the message now says why (for example \"No API key set\") instead of a generic error.",
  ] },
  { v: "1.3.69", title: "Daily debriefs now sync", items: [
    "Your Daily Debriefs (Psychology tab) now sync between your phone and computer like trades do. Write one on the phone and it shows up on the PC a few seconds later, and the other way around.",
    "If you edit the same day on two devices, the most recent edit wins.",
    "Existing debriefs upload the first time each device syncs after updating. Update the phone and the PC, then give each a sync.",
    "Phone: the Setup Grades cards in Analytics no longer spill out of their boxes.",
  ] },
  { v: "1.3.68", title: "Save your week as a PDF", items: [
    "Open any week from the Calendar and press \"Save week as PDF\". The report has your totals, each day, the weekly review points, and every trade. Short notes from your Daily Debriefs (grade, bias, how it felt, tomorrow's focus) are included for days that have them.",
    "Tick \"Hide dollar amounts\" first if you want to share it with a friend or mentor without showing money.",
    "Phone: the whole month now fits on one screen with no scrolling, and Analytics cards (like Win / Loss) stack neatly instead of getting squeezed.",
  ] },
  { v: "1.3.67", title: "Restore points", items: [
    "The Windows app now saves a full copy of your trades and settings the first time a new version opens. If an update ever causes a problem, go to Settings, Backup & Restore, Restore points and press Restore.",
    "You can also save a restore point yourself at any time. Restoring saves your current data first, so it can be undone.",
    "Long messages (like the cloud problem notices) are now fully visible and stay on screen longer.",
  ] },
  { v: "1.3.66", title: "Link your phone with a QR code", items: [
    "After the one-click cloud setup, the PC shows a QR code. Scan it from the phone app and the phone is signed in. You can show it again with Settings, Cloud Sync, Link my phone.",
    "On a phone browser, a short banner now shows how to install the app on the home screen.",
    "If your free cloud project was paused after a quiet week, the app now says so and tells you how to restore it.",
    "Fixed two phone layout problems: cut-off buttons on Log cards and overlapping numbers in the Analytics summary.",
  ] },
  { v: "1.3.65", title: "One-click cloud setup", items: [
    "Settings, Cloud Sync has a new \"Set up my cloud for me\" button (Windows app). Paste a Supabase access token and it builds your private cloud for you.",
    "The Guide's Cloud Sync tab now starts with the easy way.",
  ] },
  { v: "1.3.64", title: "Welcome card and What's new", items: [
    "New users now get a short welcome card that shows what the app does.",
    "After each update you will see a short list of what changed. The full history is in the Guide tab, under What's new.",
  ] },
  { v: "1.3.63", title: "Step-by-step setup guide", items: [
    "The Guide tab has been rewritten. Cloud Sync now has detailed steps and a list of common problems and fixes.",
    "Backups: the Windows app already saves daily copies of your trades by itself.",
  ] },
  { v: "1.3.59", title: "Changes sync by themselves", items: [
    "Saving, editing or deleting a trade is sent to the cloud a few seconds later. You no longer need to press Sync first.",
  ] },
  { v: "1.3.58", title: "Contract month and faster phone updates", items: [
    "For futures, the contract month (like MYMH7) fills in from the trade date if you leave it empty.",
    "The phone app syncs when you switch back to it.",
  ] },
  { v: "1.3.57", title: "Big changes so far", items: [
    "Cloud Sync: sign in with your own Supabase project. The newest edit wins and deletes carry over.",
    "Screenshots sync between devices.",
    "Phone app: add the journal to your home screen from the web address in the Guide.",
    "Safer settings: daily safety copies, and buttons to choose which device's settings to keep.",
    "Settings, Trading Accounts: a panel to re-attach trades that lost their account.",
    "Index CFDs like US30 can have their own dollars per point for each account.",
  ] },
];

const num = v => String(v).split(".").map(n => parseInt(n, 10) || 0);
export function newer(a, b) { // is version a newer than b?
  const x = num(a), y = num(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}
