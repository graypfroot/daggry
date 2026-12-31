const { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell, systemPreferences } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const auth = require('./auth.cjs')
const { copyIn, describe, findAll, lookIn, places } = require('./find.cjs')
const { getInfo, install } = require('./install.cjs')
const { launch } = require('./launch.cjs')
const { hardware, suggest, tryArgs } = require('./tune.cjs')
const { makeUpdates } = require('./updates.cjs')
const { addMods, getPack, unpack } = require('./mods.cjs')

protocol.registerSchemesAsPrivileged([{ scheme: 'shot', privileges: { standard: true, secure: true } }])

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
  for (const j of jobs.values()) j.abort()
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

const found = new Map()
const jobs = new Map()
let line = Promise.resolve()

const where = () => ({ home: app.getPath('home'), appData: app.getPath('appData') })
const gameDir = (id) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('bad id')
  return path.join(inData('instances'), id)
}
const smallFile = (file) => {
  try { return fs.statSync(file).size < 5_000_000 ? fs.readFileSync(file) : undefined } catch {}
}
const offer = (list) => list.map((f) => {
  const key = crypto.randomUUID()
  found.set(key, f)
  const { dir, icon, ...rest } = f
  return { key, ...rest, icon: icon && smallFile(icon) }
})

const nameOf = (e) => ({ ENOSPC: 'space', EACCES: 'inuse', EPERM: 'inuse', EBUSY: 'inuse' })[e.code] ?? e.code ?? 'odd'

function job(id, what, work) {
  gameDir(id)
  const stop = new AbortController()
  jobs.get(id)?.abort()
  jobs.set(id, stop)
  let last = 0
  const progress = (done, total) => {
    if (done < total && Date.now() - last < 80) return
    last = Date.now()
    win?.webContents.send('progress', { id, what, n: total ? done / total : 1 })
  }
  const run = line.then(async () => {
    try {
      if (!account) return { error: 'locked' }
      stop.signal.throwIfAborted()
      return await work(progress, stop.signal, (next) => { what = next; last = 0; progress(0, 1) })
    } catch (e) {
      if (stop.signal.aborted) return { error: 'stopped' }
      if (!e.code) console.error(e)
      return { error: nameOf(e) }
    } finally {
      if (jobs.get(id) === stop) jobs.delete(id)
    }
  })
  line = run
  return run
}

handle('find', () => (found.clear(), offer(findAll(where()))))
handle('findin', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
  return r.canceled ? null : offer(lookIn(r.filePaths[0]))
})
handle('bring', (id, key) => {
  const f = found.get(key)
  if (!f) return { error: 'odd' }
  return job(id, 'Copying', async (progress, signal) => {
    const to = gameDir(id)
    if (fs.existsSync(to)) throw new Error('already there')
    await copyIn(f.dir, to, { progress, signal })
    return describe(to)
  })
})
handle('copy', (id, from) => {
  const old = gameDir(from)
  if (id === from) throw new Error('bad copy')
  return job(id, 'Copying', async (progress, signal) => {
    if (game?.id === from) return { error: 'running' }
    const to = gameDir(id)
    if (fs.existsSync(to)) throw new Error('already there')
    fs.mkdirSync(old, { recursive: true })
    await copyIn(old, to, { progress, signal })
    return describe(to)
  })
})
handle('folder', async (id) => {
  const dir = gameDir(id)
  fs.mkdirSync(dir, { recursive: true })
  await shell.openPath(dir)
})
const loaders = ['Vanilla', 'Fabric', 'Quilt', 'Forge', 'NeoForge']
function howTo(spec) {
  if (typeof spec?.version !== 'string' || !loaders.includes(spec.loader)) throw new Error('bad spec')
  const p = places(where())
  return { store: inData('game'), loader: spec.loader, loaderVersion: spec.loaderVersion || undefined, spots: [p.official, p.prism, path.join(p.modrinth, 'meta'), path.join(p.curse, 'Install')] }
}
const fresh = async () => {
  if (account.until > Date.now() + 30 * 60 * 1000) return
  try {
    const next = await auth.comeBack(account.refresh, { renewed: (t) => { account.refresh = t; keep(t) } })
    if (account) account = next
  } catch (e) {
    if (['notowned', 'expired'].includes(e.code)) { account = null; forget() }
    throw e
  }
}

handle('setup', (id, spec, bytes) => {
  const how = howTo(spec)
  const dir = gameDir(id)
  if (bytes && !(bytes instanceof Uint8Array)) throw new Error('bad pack')
  return job(id, 'Installing', async (progress, signal, say) => {
    fs.mkdirSync(dir, { recursive: true })
    const saved = dir + '.pack'
    if (bytes) fs.writeFileSync(saved, bytes)
    let got = {}
    let skipped = 0
    say('Adding mods')
    const show = (s) => progress(s.done, s.total)
    if (spec.pack && !fs.existsSync(saved)) fs.writeFileSync(saved, await getPack(spec.pack, { signal, progress: show }))
    if (fs.existsSync(saved)) {
      got = await unpack(fs.readFileSync(saved), { dir, progress: show, signal }).catch((e) => {
        if (e.code === 'badpack') fs.rmSync(saved, { force: true })
        throw e
      })
      for (const k of Object.keys(got)) if (got[k]) how[k] = got[k]
    }
    if (spec.mods?.length) skipped = (await addMods(spec.mods, { dir, version: how.version ?? spec.version, loader: how.loader, progress: show, signal })).skipped
    const kept = { version: how.version ?? spec.version, loader: how.loader, loaderVersion: how.loaderVersion, skipped, ...(await describe(dir)) }
    say('Installing')
    try {
      const p = await install(kept.version, { ...how, signal, progress: show, patching: () => say('Patching') })
      kept.loaderVersion = p.profile?.loaderVersion ?? kept.loaderVersion
    } catch (e) {
      if (signal.aborted) throw e
      return { ...kept, error: nameOf(e) }
    }
    fs.rmSync(saved, { force: true })
    return kept
  })
})
handle('addmods', (id, spec, ids) => {
  const { loader } = howTo(spec)
  return job(id, 'Adding mods', async (progress, signal) => {
    const dir = gameDir(id)
    const r = await addMods(ids, { dir, version: spec.version, loader, signal, progress: (s) => progress(s.done, s.total) })
    return { ...r, ...(await describe(dir)) }
  })
})

