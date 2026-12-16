import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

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
  .replace('</head>', '<!--\n' + await readFile('THIRD_PARTY_NOTICES.txt', 'utf8') + '\n-->\n</head>')
  .replace('/*STYLE*/', () => css)
  .replace('/*GAME*/', () => content('js').replaceAll('</script', '<\\/script'))
await writeFile('index.html', html)
console.log('index.html  ' + Math.ceil(Buffer.byteLength(html) / 1024) + ' KiB')
