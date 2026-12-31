const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { hardware, suggest } = require('../electron/tune.cjs')
const { findAll, lookIn, copyIn, describe } = require('../electron/find.cjs')
const { zipSync, strToU8 } = require('fflate')
const crypto = require('node:crypto')
const { install } = require('../electron/install.cjs')
const { from } = require('../electron/net.cjs')
const { addMods, unpack, getPack } = require('../electron/mods.cjs')
const { buildArgs } = require('../electron/launch.cjs')
const { fakePC, fakeMojang, put } = require('./fake-pc.cjs')

const run = (name, fn) => test(name, async () => {
  const pc = fakePC()
  const mojang = await fakeMojang(from)
  try { await fn(pc, mojang, path.join(pc.home, 'daggry')) } finally { mojang.close(); pc.remove() }
})
const tree = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => f.replaceAll('\\', '/')).sort()

run('finds every launcher', (pc) => {
  const got = findAll({ home: pc.home, appData: pc.appData, platform: 'win32' }).map((f) => [f.from, f.name, f.loader, f.version])
  assert.deepEqual(got, [
    ['Minecraft Launcher', 'Fabric stuff', 'Fabric', '1.21.1'],
    ['Prism', 'Cobble Pals', 'NeoForge', '1.21.1'],
    ['Modrinth', 'Fab Opt', 'Fabric', '1.21.1'],
    ['CurseForge', 'Curse Pack', 'Forge', '1.20.1'],
  ])
  assert.deepEqual(findAll({ home: path.join(pc.home, 'x'), appData: path.join(pc.home, 'x'), platform: 'win32' }), [])
  assert.equal(lookIn(pc.prism)[0].name, 'Cobble Pals')
  assert.equal(lookIn(path.join(pc.prism, 'instances', 'cob')).length, 1)
})

run('prism icons, but not the stock one', (pc) => {
  const dir = path.join(pc.prism, 'instances', 'cob')
  const iconFor = (key) => {
    fs.writeFileSync(path.join(dir, 'instance.cfg'), `[General]\niconKey=${key}\nname=x\n`)
    const { icon } = lookIn(dir)[0]
    return icon && path.relative(pc.prism, icon).replaceAll('\\', '/')
  }
  assert.equal(iconFor('my pick'), 'icons/my pick.png')
  assert.equal(iconFor('creeper'), undefined)
  fs.writeFileSync(path.join(dir, 'minecraft', 'icon.png'), 'stock')
  assert.equal(iconFor('creeper'), 'instances/cob/minecraft/icon.png')
  assert.equal(iconFor('default'), undefined)
  assert.equal(iconFor(''), undefined)
  assert.equal(iconFor('../accounts.json'), 'instances/cob/minecraft/icon.png')
})

run('copies without logins or junk and leaves the original alone', async (pc, _m, out) => {
  const before = tree(pc.mc)
  const seen = []
  await copyIn(pc.mc, out, { progress: (a, b) => seen.push([a, b]) })
  assert.deepEqual(tree(out), ['config/sodium.json', 'launcher_profiles.json', 'mods/old.jar.disabled', 'mods/sodium.jar', 'saves/My World/level.dat', 'screenshots/2026 one.png'].filter((f) => !f.startsWith('launcher')))
  assert.deepEqual(tree(pc.mc), before)
  assert.equal(seen.at(-1)[0], seen.at(-1)[1])
  const d = await describe(out)
  assert.deepEqual([d.mods.map((m) => m.file), d.worlds, d.shots], [['old.jar.disabled', 'sodium.jar'], ['My World'], ['2026 one.png']])
})

run('stopping a copy leaves nothing behind', async (pc, _m, out) => {
  const stop = new AbortController()
  await assert.rejects(copyIn(pc.mc, out, { signal: stop.signal, progress: () => stop.abort() }))
  assert.ok(!fs.existsSync(out) && !fs.existsSync(out + '.new'))
})

