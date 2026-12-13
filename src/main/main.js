'use strict';

const {
  app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, session,
  systemPreferences, shell, nativeImage, desktopCapturer, clipboard, nativeTheme
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { Store } = require('./store');
const { Speech, MODELS } = require('./speech');
const { Hotkeys, loadHook, keyChoices, defaultKey } = require('./hotkeys');
const { Inserter, frontmostApp } = require('./inserter');
const { Dictation } = require('./dictation');
const { cleanup, countWords } = require('./cleanup');

const mac = process.platform === 'darwin';
const win32 = process.platform === 'win32';
const ROOT = path.join(__dirname, '..', '..');
const SOURCES = ['mic', 'system', 'both'];
const SOURCE_NAMES = { mic: 'Microphone', system: 'System audio', both: 'Mic + system' };

// Developer hooks: feed a WAV as the "microphone" and run one dictation.
const SELFTEST = process.env.MURMUR_SELFTEST || '';
if (process.env.MURMUR_FAKE_AUDIO) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', `${process.env.MURMUR_FAKE_AUDIO}%noloop`);
}
if (process.env.MURMUR_USER_DATA) app.setPath('userData', process.env.MURMUR_USER_DATA);

if (!SELFTEST && !app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let store, speech, hotkeys, inserter, hook;
let overlay = null, hub = null, tray = null;
let quitting = false;

// ---------------------------------------------------------------- state ---
const bar = { phase: 'idle', mode: 'ptt', source: 'mic', message: '', startedAt: 0, interactive: false };
let current = null;        // active Dictation
let nextId = 1;
let phaseTimer = null;
let stoppedWaiters = new Map();

function setBar(patch) {
  Object.assign(bar, patch);
  overlay?.webContents.send('bar:state', publicBar());
  updateOverlayVisibility();
  updateTray();
}

function publicBar() {
  return {
    ...bar,
    sourceName: SOURCE_NAMES[bar.source],
    keyLabel: store.settings.pttKey?.label || '',
    handsFreeLabel: acceleratorLabel(store.settings.handsFreeShortcut),
    showIdle: store.settings.showIdleBar,
    sounds: store.settings.sounds,
    micLabel: store.settings.micLabel || '',
    platform: process.platform
  };
}

// A small diagnostic log in the app's data folder (murmur.log): startup, permissions,
// the record key's presses and releases, and errors. Other keys are never written.
let logFile = null;
function dlog(...parts) {
  try {
    if (!logFile) {
      logFile = path.join(app.getPath('userData'), 'murmur.log');
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) fs.renameSync(logFile, logFile + '.1');
    }
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${parts.map(p => typeof p === 'string' ? p : JSON.stringify(p)).join(' ')}\n`);
  } catch {}
}

function flash(phase, message = '', ms = 1400) {
  if (phase === 'error') dlog('error', message);
  clearTimeout(phaseTimer);
  setBar({ phase, message });
  phaseTimer = setTimeout(() => setBar({ phase: 'idle', message: '' }), ms);
}

function busy() { return ['starting', 'recording', 'transcribing'].includes(bar.phase); }

// ------------------------------------------------------------ dictation ---
async function startDictation(mode = 'ptt', { source } = {}) {
  if (busy()) return false;
  clearTimeout(phaseTimer);
  const settings = store.settings;
  const model = MODELS.find(item => item.id === settings.model) || MODELS[0];
  if (!speech.locate(model.id)) {
    flash('error', `Download ${model.name} first`, 3000);
    openHub('model');
    return false;
  }
  const id = nextId++;
  const useSource = source || settings.source;
  current = new Dictation({
    id, mode, source: useSource,
    transcribe: samples => speech.transcribe(model.id, samples),
    vad: { sherpa: speech.sherpa, modelPath: VAD_MODEL },
    onLimit: () => finishDictation(),
    onUpdate: update => sendLive(dictation, update.text),
    onCommit: (text, index) => typeAsYouGo(dictation, text, index)
  });
  const dictation = current;
  dictation.typed = 0;                    // phrases already typed into the app
  dictation.typing = Promise.resolve();
  frontmostApp().then(name => { dictation.appName = name || ''; }).catch(() => {});
  placeOverlay();
  setBar({ phase: 'starting', mode, source: useSource, startedAt: Date.now(), message: '' });
  overlay.webContents.send('rec:start', {
    id, source: useSource, micLabel: settings.micLabel, systemLabel: settings.systemLabel, sounds: settings.sounds
  });
  speech.recognizer(model.id).catch(() => {}); // make sure it's warm
  return true;
}

// ---- text while you talk ----
const VAD_MODEL = path.join(ROOT, 'assets', 'models', 'silero_vad.onnx').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
let liveTimer = null, liveText = '';
function sendLive(dictation, text) {
  if (dictation !== current || !store.settings.liveText) return;
  liveText = text;
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    if (busy()) overlay?.webContents.send('bar:live', liveText);
  }, 60);
}

// In hands-free mode each finished phrase is typed straight away, so a long
// dictation appears as you go. Push-to-talk types once, on release, because
// pasting while your key is held would combine with it.
function typeAsYouGo(dictation, text, index) {
  if (!store.settings.typeWhileTalking || dictation.mode !== 'handsfree' || dictation.finishing || dictation.cancelled) return;
  if (index !== dictation.typed) return; // keep phrases in order
  const piece = cleanup(text, { ...store.settings, appName: dictation.appName, dropFinalPeriodInChat: false, trailingSpace: false });
  dictation.typed = index + 1;
  if (!piece) return;
  const lead = dictation.typedAny && !piece.startsWith('\n') ? ' ' : '';
  dictation.typedAny = true;
  dictation.typing = dictation.typing
    .then(() => inserter.insert(lead + piece, { keepOnClipboard: store.settings.keepOnClipboard }))
    .catch(() => {});
}

function setMode(mode) {
  if (current && bar.phase !== 'transcribing') { current.mode = mode; setBar({ mode }); }
}

async function finishDictation() {
  const dictation = current;
  if (!dictation || !['starting', 'recording'].includes(bar.phase)) return;
  setBar({ phase: 'transcribing' });
  const stopped = new Promise(resolve => {
    stoppedWaiters.set(dictation.id, resolve);
    setTimeout(resolve, 2500); // don't hang if the renderer is gone
  });
  overlay.webContents.send('rec:stop', { id: dictation.id });
  await stopped;
  stoppedWaiters.delete(dictation.id);
  if (dictation.cancelled) return;

  if (dictation.seconds < 0.3) { current = null; flash('idle', '', 10); return; }
  let raw;
  const started = Date.now();
  dictation.finishing = true;
  try { raw = await dictation.finish(); await dictation.typing; }
  catch (error) {
    if (current === dictation) current = null;
    flash('error', shortError(error), 3500);
    return;
  }
  if (dictation.cancelled || current !== dictation) return;
  current = null;
  const text = cleanup(raw, { ...store.settings, appName: dictation.appName });
  if (!text) { flash('empty', 'No speech heard', 1600); return; }

  // Type whatever wasn't already typed while you were talking.
  const rest = dictation.typed ? cleanup(dictation.pieces.slice(dictation.typed).filter(Boolean).join(' '), { ...store.settings, appName: dictation.appName }) : text;
  const lead = dictation.typedAny && rest && !rest.startsWith('\n') ? ' ' : '';
  try { if (rest) await inserter.insert(lead + rest, { keepOnClipboard: store.settings.keepOnClipboard }); }
  catch (error) { flash('error', 'Couldn’t type it. It’s in History.', 3500); }
  const entry = store.addHistory({
    id: `${Date.now().toString(36)}-${dictation.id}`,
    at: Date.now(), text, raw, app: dictation.appName, source: dictation.source,
    mode: dictation.mode, seconds: Math.round(dictation.seconds * 10) / 10,
    words: countWords(text), latencyMs: Date.now() - started
  });
  if (bar.phase === 'transcribing') flash('done', `${entry.words} word${entry.words === 1 ? '' : 's'}`, 900);
  pushHub();
  if (SELFTEST) selftestDone(entry);
}

function cancelDictation(reason = 'Cancelled') {
  const dictation = current;
  if (!dictation) return;
  dictation.cancel();
  current = null;
  overlay?.webContents.send('rec:cancel', { id: dictation.id, silent: !reason });
  stoppedWaiters.get(dictation.id)?.();
  if (reason) flash('cancelled', reason, 900); else flash('idle', '', 10);
}

function toggleHandsFree() {
  if (bar.phase === 'recording' || bar.phase === 'starting') return finishDictation();
  if (!busy()) return startDictation('handsfree');
}

function cycleSource() {
  const next = SOURCES[(SOURCES.indexOf(store.settings.source) + 1) % SOURCES.length];
  setSource(next);
}

function setSource(source) {
  if (!SOURCES.includes(source)) return;
  store.setSettings({ source });
  if (!busy()) flash('source', SOURCE_NAMES[source], 1200); else setBar({});
  pushHub();
}

function shortError(error) {
  const message = String(error?.message || error || 'Something went wrong');
  return message.length > 80 ? `${message.slice(0, 77)}…` : message;
}

// -------------------------------------------------------------- hotkeys ---
function wireHotkeys() {
  hook = loadHook();
  hotkeys = new Hotkeys({ hook });
  inserter = new Inserter({ hook });
  if (!store.settings.pttKey) store.setSettings({ pttKey: defaultKey() });
  hotkeys.setKey(store.settings.pttKey);
  hotkeys.doubleTap = store.settings.doubleTapHandsFree;

  dlog('hotkeys', { available: hotkeys.available(), loadError: hotkeys.loadError(), key: store.settings.pttKey });
  hotkeys.on('press', () => {
    dlog('key press', { phase: bar.phase });
    if (bar.phase === 'recording' && current?.mode === 'handsfree') finishDictation();
    else if (!busy()) startDictation('ptt');
  });
  hotkeys.on('release', () => { dlog('key release'); if (current?.mode === 'ptt') finishDictation(); });
  hotkeys.on('tap', () => {
    dlog('key tap (too short to record)');
    // A single short tap is not a dictation (Wispr Flow behaves the same way).
    if (current?.mode === 'ptt' && bar.phase !== 'transcribing') cancelDictation('');
  });
  hotkeys.on('handsfree', () => {
    if (current && bar.phase !== 'transcribing') setMode('handsfree');
    else if (!busy()) startDictation('handsfree');
  });
  hotkeys.on('chord', () => {
    if (current?.mode === 'ptt' && Date.now() - bar.startedAt < 1500) cancelDictation('');
  });
  hotkeys.on('escape', () => { if (current) cancelDictation(); });

  startHookWhenAllowed();
  registerShortcuts();
}

// macOS only delivers key events once Murmur has Accessibility permission.
let trustTimer = null;
function startHookWhenAllowed() {
  if (!hotkeys.available()) return;
  if (mac && !systemPreferences.isTrustedAccessibilityClient(false)) {
    clearInterval(trustTimer);
    trustTimer = setInterval(() => {
      if (systemPreferences.isTrustedAccessibilityClient(false)) {
        clearInterval(trustTimer); hotkeys.start(); dlog('accessibility granted; hook started', hotkeys.started, hotkeys.startError || ''); pushHub();
      }
    }, 2000);
    dlog('waiting for accessibility permission');
    return;
  }
  hotkeys.start();
  dlog('hook started', hotkeys.started, hotkeys.startError || '');
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const { handsFreeShortcut, sourceShortcut } = store.settings;
  const failures = [];
  if (handsFreeShortcut && !safeRegister(handsFreeShortcut, toggleHandsFree)) failures.push(handsFreeShortcut);
  if (sourceShortcut && !safeRegister(sourceShortcut, cycleSource)) failures.push(sourceShortcut);
  registerShortcuts.failures = failures;
}

function safeRegister(accelerator, handler) {
  try { return globalShortcut.register(accelerator, handler); } catch { return false; }
}

function acceleratorLabel(accelerator = '') {
  if (!accelerator) return '';
  const map = mac
    ? { Control: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧', Command: '⌘', CommandOrControl: '⌘', Super: '⌘', Space: 'Space' }
    : { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', CommandOrControl: 'Ctrl', Super: 'Win', Space: 'Space' };
  return accelerator.split('+').map(part => map[part] || part).join(mac ? '' : '+');
}

// -------------------------------------------------------------- windows ---
// Tall enough for the input menu that opens above the bar; the empty part is transparent and click-through.
const OVERLAY_W = 460, OVERLAY_H = 400;

function createOverlay() {
  overlay = new BrowserWindow({
    width: OVERLAY_W, height: OVERLAY_H, show: false, frame: false, transparent: true,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, hasShadow: false, focusable: false, alwaysOnTop: true,
    backgroundColor: '#00000000',
    ...(mac ? { type: 'panel', acceptFirstMouse: true } : {}),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'overlay.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false
    }
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  if (mac) overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(__dirname, '..', 'renderer', 'overlay', 'index.html'));
  overlay.webContents.on('did-finish-load', () => {
    overlay.webContents.send('bar:state', publicBar());
    placeOverlay();
    updateOverlayVisibility();
  });
  overlay.on('closed', () => { overlay = null; });
}

function placeOverlay() {
  if (!overlay) return;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  overlay.setBounds({
    x: Math.round(area.x + (area.width - OVERLAY_W) / 2),
    y: Math.round(area.y + area.height - OVERLAY_H - 6),
    width: OVERLAY_W, height: OVERLAY_H
  });
}

function updateOverlayVisibility() {
  if (!overlay || overlay.isDestroyed()) return;
  const wanted = store.settings.showIdleBar || bar.phase !== 'idle';
  if (wanted && !overlay.isVisible()) overlay.showInactive();
  else if (!wanted && overlay.isVisible()) overlay.hide();
}

function createHub(page) {
  if (hub && !hub.isDestroyed()) return hub;
  hub = new BrowserWindow({
    width: 1060, height: 720, minWidth: 860, minHeight: 600, show: false,
    title: 'Murmur',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111113' : '#f6f6f7',
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } } : { autoHideMenuBar: true }),
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'hub.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  hub.loadFile(path.join(__dirname, '..', 'renderer', 'hub', 'index.html'), { query: { page: page || '' } });
  hub.once('ready-to-show', () => { hub.show(); if (mac) app.dock?.show(); });
  hub.on('close', event => {
    if (!quitting) { event.preventDefault(); hub.hide(); if (mac) app.dock?.hide(); }
  });
  hub.on('closed', () => { hub = null; });
  return hub;
}

function openHub(page) {
  if (hub && !hub.isDestroyed()) {
    if (page) hub.webContents.send('hub:navigate', page);
    hub.show(); hub.focus(); if (mac) app.dock?.show();
  } else createHub(page);
}

function pushHub() {
  if (hub && !hub.isDestroyed()) hub.webContents.send('hub:state', hubState());
}

// ----------------------------------------------------------------- tray ---
function trayIcon() {
  const file = path.join(ROOT, 'assets', mac ? 'trayTemplate.png' : 'tray.png');
  const image = nativeImage.createFromPath(file);
  if (mac) image.setTemplateImage(true);
  return image;
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip('Murmur');
  tray.on('click', () => { if (!mac) openHub(); });
  updateTray();
}

function updateTray() {
  if (!tray) return;
  const s = store.settings;
  const status = bar.phase === 'recording' ? 'Listening…' : bar.phase === 'transcribing' ? 'Transcribing…' : 'Ready';
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Murmur · ${status}`, enabled: false },
    { label: `Hold ${s.pttKey?.label || 'your key'} to dictate`, enabled: false },
    { type: 'separator' },
    { label: bar.phase === 'recording' ? 'Stop and type' : 'Start hands-free', accelerator: s.handsFreeShortcut, click: toggleHandsFree },
    {
      label: 'Listen to', submenu: SOURCES.map(source => ({
        label: SOURCE_NAMES[source], type: 'radio', checked: s.source === source, click: () => setSource(source)
      }))
    },
    { type: 'separator' },
    { label: 'Open Murmur', click: () => openHub('home') },
    { label: 'History', click: () => openHub('history') },
    { label: 'Settings', click: () => openHub('settings') },
    { type: 'separator' },
    { label: 'Quit Murmur', role: 'quit' }
  ]));
}

