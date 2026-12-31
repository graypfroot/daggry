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
  onStep: on('step'),
  onAccent: on('accent'),
})
