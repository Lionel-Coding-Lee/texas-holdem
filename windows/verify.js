// node windows/verify.js [<exe> [x64|arm64] [extracted.html]]
// Static verification only. Layouts and RVA conventions follow
// https://learn.microsoft.com/en-us/windows/win32/debug/pe-format
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { webPage, windowsTargets } from '../scripts/artifacts.js'
import { release, versionedFile } from '../scripts/version.js'

function check(value, message) {
  if (!value) throw new Error(message)
}

// Limit this distribution to system dependencies, including Windows API sets.
// A separate WebView2Loader, Visual C++ runtime or MinGW DLL breaks portability.
const systemDLLs = new Set(`
  advapi32 bcrypt cabinet comctl32 comdlg32 combase crypt32 d3d11 dcomp dwrite
  dwmapi dxgi gdi32 imm32 kernel32 kernelbase msvcrt msvcp_win ntdll ole32
  oleaut32 oleacc propsys psapi rpcrt4 secur32 shell32 shcore shlwapi ucrtbase
  urlmon user32 userenv uxtheme version winhttp wininet winmm wintrust ws2_32
`.trim().split(/\s+/).map(name => name + '.dll'))

function readPE(file, expectedArch, dll = false) {
  const u16 = offset => file.readUInt16LE(offset)
  const u32 = offset => file.readUInt32LE(offset)
  check(u16(0) === 0x5a4d, '缺少 MZ 文件头')
  const pe = u32(0x3c)
  check(u32(pe) === 0x4550, '缺少 PE 签名')
  const arch = ({ 0x8664: 'x64', 0xaa64: 'arm64' })[u16(pe + 4)]
  check(arch && (!expectedArch || arch === expectedArch), '不支持的架构，或与预期架构不符')
  const flags = u16(pe + 22)
  check((flags & 2) && !!(flags & 0x2000) === dll, dll ? '资源 102 应为 DLL' : '需要可执行的 EXE')
  const opt = pe + 24
  const sectionsAt = opt + u16(pe + 20)
  check(u16(opt) === 0x20b && sectionsAt >= opt + 112, '需要 PE32+')
  check(dll || u16(opt + 68) === 2, '程序必须使用 Windows GUI 子系统')
  const count = u32(opt + 108)
  check(opt + 112 + count * 8 <= sectionsAt, 'PE 数据目录越界')
  const sections = Array.from({ length: u16(pe + 6) }, (_, i) => {
    const base = sectionsAt + i * 40
    return { start: u32(base + 12), size: u32(base + 16), fileOffset: u32(base + 20) }
  })
  function bytes(rva, length) {
    const section = sections.find(s => s.start <= rva && rva + length <= s.start + s.size)
    check(section && length > 0, 'PE 数据地址或长度无效')
    const start = section.fileOffset + rva - section.start
    check(start + length <= file.length, 'PE 文件不完整')
    return file.subarray(start, start + length)
  }
  function directory(index) {
    if (index >= count) return null
    const entry = opt + 112 + index * 8
    const rva = u32(entry), size = u32(entry + 4)
    return rva || size ? bytes(rva, size) : null
  }

  const imports = new Set()
  function readImports(delayed) {
    const table = directory(delayed ? 13 : 1)
    if (!table) return
    const stride = delayed ? 32 : 20
    for (let p = 0; p + stride <= table.length; p += stride) {
      if (table.subarray(p, p + stride).every(byte => byte === 0)) return
      let name = table.readUInt32LE(p + (delayed ? 4 : 12))
      if (delayed && !(table.readUInt32LE(p) & 1)) name -= Number(file.readBigUInt64LE(opt + 24))
      const start = bytes(name, 1).byteOffset - file.byteOffset
      const end = file.indexOf(0, start)
      check(end > start && end - start <= 260, '无法读取导入 DLL 名称')
      const module = bytes(name, end - start).toString('latin1').toLowerCase()
      check(systemDLLs.has(module) || /^(?:api|ext)-ms-win-[a-z0-9-]+\.dll$/.test(module),
        '发现未批准的外部 DLL 依赖 ' + module)
      imports.add(module)
    }
    throw new Error('PE 导入表缺少终止项')
  }
  readImports(false)
  check(imports.size, '缺少导入表')
  readImports(true)
  if (!dll) check(imports.has('kernel32.dll') && imports.has('user32.dll'), '缺少 Win32 基本导入')
  return { arch, imports, bytes, directory }
}

