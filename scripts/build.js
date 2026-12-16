import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { zipSync } from 'fflate'
import sharp from 'sharp'
import { webPage, webZip } from './artifacts.js'
import { release } from './version.js'

const bundle = await build({
  entryPoints: ['src/main.js', 'src/style.css'],
  bundle: true, write: false, minify: true, charset: 'utf8',
  target: ['safari15', 'chrome95', 'firefox100'],
  outdir: 'build', external: ['__lounge__', '__players__', '__duo__'],
})
const content = ext => bundle.outputFiles.find(f => f.path.endsWith(ext)).text
let css = content('css')
for (const file of ['lounge', 'players', 'duo']) {
  const buffer = await sharp('assets/' + file + '.png').webp({ quality: 90 }).toBuffer()
  css = css.replace('__' + file + '__', 'data:image/webp;base64,' + buffer.toString('base64'))
}
// This is intentionally a single document. Local file URLs don't need a server,
// external fonts, CORS exceptions or a network connection.
const html = (await readFile('src/template.html', 'utf8'))
  .replace('</head>', `  <meta name="application-version" content="${release.version}">\n</head>`)
  .replace('</head>', '<!--\n' + await readFile('THIRD_PARTY_NOTICES.txt', 'utf8') + '\n-->\n</head>')
  .replace('/*STYLE*/', () => css)
  .replace('/*GAME*/', () => content('js').replaceAll('</script', '<\\/script'))
const page = Buffer.from(html)
// GitHub displays HTML as source. Offer a download that unpacks directly to
// index.html, with a constant ZIP timestamp for repeatable builds.
const archive = zipSync({ 'index.html':page }, { mtime:new Date(2000,0,1) })
await mkdir(dirname(webPage), {recursive:true})
await writeFile(webPage, page)
await writeFile(webZip, archive)
console.log(webPage, webZip)
