const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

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

exports.fakeMojang = async (from) => {
  const before = { ...from }
  const f = { files: {}, hits: [], slow: 0 }
  const server = http.createServer((req, res) => {
    f.hits.push(req.url)
    const data = f.files[req.url]
    setTimeout(() => { res.writeHead(data ? 200 : 404); res.end(data) }, f.slow)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const add = (at, data) => { const b = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)); f.files[at] = b; return { url: base + at, sha1: sha1(b), size: b.length } }
  f.assets = Array.from({ length: 40 }, (_, n) => `asset ${n} `.repeat(200))
  const objects = Object.fromEntries(f.assets.map((a, n) => { const h = sha1(a); add(`/a/${h.slice(0, 2)}/${h}`, a); return [`f${n}`, { hash: h, size: a.length }] }))
  const lib = (name, extra = {}) => ({ name, downloads: { artifact: { path: `${name}.jar`, ...add(`/lib/${name}.jar`, `lib ${name}`) } }, ...extra })
  f.info = {
    id: '1.21.1', assetIndex: { id: '17', ...add('/index.json', { objects }) }, downloads: { client: add('/client.jar', 'client '.repeat(5000)) },
    libraries: [lib('all'), lib('win', { rules: [{ action: 'allow', os: { name: 'windows' } }] }), lib('mac', { rules: [{ action: 'allow', os: { name: 'osx' } }] }), lib('notwin', { rules: [{ action: 'allow' }, { action: 'disallow', os: { name: 'windows' } }] })],
  }
  f.publish = () => { const v = add('/v.json', f.info); f.files['/m.json'] = Buffer.from(JSON.stringify({ versions: [{ id: '1.21.1', url: v.url, sha1: v.sha1 }] })) }
  f.publish()
  Object.assign(from, { manifest: base + '/m.json', assets: base + '/a/', allowed: new RegExp('^' + base.replace(/\./g, '\\.') + '/') })
  f.keep = (root) => { for (const a of f.assets.slice(0, 30)) put(root, `assets/objects/${sha1(a).slice(0, 2)}/${sha1(a)}`, a); put(root, 'versions/1.21.1/1.21.1.jar', 'client '.repeat(5000)) }
  f.close = () => { server.close(); server.closeAllConnections(); Object.assign(from, before) }
  return f
}
exports.put = put
