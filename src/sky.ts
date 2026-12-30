export type Mode = 'auto' | 'dawn' | 'day' | 'dusk' | 'night'
type RGB = [number, number, number]

const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB

const skies: Record<Exclude<Mode, 'auto'>, RGB[]> = {
  dawn: ['#141c4a', '#56307c', '#d0587f'].map(hex),
  day: ['#0a2c5e', '#14518f', '#2f7fb5'].map(hex),
  dusk: ['#160f3e', '#4a2070', '#a03470'].map(hex),
  night: ['#04061a', '#0b1440', '#20347a'].map(hex),
}

export function skyNow(hour = new Date().getHours()): Exclude<Mode, 'auto'> {
  if (hour >= 5 && hour < 9) return 'dawn'
  if (hour >= 9 && hour < 17) return 'day'
  if (hour >= 17 && hour < 21) return 'dusk'
  return 'night'
}

const backVert = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`

const backFrag = `#version 300 es
precision highp float;
uniform vec2 size; uniform vec3 top, mid, low, tint; uniform float go, fade;
out vec4 o;
float grain(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main(){
  vec2 uv = gl_FragCoord.xy / size;
  float y = uv.y;
  vec3 c = mix(mid, top, smoothstep(.25, 1., y));
  c = mix(low, c, smoothstep(-.12, .5, y));
  c = mix(c, tint * (.35 + .65 * (1. - y)), .15);
  vec2 d = (uv - vec2(.62, -.22 + go * .16)) * vec2(size.x / size.y * .55, 1.);
  c += (low * .6 + tint * .25 + .08) * exp(-dot(d, d) * (5.5 - go * 2.2)) * (.4 + go * .22);
  c *= .86;
  c += (grain(gl_FragCoord.xy) - .5) / 255.;
  o = vec4(c * fade, 1.);
}`

const silkVert = `#version 300 es
in vec2 a;
uniform float t, seed, lift, aspect, go;
out vec3 v; out float edge;
void main(){
  float x = a.x * 1.15, z = a.y, s = seed * 5.3;
  float swell = 1. + go * .55;
  float y = sin(x * 1.7 + t * .31 + s) * .17
          + sin(x * 3.1 - t * .22 + s * 1.7 + z * .9) * .075
          + sin(x * .8 + t * .13 + z * 1.6) * .11;
  float twist = .16 + .2 * sin(x * 1.25 + t * .19 + s * 2.1) + .1 * sin(x * 2.6 - t * .27 + s);
  y = lift + (y + (z - .5) * twist * 1.7) * swell;
  float depth = sin(z * 3.14 + x * 2.2 + t * .24 + s) * .3 + (z - .5) * .55 * cos(x * 1.4 - t * .17 + s);
  v = vec3(x * aspect, y, depth);
  edge = z;
  gl_Position = vec4(x, y, 0., 1.);
}`

const silkFrag = `#version 300 es
precision highp float;
in vec3 v; in float edge;
uniform vec3 tint, low; uniform float power, fade, go;
out vec4 o;
void main(){
  vec3 n = normalize(cross(dFdx(v), dFdy(v)));
  float f = 1. - abs(n.z);
  float rim = smoothstep(0., .035, edge) * smoothstep(0., .035, 1. - edge);
  float line = exp(-min(edge, 1. - edge) * 90.);
  float sheen = pow(abs(dot(n, normalize(vec3(.35, .75, .55)))), 9.);
  float light = (.035 + pow(f, 1.8) * .62 + sheen * .13) * rim + line * .2;
  vec3 c = mix(vec3(1.), mix(tint, low, .55) * 1.25 + .12, .62);
  o = vec4(c * light * power * (1. + go * .12) * fade, 1.);
}`

const dustVert = `#version 300 es
in vec4 a;
uniform float t, dpr, go;
out float glow;
void main(){
  float x = fract(a.x + t * (.004 + a.z * .006)) * 2.2 - 1.1;
  float y = -.18 + (a.y - .5) * 1.1 + sin(x * 1.9 + t * .3 + a.w * 6.) * .16;
  y += go * a.z * .25;
  glow = pow(.5 + .5 * sin(t * (.5 + a.z * 1.3) + a.w * 40.), 3.) * (.25 + a.z * .6);
  gl_Position = vec4(x, y, 0., 1.);
  gl_PointSize = (1.6 + a.z * a.w * 4.2) * dpr;
}`

const dustFrag = `#version 300 es
precision highp float;
in float glow; uniform float fade; out vec4 o;
void main(){ float d = length(gl_PointCoord - .5) * 2.; o = vec4(vec3(1., .96, .98) * smoothstep(1., .0, d) * glow * fade, 1.); }`

export function startSky(canvas: HTMLCanvasElement) {
  const nothing = { tint(_: RGB) {}, mode(_: Mode) {}, go(_: number) {}, still(_: boolean) {}, stop() {} }
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false })
  if (!gl) return nothing

  const program = (vert: string, frag: string) => {
    const p = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      gl.attachShader(p, s)
    }
    gl.bindAttribLocation(p, 0, 'a')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader')
    const seen = new Map<string, WebGLUniformLocation | null>()
    return {
      use: () => gl.useProgram(p),
      set(name: string, ...n: number[]) {
        if (!seen.has(name)) seen.set(name, gl.getUniformLocation(p, name))
        const at = seen.get(name)!
        if (n.length === 1) gl.uniform1f(at, n[0])
        else if (n.length === 2) gl.uniform2f(at, n[0], n[1])
        else gl.uniform3f(at, n[0], n[1], n[2])
      },
    }
  }

  const mesh = (data: Float32Array<ArrayBuffer>, size: number, index?: Uint16Array<ArrayBuffer>) => {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0)
    if (index) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW)
    }
    gl.bindVertexArray(null)
    return vao
  }

  const back = program(backVert, backFrag)
  const silk = program(silkVert, silkFrag)
  const dust = program(dustVert, dustFrag)

  const cols = 260
  const rows = 40
  const grid = new Float32Array((cols + 1) * (rows + 1) * 2)
  const index = new Uint16Array(cols * rows * 6)
  for (let r = 0, i = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    grid[i++] = (c / cols) * 2 - 1
    grid[i++] = r / rows
  }
  for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const q = r * (cols + 1) + c
    index.set([q, q + 1, q + cols + 1, q + 1, q + cols + 2, q + cols + 1], i)
    i += 6
  }
  const sheet = mesh(grid, 2, index)
  const specks = 170
  const motes = mesh(Float32Array.from({ length: specks * 4 }, Math.random), 4)
  const empty = gl.createVertexArray()

  let mode: Mode = 'auto'
  let tintTo: RGB = [0.3, 0.45, 0.8]
  let goTo = 0
  let go = 0
  let fade = 0
  let t = 40 + Math.random() * 200
  let last = performance.now()
  let still = false
  let frame = 0
  const tint: RGB = [...tintTo]
  const sky = skies[skyNow()].map((c) => [...c] as RGB)

  const draw = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    const ease = still ? 1 : 1 - Math.exp(-dt * 2.2)
    if (!still) t += dt * (1 + go * 1.4)
    go += (goTo - go) * (still ? 1 : 1 - Math.exp(-dt * 1.5))
    fade = still ? 1 : Math.min(1, fade + dt / 1.6)
    const want = skies[mode === 'auto' ? skyNow() : mode]
    for (let i = 0; i < 3; i++) {
      tint[i] += (tintTo[i] - tint[i]) * ease
      for (let k = 0; k < 3; k++) sky[k][i] += (want[k][i] - sky[k][i]) * ease
    }

    const dpr = Math.min(devicePixelRatio || 1, 1.5)
    const w = Math.round(canvas.clientWidth * dpr)
    const h = Math.round(canvas.clientHeight * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    const glow = fade * fade * (3 - 2 * fade)

    gl.disable(gl.BLEND)
    back.use()
    back.set('size', w, h)
    back.set('top', ...sky[0])
    back.set('mid', ...sky[1])
    back.set('low', ...sky[2])
    back.set('tint', ...tint)
    back.set('go', go)
    back.set('fade', glow)
    gl.bindVertexArray(empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    silk.use()
    silk.set('tint', ...tint)
    silk.set('low', ...sky[2])
    silk.set('aspect', w / h)
    silk.set('go', go)
    silk.set('fade', glow)
    gl.bindVertexArray(sheet)
    for (const [seed, lift, speed, power] of [[1, -0.3, 1, 0.66], [2.4, -0.2, 0.72, 0.42], [4.1, -0.44, 1.25, 0.3]]) {
      silk.set('t', t * speed)
      silk.set('seed', seed)
      silk.set('lift', lift)
      silk.set('power', power)
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0)
    }

    dust.use()
    dust.set('t', t)
    dust.set('dpr', dpr)
    dust.set('go', go)
    dust.set('fade', glow)
    gl.bindVertexArray(motes)
    gl.drawArrays(gl.POINTS, 0, specks)
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)

  return {
    tint(c: RGB) { tintTo = c },
    mode(m: Mode) { mode = m },
    go(n: number) { goTo = n },
    still(on: boolean) { still = on },
    stop() { cancelAnimationFrame(frame) },
  }
}
