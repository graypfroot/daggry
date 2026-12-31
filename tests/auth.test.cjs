const test = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const { signIn, comeBack, urls } = require('../electron/auth.cjs')
const { startFake } = require('./fake.cjs')

const run = (name, fn) => test(name, async () => {
  const before = { ...urls }
  const f = await startFake(urls)
  try { await fn(f) } finally { f.close(); Object.assign(urls, before) }
})
const code = (c) => (e) => e.code === c

run('signs in', async (f) => {
  const steps = []
  const a = await signIn({ open: f.browser(), step: (s) => steps.push(s) })
  assert.equal(a.name, 'Steve')
  assert.equal(a.refresh, 'refresh-1')
  assert.ok(a.until > Date.now() + 80000000)
  assert.deepEqual(steps, ['browser', 'xbox', 'minecraft', 'owns'])
  assert.match(f.redirect, /^http:\/\/localhost:\d+$/)
  assert.equal(f.asked.get('code_challenge_method'), 'S256')
  assert.equal(f.asked.get('scope'), 'XboxLive.signin offline_access')
  assert.match(f.page, /Signed in/)
})

for (const [why, items] of [['nothing', []], ['only bedrock', ['product_minecraft_bedrock', 'game_minecraft_bedrock']], ['only dungeons', ['product_dungeons']]])
  run(`no game: ${why}`, async (f) => {
    f.items = items
    await assert.rejects(signIn({ open: f.browser() }), code('notowned'))
    assert.ok(!f.hits.includes('profile'))
  })

const broken = [
  ['unapproved', 'minecraft', [403, { errorMessage: 'Invalid app registration' }]],
  ['child', 'xsts', [401, { XErr: 2148916238 }]],
  ['noxbox', 'xsts', [401, { XErr: 2148916233 }]],
  ['odd', 'xsts', [401, { XErr: 1 }]],
  ['noname', 'profile', [404, { error: 'NOT_FOUND' }]],
  ['busy', 'owns', [503, {}]],
  ['busy', 'minecraft', [429, {}]],
  ['odd', 'owns', [200, {}]],
  ['odd', 'owns', [200, { items: 'product_minecraft' }]],
  ['odd', 'profile', [200, null]],
]
for (const [want, where, reply] of broken)
  run(`${where} ${reply[0]} is ${want}`, async (f) => {
    f.break = { [where]: reply }
    await assert.rejects(signIn({ open: f.browser() }), code(want))
  })

run('said no in the browser', async (f) => {
  await assert.rejects(signIn({ open: f.browser({ code: null, error: 'access_denied' }) }), code('cancelled'))
  assert.deepEqual(f.hits, [])
})

run('wrong state gets ignored', async (f) => {
  const good = f.browser()
  const a = await signIn({ open: async (url) => {
    await f.browser({ state: 'nope', code: 'evil' })(url)
    assert.match(f.page, /too old/)
    await f.browser({ state: 'nope', code: null, error: 'access_denied' })(url)
    await good(url)
  } })
  assert.equal(a.name, 'Steve')
})

run('cancel and timeout', async (f) => {
  const stop = new AbortController()
  await assert.rejects(signIn({ open: () => stop.abort(), signal: stop.signal }), code('cancelled'))
  await assert.rejects(signIn({ open: () => {}, wait: 50 }), code('slow'))
  assert.deepEqual(f.hits, [])
})

run('only this pc can answer', async (f) => {
  const others = Object.values(os.networkInterfaces()).flat().filter((i) => !i.internal && i.family === 'IPv4').map((i) => i.address)
  await signIn({ open: async (url) => {
    const { port } = new URL(new URL(url).searchParams.get('redirect_uri'))
    assert.equal((await fetch(`http://127.0.0.1:${port}/nope`)).status, 404)
    for (const ip of others) await assert.rejects(fetch(`http://${ip}:${port}/`, { signal: AbortSignal.timeout(1500) }))
    await f.browser()(url)
  } })
})

run('comes back with the saved login', async (f) => {
  let kept
  const a = await comeBack('refresh-1', { renewed: (t) => { kept = t } })
  assert.equal(a.name, 'Steve')
  assert.equal(kept, 'refresh-1x')
  await assert.rejects(comeBack('old'), code('expired'))
  f.items = []
  await assert.rejects(comeBack('refresh-1x'), code('notowned'))
})

run('no internet', async (f) => {
  f.close()
  await assert.rejects(comeBack('refresh-1'), code('offline'))
})
