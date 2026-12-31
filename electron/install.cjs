const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { from, fail, get, getJson, digest, inside, put, good, many, fetchAll } = require('./net.cjs')
const { forgeProfile, patchGame, alreadyDone, mavenPath } = require('./forge.cjs')

const here = { os: { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform], arch: process.arch === 'ia32' ? 'x86' : process.arch, release: os.release() }

const older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

function applies(rules) {
  if (!rules) return true
  let yes = false
  for (const r of rules) {
    if (r.features) continue
    if (r.os?.name && r.os.name !== here.os) continue
    if (r.os?.arch && r.os.arch !== here.arch) continue
    if (r.os?.version && !new RegExp(r.os.version).test(here.release)) continue
    if (r.os?.versionRange?.min && older(here.release, r.os.versionRange.min)) continue
    if (r.os?.versionRange?.max && !older(here.release, r.os.versionRange.max)) continue
    yes = r.action === 'allow'
  }
  return yes
}

async function checked(url, f, out, signal) {
  if (await good(out, f)) return JSON.parse(await fsp.readFile(out))
  const data = await get(url, signal)
  if (digest(data) !== f.sha1) throw fail('damaged')
  await put(out, data)
  return JSON.parse(data)
}

const nameKey = (name) => { const [g, a, , c] = name.split(':'); return [g, a, c ?? ''].join(':') }

async function loaderProfile(loader, version, wanted, store, signal) {
  if (loader === 'Vanilla') return null
  if (loader === 'Forge' || loader === 'NeoForge') return forgeProfile(loader, version, wanted, store, signal)
  if (loader !== 'Fabric' && loader !== 'Quilt') throw fail('noloader')
  const base = from[loader] + encodeURIComponent(version)
  let pick = wanted
  if (!pick) {
    const all = await getJson(base, signal).catch((e) => { throw e.code === 'missing' ? fail('noloader') : e })
    all.sort((a, b) => b.loader.version.localeCompare(a.loader.version, 'en', { numeric: true }))
    pick = (all.find((l) => l.loader.stable ?? !l.loader.version.includes('-')) ?? all[0])?.loader.version
    if (!pick) throw fail('noloader')
  }
  if (!/^[\w.+-]+$/.test(pick)) throw fail('odd')
  const keep = inside(store, `loaders/${loader}-${version}-${pick}.json`)
  let profile
  try {
    profile = await getJson(`${base}/${pick}/profile/json`, signal)
  } catch (e) {
    if (e.code === 'missing') throw fail('noloader')
    if (e.code !== 'offline' || !fs.existsSync(keep)) throw e
    return JSON.parse(await fsp.readFile(keep))
  }
  await many(profile.libraries.filter((l) => !l.sha1), 6, async (l) => {
    l.sha1 = String(await get(l.url + mavenPath(l.name) + '.sha1', signal)).trim().slice(0, 40)
  })
  profile.loaderVersion = pick
  profile.libs = profile.libraries.map((l) => { const at = mavenPath(l.name); return { name: l.name, at, sha1: l.sha1, size: l.size, url: l.url + at } })
  await put(keep, JSON.stringify(profile))
  return profile
}

const platforms = { 'win32-x64': ['windows-x64'], 'win32-arm64': ['windows-arm64', 'windows-x64'], 'win32-ia32': ['windows-x86'], 'darwin-x64': ['mac-os'], 'darwin-arm64': ['mac-os-arm64', 'mac-os'], 'linux-x64': ['linux'], 'linux-ia32': ['linux-i386'] }
const javaExe = { win32: 'bin/javaw.exe', darwin: 'jre.bundle/Contents/Home/bin/java' }[process.platform] ?? 'bin/java'

