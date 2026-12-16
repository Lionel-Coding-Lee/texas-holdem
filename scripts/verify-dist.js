import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { unzipSync } from 'fflate'
import { macApp, macZip, webPage, webZip, windowsTargets } from './artifacts.js'

// Check what a player will actually receive, including the GitHub download links.
const page = readFileSync(webPage)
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

const readme = readFileSync('README.md', 'utf8')
const downloadBase = 'https://github.com/Lionel-Coding-Lee/texas-holdem/raw/refs/heads/main/'
for (const path of [macZip, webZip, ...windowsTargets.map(target => target.exe)]) {
  assert.ok(readme.includes(`](${downloadBase}${path})`), 'README 缺少下载链接 ' + path)
}
console.log('Web 和 macOS 压缩包、内嵌游戏及 README 下载路径校验通过')
