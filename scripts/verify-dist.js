import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { unzipSync } from 'fflate'
import { macApp, macZip, webPage, webZip, windowsTargets } from './artifacts.js'
import { release } from './version.js'

// Check what a player will actually receive, including the GitHub download links.
const page = readFileSync(webPage)
assert.ok(page.includes(`<meta name="application-version" content="${release.version}">`), '网页版本与 package.json 不一致')
const web = unzipSync(readFileSync(webZip))
assert.deepEqual(Object.keys(web), ['index.html'])
assert.ok(page.equals(web['index.html']), 'Web ZIP 与离线页面不一致')

const mac = unzipSync(readFileSync(macZip))
for (const file of [
  'Info.plist', 'MacOS/TexasHoldem', 'Resources/Table.icns',
  'Resources/index.html', '_CodeSignature/CodeResources',
]) {
  const name = basename(macApp) + '/Contents/' + file
  assert.ok(mac[name], 'Mac ZIP 缺少文件 ' + name)
  assert.ok(readFileSync(macApp + '/Contents/' + file).equals(mac[name]), 'Mac ZIP 内容过期 ' + name)
}
assert.ok(page.equals(mac[basename(macApp) + '/Contents/Resources/index.html']), 'Mac 内嵌页面过期')
const plist = readFileSync(macApp + '/Contents/Info.plist', 'utf8')
assert.equal(plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1],
  release.version, 'Mac 版本与 package.json 不一致')
assert.equal(plist.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/)?.[1],
  release.macBuild, 'Mac 构建号与 package.json 不一致')
if (process.platform === 'darwin') {
  execFileSync('codesign', ['--verify', '--strict', '--all-architectures', macApp])
}

const readme = readFileSync('README.md', 'utf8')
const downloadBase = 'https://github.com/Lionel-Coding-Lee/texas-holdem/raw/refs/heads/main/'
const downloads = [macZip, webZip, ...windowsTargets.map(target => target.exe)]
for (const path of downloads) {
  assert.ok(readme.includes(`](${downloadBase}${path})`), 'README 缺少下载链接 ' + path)
}
const manifest = downloads.map(file => createHash('sha256').update(readFileSync(file)).digest('hex') +
  '  ' + basename(file) + '\n').join('')
const checksumFile = 'dist/SHA256SUMS'
if (process.argv.includes('--write-checksums')) writeFileSync(checksumFile, manifest)
assert.equal(readFileSync(checksumFile,'utf8'),manifest,'下载文件的 SHA-256 与校验清单不一致')
console.log(`v${release.version} Web 和 macOS 压缩包、版本、内嵌游戏及 README 下载路径校验通过`)
