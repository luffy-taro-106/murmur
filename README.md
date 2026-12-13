# Murmur

Talk instead of typing, in any app. Hold a key, speak, let go, and Murmur types what you said into whatever text box has focus: Claude, Google, WhatsApp, Slack, your editor, anything.

Speech-to-text runs **on your computer** with NVIDIA Parakeet TDT 0.6B through sherpa-onnx, the same local model and setup Closed Cluely uses. No audio leaves the laptop.

## What it does

- **Push-to-talk:** hold the key (Right Option on a Mac, Right Ctrl on Windows), talk, let go. The text is pasted where your cursor is.
- **Hands-free:** double-tap the key, or press `Ctrl+Alt+Space` (`⌃⌥Space` on a Mac). Tap the key again, press the shortcut again, or click ■ on the bar to finish. `Esc` cancels.
- **Two inputs, switchable any time** (`Ctrl+Alt+M`, the icon on the bar, or the Home page):
  - **Microphone:** what you say.
  - **System audio:** sound playing on the laptop, like a video, a call or a lecture, captured inside the laptop the way Closed Cluely does it.
  - **Both** at once.
- **A small bar at the bottom of the screen** that shows live levels while it listens, a timer and stop/cancel in hands-free mode, and a word count when the text is in. It never takes focus away from the app you're typing in.
- **Clean text:** Parakeet's punctuation and capitals, minus "um" and "uh". Say "new line" or "new paragraph". A word list fixes names the model mishears. The final full stop is dropped in chat apps.
- **Your clipboard is put back** after pasting.
- **History and stats:** every dictation is searchable and copyable, with words today, words per minute and time saved. Everything is stored only on this computer.
- **Transcribes while you talk:** you see your words live above the bar, and the text is usually ready the instant you let go (see below). In hands-free mode each finished sentence is typed straight away, so long dictations appear as you go.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
npm start          # or: npm run dev  (opens the main window on start)
```

Murmur lives in the menu bar (Mac) or system tray (Windows). The first launch opens a short setup checklist.

To build an installable app:

```bash
npm run build:mac   # .dmg in dist/ (Apple Silicon)
npm run build:win   # installer in dist/
```

### Keep macOS permissions across rebuilds

An ad hoc signed app looks like a new app to macOS after every rebuild, so Accessibility, Microphone and the other permissions get reset. Create a local signing certificate once, and every build is signed with it:

```bash
npm run sign-cert     # one time: adds "Murmur Local Signing" to your login keychain
npm run install:mac   # build, copy to /Applications and open
```

## The speech model

If Closed Cluely already downloaded a Parakeet model on this computer, Murmur finds it in Closed Cluely's app-data folder and uses it, so nothing is downloaded. Otherwise the **Model** page downloads it once (about 480 MB) from the sherpa-onnx releases on GitHub.

- **Parakeet TDT 0.6B v2:** English, the most accurate.
- **Parakeet TDT 0.6B v3:** 25 European languages.

The **Speed test** button on the Model page runs a sample clip so you can see how fast it is on your machine.

## Permissions

**macOS**

1. **Microphone:** asked on first use.
2. **Accessibility:** System Settings → Privacy & Security → Accessibility → turn on Murmur. This lets it paste into other apps and hear the push-to-talk key. Reopen Murmur after turning it on.
3. **System audio** (only if you use it): on macOS 14.2 or later, allow Murmur under **Screen & System Audio Recording**. If you'd rather use BlackHole, as Closed Cluely does:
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
