# WaveMuse corrective engineering report (28 December 2026)

## Status
Type-check clean, 96/96 unit tests, 2/2 browser journeys in Chromium, production build succeeds.
**Nothing has been tested on an iPhone or in Safari.** Treat every iOS behaviour below as unverified.

## 1–2. Confirmed bugs and root causes

Reproduced against the original engine with a fake media element:

| Symptom | Root cause |
|---|---|
| Tapping play on a stuck song does nothing useful | An `AbortError`, or a `play()` that never settles, left status `loading` with the intent to play set. The button showed Play, and `toggle()` paused. |
| Restored song looks permanently busy | With no `canplay` (iOS before a tap), status never left `loading`. |
| Resume keeps failing after one error | Retry reused the same cached object URL. |

Reproduced in Chromium on the original build:
- The CSP blocked the silent `data:` clip that unlocks the second player, so that unlock never worked in production.

Found by reading the code:
- A restore still in progress could replace a song the listener had just started.
- A saved queue was trusted without validation.
- A failure in start-up clean-up stopped the session from being restored at all.
- The splash left after 2.3 s even if settings had not loaded, showing a blank screen.
- "Clear app cache" removed service workers and caches of **every** app on the same origin.

Which of these you were hitting on your iPhone is not known.

## 3. Files
New: `services/audio/session.ts`, `services/storage/backup.ts`, `services/offline/cache.ts`,
`stores/startup.ts`, `features/settings/BackupPanel.tsx`, tests `restore`, `backup`, `app`, `e2e/restore.spec.ts`.

Changed: `engine.ts`, `audio/index.ts`, `queue.ts`, `mediaSession.ts`, `App.tsx`, `Splash.tsx`,
`HomePage.tsx`, `SettingsPage.tsx`, `stores/settings.ts`, `utils/group.ts`, `vite.config.ts`,
two existing test files, `README.md`, `LOCKSCREEN_FIX.md`.

## 4. Architecture
- `engine.resume()` is the single resume operation. Home, mini player, Now Playing, lock screen and interruption recovery all use it. It returns success or a reason.
- `restart()` is new, with a **Start over** button under Continue listening.
- Operation IDs discard stale work; repeated taps share one attempt; storage and `play()` time out after 12 s.
- A restore ends in `ready`. A song that cannot load stays on screen with its position.
- **Deviation:** commands are not queued. Waiting behind an earlier command would take `play()` out of the tap, which iOS rejects. The latest command wins instead.
- **Not done:** there is no formal state-transition table; transitions are guarded individually.
- Media Session: same five actions, seek buttons still cleared, now with full cleanup.
- One audio element remains the iOS default (already the case). No silent keep-alive was added.
- `media-src` now also allows `data:`.

## 5. Database migration
None. The schema is still version 1. One new key-value record, `sessionPosition`, holds the position so the whole queue is not rewritten every 5 seconds. Sessions from the previous release load unchanged. Rolling back would resume at an older position.

## Full library backup
Songs, artwork, playlists, favourites, history and preferences in one versioned file with SHA-256 checks.
The file is checked completely before anything is written. Restore only adds; preferences apply only to an empty library.

## PWA identity
The manifest is unchanged. `id` is `/wavemuse`, resolved against the origin, while scope and start URL are relative.
They line up only if the app is served under `/wavemuse/`; the repository does not say where it is deployed.
Changing `id` could make an installed copy count as a new app, so it needs a migration plan.
The wrong-app-from-Lock-Screen issue is **not** claimed fixed.

## 6–7. Tests and build
Unit: 96 (55 before). Browser: the existing journey (failing before the CSP fix) and a new resume, start over, backup, wipe, restore journey.
An independent review found 8 defects in the first version of these changes; all are fixed with tests.
Main bundle 633 kB, 195 kB gzipped (previously 608 kB).

## 8. Physical-device results
None. Use the two checklists in `LOCKSCREEN_FIX.md`.

## 9. Limitations
- A PWA cannot control iOS interruptions or keep playing when the system stops it.
- If a file must be re-read from storage during a tap, iOS may ask for a second tap.
- Backup is untested with large libraries and with the iOS share sheet. It has no cancel button and is not encrypted.
- Restoring needs free space for the songs being added.
- Album grids are not virtualised, and import still reads each file fully into memory.

## 10. Next steps
1. Deploy to a test path and run the iPhone checklists.
2. Before relying on backup, save one from your real library and restore it on a second device.
3. Confirm the deployment URL to settle the PWA identity question.
4. If Lock Screen or interruption results are not good enough, build the native player described in `NATIVE_IOS.md`.
