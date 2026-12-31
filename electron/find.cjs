const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

const loaders = [['neoforge', 'NeoForge'], ['net.neoforged', 'NeoForge'], ['fabric', 'Fabric'], ['quilt', 'Quilt'], ['forge', 'Forge']]
const loaderOf = (text) => loaders.find(([k]) => String(text ?? '').toLowerCase().includes(k))?.[1] ?? 'Vanilla'

const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
const dirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name)) } catch { return [] } }
const exists = (p) => fs.existsSync(p)

function places({ home, appData, platform = process.platform }) {
  const mac = platform === 'darwin'
  const data = platform === 'linux' ? path.join(home, '.local', 'share') : appData
  return {
    official: platform === 'win32' ? path.join(appData, '.minecraft') : mac ? path.join(appData, 'minecraft') : path.join(home, '.minecraft'),
    prism: path.join(data, 'PrismLauncher'),
    modrinth: path.join(data, 'ModrinthApp'),
    curse: path.join(home, mac ? 'Documents' : '', 'curseforge', 'minecraft'),
  }
}

function prismIcon(dir, game, key) {
  if (!key || key === 'default') return
  const icons = path.join(dir, '..', '..', 'icons')
  let own
  try { own = fs.readdirSync(icons).find((f) => f === key || path.parse(f).name === key) } catch {}
  return [own && path.join(icons, own), path.join(game, 'icon.png')].find((f) => f && exists(f))
}

function readPrism(dir) {
  const pack = json(path.join(dir, 'mmc-pack.json'))
  const version = pack?.components?.find((c) => c.uid === 'net.minecraft')?.version
  const game = ['.minecraft', 'minecraft'].map((n) => path.join(dir, n)).find(exists)
  if (!version || !game) return null
  let cfg = ''
  try { cfg = fs.readFileSync(path.join(dir, 'instance.cfg'), 'utf8') } catch {}
  const mod = pack.components.find((c) => /^(net\.fabricmc\.fabric-loader|org\.quiltmc\.quilt-loader|net\.minecraftforge|net\.neoforged)$/.test(c.uid))
  const value = (k) => new RegExp(`^${k}=(.*)$`, 'm').exec(cfg)?.[1].trim()
  return { from: 'Prism', name: value('name') || path.basename(dir), icon: prismIcon(dir, game, value('iconKey')), version, loader: loaderOf(mod?.uid === 'net.minecraftforge' ? 'forge' : mod?.uid), loaderVersion: mod?.version, dir: game }
}

function readCurse(dir) {
  const i = json(path.join(dir, 'minecraftinstance.json'))
  if (!i?.gameVersion) return null
  const mod = i.baseModLoader?.name
  return { from: 'CurseForge', name: i.name || path.basename(dir), version: i.gameVersion, loader: loaderOf(mod), loaderVersion: i.baseModLoader?.forgeVersion, dir }
}

function readOfficial(root) {
  const all = json(path.join(root, 'launcher_profiles.json'))?.profiles
  if (!all) return []
  const newest = json(path.join(root, 'versions', 'version_manifest_v2.json'))?.latest
  const seen = new Map()
  for (const p of Object.values(all).sort((a, b) => String(b.lastUsed ?? '').localeCompare(String(a.lastUsed ?? '')))) {
    const dir = path.resolve(p.gameDir || root)
    if (seen.has(dir) || !exists(dir)) continue
    const id = { 'latest-release': newest?.release, 'latest-snapshot': newest?.snapshot }[p.lastVersionId] ?? p.lastVersionId
    if (!id || /^latest-/.test(id)) continue
    const version = json(path.join(root, 'versions', id, `${id}.json`))?.inheritsFrom ?? /^\d+(\.\d+)+$/.exec(id)?.[0]
    if (version) seen.set(dir, { from: 'Minecraft Launcher', name: p.name || (dir === root ? 'Minecraft' : path.basename(dir)), version, loader: loaderOf(id), dir })
  }
  return [...seen.values()]
}

