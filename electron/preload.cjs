const { contextBridge, ipcRenderer } = require('electron')

const on = (name) => (fn) => {
  const pass = (_e, value) => fn(value)
  ipcRenderer.on(name, pass)
  return () => ipcRenderer.off(name, pass)
}

contextBridge.exposeInMainWorld('daggry', {
  signIn: () => ipcRenderer.invoke('signin'),
  restore: () => ipcRenderer.invoke('restore'),
  cancel: () => ipcRenderer.invoke('cancel'),
  signOut: () => ipcRenderer.invoke('signout'),
  load: () => ipcRenderer.invoke('load'),
  save: (list) => ipcRenderer.invoke('save', list),
  accent: () => ipcRenderer.invoke('accent'),
  find: () => ipcRenderer.invoke('find'),
  findIn: () => ipcRenderer.invoke('findin'),
  bring: (id, key) => ipcRenderer.invoke('bring', id, key),
  copy: (id, from) => ipcRenderer.invoke('copy', id, from),
  tune: (id, version) => ipcRenderer.invoke('tune', id, version),
  tryArgs: (version, memory, args) => ipcRenderer.invoke('tryargs', version, memory, args),
  folder: (id) => ipcRenderer.invoke('folder', id),
  setup: (id, spec, bytes) => ipcRenderer.invoke('setup', id, spec, bytes),
  addMods: (id, spec, ids) => ipcRenderer.invoke('addmods', id, spec, ids),
  play: (id, spec) => ipcRenderer.invoke('play', id, spec),
  quit: () => ipcRenderer.invoke('quit'),
  onClosed: on('closed'),
  stop: (id) => ipcRenderer.invoke('stop', id),
  mod: (id, file, on) => ipcRenderer.invoke('mod', id, file, on),
  remove: (id) => ipcRenderer.invoke('delete', id),
  removeMod: (id, file) => ipcRenderer.invoke('unmod', id, file),
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  updateState: () => ipcRenderer.invoke('update-state'),
  update: () => ipcRenderer.invoke('update-go'),
  onUpdate: on('update'),
  onProgress: on('progress'),
  onStep: on('step'),
  onAccent: on('accent'),
})
