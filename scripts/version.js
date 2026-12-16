// The npm package is the only release number edited for a new distribution.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function releaseNumbers(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('发行版需要主版本.次版本.修订号格式的 package.json 版本')
  }
  const [major, minor, patch] = version.split('.').map(Number)
  // Older Mac builds were 1 and 2. Reserve two digits for the minor number
  // so the internal build increases even when the next major starts at zero.
  if (major > 99 || minor > 99 || patch > 99) throw new Error('macOS 构建号的各版本分量最多两位')
  return {
    version,
    macBuild: `${major * 100 + minor}.${patch}`,
    windows: version + '.0',
    windowsTuple: [major, minor, patch, 0].join(','),
  }
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const release = releaseNumbers(pkg.version)

// Render into the build directory only. Never rewrite tracked source templates.
export function versionedFile(file, numbers = release) {
  return readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    .replaceAll('@VERSION@', numbers.version)
    .replaceAll('@MAC_BUILD@', numbers.macBuild)
    .replaceAll('@WINDOWS_VERSION@', numbers.windows)
    .replaceAll('@WINDOWS_TUPLE@', numbers.windowsTuple)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.stdout.write(versionedFile(process.argv[2]))
}
