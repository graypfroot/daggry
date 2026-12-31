const every = 4 * 60 * 60 * 1000
const macFile = 'https://github.com/graypfroot/daggry/releases/latest/download/Daggry-mac.dmg'

function makeUpdates({ app, handle, shell, send }) {
  const mac = process.platform === 'darwin'
  let status = { state: 'idle' }
  let updater = null
  const set = (next) => {
    status = next
    send(status)
  }
  if (app.isPackaged) {
    updater = require('electron-updater').autoUpdater
    updater.autoDownload = !mac
    updater.disableWebInstaller = true
    updater.autoInstallOnAppQuit = !mac
    updater.on('update-available', (i) => status.state !== 'ready' && set({ state: mac ? 'available' : 'downloading', version: i.version, n: 0 }))
    updater.on('download-progress', (p) => status.state === 'downloading' && set({ ...status, n: p.percent / 100 }))
    updater.on('update-downloaded', (i) => set({ state: 'ready', version: i.version }))
    updater.on('update-not-available', () => status.state !== 'ready' && set({ state: 'current' }))
    updater.on('error', () => status.state !== 'ready' && set({ state: 'failed' }))
  }

  const check = () => {
    if (!updater || ['checking', 'downloading', 'ready'].includes(status.state)) return
    set({ state: 'checking' })
    updater.checkForUpdates().catch(() => status.state === 'checking' && set({ state: 'failed' }))
  }
  handle('update-check', check)
  handle('update-state', () => ({ ...status, now: app.getVersion() }))
  handle('update-go', () => {
    if (status.state === 'available') return shell.openExternal(macFile)
    if (status.state === 'ready') updater.quitAndInstall(true, true)
  })
  return () => {
    check()
    setInterval(check, every).unref()
  }
}

module.exports = { makeUpdates }
