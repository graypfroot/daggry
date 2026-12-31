const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { findAll, lookIn, copyIn, describe } = require('../electron/find.cjs')
const { install, from } = require('../electron/install.cjs')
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
  const s = await install('1.21.1', { store, spots: [pc.mc], progress: (p) => seen.push(p.done) })
  assert.ok(s.reused > s.downloaded && s.downloaded > 0)
  assert.equal(s.done, s.total)
  assert.ok(!mojang.hits.includes('/client.jar'))
  assert.equal(mojang.hits.filter((h) => h.startsWith('/a/')).length, 10)
  if (process.platform === 'win32') assert.deepEqual(tree(path.join(store, 'libraries')), ['all.jar', 'win.jar'])
  mojang.hits.length = 0
  const again = await install('1.21.1', { store, spots: [] })
  assert.equal(again.downloaded + again.reused, 0)
  assert.deepEqual(mojang.hits, ['/m.json'])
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

test('only mojang by default', () => {
  assert.match('https://libraries.minecraft.net/a.jar', from.allowed)
  for (const u of ['http://libraries.minecraft.net/a', 'https://evil.com/libraries.minecraft.net/', 'https://libraries.minecraft.net.evil.com/']) assert.doesNotMatch(u, from.allowed)
})
