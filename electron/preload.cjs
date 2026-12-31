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
  install: (id, version) => ipcRenderer.invoke('install', id, version),
  stop: (id) => ipcRenderer.invoke('stop', id),
  mod: (id, file, on) => ipcRenderer.invoke('mod', id, file, on),
  onProgress: on('progress'),
  onStep: on('step'),
  onAccent: on('accent'),
})