async function javaFiles(name, signal) {
  const all = await getJson(from.java, signal)
  const key = (platforms[`${process.platform}-${process.arch}`] ?? []).find((k) => all[k]?.[name]?.length)
  if (!key) throw fail('nojava')
  const m = all[key][name][0].manifest
  const data = await get(m.url, signal)
  if (digest(data) !== m.sha1) throw fail('damaged')
  const files = []
  const links = []
  for (const [at, f] of Object.entries(JSON.parse(data).files)) {
    if (f.type === 'file') files.push({ at: `java/${name}/${at}`, also: [`runtime/${name}/${key}/${name}/${at}`], ...f.downloads.raw, exec: f.executable })
    if (f.type === 'link') links.push({ at: `java/${name}/${at}`, target: f.target })
  }
  return { files, links, exe: `java/${name}/${javaExe}` }
}

async function getInfo(version, store, signal) {
  const entry = (await getJson(from.manifest, signal)).versions.find((v) => v.id === version)
  if (!entry) throw fail('noversion')
  return checked(entry.url, { sha1: entry.sha1 }, inside(store, `versions/${version}/${version}.json`), signal)
}

async function plan(version, { store, loader = 'Vanilla', loaderVersion, signal }) {
  const info = await getInfo(version, store, signal)
  const profile = await loaderProfile(loader, version, loaderVersion, store, signal)

  const files = new Map()
  const want = (at, d, more = {}) => {
    if (!/^[0-9a-f]{40}$/.test(d.sha1) || (d.size !== undefined && !(d.size >= 0))) throw fail('odd')
    files.set(at, { at, sha1: d.sha1, size: d.size, url: d.url, ...more })
    return at
  }

  const libs = new Map()
  const natives = []
  for (const l of profile?.libs ?? []) {
    const at = `libraries/${l.at}`
    inside(store, at)
    libs.set(nameKey(l.name), l.url ? want(at, l) : at)
  }
  const patch = profile?.patch && !await alreadyDone(profile.patch, store) ? profile.patch : null
  for (const l of patch?.tools ?? []) if (l.url) want(`libraries/${l.at}`, l)
  for (const l of info.libraries) {
    if (!applies(l.rules)) continue
    const a = l.downloads?.artifact
    if (a?.url && !libs.has(nameKey(l.name))) libs.set(nameKey(l.name), want(`libraries/${a.path}`, a))
    const n = l.downloads?.classifiers?.[l.natives?.[here.os]?.replace('${arch}', here.arch === 'x86' ? '32' : '64')]
    if (n?.url) natives.push(want(`libraries/${n.path}`, n))
  }
  const client = want(`versions/${version}/${version}.jar`, info.downloads.client, { also: [`libraries/com/mojang/minecraft/${version}/minecraft-${version}-client.jar`] })

  const index = await checked(info.assetIndex.url, info.assetIndex, inside(store, `assets/indexes/${info.assetIndex.id}.json`), signal)
  for (const o of Object.values(index.objects)) {
    const at = `${String(o.hash).slice(0, 2)}/${o.hash}`
    want(`assets/objects/${at}`, { sha1: o.hash, size: o.size, url: from.assets + at })
  }
  const log = info.logging?.client
  const logFile = log && want(`assets/log_configs/${log.file.id}`, log.file)

  const java = await javaFiles(info.javaVersion?.component ?? 'jre-legacy', signal)
  for (const f of java.files) want(f.at, f, { also: f.also, exec: f.exec })
  return { info, profile, index, java, natives, patch, logArg: log?.argument, logFile, classpath: [...libs.values(), client], files: [...files.values()] }
}

async function install(version, { store, spots, progress, signal, patching = () => {}, run, ...how }) {
  const p = await plan(version, { store, signal, ...how })
  p.sum = await fetchAll(p.files, { root: store, spots, progress, signal })
  for (const l of p.java.links) {
    const at = inside(store, l.at)
    inside(store, path.join(path.dirname(l.at), l.target))
    await fsp.rm(at, { force: true })
    await fsp.mkdir(path.dirname(at), { recursive: true })
    await fsp.symlink(l.target, at)
  }
  if (p.patch) {
    patching()
    await patchGame(p.patch, { store, signal, progress, run, java: inside(store, p.java.exe.replace('javaw.exe', 'java.exe')) })
  }
  for (const f of p.classpath) if (!fs.existsSync(inside(store, f))) throw fail('patch')
  return p
}

module.exports = { install, plan, applies, getInfo, javaExe }
