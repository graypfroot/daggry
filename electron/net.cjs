const crypto = require('node:crypto')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { hashOf } = require('./find.cjs')

const from = {
  manifest: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
  java: 'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json',
  assets: 'https://resources.download.minecraft.net/',
  Fabric: 'https://meta.fabricmc.net/v2/versions/loader/',
  Quilt: 'https://meta.quiltmc.org/v3/versions/loader/',
  Forge: 'https://maven.minecraftforge.net/net/minecraftforge/forge/',
  promos: 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json',
  NeoForge: 'https://maven.neoforged.net/releases/net/neoforged/',
  libraries: 'https://libraries.minecraft.net/',
  modrinth: 'https://api.modrinth.com/v2',
  allowed: /^https:\/\/((piston-meta|piston-data|launcher|launchermeta)\.mojang\.com|(libraries|resources\.download)\.minecraft\.net|(meta|maven)\.fabricmc\.net|(meta|maven)\.quiltmc\.org|(maven|files)\.minecraftforge\.net|maven\.neoforged\.net|(api|cdn)\.modrinth\.com)\//,
  packs: /^https:\/\/(cdn\.modrinth\.com|github\.com|raw\.githubusercontent\.com|gitlab\.com)\//,
}

const fail = (code) => Object.assign(new Error(code), { code })
const nap = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, signal, { allowed = from.allowed, ...init } = {}) {
  if (!allowed.test(url)) throw fail('odd')
  const jumps = allowed === from.packs && !url.includes('modrinth.com/')
  for (let tries = 0; ; tries++) {
    let status = 0
    try {
      const limit = AbortSignal.timeout(120000)
      const res = await fetch(url, { ...init, headers: { 'User-Agent': 'daggry', ...init.headers }, redirect: jumps ? 'follow' : 'error', signal: signal ? AbortSignal.any([signal, limit]) : limit })
      status = res.status
      if (!res.ok) throw new Error(String(status))
      return Buffer.from(await res.arrayBuffer())
    } catch {
      signal?.throwIfAborted()
      if (status === 404 || status === 400) throw fail('missing')
      if (tries === 3) throw fail('offline')
      await nap(400 * 2 ** tries)
    }
  }
}

const getJson = async (url, signal, init) => JSON.parse(await get(url, signal, init))
const digest = (buf, kind = 'sha1') => crypto.createHash(kind).update(buf).digest('hex')

function inside(root, rel) {
  const out = path.resolve(root, rel)
  if (!out.startsWith(path.resolve(root) + path.sep)) throw fail('odd')
  return out
}

async function put(out, data) {
  const temp = `${out}.${crypto.randomUUID()}.part`
  await fsp.mkdir(path.dirname(out), { recursive: true })
  await fsp.writeFile(temp, data)
  await fsp.rename(temp, out)
}

async function good(file, f) {
  try {
    if (f.size !== undefined && (await fsp.stat(file)).size !== f.size) return false
    return (f.sha512 ? await hashOf(file, 'sha512') === f.sha512 : await hashOf(file) === f.sha1)
  } catch {
    return false
  }
}

const matches = (data, f) => (f.sha512 ? digest(data, 'sha512') === f.sha512 : digest(data) === f.sha1)

async function many(list, count, fn) {
  const queue = list.values()
  let bad
  await Promise.all(Array.from({ length: count }, async () => {
    for (const x of queue) {
      if (bad) return
      try { await fn(x) } catch (e) { bad ??= e }
    }
  }))
  if (bad) throw bad
}

async function fetchAll(files, { root, spots = [], progress = () => {}, signal, allowed }) {
  const total = files.reduce((n, f) => n + (f.size ?? 0), 0)
  const sum = { done: 0, total, reused: 0, downloaded: 0 }
  await many(files, 12, async (f) => {
    signal?.throwIfAborted()
    const out = inside(root, f.at)
    let how = await good(out, f) ? 'had' : ''
    for (const s of how ? [] : spots) for (const at of [f.at, ...(f.also ?? [])]) {
      const old = path.join(s, at)
      if (how || !await good(old, f)) continue
      await put(out, await fsp.readFile(old))
      how = await good(out, f) ? 'reused' : ''
    }
    if (!how) {
      const data = await get(f.url, signal, { allowed })
      if (!matches(data, f)) throw fail('damaged')
      await put(out, data)
      how = 'downloaded'
    }
    if (f.exec && process.platform !== 'win32') await fsp.chmod(out, 0o755)
    if (how in sum) sum[how] += f.size ?? 0
    sum.done += f.size ?? 0
    progress({ ...sum })
  })
  return sum
}

module.exports = { from, fail, get, getJson, digest, inside, put, good, many, fetchAll }