function readModrinth(root) {
  if (!exists(path.join(root, 'app.db'))) return []
  let db
  try {
    const { DatabaseSync } = require('node:sqlite')
    db = new DatabaseSync(path.join(root, 'app.db'), { readOnly: true })
    return db.prepare('SELECT path, name, game_version, mod_loader, mod_loader_version FROM profiles').all().map((p) => ({
      from: 'Modrinth', name: p.name, version: p.game_version, loader: loaderOf(p.mod_loader), loaderVersion: p.mod_loader_version ?? undefined, dir: path.join(root, 'profiles', path.basename(p.path)),
    })).filter((p) => p.version && exists(p.dir))
  } catch {
    return []
  } finally {
    db?.close()
  }
}

function findAll(where) {
  const p = places(where)
  return [
    ...readOfficial(p.official),
    ...dirs(path.join(p.prism, 'instances')).map(readPrism),
    ...readModrinth(p.modrinth),
    ...dirs(path.join(p.curse, 'Instances')).map(readCurse),
  ].filter(Boolean)
}

function lookIn(dir) {
  const one = (d) => readPrism(d) ?? readCurse(d)
  const here = one(dir)
  if (here) return [here]
  const official = readOfficial(dir)
  if (official.length) return official
  return [...dirs(dir), ...dirs(path.join(dir, 'instances')), ...dirs(path.join(dir, 'Instances'))].map(one).filter(Boolean)
}

const skip = /^(versions|libraries|assets|bin|natives|runtime|logs|crash-reports|webcache2?|\.mixin\.out|launcher_.*|.*accounts.*\.json|usercache\.json|minecraftinstance\.json|treatment_tags\.json|updateLog\.txt|clientId\.txt)$/i

async function listFiles(root, signal) {
  const files = []
  let size = 0
  const walk = async (rel) => {
    signal?.throwIfAborted()
    for (const d of await fsp.readdir(path.join(root, rel), { withFileTypes: true })) {
      if (!rel && skip.test(d.name)) continue
      const at = path.join(rel, d.name)
      if (d.isDirectory()) await walk(at)
      else if (d.isFile() && d.name !== 'session.lock') {
        const s = await fsp.stat(path.join(root, at))
        files.push({ at, size: s.size })
        size += s.size
      }
    }
  }
  await walk('')
  return { files, size }
}

async function copyIn(from, to, { progress = () => {}, signal } = {}) {
  const temp = to + '.new'
  await fsp.rm(temp, { recursive: true, force: true })
  await fsp.mkdir(temp, { recursive: true })
  try {
    const { files, size } = await listFiles(from, signal)
    const disk = await fsp.statfs(temp)
    if (disk.bavail * disk.bsize < size + 200_000_000) throw Object.assign(new Error('space'), { code: 'space' })
    let done = 0
    for (const f of files) {
      signal?.throwIfAborted()
      const out = path.join(temp, f.at)
      await fsp.mkdir(path.dirname(out), { recursive: true })
      await fsp.copyFile(path.join(from, f.at), out, fs.constants.COPYFILE_FICLONE)
      done += f.size
      progress(done, size)
    }
    await fsp.rename(temp, to)
  } catch (e) {
    await fsp.rm(temp, { recursive: true, force: true })
    throw e
  }
}

async function hashOf(file, kind = 'sha1') {
  const h = crypto.createHash(kind)
  for await (const c of fs.createReadStream(file)) h.update(c)
  return h.digest('hex')
}

async function describe(dir) {
  const names = async (sub) => { try { return await fsp.readdir(path.join(dir, sub), { withFileTypes: true }) } catch { return [] } }
  const mods = []
  for (const d of await names('mods')) if (d.isFile() && /\.jar(\.disabled)?$/i.test(d.name)) mods.push({ file: d.name, sha1: await hashOf(path.join(dir, 'mods', d.name)) })
  return {
    mods,
    worlds: (await names('saves')).filter((d) => d.isDirectory()).map((d) => d.name),
    shots: (await names('screenshots')).filter((d) => d.isFile() && /\.(png|jpe?g)$/i.test(d.name)).map((d) => d.name).sort().reverse().slice(0, 200),
  }
}

module.exports = { findAll, lookIn, places, copyIn, describe, hashOf }