function readResources(pe) {
  const table = pe.directory(2)
  check(table, '缺少资源目录')
  const entries = []
  // Directory pointers are relative to the resource root. Data pointers at
  // the type / ID / language leaves are RVAs relative to the image instead.
  function walk(offset, path) {
    const count = table.readUInt16LE(offset + 12) + table.readUInt16LE(offset + 14)
    for (let i = 0; i < count; i++) {
      const slot = offset + 16 + i * 8
      const id = table.readUInt32LE(slot)
      const pointer = table.readUInt32LE(slot + 4)
      const target = pointer & 0x7fffffff
      if (pointer & 0x80000000) {
        check(path.length < 2, '资源目录层数错误')
        walk(target, [...path, id])
      } else {
        check(path.length === 2, '资源缺少类型或编号')
        const data = pe.bytes(table.readUInt32LE(target), table.readUInt32LE(target + 4))
        entries.push({ type: path[0], id: path[1], data })
      }
    }
  }
  walk(0, [])
  return (type, id, optional = false) => {
    const matches = entries.filter(e => e.type === type && (id === undefined || e.id === id))
    check(optional || matches.length, '缺少资源 ' + (id === undefined ? type : type + '/' + id))
    return matches.map(e => e.data)
  }
}

function verifyVersion(data) {
  // VS_VERSIONINFO starts with three WORDs, its UTF-16 key, then DWORD-aligned
  // VS_FIXEDFILEINFO. Windows uses the numeric and localized versions separately.
  const text = data.toString('utf16le')
  check(data.length >= 92 && data.readUInt16LE(2) === 52 && text.startsWith('VS_VERSION_INFO\0', 3) &&
    data.readUInt32LE(40) === 0xfeef04bd && text.includes('德州扑克'), '无效的版本资源')
  for (const [offset, key, expected] of [[48, 'FileVersion', release.windows], [56, 'ProductVersion', release.version]]) {
    const numeric = [2, 0, 6, 4].map(n => data.readUInt16LE(offset + n)).join('.')
    check(numeric === release.windows, key + ' 数字版本与 package.json 不一致')
    const value = text.match(new RegExp(key + '\\x00+([^\\x00]+)\\x00'))?.[1]
    check(value === expected, key + ' 显示版本与 package.json 不一致')
  }
}

function verify(exe, arch, output, ...extra) {
  check(exe && (!arch || ['x64', 'arm64'].includes(arch)) && !extra.length,
    '用法 node windows/verify.js <exe路径> [x64|arm64] [页面输出路径]')
  const pe = readPE(readFileSync(exe), arch)
  const resource = readResources(pe)
  const source = fileURLToPath(new URL('../'+webPage, import.meta.url))
  const index = readFileSync(source)
  const pages = resource(10, 101)
  check(pages.every(page => page.equals(index)), '资源 10/101 与 '+webPage+' 不一致')
  // These hashes are for Microsoft's original DLLs in the pinned NuGet SDK.
  const expected = {
    x64: '4cd3ffd5f52122432b6537b360c2317f96650928c927bb3caa59d5807da573a9',
    arm64: 'fc6b618b3c7902bb08d173a2b62fcb314592b37698faf15c87875b42d18a198b',
  }
  const loaders = resource(10, 102)
  for (const loader of loaders) {
    check(createHash('sha256').update(loader).digest('hex')===expected[pe.arch], '内嵌 WebView2 加载器不匹配')
    for (const name of readPE(loader, pe.arch, true).imports) pe.imports.add(name)
  }
  for (const notice of resource(10, 103)) {
    check(notice.includes('Microsoft Corporation') && notice.includes('poker-flopsolve'), '不完整的许可信息')
  }
  for (const group of resource(14)) {
    const count = group.readUInt16LE(4)
    check(group.readUInt16LE(2) === 1 && count > 0, '无效的图标组')
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 14
      const icons = resource(3, group.readUInt16LE(entry + 12))
      check(icons.some(icon => icon.length === group.readUInt32LE(entry + 8)), '图标资源长度不符')
    }
  }
  for (const manifest of resource(24, 1)) {
    check(manifest.equals(Buffer.from(versionedFile('windows/app.manifest'))) &&
      manifest.includes(`version="${release.windows}"`), '应用清单或版本不一致')
  }
  for (const version of resource(16)) verifyVersion(version)
  if (output) {
    check(![source, resolve(exe)].includes(resolve(output)), '输出路径与输入文件冲突')
    writeFileSync(output, pages[0])
  }
  console.log(`校验通过 · v${release.version} · ${pe.arch} PE32+ GUI · 页面 ${index.length} 字节一致 · 图标、清单、版本完整${loaders.length ? ' · 内嵌加载器' : ''}`)
  console.log('系统导入 ' + [...pe.imports].sort().join(', '))
}

try {
  if (process.argv.length === 2) {
    for (const {exe,arch} of windowsTargets) verify(fileURLToPath(new URL('../'+exe, import.meta.url)),arch)
  } else verify(...process.argv.slice(2))
} catch (error) {
  console.error('Windows 打包校验失败，' + error.message)
  process.exitCode = 1
}
