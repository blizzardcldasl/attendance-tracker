# Hybrid Attendance Tracker

A single-file static web app for tracking your in-office days against a hybrid-policy
target (default 60% of eligible weekdays). One adaptive HTML file — pick where your data
lives, set everything up in-app, done.

No build tools. No frameworks. No tracking. Vanilla HTML/CSS/JS in one file.

> **Just want to use it? → [INSTRUCTIONS.md](INSTRUCTIONS.md)** (setup, storage modes, daily use).

## What changed (unified rebuild)

This used to be two hand-maintained files (`index.html` cloud + `index-local.html` local)
configured by editing a code block at the top. They've been **merged into one app** with an
in-app Settings panel, so there's nothing to edit in source. Choose a storage mode on first
run; change anything later under **Settings (⚙)**.

## Storage modes

| Mode | Setup | Notes |
|------|-------|-------|
| **This device** | none | Data in `localStorage`, this browser only. Instant start. |
| **Google Sheet (No OAuth)** | paste one Web App URL | Syncs to a Sheet you own via a small **Apps Script** Web App. No Google Cloud project, no OAuth consent screen. **Recommended for syncing.** See [`apps-script/Code.gs`](apps-script/Code.gs) + [`apps-script/SMOKE-TEST.md`](apps-script/SMOKE-TEST.md). |
| **Sheet · OAuth** | Sheet ID + OAuth Client ID | Advanced. Direct Sheets v4 API; lower latency; needs a Google Cloud OAuth client (see [SETUP.md](SETUP.md)). |

## Features

- **In-app settings** — name, target %, start date, holiday region, work-week, custom
  holidays, storage mode. Nothing to edit in code.
- **Custom statuses** — rename/recolor the built-ins (Office, Remote, PTO, Sick, Travel,
  Floating Holiday) and add your own. Each status has a **behavior** that drives the math:
  *counts as in-office* / *eligible day (not office)* / *excluded from eligibility*. So a
  company that counts "Client Site" as in-office can model it exactly.
- **Click-to-cycle calendar** — click any eligible day to step through Office → Remote →
  Plan-Office → empty (the cycle adapts to your statuses).
- **Confirmed vs planned** — solid = it happened, dashed = upcoming intent. Past planned
  days you didn't promote get an amber ring + a one-click "Confirm all" banner.
- **Live compliance math** — Confirmed Rate, Projected Rate, Eligible Days, Still Needed,
  progress bar with target marker.
- **Flexible work-week** — pick which days count (e.g. a 4-day week), and whether the
  calendar starts on Sunday or Monday.
- **Synced settings** — in a Google Sheet mode, target, start date, work week, statuses and
  holidays are shared by every device; the tab refreshes from the Sheet when you come back to it.
- **Quarterly summary** — in-office compliance by quarter from your start date to now.
- **Portability** — JSON export/import (full backup), and `.ics` calendar export.
- **Holiday-aware** — region preset (US/UK/CA/AU/DE/FR/None) + your custom company days are
  excluded from eligible weekdays and shown in violet. Turn off a region holiday you don't
  get for one date, or for every year.
- **Mobile responsive**, accessible (WCAG AA contrast, keyboard-navigable, focus rings).

## How holidays work

Holidays are computed **client-side** from your selected region preset (current and
surrounding years, via a date algorithm — no lookup table to maintain) plus any **custom
holidays** you add in Settings. There is no separate `Holidays` sheet tab to manage; in a
sync mode your holiday choices travel with the rest of the shared settings (see below).

Adding a holiday on a weekday **reduces eligible weekdays by 1** and lowers "Still Needed"
proportionally:

- `Eligible Days = work-week days in month, on/after start, minus holidays and any 'excluded' status`
- `Still Needed  = ceil(Eligible × Target%/100) − confirmed office − planned office`

## Data shape (sync modes)

The Sheet's `Tracker` tab (created automatically):

| Col | Header | Format | Notes |
|---|---|---|---|
| A | Date | `YYYY-MM-DD` (kept as text) | Primary key — upserted by date |
| B | Day | `Mon`, `Tue`, … | Computed on write |
| C | Type | `s-office`, `p-remote`, … | `s-` = confirmed, `p-` = planned; base is the status key |
| D | Note | Free text | Optional |
| E | Updated | `YYYY-MM-DD HH:MM:SS` | Audit trail |

One extra row with Date `#settings` (Type `settings`, JSON in Note) holds the **shared
settings** — target %, start date, work week, statuses, region and turned-off/custom
holidays — so every device scores days the same way. Don't edit or delete it by hand.
The Sheet's copy wins when a device loads, except for edits a device made that never
reached the Sheet (offline, or a failed save): those are pushed instead of reverted.
Older builds kept holidays only, in a `#holidays` row; it is upgraded automatically.

Your name, the calendar's week start and the connection details stay in `localStorage` on
each device. Everything travels via **Export/Import JSON** (importing in a sync mode writes
the backup's days into the Sheet).

> **Per-device setup:** the *Sheet* is shared, but the config pointing at it is not — so in
> a sync mode you must **enter the Web App URL (and token, if any) once on each
> device/browser** you use. This is a one-time step per device, provided you keep a
> stable `/exec` URL: when redeploying the Apps Script, use **Manage deployments ▸ edit the
> existing deployment ▸ New version** (which keeps the same URL) rather than *New
> deployment* (which mints a new URL and forces you to re-enter it everywhere).

## Tech notes

- Single HTML file. No build, no bundler, no transpiler.
- **Storage adapter**: one interface (`init / loadEntries / writeRow / clearRow / ready`),
  three implementations — `LocalStore`, `AppsScriptStore` (no-OAuth), `SheetsStore` (OAuth).
- **No-OAuth path**: the browser sends each request as a single `payload` GET query
  parameter (no body, no custom headers → a "simple" request with no CORS preflight) to a
  deployed Apps Script Web App, which writes the Sheet server-side under the owner's
  identity. The Web App URL is the only credential. GET (vs a POST body) also slips past
  corporate DLP / upload-inspection proxies that block cross-origin POST uploads to Google.
- **Status registry**: statuses + behaviors drive the compliance math; the calendar,
  legend, dropdown, log and quick-cycle all render from it (inline colors).
- Optimistic UI: every mutation updates state and re-renders, then fires the write; on
  failure it reverts and the sync dot turns red.
- Holiday engine: Easter via the Anonymous Gregorian algorithm; nth-/last-weekday helpers;
  per-country observed-day rules.
- Google's sign-in script is loaded only in the OAuth mode; local and Apps Script users
  never contact `accounts.google.com`.
- The Apps Script serializes writes with a script lock and cleans up duplicate rows for a
  date. After updating `Code.gs`, redeploy with **Manage deployments ▸ edit ▸ New version**.
- Build stamp is in the "Log a Day" footer + console — confirm what's deployed.
- Fonts: [Inter](https://rsms.me/inter/) + [Fraunces](https://fonts.google.com/specimen/Fraunces).

## Tests

The compliance math, holiday rules, settings sync and import are covered by tests that
load `index.html`'s script in Node (no dependencies, no build):

```bash
node --test tests/*.test.mjs
```

## Quick start

See **[INSTRUCTIONS.md](INSTRUCTIONS.md)**. Short version: open `index.html`, complete the
Welcome screen, pick **This device** to start instantly — or **Google Sheet (No OAuth)** and
follow the Apps Script steps to sync.

## Browser support

Recent Chrome, Safari, Firefox, Edge. Uses `aspect-ratio`, optional chaining, `fetch`.

## License

[MIT](LICENSE) — do whatever you want with it.
