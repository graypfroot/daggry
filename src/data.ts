import type { Picture } from './picture'

export const loaders = ['Vanilla', 'Fabric', 'Forge', 'NeoForge', 'Quilt'] as const
export type Loader = (typeof loaders)[number]
export type Mod = { id: string; name: string; icon?: string; on: boolean; file?: string }
export type World = { name: string; mode: string }
export type Instance = {
  id: string
  name: string
  slug?: string
  icon?: string
  color?: number
  own?: Picture
  shots: string[]
  loader: Loader
  version: string
  mods: Mod[]
  worlds: World[]
  memory: number
  auto?: boolean
  progress?: number
  loaderVersion?: string
  ready?: boolean
  pack?: string
  wants?: string[]
  problem?: string
  size?: string
  args?: string
  was?: { version: string; loader: Loader; loaderVersion?: string }
}
export type Hit = { project_id: string; title: string; author: string; icon_url: string; color: number | null; versions: string[]; categories: string[]; display_categories: string[] }

const api = 'https://api.modrinth.com/v2'

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(api + path, { signal })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}

export const isAuto = (i: Instance) => i.auto ?? (i.memory === 4 && !i.args)

export const newest = (list: string[]) => list.filter((v) => /^\d+(\.\d+)+$/.test(v)).at(-1) ?? '1.21.1'

export function loaderOf(categories: string[]): Loader {
  for (const l of ['Fabric', 'NeoForge', 'Forge', 'Quilt'] as const) if (categories.includes(l.toLowerCase())) return l
  return 'Vanilla'
}

export function search(kind: 'modpack' | 'mod', query: string, into: Instance | undefined, signal: AbortSignal) {
  const facets = [[`project_type:${kind}`]]
  if (kind === 'mod' && into) facets.push([`categories:${into.loader.toLowerCase()}`], [`versions:${into.version}`])
  const q = new URLSearchParams({ query, limit: '24', index: query ? 'relevance' : 'downloads', facets: JSON.stringify(facets) })
  return get<{ hits: Hit[] }>(`/search?${q}`, signal).then((r) => r.hits)
}

export const releases = (signal: AbortSignal) =>
  get<{ version: string; version_type: string }[]>('/tag/game_version', signal).then((l) => l.filter((v) => v.version_type === 'release').map((v) => v.version))

const blank = { shots: [], mods: [], worlds: [], memory: 4 }

export const samples: Instance[] = [
  { ...blank, id: 'fo', slug: 'fabulously-optimized', name: 'Fabulously Optimized', loader: 'Fabric', version: '26.4.1', memory: 4, worlds: [{ name: 'New World', mode: 'Survival' }, { name: 'redstone testing', mode: 'Creative' }] },
  { ...blank, id: 'cob', slug: 'cobblemon-fabric', name: 'Cobblemon', loader: 'Fabric', version: '1.21.1', memory: 6, worlds: [{ name: 'Kanto', mode: 'Survival' }, { name: 'with friends', mode: 'Survival' }] },
  { ...blank, id: 'van', name: 'Vanilla', loader: 'Vanilla', version: '26.4.1', worlds: [{ name: 'the good one', mode: 'Hardcore' }] },
  { ...blank, id: 'adr', slug: 'adrenaline', name: 'Adrenaline', loader: 'Fabric', version: '26.4.1' },
  { ...blank, id: 'add', slug: 'additive', name: 'Additive', loader: 'Fabric', version: '26.4.1', worlds: [{ name: 'New World', mode: 'Survival' }] },
]

const sampleMods = ['sodium', 'lithium', 'iris', 'modmenu', 'fabric-api', 'entityculling', 'ferrite-core', 'zoomify', 'lambdynamiclights', 'appleskin']

export type Project = { id: string; slug: string; title: string; project_type?: string; icon_url?: string; color?: number; gallery?: { url: string }[]; loaders?: string[]; game_versions?: string[] }

export async function lookup(ids: string[]) {
  const parts = Array.from({ length: Math.ceil(ids.length / 100) }, (_, n) => ids.slice(n * 100, n * 100 + 100))
  const got = await Promise.all(parts.map((p) => get<Project[]>(`/projects?ids=${encodeURIComponent(JSON.stringify(p))}`)))
  return got.flat()
}

export async function nameMods(files: { file: string; sha1: string }[]): Promise<Mod[]> {
  const plain = files.map((f) => ({ id: f.sha1 + f.file, file: f.file, name: f.file.replace(/\.jar(\.disabled)?$/i, ''), on: !/\.disabled$/i.test(f.file) }))
  if (!files.length) return plain
  try {
    const r = await fetch(`${api}/version_files`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: files.map((f) => f.sha1), algorithm: 'sha1' }) })
    if (!r.ok) return plain
    const versions: Record<string, { project_id: string }> = await r.json()
    const by = new Map((await lookup([...new Set(Object.values(versions).map((v) => v.project_id))])).map((p) => [p.id, p]))
    return plain.map((m, n) => {
      const p = by.get(versions[files[n].sha1]?.project_id)
      return p ? { ...m, id: p.id, name: p.title, icon: p.icon_url } : m
    })
  } catch {
    return plain
  }
}

export async function loadArt(list: Instance[]): Promise<Instance[]> {
  const slugs = [...list.flatMap((i) => i.slug ?? []), ...sampleMods]
  const found = await lookup(slugs)
  const by = new Map(found.map((p) => [p.slug, p]))
  const mods = sampleMods.flatMap((s) => { const p = by.get(s); return p ? [{ id: p.id, name: p.title, icon: p.icon_url, on: true }] : [] })
  return list.map((i) => {
    const p = i.slug ? by.get(i.slug) : undefined
    return { ...i, icon: p?.icon_url, color: p?.color, shots: p?.gallery?.map((g) => g.url).slice(0, 6) ?? [], mods: i.loader === 'Vanilla' ? [] : mods }
  })
}
