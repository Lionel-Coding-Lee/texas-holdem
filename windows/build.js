// Cross-compile both Windows releases without changing the host's installed tools.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { webPage, windowsTargets } from '../scripts/artifacts.js'
import { versionedFile } from '../scripts/version.js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const dest = 'build/windows'
const sdk = dest + '/sdk'
const sdkFile = dest + '/sdk.zip'
const sdkVersion = '1.0.3485.44'
const url = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${sdkVersion}/microsoft.web.webview2.${sdkVersion}.nupkg`
const checksum = 'bc09150b179246ac90189649b13be8e6b11b3ac200e817e18df106e1f3cf489e'
const run = (exe, ...args) => execFileSync(exe,args,{stdio:'inherit'})
const node = (...args) => run(process.execPath,...args)
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')

function compiler() {
  if (process.env.ZIG) return process.env.ZIG
  const dir = dest + '/compiler'
  const packageName = '@zigc/' + process.platform + '-' + process.arch
  const bin = dir + '/node_modules/' + packageName + '/bin/zig' + (process.platform==='win32'?'.exe':'')
  const files = ['package.json','package-lock.json']
  const stamp = dir+'/.installed'
  const expected = hash('windows/compiler/package-lock.json')
  const ready = existsSync(bin) && existsSync(stamp) && readFileSync(stamp,'utf8')===expected
  if (!ready) {
    mkdirSync(dir,{recursive:true})
    for (const file of files) copyFileSync('windows/compiler/'+file,dir+'/'+file)
    const args = ['ci','--prefix',resolve(dir),'--include=optional','--ignore-scripts','--no-audit','--no-fund','--prefer-offline']
    // npm 11 can export its global allow list to child processes. It rejects
    // that option on a local install, which needs no package scripts at all.
    const env = {...process.env}
    delete env.npm_config_allow_scripts
    const npm = env.npm_execpath ? [process.execPath,env.npm_execpath] : ['npm']
    execFileSync(npm[0],[...npm.slice(1),...args],{stdio:'inherit',env})
    writeFileSync(stamp,expected)
  }
  if (!existsSync(bin)) throw Error('未找到本机 Zig 编译器，请用 ZIG 指定可执行文件路径')
  return bin
}

mkdirSync(sdk,{recursive:true})
const zig = compiler()
console.log('Zig',execFileSync(zig,['version'],{encoding:'utf8'}).trim())
if (!existsSync(sdkFile) || hash(sdkFile)!==checksum) {
  run('curl','--fail','--location','--retry','3','--max-time','120','--output',sdkFile,url)
}
if (hash(sdkFile)!==checksum) throw Error('WebView2 SDK 校验失败')
const parts = ['build/native/include/WebView2.h','LICENSE.txt','NOTICE.txt',
  'build/native/x64/WebView2Loader.dll','build/native/arm64/WebView2Loader.dll']
if (process.platform==='linux') run('unzip','-oq',sdkFile,...parts,'-d',sdk)
else run('tar','-xf',sdkFile,'-C',sdk,...parts)
const licenses = ['THIRD_PARTY_NOTICES.txt',sdk+'/LICENSE.txt',sdk+'/NOTICE.txt']
  .map(f=>readFileSync(f,'utf8')).join('\n\n')
writeFileSync(dest+'/licenses.txt',licenses)
writeFileSync(dest+'/app.manifest',versionedFile('windows/app.manifest'))
const template = versionedFile('windows/app.rc')
const built=[]
for (const {arch,cpu,exe:filename} of windowsTargets) {
  console.log('正在构建 '+filename)
  const target = cpu+'-windows-gnu'
  const stem = dest+'/'+arch
  const loader = sdk+'/build/native/'+arch+'/WebView2Loader.dll'
  writeFileSync(stem+'.rc',template.replace('@LOADER@',loader).replace('@GAME_PAGE@',webPage))
  run(zig,'rc','/c','65001','/:no-preprocess','/:target',cpu,stem+'.rc',stem+'-resources.obj')
  run(zig,'cc','-target',target,'-Os','-std=c++17','-fno-exceptions','-fno-rtti','-fno-threadsafe-statics',
    '-Iwindows','-isystem',sdk+'/build/native/include','-Wall','-Wextra','-c','windows/main.cpp','-o',stem+'.obj')
  run(zig,'cc','-target',target,'-Os','-s','-Wl,--subsystem,windows',stem+'.obj',stem+'-resources.obj',
    '-luser32','-lgdi32','-lshell32','-lole32','-ldwmapi','-o',stem+'.exe')
  node('windows/verify.js',stem+'.exe',arch,stem+'.html')
  built.push({source:stem+'.exe',filename})
}
for (const {source,filename} of built) {
  mkdirSync(dirname(filename),{recursive:true})
  copyFileSync(source,filename)
  console.log(filename,hash(filename))
}
