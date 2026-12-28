#!/bin/bash
# Builds mac/dist/FURY Vector.app and FURY-Vector.dmg. Needs a Mac with the Xcode command line tools.
# "build.sh test" builds only the copy that test.mjs drives.
set -euo pipefail
cd "$(dirname "$0")"
version=$(sed -n 's:.*<Version>\(.*\)</Version>.*:\1:p' ../FuryVector.csproj)
app="dist/${1:+test/}FURY Vector.app"
rm -rf "$app"; mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
res="$app/Contents/Resources"
cp -R ../wwwroot "$res/wwwroot"; cp mac.js icon.icns ../THIRD-PARTY-NOTICES.md "$res/"
sed "s/__VERSION__/$version/" Info.plist > "$app/Contents/Info.plist"
# The Mac names of the keys, and a version number of its own, so a Windows release is not announced here.
sed -i '' -e 's/Ctrl+Shift+/⇧⌘/g; s/Ctrl++/⌘+/g; s/Ctrl+/⌘/g; s/Ctrl/⌘/g' -e 's:vercel.app/version.json:vercel.app/mac/version.json:' "$res/wwwroot/app.js" "$res/wwwroot/text.js"
grep -q 'vercel.app/mac/version.json' "$res/wwwroot/app.js"
for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 ${1:+-D TEST} -target $arch-apple-macos14.0 -o "dist/$arch" main.swift test.swift
done
lipo -create -output "$app/Contents/MacOS/FURY Vector" dist/arm64 dist/x86_64; rm dist/arm64 dist/x86_64
codesign --force --sign - "$app" # no Apple certificate yet: people must allow the program once
[ -n "${1:-}" ] && exit
rm -rf dist/dmg dist/FURY-Vector.dmg; mkdir dist/dmg
cp -R "$app" dist/dmg/; ln -s /Applications dist/dmg/Applications
hdiutil create -quiet -volname "FURY Vector" -srcfolder dist/dmg -format UDZO dist/FURY-Vector.dmg
rm -rf dist/dmg
