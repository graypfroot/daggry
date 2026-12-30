import { strFromU8, unzipSync } from 'fflate'
import { lookup, newest, type Instance, type Loader, type Mod, type Project } from './data'

export type Imported = { instance: Pick<Instance, 'name' | 'version' | 'loader' | 'mods'>; missing: number }

const packFiles = /^(?:[^/]+\/)?(modrinth\.index\.json|manifest\.json|mmc-pack\.json|instance\.cfg)$/
const loaders: Record<string, Loader> = {
  'fabric-loader': 'Fabric', 'quilt-loader': 'Quilt', forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt',
  'net.fabricmc.fabric-loader': 'Fabric', 'org.quiltmc.quilt-loader': 'Quilt', 'net.minecraftforge': 'Forge', 'net.neoforged': 'NeoForge',
}

const asMod = (p: Project): Mod => ({ id: p.id, name: p.title, icon: p.icon_url, on: true })
const loose = (path: string): Mod => ({ id: path, name: path.split('/').at(-1)!.replace(/\.(jar|zip)(\.disabled)?$/, ''), on: !path.endsWith('.disabled') })
const bare = (file: string) => file.replace(/\.[^.]+$/, '')

async function fromZip(file: File): Promise<Imported> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => packFiles.test(f.name) && f.originalSize < 20_000_000 })
  const read = (name: string) => {
    const key = Object.keys(files).sort((a, b) => a.length - b.length).find((k) => k.split('/').at(-1) === name)
    return key ? strFromU8(files[key]) : undefined
  }

  const mr = read('modrinth.index.json')
  if (mr) {
    const pack = JSON.parse(mr) as { name: string; dependencies: Record<string, string>; files: { path: string; downloads: string[]; env?: { client?: string } }[] }
    const mods = pack.files.filter((f) => f.path.startsWith('mods/') && f.env?.client !== 'unsupported')
    const idOf = (f: { downloads: string[] }) => f.downloads.map((d) => /^https:\/\/cdn\.modrinth\.com\/data\/([A-Za-z0-9]+)\//.exec(d)?.[1]).find(Boolean)
    const found = new Map((await lookup(mods.flatMap((f) => idOf(f) ?? []))).map((p) => [p.id, p]))
    const loader = Object.keys(pack.dependencies).map((k) => loaders[k]).find(Boolean) ?? 'Vanilla'
    return { missing: 0, instance: { name: pack.name || bare(file.name), version: pack.dependencies.minecraft, loader, mods: mods.map((f) => { const p = found.get(idOf(f) ?? ''); return p ? asMod(p) : loose(f.path) }) } }
  }

  const prism = read('mmc-pack.json')
  if (prism) {
    const parts = (JSON.parse(prism) as { components: { uid: string; version: string }[] }).components
    const version = parts.find((c) => c.uid === 'net.minecraft')?.version
    if (!version) throw new Error('version')
    const names = Object.keys(unzipNames(new Uint8Array(await file.arrayBuffer()), /(^|\/)\.?minecraft\/mods\/[^/]+\.jar(\.disabled)?$/))
    const name = /^name=(.*)$/m.exec(read('instance.cfg') ?? '')?.[1]?.trim()
    return { missing: 0, instance: { name: name || bare(file.name), version, loader: parts.map((c) => loaders[c.uid]).find(Boolean) ?? 'Vanilla', mods: names.map(loose) } }
  }

  const cf = read('manifest.json')
  if (cf) {
    const pack = JSON.parse(cf) as { name: string; minecraft: { version: string; modLoaders: { id: string }[] }; files: unknown[] }
    if (!pack.minecraft?.version) throw new Error('version')
    const loader = pack.minecraft.modLoaders.map((l) => loaders[l.id.split('-')[0]]).find(Boolean) ?? 'Vanilla'
    return { missing: pack.files.length, instance: { name: pack.name || bare(file.name), version: pack.minecraft.version, loader, mods: [] } }
  }
  throw new Error('unknown')
}

function unzipNames(data: Uint8Array, match: RegExp) {
  const names: Record<string, true> = {}
  unzipSync(data, { filter: (f) => { if (match.test(f.name)) names[f.name] = true; return false } })
  return names
}

export function readList(text: string) {
  const slugs = new Set<string>()
  let other = 0
  const links = text.match(/https?:\/\/[^\s"'<>)\]]+/g)
  if (links) {
    const rest = new Set<string>()
    for (const l of links) {
      const slug = /modrinth\.com\/(?:mod|project)\/([\w!@$()`.+,-]+)/.exec(l)?.[1]
      if (slug) slugs.add(slug)
      else if (/curseforge\.com\/.*(mc-mods|projects)\//.test(l)) rest.add(l)
    }
    other = rest.size
  } else for (const line of text.split(/\r?\n/)) {
    const name = line.replace(/^[\s*•-]+/, '').replace(/\.jar(\.disabled)?$/, '').replace(/\s*[([].*$/, '').trim()
    if (name && !name.startsWith('#')) slugs.add(name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
  }
  slugs.delete('')
  return { slugs: [...slugs], other }
}

async function fromList(file: File): Promise<Imported> {
  if (file.size > 2_000_000) throw new Error('size')
  const { slugs, other } = readList(await file.text())
  if (!slugs.length && !other) throw new Error('empty')
  // everyone writes Mod Menu and the slug is modmenu, ugh
  const close = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const all = (await lookup([...new Set(slugs.flatMap((s) => [s, close(s)]))])).filter((p) => p.project_type === 'mod')
  const matched = slugs.map((s) => all.find((p) => p.slug.toLowerCase() === s.toLowerCase() || p.id === s) ?? all.find((p) => close(p.slug) === close(s)))
  const found = [...new Set(matched.filter((p) => !!p))]
  if (!found.length) throw new Error('nothing')
  const best = (options: string[][]) => {
    const count = new Map<string, number>()
    for (const list of options) for (const o of new Set(list)) count.set(o, (count.get(o) ?? 0) + 1)
    const top = Math.max(...count.values())
    return [...count].filter(([, n]) => n === top).map(([o]) => o)
  }
  const kinds = best(found.map((p) => (p.loaders ?? []).filter((l) => loaders[l])))
  const kind = ['fabric', 'neoforge', 'forge', 'quilt'].find((k) => kinds.includes(k)) ?? 'fabric'
  const shared = new Set(best(found.map((p) => (p.game_versions ?? []).filter((v) => /^\d+(\.\d+)+$/.test(v)))))
  const ordered = found.reduce((a, p) => ((p.game_versions?.length ?? 0) > a.length ? p.game_versions! : a), [] as string[])
  return { missing: matched.filter((p) => !p).length + other, instance: { name: bare(file.name), loader: loaders[kind], version: newest(ordered.filter((v) => shared.has(v))), mods: found.map(asMod) } }
}

export const accepts = '.mrpack,.zip,.txt,.md,.html,.csv,.json'

export function importFile(file: File) {
  return /\.(mrpack|zip)$/i.test(file.name) ? fromZip(file) : fromList(file)
}
