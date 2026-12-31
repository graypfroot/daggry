const { app, BrowserWindow, ipcMain, safeStorage, shell, systemPreferences } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const auth = require('./auth.cjs')

const dev = !app.isPackaged && process.argv.includes('--dev')
const home = dev ? 'http://localhost:5196/' : pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href
const inData = (name) => path.join(app.getPath('userData'), name)

let win = null
let account = null
let going = null

function write(name, data) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  fs.writeFileSync(inData(name + '.new'), data, { mode: 0o600 })
  fs.renameSync(inData(name + '.new'), inData(name))
}

const canHide = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
const forget = () => fs.rmSync(inData('account'), { force: true })
function keep(refresh) {
  if (canHide()) write('account', safeStorage.encryptString(refresh))
}
function kept() {
  try { return safeStorage.decryptString(fs.readFileSync(inData('account'))) } catch { return null }
}

const ours = (e) => e.senderFrame && e.senderFrame === e.sender.mainFrame && e.senderFrame.url.split(/[?#]/)[0] === home
const handle = (name, fn) => ipcMain.handle(name, (e, ...args) => {
  if (!ours(e)) throw new Error('nope')
  return fn(...args)
})
const step = (name) => win?.webContents.send('step', name)

async function attempt(work) {
  going?.abort()
  const mine = (going = new AbortController())
  try {
    const got = await work(mine.signal)
    if (mine.signal.aborted) return { error: 'cancelled' }
    account = got
    keep(got.refresh)
    return { name: got.name }
  } catch (e) {
    if (!(e instanceof auth.AuthError)) console.error(e)
    return { error: e.code && e instanceof auth.AuthError ? e.code : 'odd' }
  } finally {
    if (going === mine) going = null
  }
}

handle('signin', () => attempt((signal) => auth.signIn({ signal, step, open: (url) => shell.openExternal(url) })))
handle('restore', async () => {
  if (account) return { name: account.name }
  const refresh = kept()
  if (!refresh) return null
  const r = await attempt((signal) => auth.comeBack(refresh, { signal, step, renewed: (t) => signal.aborted || keep(t) }))
  if (!r.error) return r
  if (['offline', 'busy', 'odd'].includes(r.error)) return { ...r, saved: true }
  if (r.error !== 'cancelled') forget()
  return r.error === 'expired' ? null : r
})
handle('cancel', () => going?.abort())
handle('signout', () => {
  going?.abort()
  account = null
  forget()
})

handle('load', () => {
  let text
  try { text = fs.readFileSync(inData('instances.json'), 'utf8') } catch { return [] }
  try {
    const list = JSON.parse(text)
    if (Array.isArray(list)) return list
  } catch {}
  fs.renameSync(inData('instances.json'), inData(`instances-broken-${Date.now()}.json`))
  return []
})
handle('save', (list) => {
  const text = JSON.stringify(list)
  if (!Array.isArray(list) || text.length > 50_000_000) throw new Error('bad list')
  write('instances.json', text)
})

const accent = () => {
  try { return systemPreferences.getAccentColor() } catch { return '' }
}
handle('accent', accent)

function openWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 600, show: false, backgroundColor: '#000000', title: 'Daggry',
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 44 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => { going?.abort(); win = null })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://cdn.modrinth.com/')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false))
  win.loadURL(home)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.whenReady().then(() => {
    openWindow()
    if (process.platform !== 'linux') systemPreferences.on('accent-color-changed', () => win?.webContents.send('accent', accent()))
    app.on('activate', () => win ?? openWindow())
  })
  app.on('window-all-closed', () => process.platform === 'darwin' || app.quit())
}