// ---------------------------------------------------------- permissions ---
function permissions() {
  if (!mac) {
    return {
      microphone: 'granted', accessibility: 'granted', screen: 'granted',
      keyboard: hotkeys?.started ? 'granted' : (hotkeys?.available() ? 'unknown' : 'unavailable')
    };
  }
  return {
    microphone: systemPreferences.getMediaAccessStatus('microphone'),
    accessibility: systemPreferences.isTrustedAccessibilityClient(false) ? 'granted' : 'denied',
    screen: systemPreferences.getMediaAccessStatus('screen'),
    keyboard: hotkeys?.started ? 'granted' : 'denied'
  };
}

const SETTINGS_URLS = {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  keyboard: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
  sound: 'x-apple.systempreferences:com.apple.Sound-Settings.extension'
};

async function requestPermission(kind) {
  if (!mac) return permissions();
  if (kind === 'microphone') {
    const status = systemPreferences.getMediaAccessStatus('microphone');
    if (status === 'not-determined') await systemPreferences.askForMediaAccess('microphone');
    else shell.openExternal(SETTINGS_URLS.microphone);
  } else if (kind === 'accessibility') {
    // Shows macOS's own prompt the first time, then opens the right pane.
    if (!systemPreferences.isTrustedAccessibilityClient(true)) shell.openExternal(SETTINGS_URLS.accessibility);
    startHookWhenAllowed();
  } else if (SETTINGS_URLS[kind]) shell.openExternal(SETTINGS_URLS[kind]);
  return permissions();
}

