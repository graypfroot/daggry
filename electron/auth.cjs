const crypto = require('node:crypto')
const http = require('node:http')

const clientId = '5cd57cc1-aadc-4fb0-b917-c4e158220548'
const scope = 'XboxLive.signin offline_access'
const urls = {
  authorize: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
  token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
  xbox: 'https://user.auth.xboxlive.com/user/authenticate',
  xsts: 'https://xsts.auth.xboxlive.com/xsts/authorize',
  minecraft: 'https://api.minecraftservices.com/authentication/login_with_xbox',
  owns: 'https://api.minecraftservices.com/entitlements/mcstore',
  profile: 'https://api.minecraftservices.com/minecraft/profile',
}

const xboxErrors = {
  2148916227: 'banned',
  2148916233: 'noxbox',
  2148916235: 'country',
  2148916236: 'adult',
  2148916237: 'adult',
  2148916238: 'child',
}

class AuthError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

const b64 = (buf) => buf.toString('base64url')

async function call(url, { signal, ...init } = {}) {
  const limit = AbortSignal.timeout(20000)
  let res, text
  try {
    res = await fetch(url, { ...init, redirect: 'error', signal: signal ? AbortSignal.any([signal, limit]) : limit })
    text = await res.text()
  } catch {
    throw new AuthError(signal?.aborted ? 'cancelled' : 'offline')
  }
  if (res.status === 429 || res.status >= 500) throw new AuthError('busy')
  let body = {}
  try { body = JSON.parse(text) } catch {}
  return { status: res.status, ok: res.ok, body: body ?? {} }
}

const postJson = (url, body, signal) =>
  call(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal })

const need = (value) => {
  if (!value) throw new AuthError('odd')
  return value
}

function listenOn(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve(server.address().port)
    })
  })
}

const page = (text) => `<!doctype html><meta charset="utf-8"><title>Daggry</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#141c4a;color:#fff;font:600 20px 'Segoe UI',sans-serif">${text}`

async function catchCode(state) {
  let done, fail
  const code = new Promise((yes, no) => { done = yes; fail = no })
  code.catch(() => {})
  const answer = (req, res) => {
    const send = (status, text) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' })
      res.end(page(text))
    }
    let q
    try { q = new URL(req.url, 'http://localhost') } catch { return send(400, '') }
    if (req.method !== 'GET' || q.pathname !== '/') return send(404, '')
    if (q.searchParams.get('state') !== state) return send(400, 'That sign-in is too old. Try again from Daggry.')
    if (q.searchParams.get('code')) {
      send(200, 'Signed in. You can close this tab.')
      return done(q.searchParams.get('code'))
    }
    send(200, 'Sign-in cancelled. You can close this tab.')
    fail(new AuthError(q.searchParams.get('error') === 'access_denied' ? 'cancelled' : 'odd'))
  }

  // localhost is ipv4 or ipv6 depending on the browsers mood so it has to be both
  for (let tries = 0; tries < 5; tries++) {
    const four = http.createServer(answer)
    const six = http.createServer(answer)
    const close = () => { for (const s of [four, six]) { s.close(); s.closeAllConnections() } }
    const port = await listenOn(four, 0, '127.0.0.1')
    try {
      await listenOn(six, port, '::1')
    } catch (e) {
      if (e.code === 'EADDRINUSE') { close(); continue }
    }
    return { port, code, fail, close }
  }
  throw new AuthError('odd')
}

async function getToken(params, signal) {
  const r = await call(urls.token, { method: 'POST', body: new URLSearchParams({ client_id: clientId, scope, ...params }), signal })
  if (r.body.error === 'invalid_grant') throw new AuthError('expired')
  if (!r.ok) throw new AuthError('odd')
  return { access: need(r.body.access_token), refresh: need(r.body.refresh_token) }
}

async function minecraft(access, step, signal) {
  step('xbox')
  const xbl = await postJson(urls.xbox, { Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${access}` }, RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT' }, signal)
  if (!xbl.ok) throw new AuthError('odd')
  const xsts = await postJson(urls.xsts, { Properties: { SandboxId: 'RETAIL', UserTokens: [need(xbl.body.Token)] }, RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT' }, signal)
  if (!xsts.ok) throw new AuthError(xboxErrors[xsts.body.XErr] ?? 'odd')
  const hash = need(xsts.body.DisplayClaims?.xui?.[0]?.uhs)

  step('minecraft')
  const mc = await postJson(urls.minecraft, { identityToken: `XBL3.0 x=${hash};${need(xsts.body.Token)}` }, signal)
  if (mc.status === 403) throw new AuthError('unapproved')
  if (!mc.ok) throw new AuthError('odd')
  const token = need(mc.body.access_token)
  const headers = { Authorization: `Bearer ${token}` }

  step('owns')
  const owned = await call(urls.owns, { headers, signal })
  if (!owned.ok || !Array.isArray(owned.body.items)) throw new AuthError('odd')
  if (!owned.body.items.some((i) => i?.name === 'product_minecraft' || i?.name === 'game_minecraft')) throw new AuthError('notowned')
  const who = await call(urls.profile, { headers, signal })
  if (who.status === 404 || who.body.error === 'NOT_FOUND') throw new AuthError('noname')
  if (!who.ok) throw new AuthError('odd')
  return { id: need(who.body.id), name: need(who.body.name), token, until: Date.now() + (Number(mc.body.expires_in) || 0) * 1000 }
}

async function signIn({ open, step = () => {}, signal, wait = 5 * 60 * 1000 }) {
  const verifier = b64(crypto.randomBytes(48))
  const state = b64(crypto.randomBytes(24))
  const back = await catchCode(state)
  const quit = () => back.fail(new AuthError('cancelled'))
  const timer = setTimeout(() => back.fail(new AuthError('slow')), wait)
  signal?.addEventListener('abort', quit)
  try {
    if (signal?.aborted) throw new AuthError('cancelled')
    const redirect = `http://localhost:${back.port}`
    step('browser')
    await open(`${urls.authorize}?${new URLSearchParams({
      client_id: clientId, response_type: 'code', redirect_uri: redirect, scope, state, prompt: 'select_account',
      code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    })}`)
    const code = await back.code
    const t = await getToken({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, signal)
    return { ...(await minecraft(t.access, step, signal)), refresh: t.refresh }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', quit)
    setTimeout(back.close, 500)
  }
}

async function comeBack(refresh, { step = () => {}, signal, renewed = () => {} } = {}) {
  const t = await getToken({ grant_type: 'refresh_token', refresh_token: refresh }, signal)
  renewed(t.refresh)
  return { ...(await minecraft(t.access, step, signal)), refresh: t.refresh }
}

module.exports = { signIn, comeBack, urls, AuthError }
