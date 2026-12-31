const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { unzipSync, strFromU8 } = require('fflate')
const { from, fail, getJson, get, inside, put, fetchAll } = require('./net.cjs')
const { describe } = require('./find.cjs')

const works = { Fabric: ['fabric'], Quilt: ['quilt', 'fabric'], Forge: ['forge'], NeoForge: ['neoforge'] }
const okId = (id) => typeof id === 'string' && /^[\w!@$()`.+,-]{3,64}$/.test(id)

const fileOf = (v) => {
  const f = v.files.find((x) => x.primary) ?? v.files[0]
  if (!f) throw fail('missing')
  return { url: f.url, size: f.size, sha512: f.hashes.sha512, name: path.basename(f.filename) }
}

async function versionsOf(id, query, signal) {
  if (!okId(id)) throw fail('odd')
  return getJson(`${from.modrinth}/project/${encodeURIComponent(id)}/version?${new URLSearchParams(query)}`, signal)
}

const best = (list) => list.find((v) => v.version_type === 'release') ?? list[0]

async function addMods(ids, { dir, version, loader, progress, signal }) {
  if (!works[loader]) throw fail('noloadermods')
  const have = (await describe(dir)).mods
  const seen = new Set()
  if (have.length) {
    const known = await getJson(`${from.modrinth}/version_files`, signal, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: have.map((m) => m.sha1), algorithm: 'sha1' }) })
    for (const v of Object.values(known)) seen.add(v.project_id)
  }
  const files = []
  const skipped = []
  let todo = ids.map((id) => ({ id, asked: true }))
  while (todo.length) {
    const next = []
    for (const { id, asked } of todo) {
      signal?.throwIfAborted()
      if (seen.has(id)) continue
      seen.add(id)
      const v = best(await versionsOf(id, { loaders: JSON.stringify(works[loader]), game_versions: JSON.stringify([version]) }, signal))
      if (!v) { if (asked) skipped.push(id); continue }
      seen.add(v.project_id)
      const f = fileOf(v)
      if (!/\.jar$/i.test(f.name)) { skipped.push(id); continue }
      files.push({ at: f.name, ...f })
      for (const d of v.dependencies) if (d.dependency_type === 'required' && d.project_id) next.push({ id: d.project_id })
    }
    todo = next
  }
  await fetchAll(files, { root: path.join(dir, 'mods'), progress, signal })
  return { skipped: skipped.length }
}

async function getPack(id, { signal, progress = () => {} }) {
  const v = best(await versionsOf(id, {}, signal))
  if (!v) throw fail('missing')
  const f = fileOf(v)
  const data = await get(f.url, signal)
  progress({ done: 1, total: 100 })
  if (require('node:crypto').createHash('sha512').update(data).digest('hex') !== f.sha512) throw fail('damaged')
  return data
}

const loaders = { 'fabric-loader': 'Fabric', 'quilt-loader': 'Quilt', forge: 'Forge', neoforge: 'NeoForge' }

function openZip(data) {
  let size = 0
  try {
    return unzipSync(data, { filter: (f) => {
      size += f.originalSize
      if (size > 3_000_000_000) throw fail('odd')
      return !f.name.endsWith('/')
    } })
  } catch {
    throw fail('badpack')
  }
}

async function unpack(data, { dir, progress, signal }) {
  const zip = openZip(new Uint8Array(data))
  const names = Object.keys(zip)
  const take = async (prefix) => {
    for (const n of names) if (n.startsWith(prefix)) {
      signal?.throwIfAborted()
      await put(inside(dir, n.slice(prefix.length)), zip[n])
    }
  }

  if (zip['modrinth.index.json']) {
    let pack
    try { pack = JSON.parse(strFromU8(zip['modrinth.index.json'])) } catch { throw fail('badpack') }
    const files = pack.files.filter((f) => f.env?.client !== 'unsupported').map((f) => {
      const url = f.downloads.find((u) => from.packs.test(u))
      if (!url || !f.hashes?.sha512) throw fail('badpack')
      inside(dir, f.path)
      return { at: f.path, url, size: f.fileSize, sha512: f.hashes.sha512 }
    })
    await fetchAll(files, { root: dir, progress, signal, allowed: from.packs })
    await take('overrides/')
    await take('client-overrides/')
    const kind = Object.keys(pack.dependencies).find((k) => loaders[k])
    return { version: pack.dependencies.minecraft, loader: loaders[kind] ?? 'Vanilla', loaderVersion: pack.dependencies[kind] }
  }

  const prism = names.find((n) => /^([^/]+\/)?mmc-pack\.json$/.test(n))
  if (!prism) throw fail('badpack')
  const root = prism.slice(0, -'mmc-pack.json'.length)
  for (const sub of ['.minecraft/', 'minecraft/']) await take(root + sub)
  return {}
}

module.exports = { addMods, getPack, unpack }