// ------------------------------------------------------------------ IPC ---
function hubState() {
  return {
    platform: process.platform,
    version: app.getVersion(),
    settings: store.settings,
    stats: store.stats(),
    history: store.history.slice(0, 300),
    speech: speech.state(),
    permissions: permissions(),
    keyChoices: keyChoices(),
    hotkeysAvailable: hotkeys.available(),
    hotkeysError: hotkeys.loadError() || hotkeys.startError || '',
    shortcutFailures: registerShortcuts.failures || [],
    labels: {
      handsFree: acceleratorLabel(store.settings.handsFreeShortcut),
      source: acceleratorLabel(store.settings.sourceShortcut)
    },
    bar: publicBar()
  };
}

function wireIpc() {
  // --- from the bar
  ipcMain.on('rec:started', (_e, { id, ok, label, error }) => {
    if (!current || current.id !== id) return;
    if (!ok) {
      current.cancel(); current = null;
      flash('error', error || 'Couldn’t open the audio input', 4000);
      return;
    }
    current.inputLabel = label;
    if (bar.phase === 'starting') setBar({ phase: 'recording', startedAt: Date.now() });
  });
  ipcMain.on('rec:frame', (_e, id, frame) => {
    if (current && current.id === id && frame) current.push(frame instanceof Float32Array ? frame : new Float32Array(frame));
  });
  ipcMain.on('rec:stopped', (_e, { id }) => stoppedWaiters.get(id)?.());
  ipcMain.on('rec:ended', (_e, { id }) => { if (current?.id === id && bar.phase === 'recording') finishDictation(); });
  ipcMain.on('bar:mouse', (_e, interactive) => {
    if (!overlay) return;
    bar.interactive = !!interactive;
    overlay.setIgnoreMouseEvents(!interactive, { forward: true });
  });
  ipcMain.on('bar:action', (_e, action) => {
    if (action === 'toggle') toggleHandsFree();
    else if (action === 'stop') finishDictation();
    else if (action === 'cancel') cancelDictation();
    else if (action === 'source') cycleSource();
    else if (action === 'open') openHub('home');
  });
  // The bar's input menu: what to listen to, and which microphone.
  ipcMain.on('bar:set', (_e, patch) => {
    if (!patch || typeof patch !== 'object') return;
    if (typeof patch.source === 'string') return setSource(patch.source);
    if (typeof patch.micLabel === 'string') {
      store.setSettings({ micLabel: patch.micLabel });
      if (!busy()) flash('source', patch.micLabel || 'Default microphone', 1200); else setBar({});
      pushHub();
    }
  });

  // --- from the hub
  ipcMain.handle('hub:state', () => hubState());
  ipcMain.handle('settings:set', (_e, patch) => {
    const before = store.settings;
    const settings = store.setSettings(patch);
    if ('pttKey' in patch) hotkeys.setKey(settings.pttKey);
    if ('doubleTapHandsFree' in patch) hotkeys.doubleTap = settings.doubleTapHandsFree;
    if ('handsFreeShortcut' in patch || 'sourceShortcut' in patch) registerShortcuts();
    if ('launchAtLogin' in patch && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!settings.launchAtLogin });
    if ('model' in patch && patch.model !== before.model) speech.warmup(settings.model).catch(() => {});
    setBar({});
    pushHub();
    return hubState();
  });
  ipcMain.handle('hotkey:capture', async () => {
    if (!hotkeys.started) return null;
    const code = await Promise.race([hotkeys.captureNext(), new Promise(r => setTimeout(() => r(null), 8000))]);
    if (code == null) { hotkeys.capture = null; return null; }
    const known = keyChoices().find(choice => choice.code === code);
    return known || { code, label: `Key ${code}` };
  });
  ipcMain.handle('models:download', async (_e, id) => {
    await speech.download(id);
    if (store.settings.model === id) speech.warmup(id).catch(() => {});
    return hubState();
  });
  ipcMain.handle('models:cancel', (_e, id) => { speech.cancelDownload(id); return true; });
  ipcMain.handle('models:remove', (_e, id) => { speech.remove(id); return hubState(); });
  ipcMain.handle('models:test', async (_e, id) => {
    const clip = speech.testClip(id);
    if (!clip) throw new Error('This model has no sample clip.');
    const sherpa = require('sherpa-onnx-node');
    const wave = sherpa.readWave(clip);
    await speech.recognizer(id);
    const started = Date.now();
    const text = await speech.transcribe(id, wave.samples);
    return { text, ms: Date.now() - started, seconds: Math.round(wave.samples.length / wave.sampleRate * 10) / 10 };
  });
  ipcMain.handle('history:delete', (_e, id) => { store.deleteHistory(id); return hubState(); });
  ipcMain.handle('history:clear', () => { store.clearHistory(); return hubState(); });
  ipcMain.handle('clipboard:copy', (_e, text) => { clipboard.writeText(String(text || '')); return true; });
  ipcMain.handle('perm:request', (_e, kind) => requestPermission(kind));
  ipcMain.handle('perm:open', (_e, kind) => { if (SETTINGS_URLS[kind]) shell.openExternal(SETTINGS_URLS[kind]); return true; });
  ipcMain.handle('dictation:toggle', () => toggleHandsFree());
  ipcMain.handle('open:external', (_e, url) => {
    // Only the few help pages the app links to.
    if (/^https:\/\/(existential\.audio|github\.com\/k2-fsa|huggingface\.co\/nvidia)\//.test(url)) shell.openExternal(url);
    return true;
  });
}

