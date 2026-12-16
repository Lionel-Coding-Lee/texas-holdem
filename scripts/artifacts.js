// Paths relative to the repository root. Only files under dist/ are shipped.
export const webPage = 'dist/web/index.html'
export const webZip = 'dist/web/texas-holdem-web.zip'
export const macApp = 'dist/macos/德州扑克.app'
export const macZip = 'dist/macos/texas-holdem-macos-universal.zip'
export const windowsTargets = [
  { arch:'x64', cpu:'x86_64', exe:'dist/windows/texas-holdem-windows-x64.exe' },
  { arch:'arm64', cpu:'aarch64', exe:'dist/windows/texas-holdem-windows-arm64.exe' },
]
