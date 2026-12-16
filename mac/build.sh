#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
web="dist/web/index.html"
out="dist/macos"
name="德州扑克.app"
product="$out/$name"
archive="$out/texas-holdem-macos-universal.zip"
if [[ ! -s "$web" ]]; then
  echo "请先运行 npm run build 生成 ${web}。" >&2
  exit 1
fi
mkdir -p "$out"
if [[ -e "$product" || -L "$product" ]]; then
  # Only replace an existing build of this game.
  [[ -d "$product" && ! -L "$product" ]] || exit 1
  id="$(plutil -extract CFBundleIdentifier raw "$product/Contents/Info.plist")"
  [[ "$id" == local.texasholdem.table ]] || exit 1
fi
[[ ! -L "$archive" && ( ! -e "$archive" || -f "$archive" ) ]] || exit 1

work="$(mktemp -d -t texas-holdem-build)"
cleanup() {
  if [[ -d "$work/previous.app" && ! -e "$product" ]]; then
    mv "$work/previous.app" "$product" || return
  fi
  rm -rf "$work"
}
trap cleanup EXIT
bundle="$work/$name"
bin="$bundle/Contents/MacOS"
resources="$bundle/Contents/Resources"
mkdir -p "$bin" "$resources" "$work/Table.iconset"
node scripts/version.js mac/Info.plist > "$bundle/Contents/Info.plist"
plutil -lint "$bundle/Contents/Info.plist"
cp -X "$web" "$resources/"
xcrun swift mac/Icon.swift "$work/Table.iconset"
iconutil -c icns "$work/Table.iconset" -o "$resources/Table.icns"
for arch in arm64 x86_64; do
  echo "正在编译 macOS $arch 版本…"
  xcrun swiftc -swift-version 6 -Osize -target "$arch-apple-macos12.0" mac/main.swift -o "$work/$arch"
done
xcrun lipo -create "$work/arm64" "$work/x86_64" -output "$bin/TexasHoldem"
codesign --force --sign - --timestamp=none "$bundle"
codesign --verify --strict --all-architectures "$bundle"

# Use macOS bsdtar to mark Chinese filenames as UTF-8, even for non-Mac
# extractors. Normalize dates only in the ZIP staging copy.
mkdir "$work/package"
ditto --norsrc --noextattr --noacl "$bundle" "$work/package/$name"
(
  cd "$work/package"
  export TZ=UTC LC_ALL=en_US.UTF-8 COPYFILE_DISABLE=1
  find "$name" -exec touch -t 200101010000.00 {} +
  # Passing through ustar drops the machine-specific ctime and atime fields.
  /usr/bin/tar --format ustar --no-mac-metadata --no-xattrs --no-acls --no-fflags \
    --uid 0 --gid 0 -cf - "$name" | \
    /usr/bin/tar --format zip --options zip:hdrcharset=UTF-8 -cf "$work/release.zip" @-
)
ditto -x -k "$work/release.zip" "$work/check"
test -x "$work/check/$name/Contents/MacOS/TexasHoldem"
xcrun lipo "$work/check/$name/Contents/MacOS/TexasHoldem" -verify_arch arm64 x86_64
codesign --verify --strict --all-architectures "$work/check/$name"

# Keep unchanged artifacts in place on repeated builds.
if [[ ! -x "$product/Contents/MacOS/TexasHoldem" ]] || ! diff -qr "$bundle" "$product" >/dev/null; then
  if [[ -e "$product" ]]; then
    mv "$product" "$work/previous.app"
  fi
  mv "$bundle" "$product"
fi
if ! cmp -s "$work/release.zip" "$archive"; then
  mv "$work/release.zip" "$archive"
fi
echo "已构建 $product 和 $archive"
