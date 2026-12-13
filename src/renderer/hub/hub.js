'use strict';
/* global MurmurCapture */

const api = window.murmur;
const pageEl = document.getElementById('page');
const toastEl = document.getElementById('toast');

let S = null;                       // latest state from the app
let page = new URLSearchParams(location.search).get('page') || 'home';
let historyQuery = '';
let devices = [];
let meterTest = null;
let testResults = {};
let capturing = false;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mac = () => S?.platform === 'darwin';

const ICONS = {
  mic: '<svg viewBox="0 0 24 24"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 1 0-7 0v5A3.5 3.5 0 0 0 12 15Z"/><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5V20"/></svg>',
  system: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  both: '<svg viewBox="0 0 24 24"><path d="M9 13a2.6 2.6 0 0 0 2.6-2.6V6.6a2.6 2.6 0 1 0-5.2 0v3.8A2.6 2.6 0 0 0 9 13Z"/><path d="M4.5 10.5a4.5 4.5 0 0 0 9 0M9 15v3"/><path d="M16 9a3.2 3.2 0 0 1 0 5M18.3 7a6.2 6.2 0 0 1 0 9"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4M12 16.8v.2"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2"/></svg>',
  app: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M4 9h16"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m6.5 12.5 3.6 3.5 7.4-8"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>'
};
const SOURCE_TEXT = {
  mic: ['Microphone', 'What you say into your laptop’s microphone.'],
  system: ['System audio', 'Sound playing on this laptop, like a video, call or lecture.'],
  both: ['Both', 'Your voice and the laptop’s sound together.']
};