// ---------------------------------------------------------------- media ---
function wireMedia() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['media', 'audioCapture', 'display-capture', 'clipboard-sanitized-write'].includes(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission) => ['media', 'audioCapture', 'clipboard-sanitized-write'].includes(permission));
  // System audio: the OS loopback (Windows; macOS 14.2+ through CoreAudio taps).
  // Only the audio is used; the screen track is stopped straight away.
  ses.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then(sources => callback(sources[0] ? { video: sources[0], audio: 'loopback' } : {}))
      .catch(() => callback({}));
  });
}

// ------------------------------------------------------------- selftest ---
function runSelftest() {
  const seconds = Number(process.env.MURMUR_SELFTEST_SECONDS || 9);
  setTimeout(async () => {
    const ok = await startDictation('handsfree');
    if (!ok) { console.log('SELFTEST start failed', bar.message); app.exit(2); }
    if (SHOTS) setTimeout(() => shoot(overlay, 'bar-recording'), seconds * 500);
    setTimeout(() => { finishDictation(); if (SHOTS) setTimeout(() => shoot(overlay, 'bar-transcribing'), 60); }, seconds * 1000);
  }, 1500);
  setTimeout(() => { console.log('SELFTEST timeout', JSON.stringify(bar)); app.exit(3); }, (seconds + 30) * 1000);
}
function selftestDone(entry) {
  console.log('SELFTEST RESULT', JSON.stringify(entry));
  if (SHOTS) { setTimeout(() => shootAll().finally(() => app.exit(0)), 150); return; }
  setTimeout(() => app.exit(0), 300);
}

