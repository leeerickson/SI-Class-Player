# SI Class Player

Class music for dance teachers, on a phone. Part of the StreamingIdiot studio tools, with the same look as the Recital Show Player.

- **Speed without pitch change.** 50% to 150%, with quick buttons for 75, 85, 90, 100, 110 and 120%. Each song remembers its own speed.
- **Audio Fixer, Mid Verb and Surround Wrap**, the StreamingIdiot plugins' own processing (the same WebAssembly modules the Recital Show Player runs, built by SI-VST-Plugins from the plugins' DSP code). Hold **Hold to hear the original** to compare.
- **Practise a dance (0.9.0):** add a `.dance` file from the Choreography Workbook or the SI Music Editor (see [DANCE-FORMAT.md](DANCE-FORMAT.md)). The Play screen shows the section, 8-count and count as the music plays (exact beats, so songs that change tempo stay on the counts), the teacher's note for each 8-count, section buttons (tap to go there, tap the one you're in to loop it), ‹ › to step by 8-counts, and the formations on a small stage with "me" picked out. A newer copy of the same dance updates it; a copy without music asks for the song.
- **Open with (0.10.0):** a `.dance` file (or a song) opened or shared from email, chat or Files goes straight into the app and opens: Android "Open with" and "Share" (MainActivity copies it into the cache and calls `window.ClassPlayerOpen`), iOS "Open in" (AppDelegate, `.dance` registered as `com.streamingidiot.dance`), and the installed web app (`share_target` on Android, `file_handlers` on computers).
- **For class:** a song list kept on the phone (plays with no internet), loop a section (Loop A, Loop B), Fade out, From the top, 10 s back and forward, lock-screen controls, and the screen stays on while music plays where the phone allows it.

| Play | Songs | Sound | Surround |
|---|---|---|---|
| ![](docs/class-player-play.jpg) | ![](docs/class-player-songs.jpg) | ![](docs/class-player-sound.jpg) | ![](docs/class-player-surround.jpg) |

## How it works

`www/` is the whole app (plain HTML, CSS and JavaScript, no build step):

- **High quality (0.4.0)**: at 100% speed the song plays straight from the decoded file, sample for sample (the test checks the output against the file); with every effect off nothing else touches it and the safety limiter is out of the path, so the Play screen shows "untouched". Other speeds use Signalsmith Stretch at full quality (its lighter setting only on phones with fewer than 6 cores). Each song shows its format (`js/fileinfo.js`: FLAC/WAV bit depth and sample rate, MP3/AAC bit rate). Android can't decode ALAC (Apple Lossless): the app says to convert it to FLAC.
- `js/engine.js`: the song is decoded into memory and played inside Web Audio: **Signalsmith Stretch** (speed that keeps the pitch, `vendor/SignalsmithStretch.js`, MIT) → **Audio Fixer → Mid Verb → Surround Wrap → Spread** → fade → safety limiter → speakers. The three effects run in one audio-thread node, `js/si-chain-worklet.js` (based on the Recital Show Player's si-module-worklet.js); an effect that's off is skipped. If an effect fails, the music plays on without it. Up to 0.2.1 the song played in an `<audio>` element routed into Web Audio, which made music skip on Android, so that path is gone.
- **Sound buffer (0.13.0)**: Chrome's `'playback'` latency setting is only about 20 ms on Android (1024 samples), so any hiccup on the phone longer than that was a skip. On Android the player now asks for `latencyHint: 0.17` (about 170 ms, Chrome's maximum of 8192 samples); Sound › Playback › Sound buffer switches back to Normal (`localStorage cp-buffer`). Both audio-thread nodes make no new objects per block (no garbage collection on the audio thread), and Sound › Playback counts gaps in the sound since the player started (`AudioContext.playbackStats` where the browser has it, otherwise from the audio and real clocks).
- Sound › Playback › "Phone's own player" plays a plain `<audio>` element with no Web Audio and no effects: a fallback, and a way to tell where a playback problem comes from.
- `modules/*.wasm`: `si-audio-fixer.wasm`, `si-mid-verb.wasm` and `si-room-eq.wasm` (Surround Wrap) from the SI-VST-Plugins release (now 1.12.0). To update an effect, replace the file with the one from a newer release.
- Audio Fixer's simple controls map to the plugin's parameters as in the Recital Show Player (Glue, Tone and Width scale the four bands). Its starting points are the Show Player's presets.
- Surround = Surround Wrap (virtual speakers, from the Room EQ plugin) plus **Spread** (plain JS in the chain worklet: side boost plus a mono-safe pseudo-stereo from the centre, so the whole room and headphones hear it wider, even on centred songs). Surround Wrap alone is made for one seat between two speakers, which is why it was hard to hear in a classroom (0.3.1). The "What's playing the music" choice sets the speaker angle, seat width and how much Spread; Headphones uses Spread only.
- `js/dance.js` reads .dance zips (its own small zip reader, deflate through the browser's DecompressionStream) and works out section, 8-count and count; `js/stagecore.js` is a copy of the Choreography Workbook's app/stagecore.js (keep it identical) and draws the stage.
- `js/store.js`: songs (the files, speed, loop and waveform) are kept in IndexedDB.

The app runs three ways from the same `www/` folder:

1. **Android and iPhone app** (Capacitor 6): `npm install`, then `npm run android` (opens Android Studio) or `npm run ios` (opens Xcode on a Mac). CI builds a debug APK and an unsigned iPhone `.ipa` (macOS runner, `xcodebuild` with code signing off) on every push; on main both are attached to the release for the version in package.json (Releases → si-class-player-X.Y.Z.apk / .ipa). The `.ipa` is signed at install time with Sideloadly or AltStore. A signed build for TestFlight comes from the `testflight` job: set the repository variable `APPLE_TEAM_ID` and the secrets `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID` (an App Store Connect API key with the Admin role; Xcode makes the distribution certificate itself), and create the app in App Store Connect with the bundle ID `com.streamingidiot.classplayer`. Every push to main then uploads a build, numbered by the CI run. Raise the version for a new release.
2. **Installable web app**: host `www/` on any HTTPS site and use "Add to Home Screen". `sw.js` keeps it working offline.
3. **Browser, for development**: `npm run serve`, then open http://localhost:8080.

## Tests

`npm test` runs `test/app-test.js` in Chrome with a phone-sized window: adds songs, plays them through the three effects, checks that 75% and 120% keep a 1 kHz tone at 1 kHz, the loop, fade, compare and that everything is kept after a reload. Set `CHROME=/path/to/chrome` if Chrome isn't at `/usr/bin/google-chrome`.

`node tools/screenshots.js <folder of mp3s> <out>` makes the screenshots above; `npm run icons` redraws the app icons (web, Android, iOS) from `www/icons/*.svg`.

## Licence

GPL-3.0 (see LICENSE), as the Recital Show Player and the SI-VST-Plugins effects it uses. Fonts: Archivo, Inter and JetBrains Mono under the SIL Open Font License (`www/fonts`).