run('uses files that are already here', async (pc, mojang, store) => {
  mojang.keep(pc.mc)
  const seen = []
  const { sum: s } = await install('1.21.1', { store, spots: [pc.mc], progress: (p) => seen.push(p.done) })
  assert.ok(s.reused > s.downloaded && s.downloaded > 0)
  assert.equal(s.done, s.total)
  assert.ok(!mojang.hits.includes('/client.jar'))
  assert.equal(mojang.hits.filter((h) => h.startsWith('/a/')).length, 10)
  if (process.platform === 'win32') assert.deepEqual(tree(path.join(store, 'libraries')), ['all.jar', 'win.jar'])
  mojang.hits.length = 0
  const { sum: again } = await install('1.21.1', { store, spots: [] })
  assert.equal(again.downloaded + again.reused, 0)
  assert.deepEqual(mojang.hits, ['/m.json', '/all.json', '/java.json'])
})

run('damaged local files get downloaded instead', async (pc, mojang, store) => {
  mojang.keep(pc.mc)
  put(pc.mc, 'versions/1.21.1/1.21.1.jar', 'cliEnt '.repeat(5000))
  await install('1.21.1', { store, spots: [pc.mc] })
  assert.ok(mojang.hits.includes('/client.jar'))
  assert.equal(fs.readFileSync(path.join(store, 'versions/1.21.1/1.21.1.jar'), 'utf8').slice(0, 6), 'client')
})

run('bad downloads and bad lists are refused', async (_pc, mojang, store) => {
  const jar = mojang.files['/client.jar']
  mojang.files['/client.jar'] = Buffer.from('evil '.repeat(7000))
  await assert.rejects(install('1.21.1', { store }), { code: 'damaged' })
  assert.ok(!fs.existsSync(path.join(store, 'versions/1.21.1/1.21.1.jar')))
  mojang.files['/client.jar'] = jar
  await assert.rejects(install('9.9', { store }), { code: 'noversion' })
  mojang.info.libraries[0].downloads.artifact.path = '../../../evil.jar'
  mojang.publish()
  await assert.rejects(install('1.21.1', { store }), { code: 'odd' })
  mojang.info.libraries[0].downloads.artifact.path = 'all.jar'
  mojang.info.libraries[0].downloads.artifact.url = 'https://example.com/all.jar'
  mojang.publish()
  fs.rmSync(store, { recursive: true, force: true })
  await assert.rejects(install('1.21.1', { store }), { code: 'odd' })
})

run('fabric, java and the command line', async (_pc, _m, store) => {
  const p = await install('1.21.1', { store, loader: 'Fabric' })
  assert.equal(p.profile.loaderVersion, '0.17.0')
  const args = buildArgs(p, { store, dir: '/games/my world', natives: '/n', memory: 6, account: { name: 'Steve', id: 'abc', token: 'tok' } })
  assert.equal(args[0], '-Xmx6G')
  assert.ok(args.includes('-DFabricMcEmu= net.minecraft.client.main.Main '))
  assert.ok(args.some((a) => a.startsWith('-Dlog4j.configurationFile=') && a.endsWith('log.xml')))
  const cp = args[args.indexOf('-cp') + 1].split(path.delimiter)
  assert.match(cp[0], /fabric-loader-0\.17\.0\.jar$/)
  assert.match(cp.at(-1), /1\.21\.1\.jar$/)
  for (const f of cp) assert.ok(fs.existsSync(f), f)
  assert.deepEqual(args.slice(args.indexOf('net.fabricmc.Knot')), ['net.fabricmc.Knot', '--username', 'Steve', '--gameDir', '/games/my world', '--accessToken', 'tok'])
  assert.ok(!args.some((a) => a.includes('${')))
  await assert.rejects(install('1.21.1', { store, loader: 'Fabric', loaderVersion: '../../x' }), { code: 'odd' })
  await assert.rejects(install('1.21.1', { store, loader: 'Fabric', loaderVersion: '9.9' }), { code: 'noloader' })
})

