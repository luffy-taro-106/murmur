# Murmur

Talk instead of typing, in any app. Hold a key, speak, let go, and Murmur types what you said into whatever text box has focus: Claude, Google, WhatsApp, Slack, your editor, anything.

Speech-to-text runs **on your computer** with NVIDIA Parakeet TDT 0.6B through sherpa-onnx, the same local model and setup Closed Cluely uses. No audio leaves the laptop.

## What it does

- **Push-to-talk:** hold the key (Right Option on a Mac, Right Ctrl on Windows), talk, let go. The text is pasted where your cursor is.
- **Hands-free:** double-tap the key, or press `Ctrl+Alt+Space` (`⌃⌥Space` on a Mac). Tap the key again, press the shortcut again, or click ■ on the bar to finish. `Esc` cancels.
- **Two inputs, switchable any time** (`Ctrl+Alt+M`, the input menu on the floating bar, Settings → Audio, or the Home page). You can also pick which microphone to use:
  - **Microphone:** what you say.
  - **System audio:** sound playing on the laptop, like a video, a call or a lecture, captured inside the laptop the way Closed Cluely does it.
  - **Both** at once.
- **A small bar at the bottom of the screen** that shows live levels while it listens, a timer and stop/cancel in hands-free mode, and a word count when the text is in. It never takes focus away from the app you're typing in.
- **Clean text:** Parakeet's punctuation and capitals, minus "um" and "uh". Say "new line" or "new paragraph". A word list fixes names the model mishears. The final full stop is dropped in chat apps.
- **Your clipboard is put back** after pasting.
- **History and stats:** every dictation is searchable and copyable, with words today, words per minute and time saved. Everything is stored only on this computer.
- **Transcribes while you talk:** you see your words live above the bar, and the text is usually ready the instant you let go (see below). In hands-free mode each finished sentence is typed straight away, so long dictations appear as you go.

## Install on a Mac (step by step)

Murmur runs on Apple Silicon Macs (M1 and later). These steps build it from source and install it into **Applications** like any other app.

### 1. What you need

