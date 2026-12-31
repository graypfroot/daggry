const { spawn } = require('node:child_process')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { unzipSync } = require('fflate')
const { applies } = require('./install.cjs')
const { inside, put } = require('./net.cjs')

const flat = (list = []) => list.flatMap((a) => (typeof a === 'string' ? a : applies(a.rules) ? a.value : []))

const split = (text) => (String(text ?? '').slice(0, 4000).match(/(?:"[^"]*"|[^\s"])+/g) ?? []).map((a) => a.replaceAll('"', ''))

function windowArgs(size) {
  if (size === 'full') return ['--fullscreen']
  const [, w, h] = /^(\d{3,4})x(\d{3,4})$/.exec(size ?? '') ?? []
  return w ? ['--width', w, '--height', h] : []
}

function buildArgs(p, { store, dir, natives, account, memory, size, args, brand = '0' }) {
  const at = (f) => path.join(store, f)
  const fill = {
    auth_player_name: account.name, auth_uuid: account.id, auth_access_token: account.token, auth_session: `token:${account.token}:${account.id}`, auth_xuid: '', clientid: '', user_type: 'msa', user_properties: '{}',
    version_name: p.info.id, version_type: p.info.type, game_directory: dir, assets_root: at('assets'), assets_index_name: p.info.assetIndex.id,
    game_assets: p.index.map_to_resources ? path.join(dir, 'resources') : at(`assets/virtual/${p.info.assetIndex.id}`),
    natives_directory: natives, library_directory: at('libraries'), classpath_separator: path.delimiter, classpath: p.classpath.map(at).join(path.delimiter),
    launcher_name: 'daggry', launcher_version: brand,
  }
  const sub = (a) => a.replace(/\$\{(\w+)\}/g, (all, k) => fill[k] ?? all)
  const jvm = p.info.arguments ? flat(p.info.arguments.jvm) : ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
  const old = p.profile?.minecraftArguments ?? p.info.minecraftArguments
  const game = p.info.arguments ? flat(p.info.arguments.game) : old.split(' ')
  return [
    `-Xmx${memory}G`,
    ...split(args),
    ...[...jvm, ...flat(p.profile?.arguments?.jvm)].map(sub),
    ...(p.logFile ? [p.logArg.replace('${path}', at(p.logFile))] : []),
    p.profile?.mainClass ?? p.info.mainClass,
    ...[...game, ...flat(p.profile?.arguments?.game)].map(sub),
    ...windowArgs(size),
  ]
}

async function prepare(p, { store, dir, natives }) {
  await fsp.mkdir(dir, { recursive: true })
  for (const n of ['java', 'jna', 'lwjgl', 'netty']) await fsp.mkdir(path.join(natives, n), { recursive: true })
  for (const jar of p.natives) {
    const zip = unzipSync(await fsp.readFile(path.join(store, jar)), { filter: (f) => !f.name.startsWith('META-INF') && !f.name.endsWith('/') })
    for (const [name, data] of Object.entries(zip)) {
      const out = inside(natives, name)
      if ((await fsp.stat(out).catch(() => null))?.size !== data.length) await put(out, data)
    }
  }
  if (!p.index.virtual && !p.index.map_to_resources) return
  const root = p.index.map_to_resources ? path.join(dir, 'resources') : path.join(store, 'assets', 'virtual', p.info.assetIndex.id)
  for (const [name, o] of Object.entries(p.index.objects)) {
    const out = inside(root, name)
    if ((await fsp.stat(out).catch(() => null))?.size === o.size) continue
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.copyFile(path.join(store, 'assets', 'objects', o.hash.slice(0, 2), o.hash), out)
  }
}

async function launch(p, how) {
  await prepare(p, how)
  const game = spawn(path.join(how.store, p.java.exe), buildArgs(p, how), { cwd: how.dir, detached: true, stdio: 'ignore' })
  await new Promise((yes, no) => { game.once('spawn', yes); game.once('error', no) })
  game.unref()
  return game
}

module.exports = { launch, buildArgs, split }
