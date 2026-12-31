const { spawn } = require('node:child_process')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { unzipSync, strFromU8 } = require('fflate')
const { from, fail, get, getJson, digest, inside, put, good, many } = require('./net.cjs')
const { hashOf } = require('./find.cjs')

function mavenPath(name) {
  const [coords, ext = 'jar'] = name.split('@')
  const [group, id, version, extra] = coords.split(':')
  return `${group.replaceAll('.', '/')}/${id}/${version}/${id}-${version}${extra ? '-' + extra : ''}.${ext}`
}

const versionsIn = async (url, signal) => [...String(await get(url + 'maven-metadata.xml', signal)).matchAll(/<version>([^<]+)</g)].map((m) => m[1])
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).map((n) => parseInt(n) || 0))
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
  return 0
}

async function pickForge(mc, wanted, signal) {
  const all = await versionsIn(from.Forge, signal)
  let build = wanted?.replace(`${mc}-`, '')
  if (!build) {
    const { promos } = await getJson(from.promos, signal)
    build = promos[`${mc}-recommended`] ?? promos[`${mc}-latest`] ?? all.filter((v) => v.startsWith(`${mc}-`)).map((v) => v.split('-')[1]).sort(newer)[0]
  }
  // sometimes the mc version is in there twice. why
  const full = all.find((v) => v === `${mc}-${build}` || v.startsWith(`${mc}-${build}-`))
  if (!full) throw fail('noloader')
  return { version: build, url: `${from.Forge}${full}/forge-${full}-installer.jar` }
}

async function pickNeo(mc, wanted, signal) {
  const first = mc === '1.20.1'
  const base = from.NeoForge + (first ? 'forge/' : 'neoforge/')
  const [a, b, c] = mc.split('.')
  const start = first ? '1.20.1-' : a === '1' ? `${b}.${c ?? 0}.` : `${a}.${b}.${c ?? 0}.`
  const all = (await versionsIn(base, signal)).filter((v) => v.startsWith(start)).sort(newer)
  const full = wanted ? all.find((v) => v === wanted || (first && v === start + wanted)) : all.find((v) => !/alpha|beta/.test(v)) ?? all[0]
  if (!full) throw fail('noloader')
  return { version: first ? full.slice(start.length) : full, url: `${base}${full}/${first ? 'forge' : 'neoforge'}-${full}-installer.jar` }
}

async function getInstaller(url, store, signal) {
  const file = inside(store, `loaders/${url.split('/').at(-1)}`)
  const sum = await fsp.readFile(file + '.sha1', 'utf8').catch(() => '')
  if (sum && await good(file, { sha1: sum })) return file
  const sha1 = String(await get(url + '.sha1', signal)).trim().slice(0, 40)
  const data = await get(url, signal)
  if (digest(data) !== sha1) throw fail('damaged')
  await put(file, data)
  await put(file + '.sha1', sha1)
  return file
}

const artifact = (l) => {
  const a = l.downloads?.artifact ?? {}
  return { name: l.name, at: a.path || mavenPath(l.name), sha1: a.sha1 || undefined, size: a.size || undefined, url: a.url || undefined }
}

async function oldLibs(list, signal) {
  const libs = []
  await many(list.map((l, n) => [l, n]), 8, async ([l, n]) => {
    const at = mavenPath(l.name)
    const url = (l.url ?? from.libraries).replace(/^http:(?=\/\/\w+\.minecraft)/, 'https:') + at
    const sha1 = l.checksums?.[0] ?? String(await get(url + '.sha1', signal)).trim().slice(0, 40)
    libs[n] = { name: l.name, at, url, sha1 }
  })
  return libs
}