- **Node.js 22 or newer.** Check with `node -v`. Get it from [nodejs.org](https://nodejs.org) or `brew install node`.
- **Git** (comes with the Xcode Command Line Tools: `xcode-select --install`).
- About **1.5 GB** of free space: ~500 MB for the app and its tools, ~480 MB for the speech model.

### 2. Get the code

```bash
git clone https://github.com/luffy-taro-106/murmur.git
cd murmur
npm install
```

`npm install` also fetches the native modules for speech (sherpa-onnx) and the keyboard listener (uiohook-napi). Electron's own binary is downloaded the first time it runs.

### 3. Create the signing certificate (one time per Mac)

```bash
npm run sign-cert
```

This adds a self-signed certificate called **Murmur Local Signing** to your login keychain. Every build is signed with it, so macOS recognises each rebuilt Murmur as the *same* app and keeps the permissions you gave it. Without it, builds get a throwaway ("ad hoc") signature and macOS forgets every permission after each rebuild.

It is only used on your Mac, never leaves the keychain, and isn't an Apple developer certificate (so the app is not notarised and is meant for your own machine). If macOS asks whether `codesign` may use the key the first time you build, click **Always Allow**.

### 4. Build and install

```bash
npm run install:mac
```

This builds `dist/mac-arm64/Murmur.app`, quits any running Murmur, copies the app to `/Applications/Murmur.app` and opens it. Run the same command again whenever you change the code.

Murmur has **no Dock icon**: it lives in the **menu bar** (top right). Click the icon there to open the main window. You can also open it from Spotlight or Launchpad like any other app.

### 5. Give it permissions

Open **System Settings → Privacy & Security** and allow Murmur in each of these:

| Permission | Needed for | How |
| --- | --- | --- |
| **Accessibility** (on newer macOS: *Device Control and Data Access*) | Hearing the push-to-talk key and pasting into other apps. **Required.** | Click **+**, choose **Applications → Murmur**, turn it on. |
| **Input Monitoring** | Hearing the push-to-talk key (some macOS versions ask for this too). | Same: **+** → Murmur → on. Allow it if macOS asks. |
| **Microphone** | Hearing you. **Required.** | macOS asks the first time you dictate. Click **Allow**. |
| **Screen & System Audio Recording** | Only for the *System audio* input. | **+** → Murmur → on, then **Quit & Reopen**. |

Murmur checks for Accessibility every 2 seconds and starts listening for the key as soon as it's allowed, so you don't have to restart it. After changing Input Monitoring or Screen Recording, quit Murmur from its menu bar icon and open it again.

Shortcut commands to open each page:

```bash
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
```

### 6. Get the speech model

Open Murmur's main window → **Model** and download a model once (about 480 MB). If Closed Cluely already downloaded one on this Mac, Murmur uses that copy and there's nothing to download (see [The speech model](#the-speech-model)).

### 7. Dictate

1. Click into any text box (Notes, Slack, a browser, your editor).
2. **Hold Right Option ⌥**, speak, and let go. The text is typed where your cursor is.
3. A quick single tap does nothing. **Double-tap** Right Option for hands-free mode; tap again to finish. `Esc` cancels.

### Choosing the audio input

You can change what Murmur listens to in two places:

- **On the floating bar:** hover the small bar at the bottom of the screen and click the mic icon with the arrow on its right end (or the input icon while recording). A menu opens above the bar:
  - **Listen to:** Microphone, System audio, or Mic + system.
  - **Microphone:** System default or a specific mic (MacBook mic, AirPods, a USB mic…). Loopback devices such as BlackHole aren't listed here.
  - While recording, a change applies from your next dictation.
- **In the main window:** **Settings → Audio** has the same choices, plus a microphone level test and the system-audio device.

`⌃⌥M` cycles Microphone → System audio → Both from anywhere. Both places save to the same settings.

### Updating

```bash
cd murmur
git pull
npm install
npm run install:mac
```

Your permissions stay, because the build is signed with the same certificate.

### Run from source without installing

```bash
npm start          # or: npm run dev  (also opens the main window)
```

When run this way macOS sees the app as **Electron**, not Murmur, so the permissions above have to be given to Electron instead.

### Other builds

```bash
npm run build:mac   # .dmg in dist/ (Apple Silicon)
npm run build:win   # Windows installer in dist/
```

## Troubleshooting

**Holding Right Option does nothing.**
1. Check the log (see below). `"accessibility":"denied"` or `waiting for accessibility permission` means macOS isn't letting Murmur see the keyboard.
2. If Murmur is switched **on** in Accessibility but the log still says denied, the entry belongs to an older, differently signed copy of Murmur. Reset it and add Murmur again:
   ```bash
   tccutil reset Accessibility dev.local.murmur
   tccutil reset ListenEvent dev.local.murmur
   ```
   Then in Accessibility click **+** → **Applications → Murmur** → turn it on. This is a one-time fix after switching to the signing certificate.
3. Make sure you **hold** the key for at least a third of a second. A short tap is ignored on purpose.
4. Another app may be using Right Option. Pick a different key in **Settings → Record key** (a spare F-key works well).

**"Download Parakeet … first" on the bar.** Open **Model** in the main window and download a model.

**"Microphone access is off".** Turn on Murmur in **Privacy & Security → Microphone**. If it isn't listed, run `tccutil reset Microphone dev.local.murmur`, then hold the key again and click **Allow**.

**"… isn't connected".** The microphone you picked is unplugged. Choose another one from the bar's input menu or in **Settings → Audio**.

**"Can't hear system audio yet".** Allow Murmur under **Screen & System Audio Recording** and reopen it, or install BlackHole (see [Permissions](#permissions)).

**The text doesn't appear in the app.** Accessibility is needed for pasting too. Some apps block pasted input in password fields; that's expected.

**Permissions reset after every rebuild.** The signing certificate is missing. Run `npm run sign-cert`, rebuild with `npm run install:mac`, then do the `tccutil reset` step above once. The build log should say `signed with stable local identity "Murmur Local Signing"`.

### The log

Murmur writes a short diagnostic log to:

```
~/Library/Application Support/Murmur/murmur.log
```

It records startup, permission status, whether the key listener started, presses and releases of the record key, and errors. No other keys and no dictated text are written.

```bash
tail -20 ~/Library/Application\ Support/Murmur/murmur.log
```

## The speech model

If Closed Cluely already downloaded a Parakeet model on this computer, Murmur finds it in Closed Cluely's app-data folder and uses it, so nothing is downloaded. Otherwise the **Model** page downloads it once (about 480 MB) from the sherpa-onnx releases on GitHub.

- **Parakeet TDT 0.6B v2:** English, the most accurate.
- **Parakeet TDT 0.6B v3:** 25 European languages.

The **Speed test** button on the Model page runs a sample clip so you can see how fast it is on your machine.

## Permissions

**macOS:** see [step 5](#5-give-it-permissions) above. For system audio you can also use BlackHole instead of Screen & System Audio Recording, as Closed Cluely does:

1. Install [BlackHole 2ch](https://existential.audio/blackhole/).
2. In **Audio MIDI Setup**, create a **Multi-Output Device** with your speakers or headphones plus BlackHole 2ch.
3. Choose it as the output in **System Settings → Sound**. Murmur picks BlackHole up automatically.

**Windows**

- **Microphone:** Settings → Privacy & security → Microphone → allow desktop apps.
- **System audio** works with no setup.

## Shortcuts

| Action | Mac | Windows |
| --- | --- | --- |
| Push-to-talk (hold) | Right Option | Right Ctrl |
| Hands-free | double-tap the key, or `⌃⌥Space` | double-tap the key, or `Ctrl+Alt+Space` |
| Stop hands-free | tap the key or the shortcut | tap the key or the shortcut |
| Cancel | `Esc` | `Esc` |
| Switch input | `⌃⌥M` | `Ctrl+Alt+M` |

All of these can be changed in **Settings**. "Record key" lets you use any key, such as a spare F-key.

## How it works

```
key press ─► bar window opens the mic and/or system audio (16 kHz, AudioWorklet)
          ─► 100 ms frames over IPC ─► main process
          ─► Silero VAD finds every pause (~160 ms after you stop)
          ─► Parakeet transcribes the open phrase at each pause, in the background
          ─► on release: reuse that result, or decode only the last phrase
          ─► clean-up ─► clipboard + ⌘V / Ctrl+V ─► clipboard restored
```

### Why the wait after you stop is near zero

Parakeet TDT is an offline model: it is most accurate when it hears a whole phrase, and it is very fast (a 7-second sentence takes well under a second on a laptop CPU). Murmur keeps that accuracy and hides the decode time:

1. **Pause detection.** Silero VAD (the model Closed Cluely ships) flags each short pause about 160 ms after you stop speaking.
2. **Early transcription.** At every pause, and about once a second while you keep talking, the phrase so far is transcribed in the background. That also drives the live caption.
3. **Phrases are locked in.** After a 0.5 s pause that ends a sentence, or any 1 s pause, a phrase is final and only new audio is decoded from then on, so the work never grows with the length of the dictation. A phrase is never longer than 20 s.
4. **On release** Murmur uses the background result if it already heard everything you said. Otherwise it decodes only the last phrase.

Measured with `scripts/dev/latency-bench.js` (the audio replayed in real time, on a slow 4-core cloud machine with no GPU):

| | Before | After |
| --- | --- | --- |
| Push-to-talk, 7 s sentence: wait after release | 630–760 ms | 0–250 ms |
| Hands-free, 32 s with pauses: wait after stop | 650–760 ms | 260–300 ms |
| First words on screen | at the end | about 1.1 s after you start |
| Words different from transcribing the whole file at once | 0 | 0 |

A laptop CPU, especially Apple Silicon, decodes several times faster than that machine, so the wait there is lower again.

A fully streaming model was also considered: NVIDIA's Nemotron Speech Streaming 0.6B gives words every 80–560 ms with a similar error rate, but it has no official sherpa-onnx build yet. Parakeet with early transcription gets the same feel today with the model you already have.

| File | Role |
| --- | --- |
| `src/main/main.js` | App, windows, tray, permissions, dictation flow |
| `src/main/speech.js` | Model download, loading and transcription (sherpa-onnx) |
| `src/main/hotkeys.js` | Push-to-talk, double-tap and Esc (uiohook-napi) |
| `src/main/inserter.js` | Pastes into the focused app and restores the clipboard |
| `src/main/vad.js`, `dictation.js` | Pause detection and transcribing while you talk |
| `src/main/cleanup.js` | Fillers, voice commands, word list, chat-app rules |
| `src/renderer/overlay` | The floating bar |
| `src/renderer/hub` | Home, History, Model, Settings, Setup |
| `src/renderer/shared/capture.js` | Microphone and system-audio capture |

## Development

```bash
npm test                       # unit tests
python3 scripts/make-icons.py  # redraw the icons
```

End-to-end check without a microphone: feed a WAV file as the mic and run one dictation.

```bash
MURMUR_FAKE_AUDIO=path/to/16k.wav MURMUR_SELFTEST=1 npx electron .
```

Add `MURMUR_SHOTS=/tmp/shots` to save screenshots of the bar and every page.

Measure the wait after you stop:

```bash
node scripts/dev/latency-bench.js <folder that holds stt-models>
```

## Credits

The speech pipeline (sherpa-onnx with Parakeet, 16 kHz AudioWorklet capture, system-audio loopback) is adapted from [Closed Cluely](https://github.com/luffy-taro-106/closed-cluely). Licensed under Apache-2.0; see `LICENSE` and `NOTICE`.
