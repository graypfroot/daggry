const crypto = require('node:crypto')
const http = require('node:http')

exports.startFake = async (urls) => {
  const f = { items: ['product_minecraft', 'game_minecraft'], challenge: '', redirect: '', hits: [], refresh: 'refresh-1' }
  const server = http.createServer(async (req, res) => {
    let text = ''
    for await (const c of req) text += c
    const name = req.url.slice(1)
    f.hits.push(name)
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (f.break?.[name]) return send(...f.break[name])
    if (name === 'token') {
      const p = new URLSearchParams(text)
      if (p.has('client_secret')) return send(400, { error: 'invalid_client' })
      if (p.get('grant_type') === 'refresh_token') return p.get('refresh_token') === f.refresh ? send(200, { access_token: 'ms', refresh_token: (f.refresh += 'x') }) : send(400, { error: 'invalid_grant' })
      const ok = p.get('code') === 'good' && p.get('redirect_uri') === f.redirect && crypto.createHash('sha256').update(p.get('code_verifier')).digest('base64url') === f.challenge
      return ok ? send(200, { access_token: 'ms', refresh_token: f.refresh }) : send(400, { error: 'invalid_request' })
    }
    const body = text ? JSON.parse(text) : {}
    const authed = req.headers.authorization === 'Bearer mc'
    if (name === 'xbox') return body.Properties.RpsTicket === 'd=ms' ? send(200, { Token: 'xbl' }) : send(400, {})
    if (name === 'xsts') return body.Properties.UserTokens[0] === 'xbl' ? send(200, { Token: 'xsts', DisplayClaims: { xui: [{ uhs: 'hash' }] } }) : send(400, {})
    if (name === 'minecraft') return body.identityToken === 'XBL3.0 x=hash;xsts' ? send(200, { access_token: 'mc', expires_in: 86400 }) : send(401, {})
    if (name === 'owns') return authed ? send(200, { items: f.items.map((n) => ({ name: n })) }) : send(401, {})
    if (name === 'profile') return authed ? send(200, { id: 'abc', name: 'Steve' }) : send(401, {})
    send(404, {})
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  for (const k of ['token', 'xbox', 'xsts', 'minecraft', 'owns', 'profile']) urls[k] = `http://127.0.0.1:${server.address().port}/${k}`
  f.browser = (extra = {}) => async (url) => {
    const q = new URL(url).searchParams
    f.challenge = q.get('code_challenge')
    f.redirect = q.get('redirect_uri')
    f.asked = q
    const back = new URL(f.redirect)
    for (const [k, v] of Object.entries({ code: 'good', state: q.get('state'), ...extra })) if (v !== null) back.searchParams.set(k, v)
    f.page = await (await fetch(back)).text()
  }
  f.close = () => { server.close(); server.closeAllConnections() }
  return f
}
