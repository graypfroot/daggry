const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { hashOf } = require('./find.cjs')

const from = {
  manifest: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
  assets: 'https://resources.download.minecraft.net/',
  allowed: /^https:\/\/((piston-meta|piston-data|launcher|launchermeta)\.mojang\.com|(libraries|resources\.download)\.minecraft\.net)\//,
}

const fail = (code) => Object.assign(new Error(code), { code })
const nap = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, signal) {
  if (!from.allowed.test(url)) throw fail('odd')
  for (let tries = 0; ; tries++) {
    try {
      const limit = AbortSignal.timeout(60000)
      const res = await fetch(url, { redirect: 'error', signal: signal ? AbortSignal.any([signal, limit]) : limit })
      if (!res.ok) throw new Error(String(res.status))
      return Buffer.from(await res.arrayBuffer())
    } catch {
      signal?.throwIfAborted()
      if (tries === 3) throw fail('offline')
      await nap(400 * 2 ** tries)
    }
  }
}

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex')
const good = async (file, f) => {
  try { return (await fsp.stat(file)).size === f.size && (await hashOf(file)) === f.sha1 } catch { return false }
}

function inside(root, rel) {
  const out = path.resolve(root, rel)
  if (!out.startsWith(path.resolve(root) + path.sep)) throw fail('odd')
  return out
}

const osName = { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform]
function applies(rules) {
  if (!rules) return true
  let yes = false
  for (const r of rules) {
    if (r.features) continue
    if (r.os?.name && r.os.name !== osName) continue
    if (r.os?.arch && r.os.arch !== (process.arch === 'ia32' ? 'x86' : process.arch)) continue
    yes = r.action === 'allow'
  }
  return yes
}

async function put(out, data) {
  const temp = `${out}.${crypto.randomUUID()}.part`
  await fsp.mkdir(path.dirname(out), { recursive: true })
  await fsp.writeFile(temp, data)
  await fsp.rename(temp, out)
}

async function checked(url, want, out, signal) {
  if (want && await good(out, { ...want, size: want.size ?? (await fsp.stat(out).catch(() => ({}))).size })) return fsp.readFile(out)
  const data = await get(url, signal)
  if (want && sha1(data) !== want.sha1) throw fail('damaged')
  await put(out, data)
  return data
}

async function install(version, { store, spots = [], progress = () => {}, signal }) {
  const list = JSON.parse(await get(from.manifest, signal))
  const entry = list.versions.find((v) => v.id === version)
  if (!entry) throw fail('noversion')
  const info = JSON.parse(await checked(entry.url, { sha1: entry.sha1 }, inside(store, `versions/${version}/${version}.json`), signal))

  const files = new Map()
  const want = (at, d, url, also = []) => {
    if (!/^[0-9a-f]{40}$/.test(d.sha1) || !(d.size >= 0)) throw fail('odd')
    files.set(at, { at, sha1: d.sha1, size: d.size, url, also })
  }
  const jar = info.downloads.client
  want(`versions/${version}/${version}.jar`, jar, jar.url, [`libraries/com/mojang/minecraft/${version}/minecraft-${version}-client.jar`])
  for (const lib of info.libraries) {
    if (!applies(lib.rules)) continue
    const native = lib.natives?.[osName]?.replace('${arch}', process.arch === 'ia32' ? '32' : '64')
    for (const d of [lib.downloads?.artifact, native && lib.downloads?.classifiers?.[native]]) if (d?.path && d.url) want(`libraries/${d.path}`, d, d.url)
  }
  const index = JSON.parse(await checked(info.assetIndex.url, info.assetIndex, inside(store, `assets/indexes/${info.assetIndex.id}.json`), signal))
  for (const o of Object.values(index.objects)) {
    const at = `${String(o.hash).slice(0, 2)}/${o.hash}`
    want(`assets/objects/${at}`, { sha1: o.hash, size: o.size }, from.assets + at)
  }

  const all = [...files.values()]
  const total = all.reduce((n, f) => n + f.size, 0)
  const sum = { done: 0, total, reused: 0, downloaded: 0 }
  const one = async (f) => {
    const out = inside(store, f.at)
    let how = 'had'
    if (!await good(out, f)) {
      how = ''
      for (const s of spots) for (const at of [f.at, ...f.also]) {
        const old = path.join(s, at)
        if (how || !await good(old, f)) continue
        await put(out, await fsp.readFile(old))
        how = await good(out, f) ? 'reused' : ''
      }
      if (!how) {
        const data = await get(f.url, signal)
        if (data.length !== f.size || sha1(data) !== f.sha1) throw fail('damaged')
        await put(out, data)
        how = 'downloaded'
      }
    }
    if (how in sum) sum[how] += f.size
    sum.done += f.size
    progress({ ...sum })
  }

  const queue = all.values()
  let bad
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (const f of queue) {
      if (bad) return
      try { signal?.throwIfAborted(); await one(f) } catch (e) { bad ??= e }
    }
  }))
  if (bad) throw bad
  return sum
}

module.exports = { install, from }
