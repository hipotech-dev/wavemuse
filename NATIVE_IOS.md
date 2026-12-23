# If a native iOS app is needed

Not built. It needs a Mac with Xcode and a physical iPhone. Signing for distribution needs an Apple Developer account.

- AVAudioSession `.playback`, with the Audio background mode.
- One AVQueuePlayer owns audio; the web view must not play.
- Interruption and route-change notifications. Resume only when iOS says `shouldResume` and the user had not paused; pause on headphone removal.
- MPNowPlayingInfoCenter and MPRemoteCommandCenter.
- A typed bridge (a custom Capacitor plugin is one option), and native storage for the session.
- The web app's imported music does not move across by itself; users would need to import it again.
