export type Picture = { src: string; color?: number }

const size = 256

function draw(img: ImageBitmap, to: number) {
  const c = document.createElement('canvas')
  c.width = c.height = to
  const x = c.getContext('2d', { willReadFrequently: true })!
  const side = Math.min(img.width, img.height)
  x.imageSmoothingEnabled = side > 64 || to < side
  x.imageSmoothingQuality = 'high'
  x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, to, to)
  return { c, x }
}

function colorOf(img: ImageBitmap) {
  const d = draw(img, 24).x.getImageData(0, 0, 24, 24).data
  const sum = [0, 0, 0]
  let all = 0
  for (let i = 0; i < d.length; i += 4) {
    const px = [d[i], d[i + 1], d[i + 2]]
    const w = ((Math.max(...px) - Math.min(...px)) / 255) ** 2 * (d[i + 3] / 255)
    px.forEach((v, n) => { sum[n] += v * w })
    all += w
  }
  if (all < 2) return
  const [r, g, b] = sum.map((v) => Math.round(v / all))
  return (r << 16) | (g << 8) | b
}

export async function readPicture(file: Blob): Promise<Picture> {
  const img = await createImageBitmap(file)
  try {
    return { src: draw(img, size).c.toDataURL('image/webp', 0.9), color: colorOf(img) }
  } finally {
    img.close()
  }
}
