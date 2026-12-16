#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
product="德州扑克.app"
if [[ ! -s index.html ]]; then
  echo '请先运行 npm run build 生成 index.html。' >&2
  exit 1
fi

work="$(mktemp -d -t texas-holdem-build)"
cleanup() {
  if [[ -d "$work/previous.app" && ! -e "$product" ]]; then
    mv "$work/previous.app" "$product" || return
  fi
  rm -rf "$work"
}
trap cleanup EXIT
bundle="$work/$product"
bin="$bundle/Contents/MacOS"
resources="$bundle/Contents/Resources"
mkdir -p "$bin" "$resources" "$work/Table.iconset"
cp -X mac/Info.plist "$bundle/Contents/"
cp -X index.html "$resources/"
xcrun swift mac/Icon.swift "$work/Table.iconset"
iconutil -c icns "$work/Table.iconset" -o "$resources/Table.icns"
for arch in arm64 x86_64; do
  echo "正在编译 macOS $arch 版本…"
  xcrun swiftc -swift-version 6 -Osize -target "$arch-apple-macos12.0" mac/main.swift -o "$work/$arch"
done
xcrun lipo -create "$work/arm64" "$work/x86_64" -output "$bin/TexasHoldem"
codesign --force --sign - --timestamp=none "$bundle"
codesign --verify --strict --all-architectures "$bundle"

if [[ -e "$product" ]]; then
  # Only replace an existing build of this game.
  id="$(plutil -extract CFBundleIdentifier raw "$product/Contents/Info.plist")"
  [[ "$id" == local.texasholdem.table && ! -L "$product" ]] || exit 1
  mv "$product" "$work/previous.app"
fi
mv "$bundle" "$product"
echo "已构建 $product"
