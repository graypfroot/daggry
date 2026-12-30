class Spring {
  v = 0
  to: number
  constructor(public x: number, private k: number, private c: number) { this.to = x }
  step(dt: number) {
    this.v += (this.k * (this.to - this.x) - this.c * this.v) * dt
    this.x += this.v * dt
  }
  snap() { this.x = this.to; this.v = 0 }
}

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n))
const mix = (a: number, b: number, n: number) => a + (b - a) * n

export function startRail(stage: HTMLElement) {
  const at = new Spring(0, 150, 21)
  const open = new Spring(0, 120, 22)
  const go = new Spring(0, 60, 15)
  let still = false
  let frame = 0
  let last = performance.now()

  const draw = (now: number) => {
    let left = Math.min((now - last) / 1000, 0.05)
    last = now
    for (const s of [at, open, go]) if (still) s.snap()
    while (left > 0) {
      const dt = Math.min(left, 1 / 240)
      for (const s of [at, open, go]) s.step(dt)
      left -= dt
    }
    const w = stage.clientWidth
    const h = stage.clientHeight
    const big = clamp(h * 0.22, 112, 190)
    const x0 = clamp(w * 0.2, big / 2 + 28, 300)
    const y0 = h * 0.1 + big / 2 + 28
    stage.style.setProperty('--left', `${x0 - big / 2}px`)
    stage.style.setProperty('--under', `${y0 + big / 2 + 22}px`)
    stage.style.setProperty('--big', `${big}px`)

    const tiles = stage.querySelectorAll<HTMLElement>('[data-tile]')
    const chosen = Math.round(at.to)
    tiles.forEach((tile, i) => {
      const d = i - at.x
      const far = Math.abs(d)
      const near = clamp(1 - far)
      const lift = near * near * (3 - 2 * near)
      let x = x0 + Math.sign(d) * (Math.min(far, 1) * big * 0.92 + Math.max(far - 1, 0) * big * 0.68)
      let y = y0 + (1 - lift) * big * 0.09
      let size = mix(0.54, 1, lift)
      let shown = d < 0 ? clamp(1.35 + d * 0.9) : clamp(1.5 - far * 0.09)
      if (d > 0) {
        x += open.x * w * 0.5 * clamp(far)
        shown *= 1 - clamp(open.x * 1.3) * clamp(far)
      }
      if (i === chosen) {
        x = mix(x, w / 2, go.x)
        y = mix(y, h * 0.4, go.x)
        size *= 1 + go.x * 0.18
      } else shown *= 1 - clamp(go.x * 2)
      tile.style.transform = `translate3d(${x - big / 2}px, ${y - big / 2}px, 0) scale(${size})`
      tile.style.opacity = String(shown)
      tile.style.visibility = shown < 0.02 ? 'hidden' : 'visible'
      tile.style.setProperty('--lift', String(lift))
    })
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)

  return {
    to(i: number) { at.to = i },
    open(on: boolean) { open.to = on ? 1 : 0 },
    go(on: boolean) { go.to = on ? 1 : 0 },
    still(on: boolean) { still = on },
    stop() { cancelAnimationFrame(frame) },
  }
}
