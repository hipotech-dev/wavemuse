# Lock Screen fix: status and iPhone test

**Not yet verified on an iPhone.**

## Wrong app opens from Now Playing
Not confirmed as fixed. An Apple Developer Forums report (FB25262874, iOS 26.7.1) describes the same
fault with a plain media element and no Media Session code. No web workaround is known.
The manifest `id` change corrects a separate identity flaw and is not expected to fix this.

## Before reinstalling
iOS reads the manifest when the app is added to the Home Screen. **Removing the Home Screen app can
delete its imported music**, and "Export library metadata" does not contain the audio.
Keep the original files, or leave the old icon in place until you have them.
On Android and desktop, the new `id` may make an existing install count as a different app.

## iPhone checklist (record iOS version and pass/fail)
Run once in Safari and once from the Home Screen.

1. Import three tracks, play, lock.
2. Previous and Next are shown, not 10-second skips.
3. Play/Pause, Next, Previous (after 3 s restarts; before 3 s goes back). Scrub.
4. Pause, press Next: the next track plays.
5. Let three tracks advance while locked.
6. Take a call or play other audio, then resume.
7. Pause for several minutes, then press Play.
8. Tap the card's artwork: note which app opens.
9. Repeat step 8 with the other web apps installed, and after restarting WaveMuse.

Step 8 failing while steps 2–7 pass means launch routing, not media controls.

## Restore and interruption checklist
Run from the Home Screen app.

1. Play, pause mid-song, swipe the app away, reopen: nothing plays, the song and position show.
2. Tap Resume on Home: it plays from that position with one tap. Repeat with the mini player and Now Playing.
3. Reopen and tap Start over: it plays from 0:00.
4. Leave the app in the background for an hour, return, tap Play.
5. Reopen in Aeroplane mode and resume.
6. Lock screen, straight after reopening and before any tap in the app: note what the card shows.
7. Take a call while playing: it may resume on return. Pause yourself first: it must stay paused.
8. Back up the library, save the file to Files, and check its size. Restore it on a second device if possible.

