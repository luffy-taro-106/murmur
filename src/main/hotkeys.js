'use strict';

// Push-to-talk needs to know when a key is released, which Electron's
// globalShortcut can't tell us, so Murmur listens with uiohook-napi.
//
//   Hold the key        -> record while held, type the text on release
//   Double-tap the key  -> hands-free: keep recording until you tap it again
//   Esc                 -> cancel
//   Key + another key   -> treated as a normal shortcut, recording is dropped
//
// If uiohook can't load (or permission is missing) the hands-free shortcut,
// registered with globalShortcut, still works.

const { EventEmitter } = require('node:events');

const TAP_MS = 280;        // shorter than this is a tap, not a hold
const DOUBLE_TAP_MS = 420; // second tap must come within this window

function loadHook() {
  try { return require('uiohook-napi'); } catch (error) { loadHook.error = error; return null; }
}

function keyChoices(platform = process.platform, hook = loadHook()) {
  if (!hook) return [];
  const K = hook.UiohookKey, mac = platform === 'darwin';
  return [
    { code: K.AltRight, label: mac ? 'Right Option ⌥' : 'Right Alt' },
    { code: K.MetaRight, label: mac ? 'Right Command ⌘' : 'Right Windows' },
    { code: K.CtrlRight, label: mac ? 'Right Control ⌃' : 'Right Ctrl' },
    { code: K.ShiftRight, label: 'Right Shift ⇧' },
    { code: K.Alt, label: mac ? 'Left Option ⌥' : 'Left Alt' },
    { code: K.F13, label: 'F13' }, { code: K.F14, label: 'F14' }, { code: K.F15, label: 'F15' },
    { code: K.F18, label: 'F18' }, { code: K.F19, label: 'F19' }
  ];
}

function defaultKey(platform = process.platform, hook = loadHook()) {
  const choices = keyChoices(platform, hook);
  if (!choices.length) return null;
  // Right Option on a Mac (like Wispr Flow's Fn, which apps can't read);
  // Right Ctrl on Windows, where Right Alt is AltGr on many layouts.
  return platform === 'darwin' ? choices[0] : choices[2];
}

class Hotkeys extends EventEmitter {
  constructor({ hook = loadHook(), now = () => Date.now() } = {}) {
    super();
    this.hook = hook; this.now = now;
    this.key = null;
    this.down = false; this.downAt = 0; this.chorded = false;
    this.lastTapAt = 0;
    this.capture = null;
    this.started = false;
    this.doubleTap = true;
    this.armed = false;       // a recording is waiting to learn if this is a tap
    this.tapTimer = null;
  }

  available() { return !!this.hook; }
  loadError() { return this.hook ? '' : String(loadHook.error?.message || 'uiohook-napi could not load'); }

  setKey(key) { this.key = key; }

  start() {
    if (!this.hook || this.started) return this.started;
    const { uIOhook } = this.hook;
    uIOhook.on('keydown', event => this.onDown(event.keycode));
    uIOhook.on('keyup', event => this.onUp(event.keycode));
    try { uIOhook.start(); this.started = true; }
    catch (error) { this.startError = error.message; }
    return this.started;
  }

  stop() {
    if (this.started) { try { this.hook.uIOhook.stop(); } catch {} this.started = false; }
  }

  // Next key pressed is returned instead of acted on (for the settings page).
  captureNext() {
    return new Promise(resolve => { this.capture = resolve; });
  }

  onDown(code) {
    if (this.capture) {
      const resolve = this.capture; this.capture = null;
      resolve(code);
      return;
    }
    const K = this.hook.UiohookKey;
    if (code === K.Escape) { this.emit('escape'); return; }
    if (!this.key) return;
    if (code !== this.key.code) {
      // Another key while ours is held: it's a chord such as ⌥+E, not dictation.
      if (this.down) { this.chorded = true; this.emit('chord'); }
      return;
    }
    if (this.down) return; // auto-repeat
    this.down = true; this.downAt = this.now(); this.chorded = false;

    const sinceTap = this.downAt - this.lastTapAt;
    if (this.doubleTap && this.armed && sinceTap < DOUBLE_TAP_MS) {
      clearTimeout(this.tapTimer); this.armed = false; this.secondTap = true;
      this.emit('handsfree'); // keep the recording that started on the first tap
      return;
    }
    this.secondTap = false;
    this.emit('press');
  }

  onUp(code) {
    if (!this.key || code !== this.key.code || !this.down) return;
    this.down = false;
    if (this.secondTap) { this.secondTap = false; return; }
    if (this.chorded) { this.chorded = false; return; }
    const held = this.now() - this.downAt;
    if (held >= TAP_MS) { this.emit('release'); return; }
    // A tap: wait briefly to see if a second tap turns it into hands-free.
    this.lastTapAt = this.now();
    if (!this.doubleTap) { this.emit('tap'); return; }
    this.armed = true;
    clearTimeout(this.tapTimer);
    this.tapTimer = setTimeout(() => { this.armed = false; this.emit('tap'); }, DOUBLE_TAP_MS);
  }
}

module.exports = { Hotkeys, loadHook, keyChoices, defaultKey, TAP_MS, DOUBLE_TAP_MS };
