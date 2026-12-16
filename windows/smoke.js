// Run the existing offline UI suite on the bytes actually shipped in the
// executable. This checks the page with both the private desktop origin
// and the fallback file URL; it does not emulate the native window.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { windowsTargets } from '../scripts/artifacts.js'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
mkdirSync('build/windows',{recursive:true})
for (const {arch, exe} of windowsTargets) {
  const page = 'build/windows/游戏页面-'+arch+'.html'
  execFileSync(process.execPath,['windows/verify.js',exe,arch,page],{stdio:'inherit'})
  const origin = arch==='x64' ? 'https://table.holdem.example/index.html' : ''
  console.log('正在测试内嵌游戏 · '+(origin?'本地虚拟网站':'离线文件'))
  execFileSync(process.execPath,['scripts/smoke.js'],{
    stdio:'inherit',env:{...process.env,HOLDEM_TEST_PAGE:page,HOLDEM_TEST_ORIGIN:origin},
  })
}
