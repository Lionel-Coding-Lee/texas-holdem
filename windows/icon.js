// Regenerate with node windows/icon.js. Artwork follows mac/Icon.swift in
// its original bottom-left coordinate system, with less padding for Windows.
import { writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const spade = 'M512 829 C445 717 234 622 234 464 C234 321 376 280 469 369 Q458 264 383 219 Q512 235 641 219 Q566 264 555 369 C648 280 790 321 790 464 C790 622 579 717 512 829Z'
const star = 'M512 690 Q533 552 634 531 Q533 510 512 372 Q491 510 390 531 Q491 552 512 690Z'

async function artwork(small) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="1024" height="1024" viewBox="48 48 928 928">
    <defs>
      <radialGradient id="felt" gradientUnits="userSpaceOnUse" cx="356" cy="855" r="861">
        <stop stop-color="#199482"/><stop offset=".5" stop-color="#075351"/><stop offset="1" stop-color="#021a21"/>
      </radialGradient>
      <linearGradient id="gold" gradientUnits="userSpaceOnUse" x1="348" y1="800" x2="656" y2="246">
        <stop stop-color="#ffdea0"/><stop offset=".31" stop-color="#fff4c9"/>
        <stop offset=".72" stop-color="#f2c073"/><stop offset="1" stop-color="#ffe7b2"/>
      </linearGradient>
      <filter id="blur"><feGaussianBlur stdDeviation="11"/></filter>
      <rect id="tile" x="100" y="100" width="824" height="824" rx="185"/>
      <path id="pip" d="${spade} ${star}" fill-rule="evenodd"/>
    </defs>
    <g transform="translate(0 1024) scale(1 -1)">
      <use xlink:href="#tile" y="-12" opacity=".5" filter="url(#blur)"/>
      <use xlink:href="#tile" fill="url(#felt)"/>
      ${small ? '' : `
        <use xlink:href="#tile" fill="none" stroke="#fff8cc" stroke-opacity=".4" stroke-width="6"/>
        <rect x="140" y="140" width="744" height="744" rx="149" fill="none" stroke="#ffe5ad" stroke-opacity=".7" stroke-width="6"/>`}
      <use xlink:href="#pip" y="-20" fill="#001519" opacity=".8" filter="url(#blur)"/>
      <use xlink:href="#pip" y="-9" fill="#9d5d21"/>
      <use xlink:href="#pip" fill="url(#gold)" stroke="#fff5d4" stroke-opacity=".8" stroke-width="4"/>
    </g>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

// Use 32-bit uncompressed Windows DIBs throughout so resource compilers
// can read the same header at every resolution, including the 256px frame.
async function bitmap(source, size) {
  const rgba = await sharp(source).resize(size, size).ensureAlpha().raw().toBuffer()
  const stride = Math.ceil(size / 32) * 4
  const mask = 40 + rgba.length
  const dib = Buffer.alloc(mask + stride * size)
  dib.writeUInt32LE(40, 0)
  dib.writeUInt32LE(size, 4)
  dib.writeUInt32LE(size * 2, 8) // combined heights of the pixels and AND mask
  dib.writeUInt16LE(1, 12)
  dib.writeUInt16LE(32, 14)
  dib.writeUInt32LE(rgba.length, 20)

  // DIB scanlines go from bottom to top, in BGRA order. The 1-bit mask
  // marks fully transparent pixels; keep fractional alpha on smooth edges.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - 1 - y) * size + x) * 4
      const dst = 40 + (y * size + x) * 4
      dib[dst] = rgba[src + 2]
      dib[dst + 1] = rgba[src + 1]
      dib[dst + 2] = rgba[src]
      dib[dst + 3] = rgba[src + 3]
      if (!rgba[src + 3]) dib[mask + y * stride + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  return dib
}

const small = await artwork(true)
const large = await artwork(false)
const directory = Buffer.alloc(6 + 16 * sizes.length)
directory.writeUInt16LE(1, 2) // ICONDIR type
directory.writeUInt16LE(sizes.length, 4)
const frames = []
let offset = directory.length
for (const size of sizes) {
  const frame = await bitmap(size <= 32 ? small : large, size)
  const entry = 6 + 16 * frames.length
  directory[entry] = directory[entry + 1] = size === 256 ? 0 : size
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(frame.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  frames.push(frame)
  offset += frame.length
}
await writeFile(new URL('table.ico', import.meta.url), Buffer.concat([directory, ...frames]))
