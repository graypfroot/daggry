const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { zipSync, strToU8 } = require('fflate')

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex')
const put = (root, at, data) => {
  const p = path.join(root, at)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

exports.fakePC = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'daggry-pc-'))
  const appData = path.join(home, 'AppData', 'Roaming')
  const mc = path.join(appData, '.minecraft')
  put(mc, 'launcher_profiles.json', { profiles: {
    a: { name: 'Fabric stuff', lastUsed: '2026-12-02', lastVersionId: 'fabric-loader-0.17.0-1.21.1' },
    b: { name: '', lastUsed: '2026-12-01', lastVersionId: 'latest-release' },
    c: { name: 'Gone', lastUsed: '2026-12-01', lastVersionId: '1.8.9', gameDir: path.join(home, 'nope') },
  } })
  put(mc, 'launcher_accounts.json', 'SECRET')
  put(mc, 'launcher_msa_credentials.bin', 'SECRET')
  put(mc, 'versions/fabric-loader-0.17.0-1.21.1/fabric-loader-0.17.0-1.21.1.json', { inheritsFrom: '1.21.1' })
  put(mc, 'saves/My World/level.dat', 'world')
  put(mc, 'saves/My World/session.lock', 'x')
  put(mc, 'mods/sodium.jar', 'sodium')
  put(mc, 'mods/old.jar.disabled', 'old')
  put(mc, 'config/sodium.json', '{}')
  put(mc, 'screenshots/2026 one.png', png)
  put(mc, 'logs/latest.log', 'log')
  const prism = path.join(appData, 'PrismLauncher')
  put(prism, 'accounts.json', 'SECRET')
  put(prism, 'instances/cob/instance.cfg', '[General]\nname=Cobble Pals\n')
  put(prism, 'instances/cob/mmc-pack.json', { components: [{ uid: 'net.minecraft', version: '1.21.1' }, { uid: 'net.neoforged', version: '21.1.90' }] })
  put(prism, 'instances/cob/minecraft/saves/Kanto/level.dat', 'k')
  put(prism, 'icons/my pick.png', png)
  put(prism, 'instances/broken/mmc-pack.json', '{nope')
  put(home, 'curseforge/minecraft/Instances/Pack/minecraftinstance.json', { name: 'Curse Pack', gameVersion: '1.20.1', baseModLoader: { name: 'forge-47.2.0', forgeVersion: '47.2.0' } })
  put(home, 'curseforge/minecraft/Instances/Pack/mods/jei.jar', 'jei')
  const mr = path.join(appData, 'ModrinthApp')
  put(mr, 'profiles/FO/options.txt', 'fov:1')
  const db = new DatabaseSync(path.join(mr, 'app.db'))
  db.exec("CREATE TABLE profiles (path TEXT, name TEXT, game_version TEXT, mod_loader TEXT, mod_loader_version TEXT); INSERT INTO profiles VALUES ('FO','Fab Opt','1.21.1','fabric','0.17.0'), ('gone','Gone','1.21.1','vanilla',NULL)")
  db.close()
  return { home, appData, mc, prism, remove: () => fs.rmSync(home, { recursive: true, force: true }) }
}