// MURMUR_SHOTS=<folder>: save screenshots of the bar and every page (for checking the UI).
const SHOTS = process.env.MURMUR_SHOTS || '';
async function shoot(win, name) {
  if (!win || win.isDestroyed()) return;
  const image = await win.webContents.capturePage();
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), image.toPNG());
}
async function shootAll() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await shoot(overlay, 'bar-done');
  await wait(1600);
  await shoot(overlay, 'bar-idle');
  flash('error', 'Couldn’t open the microphone', 4000); await wait(300); await shoot(overlay, 'bar-error');
  createHub('setup'); await new Promise(resolve => hub.once('ready-to-show', resolve)); await wait(600);
  for (const page of ['setup', 'home', 'history', 'model', 'settings']) {
    hub.webContents.send('hub:navigate', page); await wait(700); await shoot(hub, `hub-${page}`);
  }
}

// ------------------------------------------------------------ lifecycle ---
function closedCluelyModelDirs() {
  const appData = app.getPath('appData');
  return ['Closed Cluely', 'closed-cluely', 'Open Cluely', 'OpenCluely']
    .map(name => path.join(appData, name, 'stt-models'))
    .filter(dir => fs.existsSync(dir))
    .concat(process.env.MURMUR_EXTRA_MODELS ? [process.env.MURMUR_EXTRA_MODELS] : []);
}