run('neoforge gets patched once', async (_pc, mojang, store) => {
  const ran = []
  const run = async (_java, args) => { ran.push(args); fs.writeFileSync(args[args.indexOf('--patch-out') + 1], mojang.patched) }
  const p = await install('1.21.1', { store, loader: 'NeoForge', run })
  assert.equal(p.profile.loaderVersion, '21.1.90')
  assert.equal(ran.length, 1)
  assert.equal(ran[0][2], 'some.very.long.name.that.wraps.over.the.limit.Patcher')
  assert.equal(ran[0].at(-1), 'client')
  assert.equal(fs.readFileSync(ran[0][ran[0].indexOf('--apply') + 1], 'utf8'), 'patches')
  assert.ok(fs.existsSync(ran[0][ran[0].indexOf('--clean') + 1]))
  const args = buildArgs(p, { store, dir: '/g', natives: '/n', memory: 4, account: { name: 'Steve', id: 'a', token: 't' } })
  assert.match(args[args.indexOf('-cp') + 1], /neoforge-21\.1\.90-client\.jar.*own-1\.jar/)
  assert.deepEqual(args.slice(-2), ['--fml', '1'])

  await install('1.21.1', { store, loader: 'NeoForge', loaderVersion: '21.1.90', run })
  assert.equal(ran.length, 1)
  fs.writeFileSync(path.join(store, 'libraries/net/neoforged/neoforge/21.1.90/neoforge-21.1.90-client.jar'), 'messed with')
  await install('1.21.1', { store, loader: 'NeoForge', run })
  assert.equal(ran.length, 2)
})

run('window size and java arguments', async (_pc, _mojang, store) => {
  const p = await install('1.21.1', { store })
  const how = { store, dir: '/g', natives: '/n', memory: 4, account: { name: 'Steve', id: 'abc', token: 'tok' } }
  const args = buildArgs(p, { ...how, size: '1600x900', args: ' -Xmx8G  -Da="b c" ' })
  assert.deepEqual(args.slice(0, 3), ['-Xmx4G', '-Xmx8G', '-Da=b c'])
  assert.deepEqual(args.slice(-4), ['--width', '1600', '--height', '900'])
  assert.equal(buildArgs(p, { ...how, size: 'full' }).at(-1), '--fullscreen')
  assert.deepEqual(buildArgs(p, { ...how, size: '1600x900 --demo' }), buildArgs(p, how))
})

test('suggestions fit the pc', () => {
  const theirs = { arguments: { 'default-user-jvm': [{ value: ['-Xms2G', '-Xmx4G', '-XX:MaxRAMPercentage=25', '-XX:+AlwaysPreTouch'] }, { rules: [{ action: 'allow' }], value: ['-XX:+UseZGC'] }, { rules: [{ action: 'allow', os: { name: 'beos' } }], value: ['-XX:+UseG1GC'] }] } }
  const big = { threads: 24, total: 31.4 }
  assert.deepEqual(suggest(theirs, 0, big), { memory: 4, groups: [['-XX:+UseZGC'], ['-XX:+AlwaysPreTouch']] })
  const weak = suggest(theirs, 60, { threads: 2, total: 3.9 })
  assert.equal(weak.memory, 2)
  assert.equal(weak.groups.length, 1)
  assert.ok(weak.groups[0].includes('-XX:+UseG1GC'))
  assert.ok(suggest(null, 0, big).groups[0].includes('-XX:+UseG1GC'))
  const java21 = { javaVersion: { majorVersion: 21 } }
  assert.deepEqual(suggest(java21, 64, big), { memory: 6, groups: [['-XX:+UseZGC', '-XX:+ZGenerational']] })
  assert.ok(suggest(java21, 64, { threads: 8, total: 7.8 }).groups[0].includes('-XX:+UseG1GC'))
  const memory = (total, mods) => suggest(null, mods, { threads: 8, total }).memory
  assert.deepEqual([memory(7.8, 0), memory(7.8, 200), memory(15.7, 0), memory(15.7, 64), memory(15.7, 200), memory(63, 200), memory(1.9, 0)], [2, 4, 4, 6, 8, 8, 2])
  assert.ok(hardware().total > 0 && hardware().threads > 0)
})

run('newest quilt that isn\'t a beta', async (_pc, _mojang, store) => {
  const p = await install('1.21.1', { store, loader: 'Quilt' })
  assert.equal(p.profile.loaderVersion, '0.30.2')
})