exports.fakeMojang = async (from, { java = 'java' } = {}) => {
  const before = { ...from }
  const f = { files: {}, hits: [], slow: 0 }
  const server = http.createServer((req, res) => {
    f.hits.push(req.url)
    const data = f.files[req.url.split('?')[0]]
    setTimeout(() => { res.writeHead(data ? 200 : 404); res.end(data) }, f.slow)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const add = (at, data) => { const b = Buffer.from(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)); f.files[at] = b; return { url: base + at, sha1: sha1(b), size: b.length } }
  f.assets = Array.from({ length: 40 }, (_, n) => `asset ${n} `.repeat(200))
  const objects = Object.fromEntries(f.assets.map((a, n) => { const h = sha1(a); add(`/a/${h.slice(0, 2)}/${h}`, a); return [`f${n}`, { hash: h, size: a.length }] }))
  const lib = (name, extra = {}) => ({ name, downloads: { artifact: { path: `${name}.jar`, ...add(`/lib/${name}.jar`, `lib ${name}`) } }, ...extra })
  f.info = {
    id: '1.21.1', type: 'release', mainClass: 'net.minecraft.client.main.Main', javaVersion: { component: 'java-runtime-delta' },
    logging: { client: { argument: '-Dlog4j.configurationFile=${path}', file: { id: 'log.xml', ...add('/log.xml', '<x/>') } } },
    arguments: { jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}', { rules: [{ action: 'allow', os: { name: 'nope' } }], value: '-Dnope' }], game: ['--username', '${auth_player_name}', '--gameDir', '${game_directory}', '--accessToken', '${auth_access_token}', { rules: [{ action: 'allow', features: { is_demo_user: true } }], value: '--demo' }] },
    assetIndex: { id: '17', ...add('/index.json', { objects }) }, downloads: { client: add('/client.jar', 'client '.repeat(5000)) },
    libraries: [lib('all'), lib('win', { rules: [{ action: 'allow', os: { name: 'windows' } }] }), lib('mac', { rules: [{ action: 'allow', os: { name: 'osx' } }] }), lib('notwin', { rules: [{ action: 'allow' }, { action: 'disallow', os: { name: 'windows' } }] })],
  }
  f.publish = () => { const v = add('/v.json', f.info); f.files['/m.json'] = Buffer.from(JSON.stringify({ versions: [{ id: '1.21.1', url: v.url, sha1: v.sha1 }] })) }
  f.publish()
  const exe = { win32: 'bin/javaw.exe', darwin: 'jre.bundle/Contents/Home/bin/java' }[process.platform] ?? 'bin/java'
  const list = [{ manifest: add('/java.json', { files: { bin: { type: 'directory' }, [exe]: { type: 'file', executable: true, downloads: { raw: add('/javaw', java) } }, 'bin/java.exe': { type: 'file', executable: true, downloads: { raw: add('/java.exe', java) } } } }) }]
  add('/all.json', Object.fromEntries(['windows-x64', 'windows-arm64', 'linux', 'mac-os', 'mac-os-arm64'].map((k) => [k, { 'java-runtime-delta': list }])))
  add('/fabric/1.21.1', [{ loader: { version: '0.18.0-beta', stable: false } }, { loader: { version: '0.17.0', stable: true } }])
  add('/fabric/1.21.1/0.17.0/profile/json', { mainClass: 'net.fabricmc.Knot', arguments: { game: [], jvm: ['-DFabricMcEmu= net.minecraft.client.main.Main '] }, libraries: [{ name: 'net.fabricmc:fabric-loader:0.17.0', url: base + '/maven/' }] })
  add('/quilt/1.21.1', ['0.20.0-beta.9', '0.24.0', '0.9.1', '0.31.0-beta.2', '0.30.2', '0.29.1'].map((version) => ({ loader: { version } })))
  add('/quilt/1.21.1/0.30.2/profile/json', { mainClass: 'org.quiltmc.Knot', libraries: [] })
  const jar = add('/maven/net/fabricmc/fabric-loader/0.17.0/fabric-loader-0.17.0.jar', 'fabric')
  add('/maven/net/fabricmc/fabric-loader/0.17.0/fabric-loader-0.17.0.jar.sha1', jar.sha1)
  const mod = (id, needs = []) => {
    const data = Buffer.from(`mod ${id}`)
    const v = { project_id: id, version_type: 'release', dependencies: needs.map((n) => ({ project_id: n, dependency_type: 'required' })), files: [{ primary: true, filename: `${id}.jar`, size: data.length, url: add(`/cdn/${id}.jar`, data).url, hashes: { sha512: crypto.createHash('sha512').update(data).digest('hex'), sha1: sha1(data) } }] }
    add(`/mr/project/${id}/version`, [{ ...v, version_type: 'beta', files: [] }, v])
    return v
  }
  mod('needsapi', ['fabricapi'])
  f.api = mod('fabricapi')
  add('/mr/project/oldmod/version', [])
  add('/mr/version_files', {})
  f.add = add
  const upload = (at, data) => { const a = add(at, data); add(at + '.sha1', a.sha1); return a }
  const zip = (o) => Buffer.from(zipSync(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, strToU8(typeof v === 'string' ? v : JSON.stringify(v))]))))
  f.patched = 'patched game'
  const tool = upload('/maven/t/tool/1/tool-1.jar', zip({ 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\r\nMain-Class: some.very.long.name.that.wraps.over.the.li\r\n mit.Patcher\r\n' }))
  f.installer = {
    'install_profile.json': {
      json: '/version.json', data: { BINPATCH: { client: '/data/client.lzma' }, PATCHED: { client: '[net.neoforged:neoforge:21.1.90:client]' }, PATCHED_SHA: { client: `'${sha1(f.patched)}'` }, EXTRA: { client: '[a:b:1:extra@txt]' } },
      processors: [{ sides: ['server'], jar: 'nope:nope:1', classpath: [], args: [] }, { jar: 't:tool:1', classpath: ['t:tool:1'], args: ['--clean', '{MINECRAFT_JAR}', '--patch-out', '{PATCHED}', '--apply', '{BINPATCH}', '--side', '{SIDE}'], outputs: { '{PATCHED}': '{PATCHED_SHA}' } }],
      libraries: [{ name: 't:tool:1', downloads: { artifact: { path: 't/tool/1/tool-1.jar', ...tool } } }],
    },
    'version.json': { mainClass: 'neo.Main', arguments: { game: ['--fml', '1'], jvm: ['-DlibraryDirectory=${library_directory}'] }, libraries: [{ name: 'net.neoforged:neoforge:21.1.90:client', downloads: { artifact: { path: 'net/neoforged/neoforge/21.1.90/neoforge-21.1.90-client.jar', url: '' } } }, { name: 'own:own:1', downloads: { artifact: { path: 'own/own/1/own-1.jar', url: '' } } }] },
    'data/client.lzma': 'patches', 'maven/own/own/1/own-1.jar': 'own',
  }
  f.neo = () => upload('/neo/neoforge/21.1.90/neoforge-21.1.90-installer.jar', zip(f.installer))
  f.neo()
  add('/neo/neoforge/maven-metadata.xml', ['21.0.5', '21.1.9', '21.1.90', '21.1.91-beta', '21.10.1'].map((v) => `<version>${v}</version>`).join(''))
  add('/forge/maven-metadata.xml', '<version>1.21.1-1.2.3-1.21.1</version>')
  add('/promos.json', { promos: { '1.21.1-latest': '1.2.3' } })
  const dep = upload('/maven/x/dep/1/dep-1.jar', 'dep')
  upload('/forge/1.21.1-1.2.3-1.21.1/forge-1.21.1-1.2.3-1.21.1-installer.jar', zip({ 'universal.jar': 'forge itself', 'install_profile.json': { install: { path: 'f:forge:1', filePath: 'universal.jar' }, versionInfo: { mainClass: 'old.Launch', minecraftArguments: '--username ${auth_player_name} --tweakClass x', libraries: [{ name: 'f:forge:1' }, { name: 'x:dep:1', url: base + '/maven/', checksums: [dep.sha1, 'other'] }, { name: 'x:server:1', clientreq: false }] } } }))
  Object.assign(from, { manifest: base + '/m.json', java: base + '/all.json', Fabric: base + '/fabric/', Quilt: base + '/quilt/', NeoForge: base + '/neo/', Forge: base + '/forge/', promos: base + '/promos.json', libraries: base + '/maven/', modrinth: base + '/mr', packs: new RegExp('^' + base.replace(/\./g, '\\.') + '/cdn/'), assets: base + '/a/', allowed: new RegExp('^' + base.replace(/\./g, '\\.') + '/') })
  f.keep = (root) => { for (const a of f.assets.slice(0, 30)) put(root, `assets/objects/${sha1(a).slice(0, 2)}/${sha1(a)}`, a); put(root, 'versions/1.21.1/1.21.1.jar', 'client '.repeat(5000)) }
  f.close = () => { server.close(); server.closeAllConnections(); Object.assign(from, before) }
  return f
}
exports.put = put
