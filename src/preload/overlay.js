'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('murmur', {
  onState: fn => ipcRenderer.on('bar:state', (_e, state) => fn(state)),
  onLive: fn => ipcRenderer.on('bar:live', (_e, text) => fn(text)),
  onStart: fn => ipcRenderer.on('rec:start', (_e, job) => fn(job)),
  onStop: fn => ipcRenderer.on('rec:stop', (_e, job) => fn(job)),
  onCancel: fn => ipcRenderer.on('rec:cancel', (_e, job) => fn(job)),
  started: info => ipcRenderer.send('rec:started', info),
  frame: (id, samples) => ipcRenderer.send('rec:frame', id, samples),
  stopped: id => ipcRenderer.send('rec:stopped', { id }),
  ended: id => ipcRenderer.send('rec:ended', { id }),
  mouse: interactive => ipcRenderer.send('bar:mouse', interactive),
  action: name => ipcRenderer.send('bar:action', name),
  set: patch => ipcRenderer.send('bar:set', patch)
});
