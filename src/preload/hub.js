'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('murmur', {
  state: () => invoke('hub:state'),
  onState: fn => ipcRenderer.on('hub:state', (_e, state) => fn(state)),
  onNavigate: fn => ipcRenderer.on('hub:navigate', (_e, page) => fn(page)),
  setSettings: patch => invoke('settings:set', patch),
  captureKey: () => invoke('hotkey:capture'),
  downloadModel: id => invoke('models:download', id),
  cancelDownload: id => invoke('models:cancel', id),
  removeModel: id => invoke('models:remove', id),
  testModel: id => invoke('models:test', id),
  deleteHistory: id => invoke('history:delete', id),
  clearHistory: () => invoke('history:clear'),
  copy: text => invoke('clipboard:copy', text),
  requestPermission: kind => invoke('perm:request', kind),
  openPermission: kind => invoke('perm:open', kind),
  toggleDictation: () => invoke('dictation:toggle'),
  openExternal: url => invoke('open:external', url)
});