const modCount = (id) => {
  try { return fs.readdirSync(path.join(gameDir(id), 'mods')).filter((f) => /\.jar$/i.test(f)).length } catch { return 0 }
}
const gigs = (n) => Math.min(64, Math.max(1, Math.round(Number(n) || 4)))
const infoFor = async (version) => {
  if (!account || !/^[\w.+ -]+$/.test(version)) return null
  try { return JSON.parse(fs.readFileSync(path.join(inData('game'), 'versions', version, `${version}.json`), 'utf8')) } catch {}
  return getInfo(version, inData('game')).catch(() => null)
}
handle('tune', async (id, version) => ({ ...hardware(), ...suggest(await infoFor(version), modCount(id)) }))
handle('tryargs', async (version, memory, args) => (account ? tryArgs(await infoFor(version), inData('game'), gigs(memory), args) : {}))

let game = null
handle('play', (id, spec) => {
  const how = howTo(spec)
  return job(id, 'Checking files', async (progress, signal) => {
    if (game) return { error: 'running' }
    await fresh()
    const p = await install(spec.version, { ...how, signal, progress: (s) => progress(s.done, s.total) })
    signal.throwIfAborted()
    if (!account) return { error: 'locked' }
    const dir = gameDir(id)
    const tuned = spec.auto ? suggest(p.info, modCount(id)) : null
    const run = await launch(p, { store: how.store, dir, natives: path.join(inData('natives'), spec.version), account, memory: tuned?.memory ?? gigs(spec.memory), args: tuned ? tuned.groups.flat().join(' ') : spec.args, size: spec.size, brand: app.getVersion() })
    game = run
    game.id = id
    run.once('exit', (code) => {
      game = null
      describe(dir).then((d) => win?.webContents.send('closed', { id, bad: !!code && !run.asked, ...d }))
    })
    return {}
  })
})
handle('quit', () => {
  if (!game) return
  game.asked = true
  game.kill()
})
handle('stop', (id) => jobs.get(id)?.abort())
const okMod = (file) => {
  if (typeof file !== 'string' || path.basename(file) !== file || !/\.jar(\.disabled)?$/i.test(file)) throw new Error('bad mod')
}
async function bin(file) {
  if (!fs.existsSync(file)) return {}
  try {
    await shell.trashItem(file)
    return {}
  } catch (e) {
    console.error(e)
    return { error: 'inuse' }
  }
}
handle('delete', async (id) => {
  const dir = gameDir(id)
  if (game?.id === id) return { error: 'running' }
  jobs.get(id)?.abort()
  await line
  if (game?.id === id) return { error: 'running' }
  fs.rmSync(dir + '.pack', { force: true })
  return bin(dir)
})
handle('unmod', (id, file) => {
  okMod(file)
  return bin(path.join(gameDir(id), 'mods', file))
})
handle('mod', (id, file, on) => {
  okMod(file)
  const next = file.replace(/\.disabled$/i, '') + (on ? '' : '.disabled')
  const mods = path.join(gameDir(id), 'mods')
  if (next !== file) {
    if (fs.existsSync(path.join(mods, next))) throw new Error('two of them')
    fs.renameSync(path.join(mods, file), path.join(mods, next))
  }
  return next
})

function shotFile(url) {
  const u = new URL(url)
  const name = decodeURIComponent(u.pathname.slice(1))
  if (path.basename(name) !== name || !/\.(png|jpe?g)$/i.test(name)) throw new Error('bad shot')
  return path.join(gameDir(u.hostname), 'screenshots', name)
}

const accent = () => {
  try { return systemPreferences.getAccentColor() } catch { return '' }
}
handle('accent', accent)

const startUpdates = makeUpdates({ app, handle, shell, send: (s) => win?.webContents.send('update', s) })

function openWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 600, show: false, backgroundColor: '#000000', title: 'Daggry',
    titleBarStyle: 'hidden',
    ...(process.platform === 'linux' ? { icon: path.join(__dirname, 'icon.png') } : {}),
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 44 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => { going?.abort(); win = null })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://cdn.modrinth.com/')) shell.openExternal(url)
    if (url.startsWith('shot://')) try { shell.openPath(shotFile(url)) } catch {}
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
    protocol.handle('shot', (req) => {
      try { return net.fetch(pathToFileURL(shotFile(req.url)).href) } catch { return new Response('', { status: 404 }) }
    })
    openWindow()
    startUpdates()
    if (process.platform !== 'linux') systemPreferences.on('accent-color-changed', () => win?.webContents.send('accent', accent()))
    app.on('activate', () => win ?? openWindow())
  })
  app.on('window-all-closed', () => process.platform === 'darwin' || app.quit())
}