function toast(text) {
  toastEl.textContent = text; toastEl.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

async function set(patch) { S = await api.setSettings(patch); render(); }

function keyLabel() { return S.settings.pttKey?.label || 'not set'; }

function issues() {
  const out = [];
  const model = S.speech.models.find(m => m.id === S.settings.model);
  if (!S.speech.runtime) out.push({ text: 'The speech engine couldn’t load on this computer.', sub: S.speech.runtimeError, page: 'model' });
  else if (!model?.installed) out.push({ text: `Download ${model?.name || 'a speech model'} to start dictating.`, sub: `About ${model?.sizeMB || 480} MB, once. Everything runs offline after that.`, page: 'model', action: 'Get model' });
  if (S.permissions.microphone === 'denied' || S.permissions.microphone === 'restricted') out.push({ text: 'Microphone access is off.', sub: 'Murmur needs it to hear you.', perm: 'microphone', action: 'Allow' });
  if (mac() && S.permissions.accessibility !== 'granted') out.push({ text: 'Allow Accessibility so Murmur can type into other apps.', sub: 'It also lets your dictation key work everywhere.', perm: 'accessibility', action: 'Allow' });
  if (!S.hotkeysAvailable) out.push({ text: 'The push-to-talk key isn’t available, so use the hands-free shortcut instead.', sub: S.hotkeysError });
  return out;
}

// ----------------------------------------------------------------- pages ---
const pages = {
  home() {
    const s = S.settings, st = S.stats;
    const greeting = (() => { const h = new Date().getHours(); return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; })();
    const recent = S.history.slice(0, 5);
    const bars = [10, 18, 28, 20, 34, 24, 14, 26, 32, 18, 12, 22, 30, 16, 8];
    return `
      <div class="page">
        <div>
          <h1>${greeting}</h1>
          <p class="lede">Talk instead of typing, in any app. Murmur types what it hears where your cursor is.</p>
        </div>
        ${issues().map(banner).join('')}
        <div class="card hero">
          <div class="how">
            <div class="big">Hold <kbd>${esc(keyLabel())}</kbd> and speak</div>
            <div class="row">Let go and your words appear in the text box you’re in.</div>
            <div class="row">${s.doubleTapHandsFree ? 'Double-tap the key, or press ' : 'Press '}<kbd class="sm">${esc(S.labels.handsFree || '—')}</kbd> for hands-free. <kbd class="sm">Esc</kbd> cancels.</div>
          </div>
          <div class="wave" aria-hidden="true">${bars.map((h, i) => `<i style="--h:${h}px;animation-delay:${i * 80}ms"></i>`).join('')}</div>
        </div>
        <div class="card pad source-card">
          <div>
            <h2>Listen to</h2>
            <p>${esc(SOURCE_TEXT[s.source][1])} Switch any time with <kbd class="sm">${esc(S.labels.source || '—')}</kbd> or the icon on the bar.</p>
          </div>
          ${sourcePicker(s.source)}
        </div>
        <div class="stats">
          ${stat(st.today.toLocaleString(), 'Words today')}
          ${stat(st.week.toLocaleString(), 'Words this week')}
          ${stat(st.wpm ? `${st.wpm}` : '—', 'Words a minute')}
          ${stat(st.savedMinutes ? `${st.savedMinutes} min` : '—', 'Saved vs typing')}
        </div>
        <div class="section-title"><h2>Recent</h2>${S.history.length ? '<button class="btn ghost small" data-go="history">See all</button>' : ''}</div>
        <div class="card list">${recent.length ? recent.map(item).join('') : emptyRecent()}</div>
      </div>`;
  },

  history() {
    const q = historyQuery.trim().toLowerCase();
    const items = S.history.filter(h => !q || h.text.toLowerCase().includes(q) || (h.app || '').toLowerCase().includes(q));
    const groups = new Map();
    for (const h of items) {
      const key = dayLabel(h.at);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(h);
    }
    return `
      <div class="page">
        <div><h1>History</h1><p class="lede">Everything you’ve dictated, kept on this computer.</p></div>
        <div class="toolbar">
          <label class="search">${ICONS.search}<input id="q" type="text" placeholder="Search your dictations" value="${esc(historyQuery)}"></label>
          ${S.history.length ? '<button class="btn ghost danger" data-act="clear-history">Clear all</button>' : ''}
        </div>
        ${items.length ? [...groups].map(([day, list]) => `<div><div class="day">${esc(day)}</div><div class="card list">${list.map(item).join('')}</div></div>`).join('')
          : `<div class="card">${S.history.length ? '<div class="empty-state">Nothing matches that search.</div>' : emptyRecent()}</div>`}
      </div>`;
  },

  model() {
    const sp = S.speech;
    return `
      <div class="page">
        <div><h1>Speech model</h1><p class="lede">NVIDIA Parakeet runs on this computer through sherpa-onnx, the same setup as Closed Cluely. Nothing is sent anywhere.</p></div>
        ${!sp.runtime ? banner({ text: 'The speech engine couldn’t load.', sub: sp.runtimeError }) : ''}
        ${sp.lastError ? banner({ text: 'The model couldn’t start.', sub: sp.lastError }) : ''}
        <div class="card">
          ${sp.models.map(m => modelRow(m, sp)).join('')}
        </div>
        <div class="help">Parakeet v2 is the most accurate for English. Pick v3 if you dictate in other European languages. If Closed Cluely already downloaded a model on this computer, Murmur uses that copy, so there’s nothing to download.</div>
      </div>`;
  },

  settings() {
    const s = S.settings;
    const mics = devices.filter(d => !MurmurCapture.isLoopback(d.label));
    const loops = devices.filter(d => MurmurCapture.isLoopback(d.label));
    const keyOptions = [...S.keyChoices];
    if (s.pttKey && !keyOptions.some(k => k.code === s.pttKey.code)) keyOptions.push(s.pttKey);
    const accel = [
      ['Control+Alt+Space', mac() ? '⌃⌥Space' : 'Ctrl+Alt+Space'],
      ['Control+Shift+Space', mac() ? '⌃⇧Space' : 'Ctrl+Shift+Space'],
      ['CommandOrControl+Shift+Space', mac() ? '⌘⇧Space' : 'Ctrl+Shift+Space'],
      ['F19', 'F19'], ['', 'Off']
    ];
    const srcAccel = [
      ['Control+Alt+M', mac() ? '⌃⌥M' : 'Ctrl+Alt+M'],
      ['Control+Shift+M', mac() ? '⌃⇧M' : 'Ctrl+Shift+M'],
      ['', 'Off']
    ];
    return `
      <div class="page">
        <div><h1>Settings</h1></div>

        <div class="section-title"><h2>Shortcuts</h2></div>
        <div class="card group">
          ${setting('Push-to-talk key', 'Hold it to dictate, let go to type.', S.hotkeysAvailable ? `
            <select data-set="pttKey">${keyOptions.map(k => `<option value="${k.code}" ${s.pttKey?.code === k.code ? 'selected' : ''}>${esc(k.label)}</option>`).join('')}</select>
            <button class="btn small" data-act="capture-key">${capturing ? 'Press a key…' : 'Record key'}</button>` : `<span class="pill warn">Unavailable</span>`)}
          ${setting('Double-tap for hands-free', 'Tap the key twice to keep listening; tap again to finish.', toggle('doubleTapHandsFree', s.doubleTapHandsFree))}
          ${setting('Hands-free shortcut', 'Starts listening; press again to stop and type.', select('handsFreeShortcut', accel, s.handsFreeShortcut))}
          ${setting('Switch source', 'Cycles Microphone → System audio → Both.', select('sourceShortcut', srcAccel, s.sourceShortcut))}
          ${S.shortcutFailures.length ? `<div class="setting"><div class="desc">Another app is already using ${esc(S.shortcutFailures.join(', '))}. Pick a different one.</div></div>` : ''}
        </div>

        <div class="section-title"><h2>Audio</h2></div>
        <div class="card group">
          ${setting('Listen to', 'What Murmur turns into text.', sourcePicker(s.source))}
          ${setting('Microphone', 'Remembered by name, so it survives restarts.', `
            <select data-set="micLabel"><option value="">System default</option>${mics.map(d => `<option value="${esc(d.label)}" ${s.micLabel === d.label ? 'selected' : ''}>${esc(d.label || 'Microphone')}</option>`).join('')}</select>`)}
          ${setting('Test microphone', 'Speak and watch the meter.', `<div class="meter"><i id="meter"></i></div><button class="btn small" data-act="meter">${meterTest ? 'Stop' : 'Test'}</button>`)}
          ${setting('System audio input', mac() ? 'Automatic uses BlackHole if it’s installed, otherwise macOS’s own system audio capture.' : 'Automatic records everything you hear.', `
            <select data-set="systemLabel"><option value="">Automatic</option>${loops.map(d => `<option value="${esc(d.label)}" ${s.systemLabel === d.label ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}</select>`)}
          <div class="setting stack">${systemHelp()}</div>
        </div>

        <div class="section-title"><h2>Text</h2></div>
        <div class="card group">
          ${setting('Show words as you speak', 'A live caption above the bar while you talk.', toggle('liveText', s.liveText))}
          ${setting('Type as you go in hands-free', 'Each finished sentence is typed right away instead of all at the end.', toggle('typeWhileTalking', s.typeWhileTalking))}
          ${setting('Remove filler words', 'Drops “um”, “uh” and similar.', toggle('removeFillers', s.removeFillers))}
          ${setting('Voice commands', 'Say “new line” or “new paragraph”.', toggle('voiceCommands', s.voiceCommands))}
          ${setting('No final full stop in chat apps', 'WhatsApp, Slack, Messages, Discord, Telegram and others.', toggle('dropFinalPeriodInChat', s.dropFinalPeriodInChat))}
          ${setting('Add a space after each dictation', 'Handy when you dictate several pieces in a row.', toggle('trailingSpace', s.trailingSpace))}
          <div class="setting stack">
            <div class="what"><div class="title">Word list</div><div class="desc">Fix names and terms the model gets wrong. “Closed Clearly” → “Closed Cluely”.</div></div>
            <div class="dict">
              ${(s.dictionary || []).map((d, i) => `<div class="dict-row">
                <input type="text" data-dict="${i}" data-field="from" placeholder="Heard as" value="${esc(d.from)}">
                <span class="arrow">→</span>
                <input type="text" data-dict="${i}" data-field="to" placeholder="Write as" value="${esc(d.to)}">
                <button class="btn ghost icon" data-act="dict-remove" data-i="${i}" aria-label="Remove">${ICONS.x}</button></div>`).join('')}
              <div><button class="btn small" data-act="dict-add">${ICONS.plus}Add word</button></div>
            </div>
          </div>
        </div>

        <div class="section-title"><h2>General</h2></div>
        <div class="card group">
          ${setting('Sounds', 'A soft chime when listening starts and stops.', toggle('sounds', s.sounds))}
          ${setting('Show the bar when idle', 'A small pill at the bottom of the screen. Hover it for a hint, click it to start.', toggle('showIdleBar', s.showIdleBar))}
          ${setting('Leave text on the clipboard', 'Off puts back whatever you had copied before.', toggle('keepOnClipboard', s.keepOnClipboard))}
          ${setting('Open at login', 'Start Murmur when you sign in.', toggle('launchAtLogin', s.launchAtLogin))}
        </div>
        <p class="lede" style="font-size:12px;text-align:center">Murmur ${esc(S.version)}</p>
      </div>`;
  },

  setup() {
    const model = S.speech.models.find(m => m.id === S.settings.model) || S.speech.models[0];
    const p = S.permissions;
    const steps = [
      {
        ok: model.installed, title: 'Speech model',
        desc: model.installed ? (model.shared ? `${model.name} found in Closed Cluely. Nothing to download.` : `${model.name} is ready.`) : `${model.name}, about ${model.sizeMB} MB. Runs fully offline.`,
        action: model.installed ? '' : model.download ? progressText(model.download) : `<button class="btn primary" data-act="download" data-id="${model.id}">${ICONS.download}Download</button>`
      },
      {
        ok: p.microphone === 'granted', title: 'Microphone',
        desc: 'So Murmur can hear you while you hold the key.',
        action: p.microphone === 'granted' ? '' : `<button class="btn" data-perm="microphone">Allow</button>`
      }
    ];
    if (mac()) steps.push({
      ok: p.accessibility === 'granted', title: 'Accessibility',
      desc: 'Lets Murmur type into other apps and hear your dictation key. macOS may ask you to reopen Murmur afterwards.',
      action: p.accessibility === 'granted' ? '' : `<button class="btn" data-perm="accessibility">Open settings</button>`
    });
    steps.push({
      ok: false, title: 'Try it here',
      desc: `Click in the box, hold <kbd class="sm">${esc(keyLabel())}</kbd>, say a sentence, then let go.`,
      action: ''
    });
    return `
      <div class="page">
        <div><h1>Set up Murmur</h1><p class="lede">A minute of setup, then you can dictate into any app.</p></div>
        <div class="card steps">
          ${steps.map((st, i) => `<div class="step ${st.ok ? 'ok' : ''}"><div class="num">${st.ok ? ICONS.check : i + 1}</div>
            <div><div class="title">${st.title}</div><div class="desc">${st.desc}</div></div><div>${st.action}</div></div>`).join('')}
        </div>
        <textarea class="try" placeholder="Your words will appear here…"></textarea>
        <div class="toolbar"><span class="grow" style="flex:1"></span><button class="btn primary" data-act="finish-setup">Done</button></div>
      </div>`;
  }
};

// ------------------------------------------------------------- partials ---
function banner(issue) {
  const action = issue.perm ? `<button class="btn small" data-perm="${issue.perm}">${esc(issue.action || 'Fix')}</button>`
    : issue.page ? `<button class="btn small" data-go="${issue.page}">${esc(issue.action || 'Open')}</button>` : '';
  return `<div class="banner">${ICONS.warn}<div class="grow"><p>${esc(issue.text)}</p>${issue.sub ? `<p class="sub">${esc(issue.sub)}</p>` : ''}</div>${action}</div>`;
}
function stat(value, label) { return `<div class="card stat"><div class="value">${esc(value)}</div><div class="label">${esc(label)}</div></div>`; }
function sourcePicker(current) {
  return `<div class="segmented" role="radiogroup">${['mic', 'system', 'both'].map(src => `
    <button role="radio" aria-checked="${current === src}" class="${current === src ? 'on' : ''}" data-source="${src}">${ICONS[src]}${SOURCE_TEXT[src][0]}</button>`).join('')}</div>`;
}
function setting(title, desc, control) {
  return `<div class="setting"><div class="what"><div class="title">${esc(title)}</div>${desc ? `<div class="desc">${esc(desc)}</div>` : ''}</div><div class="control">${control}</div></div>`;
}
function toggle(key, on) { return `<label class="switch"><input type="checkbox" data-set="${key}" ${on ? 'checked' : ''}><span></span></label>`; }
function select(key, options, value) {
  return `<select data-set="${key}">${options.map(([v, label]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
}
function item(h) {
  const time = new Date(h.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `<div class="item" data-id="${esc(h.id)}">
    <div class="when">${esc(time)}</div>
    <div><div class="text" data-act="expand">${esc(h.text)}</div>
      <div class="meta">${h.app ? `<span style="display:flex;gap:4px;align-items:center">${ICONS.app}${esc(h.app)}</span>` : ''}
        <span style="display:flex;gap:4px;align-items:center">${ICONS[h.source] || ''}${esc(SOURCE_TEXT[h.source]?.[0] || '')}</span>
        <span>${h.words} words · ${h.seconds}s</span></div></div>
    <div class="actions"><button class="btn ghost icon" data-act="copy" title="Copy" aria-label="Copy">${ICONS.copy}</button>
      <button class="btn ghost icon" data-act="delete" title="Delete" aria-label="Delete">${ICONS.trash}</button></div>
  </div>`;
}
function emptyRecent() {
  return `<div class="empty-state"><div class="big">Nothing dictated yet</div>Click into any text box, hold <kbd class="sm">${esc(keyLabel())}</kbd> and talk.</div>`;
}
function dayLabel(at) {
  const d = new Date(at), today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}
function progressText(dl) {
  const pct = dl.total ? Math.min(100, Math.round(dl.received / dl.total * 100)) : 0;
  return dl.phase === 'extracting' ? '<span class="pill accent">Unpacking…</span>' : `<span class="pill accent">${pct}%</span>`;
}
function modelRow(m, sp) {
  const selected = S.settings.model === m.id;
  const dl = m.download;
  const pct = dl?.total ? Math.min(100, Math.round(dl.received / dl.total * 100)) : 0;
  const status = m.installed
    ? (sp.loadedModel === m.id ? '<span class="pill good"><span class="dot"></span>Loaded</span>' : '<span class="pill good">Installed</span>')
      + (m.shared ? ' <span class="pill accent">From Closed Cluely</span>' : '')
    : dl ? `<span class="pill accent">${dl.phase === 'extracting' ? 'Unpacking' : `Downloading ${pct}%`}</span>` : `<span class="pill">${m.sizeMB} MB</span>`;
  const actions = m.installed
    ? `<button class="btn small" data-act="test" data-id="${m.id}">${ICONS.bolt}Speed test</button>${!m.shared ? `<button class="btn ghost small danger" data-act="remove" data-id="${m.id}">Remove</button>` : ''}`
    : dl ? `<button class="btn small" data-act="cancel-dl" data-id="${m.id}">Cancel</button>`
      : `<button class="btn ${selected ? 'primary' : ''} small" data-act="download" data-id="${m.id}">${ICONS.download}Download</button>`;
  const result = testResults[m.id];
  return `<div class="model">
    <button class="radio ${selected ? 'on' : ''}" data-act="use-model" data-id="${m.id}" aria-label="Use ${esc(m.name)}" ${m.installed ? '' : 'disabled'}></button>
    <div><div class="name">${esc(m.name)} ${status}</div><div class="detail">${esc(m.detail)}</div>
      ${dl && dl.phase !== 'extracting' ? `<div class="progress"><i style="width:${pct}%"></i></div>` : ''}
      ${result ? `<div class="test-result">${result.error ? esc(result.error) : `<strong>${result.ms} ms</strong> for a ${result.seconds}s clip: “${esc(result.text)}”`}</div>` : ''}
    </div>
    <div style="display:flex;gap:6px">${actions}</div>
  </div>`;
}
function systemHelp() {
  if (mac()) {
    return `<div class="help"><strong>Hearing your Mac’s own sound.</strong> On macOS 14.2 or later, allow <strong>Screen &amp; System Audio Recording</strong> for Murmur and pick System audio. <a data-perm="screen">Open that setting</a>.
      <br>If that doesn’t work, use BlackHole, the same way Closed Cluely does:
      <ol><li>Install <a data-ext="https://existential.audio/blackhole/">BlackHole 2ch</a>.</li>
      <li>In <strong>Audio MIDI Setup</strong>, create a <strong>Multi-Output Device</strong> with your speakers or headphones and BlackHole 2ch.</li>
      <li>Set it as the output in <strong>System Settings → Sound</strong>. Murmur finds BlackHole by itself.</li></ol></div>`;
  }
  return `<div class="help"><strong>Hearing your laptop’s own sound.</strong> Windows lets Murmur record what’s playing directly, so pick System audio and it just works. If you use VB-CABLE or Stereo Mix, choose it above.</div>`;
}

// --------------------------------------------------------------- render ---
function render() {
  if (!S) return;
  const scroll = pageEl.scrollTop;
  const focus = document.activeElement?.id;
  pageEl.innerHTML = pages[page] ? pages[page]() : pages.home();
  document.querySelectorAll('nav button, .setup-link').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  pageEl.scrollTop = scroll;
  if (focus === 'q') { const q = document.getElementById('q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

function go(next) {
  if (meterTest && next !== 'settings') stopMeter();
  page = next; pageEl.scrollTop = 0; render();
  if (next === 'settings') loadDevices();
}

async function loadDevices() {
  try {
    // Device names are only visible once audio access has been granted.
    let list = await MurmurCapture.devices();
    if (list.length && !list.some(d => d.label)) {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach(t => t.stop());
      list = await MurmurCapture.devices();
    }
    devices = list.filter(d => d.label);
  } catch { devices = []; }
  if (page === 'settings') render();
}

async function startMeter() {
  try {
    await MurmurCapture.start({ source: 'mic', micLabel: S.settings.micLabel, platform: S.platform }, () => {}, level => {
      const el = document.getElementById('meter');
      if (el) el.style.width = `${Math.min(100, Math.pow(level.rms * 9, 0.6) * 100)}%`;
    });
    meterTest = true;
  } catch (error) { toast(error.message); meterTest = null; }
  render();
}
async function stopMeter() { meterTest = null; await MurmurCapture.stop(true); render(); }

// --------------------------------------------------------------- events ---
document.querySelector('.sidebar').addEventListener('click', e => {
  const b = e.target.closest('[data-page]'); if (b) go(b.dataset.page);
});

pageEl.addEventListener('click', async e => {
  const t = e.target.closest('[data-act],[data-go],[data-source],[data-perm],[data-ext]');
  if (!t) return;
  if (t.dataset.go) return go(t.dataset.go);
  if (t.dataset.source) return set({ source: t.dataset.source });
  if (t.dataset.perm) { S.permissions = await api.requestPermission(t.dataset.perm); return render(); }
  if (t.dataset.ext) return api.openExternal(t.dataset.ext);
  const row = t.closest('.item'); const id = t.dataset.id;
  switch (t.dataset.act) {
    case 'copy': { const h = S.history.find(x => x.id === row.dataset.id); await api.copy(h.text); toast('Copied'); break; }
    case 'delete': S = await api.deleteHistory(row.dataset.id); render(); break;
    case 'expand': t.classList.toggle('open'); break;
    case 'clear-history': if (confirm('Delete all dictation history? This can’t be undone.')) { S = await api.clearHistory(); render(); } break;
    case 'download':
      api.downloadModel(id).then(next => { S = next; render(); toast('Model ready'); }).catch(err => toast(err.message));
      setTimeout(refresh, 300); break;
    case 'cancel-dl': await api.cancelDownload(id); break;
    case 'remove': if (confirm('Remove this model from your computer?')) { S = await api.removeModel(id); render(); } break;
    case 'use-model': if (!t.disabled) await set({ model: id }); break;
    case 'test':
      testResults[id] = { text: '…', ms: '…', seconds: '…' }; render();
      try { testResults[id] = await api.testModel(id); } catch (err) { testResults[id] = { error: err.message }; }
      render(); break;
    case 'capture-key':
      capturing = true; render();
      try { const key = await api.captureKey(); if (key) await set({ pttKey: key }); else toast('No key pressed'); }
      finally { capturing = false; render(); }
      break;
    case 'meter': meterTest ? stopMeter() : startMeter(); break;
    case 'dict-add': await set({ dictionary: [...(S.settings.dictionary || []), { from: '', to: '' }] }); break;
    case 'dict-remove': await set({ dictionary: S.settings.dictionary.filter((_, i) => i !== Number(t.dataset.i)) }); break;
    case 'finish-setup': await set({ onboarded: true }); go('home'); break;
  }
});

pageEl.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.set) {
    const key = t.dataset.set;
    let value = t.type === 'checkbox' ? t.checked : t.value;
    if (key === 'pttKey') value = S.keyChoices.find(k => String(k.code) === t.value) || S.settings.pttKey;
    await set({ [key]: value });
  }
  if (t.dataset.dict != null) {
    const list = (S.settings.dictionary || []).map(d => ({ ...d }));
    list[Number(t.dataset.dict)][t.dataset.field] = t.value;
    await set({ dictionary: list });
  }
});

pageEl.addEventListener('input', e => {
  if (e.target.id === 'q') { historyQuery = e.target.value; render(); }
});

async function refresh() { S = await api.state(); render(); }

api.onState(next => {
  // Don't redraw under someone who's typing in a field.
  S = next;
  const active = document.activeElement;
  if (active && active.matches('input[type=text], textarea') && active.id !== 'q') return;
  render();
});
api.onNavigate(next => go(next));
navigator.mediaDevices?.addEventListener?.('devicechange', loadDevices);

refresh().then(() => { if (page === 'settings') loadDevices(); });
