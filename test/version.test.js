import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { release, releaseNumbers, versionedFile } from '../scripts/version.js'

test('当前构建版本只取自根 package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(release.version, pkg.version)
})

test('次版本、修订和跨主版本升级均更新 Mac 与 Windows 元数据', () => {
  for (const [version, build] of [['1.2.0', '102.0'], ['1.2.3', '102.3'], ['2.0.0', '200.0']]) {
    const numbers = releaseNumbers(version)
    const plist = versionedFile('mac/Info.plist', numbers)
    const manifest = versionedFile('windows/app.manifest', numbers)
    const rc = versionedFile('windows/app.rc', numbers)
    assert.equal(plist.match(/CFBundleShortVersionString<\/key>\s*<string>([^<]+)/)?.[1], version)
    assert.equal(plist.match(/CFBundleVersion<\/key>\s*<string>([^<]+)/)?.[1], build)
    assert.ok(manifest.includes(`version="${version}.0"`))
    for (const key of ['FILEVERSION', 'PRODUCTVERSION']) {
      assert.ok(rc.includes(key + ' ' + version.replaceAll('.', ',') + ',0'))
    }
    assert.ok(rc.includes(`VALUE "FileVersion", "${version}.0\\0"`))
    assert.ok(rc.includes(`VALUE "ProductVersion", "${version}\\0"`))
  }
})

test('无法编码为正式发行版的版本字符串在打包前报错', () => {
  for (const version of ['1.2', '1.2.0-beta', '01.0.0', '1.2.-1', '1.100.0', null]) {
    assert.throws(() => releaseNumbers(version))
  }
})