async function forgeProfile(loader, mc, wanted, store, signal) {
  const pick = await (loader === 'Forge' ? pickForge : pickNeo)(mc, wanted, signal)
  const file = await getInstaller(pick.url, store, signal)
  let zip, setup, version
  try {
    zip = unzipSync(await fsp.readFile(file), { filter: (f) => !f.name.endsWith('/') })
    setup = JSON.parse(strFromU8(zip['install_profile.json']))
    version = setup.versionInfo ?? JSON.parse(strFromU8(zip[setup.json.replace(/^\//, '')]))
  } catch {
    throw fail('damaged')
  }
  const out = { loaderVersion: pick.version, mainClass: version.mainClass, arguments: version.arguments, minecraftArguments: version.minecraftArguments }

  const drop = async (at, data) => {
    const to = inside(store, `libraries/${at}`)
    if (!await good(to, { sha1: digest(data), size: data.length })) await put(to, data)
    return { at, sha1: digest(data), size: data.length }
  }
  if (setup.versionInfo) {
    const own = await drop(mavenPath(setup.install.path), zip[setup.install.filePath])
    const rest = version.libraries.filter((l) => l.name !== setup.install.path && l.clientreq !== false)
    return { ...out, libs: [{ name: setup.install.path, ...own }, ...await oldLibs(rest, signal)] }
  }

  const packed = new Set()
  for (const n of Object.keys(zip)) if (n.startsWith('maven/')) packed.add((await drop(n.slice(6), zip[n])).at)
  const libs = version.libraries.map(artifact)
  const steps = (setup.processors ?? []).filter((p) => !p.sides || p.sides.includes('client'))
  if (!steps.length) return { ...out, libs }

  const values = { SIDE: 'client', MINECRAFT_VERSION: mc, MINECRAFT_JAR: path.join(store, 'versions', mc, `${mc}.jar`), ROOT: store, INSTALLER: file, LIBRARY_DIR: path.join(store, 'libraries') }
  const made = []
  const scratch = file.slice(0, -4)
  for (const [k, v] of Object.entries(setup.data ?? {})) {
    const c = v.client
    if (c.startsWith('[')) {
      const at = mavenPath(c.slice(1, -1))
      made.push(at)
      values[k] = inside(store, `libraries/${at}`)
    } else if (c.startsWith("'")) values[k] = c.slice(1, -1)
    else {
      values[k] = inside(scratch, c.replace(/^\//, ''))
      await put(values[k], zip[c.replace(/^\//, '')])
    }
  }
  return { ...out, libs, patch: { steps, values, made, tools: (setup.libraries ?? []).map(artifact), done: `${scratch}.done.json` } }
}

async function alreadyDone(patch, store) {
  let list
  try { list = JSON.parse(await fsp.readFile(patch.done, 'utf8')) } catch { return false }
  for (const f of list) if (!await good(inside(store, `libraries/${f.at}`), f)) return false
  return list.length > 0
}

const runJava = (java, args, { cwd, signal }) => new Promise((yes, no) => {
  const p = spawn(java, args, { cwd, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let tail = ''
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { tail = (tail + d).slice(-4000) })
  p.once('error', no)
  p.once('close', (code) => {
    if (code === 0) return yes()
    console.error(tail)
    no(fail('patch'))
  })
})

async function patchGame(patch, { store, java, signal, progress = () => {}, run = runJava }) {
  if (await alreadyDone(patch, store)) return
  const lib = (name) => inside(store, `libraries/${mavenPath(name)}`)
  const fill = (a) => (/^\[.*\]$/.test(a) ? lib(a.slice(1, -1)) : a.replace(/\{(\w+)\}/g, (all, k) => patch.values[k] ?? all))
  for (const at of patch.made) await fsp.mkdir(path.dirname(inside(store, `libraries/${at}`)), { recursive: true })

  let n = 0
  for (const s of patch.steps) {
    signal?.throwIfAborted()
    const outputs = Object.entries(s.outputs ?? {}).map(([f, h]) => [fill(f), { sha1: fill(h) }])
    const fine = async () => { for (const [f, h] of outputs) if (!await good(f, h)) return false; return true }
    if (!outputs.length || !await fine()) {
      const jar = lib(s.jar)
      const info = strFromU8(unzipSync(await fsp.readFile(jar), { filter: (f) => f.name === 'META-INF/MANIFEST.MF' })['META-INF/MANIFEST.MF'] ?? new Uint8Array())
      const main = /^Main-Class: *(\S+)/m.exec(info.replace(/\r?\n /g, ''))?.[1]
      if (!main) throw fail('patch')
      await run(java, ['-cp', [jar, ...s.classpath.map(lib)].join(path.delimiter), main, ...s.args.map(fill)], { cwd: store, signal })
      if (!await fine()) throw fail('patch')
    }
    progress({ done: ++n, total: patch.steps.length })
  }

  if (patch.values.PATCHED && !fs.existsSync(patch.values.PATCHED)) throw fail('patch')
  const list = []
  for (const at of new Set(patch.made)) {
    const f = inside(store, `libraries/${at}`)
    if (fs.existsSync(f)) list.push({ at, sha1: await hashOf(f), size: (await fsp.stat(f)).size })
  }
  await put(patch.done, JSON.stringify(list))
}

module.exports = { forgeProfile, patchGame, alreadyDone, mavenPath }
