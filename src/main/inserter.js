'use strict';

// Puts text into whatever text box has focus, in any app, the way Wispr Flow
// does: copy it to the clipboard, press the paste shortcut, then put back what
// was on the clipboard before. Murmur's bar never takes keyboard focus, so the
// paste lands in the app you were typing in.

const { clipboard, nativeImage } = require('electron');
const { execFile } = require('node:child_process');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function run(command, args, timeout = 1500) {
  return new Promise(resolve => {
    execFile(command, args, { timeout, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
  });
}

// Name of the app in front, used for chat-app formatting and history.
async function frontmostApp(platform = process.platform) {
  if (platform === 'darwin') {
    return run('osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true']);
  }
  if (platform === 'win32') {
    const script = [
      'Add-Type @"',
      'using System; using System.Runtime.InteropServices;',
      'public class W { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
      '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }',
      '"@',
      '$p = 0; [void][W]::GetWindowThreadProcessId([W]::GetForegroundWindow(), [ref]$p)',
      '(Get-Process -Id $p).ProcessName'
    ].join('\n');
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 3000);
  }
  return run('xdotool', ['getactivewindow', 'getwindowclassname']);
}

function snapshotClipboard() {
  const saved = {};
  try {
    const formats = clipboard.availableFormats();
    if (formats.some(f => /text\/plain|string/i.test(f))) saved.text = clipboard.readText();
    if (formats.some(f => /html/i.test(f))) saved.html = clipboard.readHTML();
    if (formats.some(f => /rtf/i.test(f))) saved.rtf = clipboard.readRTF();
    if (formats.some(f => /image/i.test(f))) {
      const image = clipboard.readImage();
      if (!image.isEmpty()) saved.image = image.toPNG();
    }
  } catch { /* an unreadable clipboard is simply not restored */ }
  return saved;
}

function restoreClipboard(saved) {
  const data = {};
  if (saved.text != null) data.text = saved.text;
  if (saved.html) data.html = saved.html;
  if (saved.rtf) data.rtf = saved.rtf;
  if (saved.image) data.image = nativeImage.createFromBuffer(saved.image);
  if (Object.keys(data).length) clipboard.write(data); else clipboard.clear();
}

class Inserter {
  constructor({ hook = null, platform = process.platform } = {}) {
    this.hook = hook; // uiohook-napi module, if it loaded
    this.platform = platform;
  }

  async pressPaste() {
    const mac = this.platform === 'darwin';
    if (this.hook) {
      try {
        const { uIOhook, UiohookKey } = this.hook;
        uIOhook.keyTap(UiohookKey.V, [mac ? UiohookKey.Meta : UiohookKey.Ctrl]);
        return true;
      } catch { /* fall through to the OS tools */ }
    }
    if (mac) {
      return (await run('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down'])) !== null;
    }
    if (this.platform === 'win32') {
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("^v")'], 3000);
      return true;
    }
    await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v']);
    return true;
  }

  /**
   * @param {string} text
   * @param {{keepOnClipboard?: boolean}} options
   */
  async insert(text, { keepOnClipboard = false } = {}) {
    if (!text) return false;
    const saved = keepOnClipboard ? null : snapshotClipboard();
    clipboard.writeText(text);
    await wait(30);
    await this.pressPaste();
    if (saved) {
      // Give the target app time to read the clipboard before restoring it.
      await wait(450);
      if (clipboard.readText() === text) restoreClipboard(saved);
    }
    return true;
  }
}

module.exports = { Inserter, frontmostApp };
