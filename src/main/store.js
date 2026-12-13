'use strict';

// Settings and history, kept as small JSON files in the app's profile folder.
// Audio is never written to disk.

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SETTINGS = {
  // Shortcuts
  pttKey: null,                 // { code, label } chosen per platform on first run
  handsFreeShortcut: 'Control+Alt+Space',
  sourceShortcut: 'Control+Alt+M',
  doubleTapHandsFree: true,

  // Audio
  source: 'mic',                // 'mic' | 'system' | 'both'
  micLabel: '',                 // '' = system default microphone
  systemLabel: '',              // '' = automatic (loopback device or OS loopback)

  // Speech model
  model: 'parakeet-tdt-v2',

  // Text
  removeFillers: true,
  voiceCommands: true,          // "new line", "new paragraph"
  dropFinalPeriodInChat: true,
  trailingSpace: false,
  liveText: true,
  typeWhileTalking: true,
  dictionary: [],               // [{ from, to }]

  // General
  sounds: true,
  showIdleBar: true,
  keepOnClipboard: false,
  launchAtLogin: false,
  onboarded: false
};

class JsonFile {
  constructor(file, fallback) {
    this.file = file; this.fallback = fallback; this.timer = null;
    this.data = this.read();
  }
  read() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch { return structuredClone(this.fallback); }
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 250);
  }
  flush() {
    clearTimeout(this.timer); this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2));
    fs.renameSync(temp, this.file);
  }
}

class Store {
  constructor(directory) {
    this.settingsFile = new JsonFile(path.join(directory, 'settings.json'), DEFAULT_SETTINGS);
    this.historyFile = new JsonFile(path.join(directory, 'history.json'), { items: [] });
    this.settings = { ...DEFAULT_SETTINGS, ...this.settingsFile.data };
    if (!Array.isArray(this.historyFile.data.items)) this.historyFile.data.items = [];
  }
  setSettings(patch) {
    const clean = {};
    for (const [key, value] of Object.entries(patch || {})) if (key in DEFAULT_SETTINGS) clean[key] = value;
    this.settings = { ...this.settings, ...clean };
    this.settingsFile.data = this.settings; this.settingsFile.save();
    return this.settings;
  }
  get history() { return this.historyFile.data.items; }
  addHistory(entry) {
    const items = this.historyFile.data.items;
    items.unshift(entry);
    if (items.length > 1000) items.length = 1000;
    this.historyFile.save();
    return entry;
  }
  deleteHistory(id) {
    this.historyFile.data.items = this.history.filter(item => item.id !== id);
    this.historyFile.save();
  }
  clearHistory() { this.historyFile.data.items = []; this.historyFile.save(); }
  stats(now = Date.now()) {
    const items = this.history;
    const weekAgo = now - 7 * 864e5;
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    let words = 0, seconds = 0, week = 0, today = 0;
    for (const item of items) {
      words += item.words || 0; seconds += item.seconds || 0;
      if (item.at >= weekAgo) week += item.words || 0;
      if (item.at >= startOfDay.getTime()) today += item.words || 0;
    }
    const wpm = seconds > 5 ? Math.round(words / (seconds / 60)) : 0;
    // Typing averages about 40 words a minute; speaking is what Murmur measures.
    const savedMinutes = Math.max(0, Math.round(words / 40 - seconds / 60));
    return { words, today, week, wpm, savedMinutes, count: items.length };
  }
  flush() { this.settingsFile.flush(); this.historyFile.flush(); }
}

module.exports = { Store, DEFAULT_SETTINGS };