app.whenReady().then(async () => {
  if (mac) app.dock?.hide();
  dlog('start', { version: app.getVersion(), packaged: app.isPackaged, exe: process.execPath });
  store = new Store(app.getPath('userData'));
  speech = new Speech({
    directory: path.join(app.getPath('userData'), 'models'),
    extraDirs: closedCluelyModelDirs(),
    onChange: () => pushHub()
  });
  bar.source = store.settings.source;
  wireMedia();
  wireIpc();
  wireHotkeys();
  createOverlay();
  if (!SELFTEST) createTray();
  screen.on('display-metrics-changed', placeOverlay);
  speech.warmup(store.settings.model).catch(() => {});

  dlog('permissions', permissions());
  if (SELFTEST) { runSelftest(); return; }
  if (!store.settings.onboarded || process.argv.includes('--dev')) openHub(store.settings.onboarded ? 'home' : 'setup');
  if (mac && systemPreferences.getMediaAccessStatus('microphone') === 'not-determined') {
    systemPreferences.askForMediaAccess('microphone').then(pushHub);
  }
});

app.on('second-instance', () => openHub('home'));
app.on('activate', () => openHub('home'));
app.on('window-all-closed', () => { /* keep running in the menu bar / tray */ });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  hotkeys?.stop();
  store?.flush();
});
