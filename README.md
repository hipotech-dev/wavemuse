# WaveMuse

**Your music. Your world. Your wave.** A private, offline-first music player, built as an installable PWA.

## Setup

Requires Node.js 22 or newer.

```bash
npm install
npm run dev        # http://localhost:5173 (no service worker in dev)
npm run build      # type-check and build into dist/
npm run preview    # serve dist/ at http://localhost:4173, with offline support
```

## Deploy

`dist/` is a static site. It **must be served over HTTPS** (localhost is the only exception), or
installation, offline mode and hashing will not work.

- **Netlify / Vercel / Cloudflare Pages:** build command `npm run build`, output folder `dist`.
- **GitHub Pages:** publish the contents of `dist`. Paths are relative and routing uses the URL hash, so a sub-folder works.
- **Own server:** serve `dist/`; do not cache `sw.js` or `index.html` for long.

Changing the site's address (origin) later gives users an empty library, because browser storage belongs to the origin.

## Install on iPhone or iPad

1. Open the deployed WaveMuse address in **Safari**.
2. Tap the **Share** button.
3. Select **Add to Home Screen**.
4. Tap **Add** to confirm.
5. Launch WaveMuse from the Home Screen.

Install first, then import music: the installed app may not share storage with the Safari tab.

## Tests

```bash
npm test                        # unit and storage tests (Vitest)
npx playwright install chromium # once
npm run e2e                     # full browser journey, including offline restart
```

The browser test uses Chromium with an iPhone-sized screen. **It does not test iOS or Safari.**
**No physical device testing has been done.** Use the checklist below before relying on the app.

### Device checklist (iPhone Safari, installed iPhone PWA, iPad Safari, Android Chrome)

| Check | What to do |
|---|---|
| Import | Pick several files from Files and from a cloud provider |
| First tap | Right after launch, tap a song: it should start without a second tap |
| Screen lock | Play, lock the phone, let at least three tracks advance |
| App switching | Play, use other apps for 10 minutes |
| Lock-screen controls | Title, artwork, play/pause, previous, next, scrubbing |
| Headphones | AirPods and other Bluetooth buttons; disconnecting should pause |
| Interruptions | Receive a call or play a video elsewhere, then resume |
| Persistence | Force-quit, reopen, confirm library and position |
| Offline | Aeroplane mode, launch from Home Screen, play |

## Backup and restore

Settings → Library → **Back up full library** writes songs, artwork, playlists, favourites and
preferences to one `.wmbackup` file; then tap **Save backup file**. **Restore from backup** checks the
whole file first, then adds to the library without replacing anything in it. The file is not encrypted.

## Architecture

```
src/
  app/          shell, routing, onboarding
  components/   shared UI (track list, dialogs, artwork)
  features/     home, search, library, playlists, player, import, settings
  services/
    audio/          engine.ts (the only playback code), queue.ts (pure)
    media-session/  lock-screen and headset controls
    metadata/       tag parsing in a Web Worker, artwork resizing
    storage/        blobStore.ts (OPFS or IndexedDB), repository.ts (all record writes)
    offline/        service-worker registration
  database/     Dexie schema, versioned
  stores/       Zustand: settings, UI, library mirror
```

Design decisions:

- **One `<audio>` element** for the life of the app. The previous and next tracks are prepared in advance so that skipping and auto-advance can swap sources immediately, which matters on a locked iPhone.
- **Albums, artists and genres are computed from tracks**, not stored, so they cannot go stale.
- **Audio is stored apart from metadata.** A song is listed only after its bytes are saved. A journal cleans up imports or deletions interrupted midway.
- **Database changes:** add a new `version(n)` block in `database/db.ts`; never edit a released one.
- **Updates wait for the user**, so a new release never reloads the app in the middle of a song.

## Known limitations

**iOS and browsers**
- Background and lock-screen playback are controlled by the operating system. Calls, other audio apps or memory pressure can stop it, and behaviour varies between iOS versions.
- iOS ignores web volume control, so the volume slider is hidden there. Use the hardware buttons.
- Folder import is not offered on iPhone or iPad. Drag and drop is for desktop.
- Browsers can evict site data. WaveMuse requests persistent storage, which the browser may refuse. Keep your original files.
- Storage quota and usage figures are browser estimates.
- Codec support varies (FLAC, OGG, Opus especially). DRM-protected files cannot play.

**Not included**
- Verified crossfade on iPhone and iPad (experimental there). Both features use two audio elements; gapless is near-gapless, not sample-accurate.
- Cloud sync, streaming, accounts, online lyrics or recommendations. Lyrics show only if the file has them or you type them in.
- Restoring a library from the metadata export (it is a record only, without audio). Use the full library backup instead.
- Editing artwork for a whole album at once (edit per song).

**Behaviour to know**
- Keep the app open while importing. Files already listed are safe if it is interrupted.
- "Cancel" stops after the file being processed.
- A song appears only once in a playlist.
- Each file is read fully into memory while importing, so very large files (hundreds of MB) may fail on older phones.

## Privacy

Music, playlists and history stay on the device. There is no account, analytics or upload, and a
Content Security Policy limits network requests to the app's own origin.