run('bad patches are refused', async (_pc, mojang, store) => {
  const wrong = async (_java, args) => fs.writeFileSync(args[args.indexOf('--patch-out') + 1], 'wrong')
  await assert.rejects(install('1.21.1', { store, loader: 'NeoForge', run: wrong }), { code: 'patch' })
  await assert.rejects(install('1.21.1', { store, loader: 'NeoForge', run: async () => {} }), { code: 'patch' })
  await assert.rejects(install('1.21.1', { store, loader: 'NeoForge', loaderVersion: '9' }), { code: 'noloader' })
  mojang.installer['maven/../../../evil.jar'] = 'evil'
  mojang.neo()
  fs.rmSync(path.join(store, 'loaders'), { recursive: true })
  await assert.rejects(install('1.21.1', { store, loader: 'NeoForge' }), { code: 'odd' })
  mojang.files['/neo/neoforge/21.1.90/neoforge-21.1.90-installer.jar'] = Buffer.from('swapped')
  fs.rmSync(path.join(store, 'loaders'), { recursive: true, force: true })
  await assert.rejects(install('1.21.1', { store, loader: 'NeoForge' }), { code: 'damaged' })
})

run('old forge', async (_pc, _m, store) => {
  const p = await install('1.21.1', { store, loader: 'Forge' })
  assert.equal(p.profile.loaderVersion, '1.2.3')
  assert.equal(fs.readFileSync(path.join(store, p.classpath[0]), 'utf8'), 'forge itself')
  assert.match(p.classpath[1], /dep-1\.jar$/)
  assert.ok(!p.classpath.some((c) => c.includes('server')))
})

run('mods bring what they need', async (_pc, mojang, dir) => {
  const how = { dir, version: '1.21.1', loader: 'Fabric' }
  assert.equal((await addMods(['needsapi', 'oldmod'], how)).skipped, 1)
  assert.deepEqual(tree(dir), ['mods/fabricapi.jar', 'mods/needsapi.jar'])
  mojang.files['/cdn/fabricapi.jar'] = Buffer.from('evil evil')
  fs.rmSync(path.join(dir, 'mods'), { recursive: true })
  await assert.rejects(addMods(['fabricapi'], how), { code: 'damaged' })
  await assert.rejects(addMods(['../x'], how), { code: 'odd' })
  await assert.rejects(addMods(['fabricapi'], { ...how, loader: 'Vanilla' }))
})

run('modpacks', async (_pc, mojang, dir) => {
  const f = mojang.api.files[0]
  const pack = (files, more = {}) => zipSync({ 'modrinth.index.json': strToU8(JSON.stringify({ files, dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.17.0' } })), 'overrides/config/a.txt': strToU8('one'), 'client-overrides/config/a.txt': strToU8('two'), ...more })
  const entry = { path: 'mods/api.jar', downloads: [f.url], fileSize: f.size, hashes: { sha512: f.hashes.sha512 } }
  const got = await unpack(pack([entry, { ...entry, path: 'mods/server.jar', env: { client: 'unsupported' } }]), { dir })
  assert.deepEqual(got, { version: '1.21.1', loader: 'Fabric', loaderVersion: '0.17.0' })
  assert.deepEqual(tree(dir), ['config/a.txt', 'mods/api.jar'])
  assert.equal(fs.readFileSync(path.join(dir, 'config/a.txt'), 'utf8'), 'two')
  await assert.rejects(unpack(pack([{ ...entry, path: '../../evil.jar' }]), { dir }), { code: 'odd' })
  await assert.rejects(unpack(pack([], { 'overrides/../../../evil.txt': strToU8('x') }), { dir }), { code: 'odd' })
  await assert.rejects(unpack(pack([{ ...entry, downloads: ['https://example.com/a.jar'] }]), { dir }), { code: 'badpack' })
  await assert.rejects(unpack(Buffer.from('nope'), { dir }), { code: 'badpack' })
  assert.ok(!fs.existsSync(path.join(dir, '..', 'evil.txt')) && !fs.existsSync(path.join(dir, '..', '..', 'evil.jar')))
  const zip = Buffer.from(pack([entry]))
  mojang.add('/mr/project/mypack/version', [{ version_type: 'release', dependencies: [], files: [{ filename: 'p.mrpack', size: zip.length, url: mojang.add('/cdn/p.mrpack', zip).url, hashes: { sha512: crypto.createHash('sha512').update(zip).digest('hex') } }] }])
  assert.equal((await getPack('mypack', {})).length, zip.length)
})

test('only mojang by default', () => {
  assert.match('https://libraries.minecraft.net/a.jar', from.allowed)
  for (const u of ['http://libraries.minecraft.net/a', 'https://evil.com/libraries.minecraft.net/', 'https://libraries.minecraft.net.evil.com/']) assert.doesNotMatch(u, from.allowed)
})
