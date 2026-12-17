#!/bin/bash
# Universal macOS application. Build tools and npm are never copied to the app.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

folio_signing_identity=${FOLIO_SIGN_IDENTITY:--}
folio_version=$(plutil -extract CFBundleShortVersionString raw tools/Info.plist)
folio_minimum=$(plutil -extract LSMinimumSystemVersion raw tools/Info.plist)

folio_build_app() {
    local work=$1 arch minimum
    local app="$work/Folio.app" res="$work/Folio.app/Contents/Resources"
    local binary="$work/Folio.app/Contents/MacOS/Folio"
    mkdir -p "$res/demo" "$app/Contents/MacOS"
    plutil -lint tools/Info.plist
    cp -X tools/Info.plist "$app/Contents/"
    cp -X examples/{海上观星.md,sea.jpg} "$res/demo/"
    cp -X docs/guide.md "$res/Folio-Guide.md"
    cp -X LICENSE "$res/LICENSE"

    node tools/build.mjs
    ditto --noextattr --norsrc .build/web "$res/web"
    # Keep the icon renderer's intermediate files outside synced Desktop folders.
    local icon_source="$PWD/tools/icon.swift"
    (cd "$work" && xcrun swift "$icon_source")
    iconutil -c icns "$work/.build/Folio.iconset" -o "$res/Folio.icns"

    for arch in arm64 x86_64; do
        echo "编译 Folio $folio_version · $arch · macOS $folio_minimum+"
        xcrun swiftc -swift-version 5 -Osize -whole-module-optimization -module-name Folio \
            -target "$arch-apple-macosx$folio_minimum" native/*.swift \
            -framework Cocoa -framework WebKit -framework PDFKit \
            -framework UniformTypeIdentifiers -lz -o "$work/Folio-$arch"
        xcrun strip -x "$work/Folio-$arch"
    done
    xcrun lipo -create "$work/Folio-arm64" "$work/Folio-x86_64" -output "$binary"
    xcrun lipo "$binary" -verify_arch arm64 x86_64
    for arch in arm64 x86_64; do
        minimum=$(xcrun vtool -arch "$arch" -show-build "$binary" | awk '$1=="minos" {print $2}')
        [[ "$minimum" == "$folio_minimum" ]] || { echo "错误的部署版本：$arch $minimum" >&2; return 1; }
    done
    # Temporary build folder contains only project artifacts. Never change the
    # caller's metadata or try to repair a signature after distribution.
    xattr -cr "$app"
    if [[ "$folio_signing_identity" == - ]]; then
        codesign --force --sign - --timestamp=none --options runtime "$app"
        echo "使用本地临时签名，未进行 Apple 公证。"
    else
        codesign --force --sign "$folio_signing_identity" --timestamp --options runtime "$app"
        codesign --display --verbose=4 "$app" 2>&1 | grep '^Authority=Developer ID Application:' >/dev/null || {
            echo "正式发行需要 Developer ID Application 证书。" >&2; return 1;
        }
    fi
    codesign --verify --strict --all-architectures "$app"
}

folio_publish_app() {
    local work=$1 target=dist/Folio.app
    mkdir -p dist
    if [[ -e "$target" || -L "$target" ]]; then
        if [[ -L "$target" || ! -f "$target/Contents/Info.plist" ]] ||
           [[ "$(plutil -extract CFBundleIdentifier raw "$target/Contents/Info.plist")" != 'local.folio.editor' ]]; then
            echo "dist/Folio.app 已由别的文件占用，请先移开。" >&2
            return 1
        fi
        mv "$target" "$work/previous.app"
    fi
    if ! mv "$work/Folio.app" "$target"; then
        if [[ -e "$work/previous.app" ]]; then mv "$work/previous.app" "$target"; fi
        return 1
    fi
    # macOS File Provider can add FinderInfo to the top-level folder in dist.
    # The sealed payload itself has already passed strict checks before moving.
    codesign --verify --all-architectures "$target"
    echo "已生成 $PWD/$target"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    work=$(mktemp -d /private/tmp/folio-build.XXXXXXXX)
    trap 'rm -rf -- "$work"' EXIT
    folio_build_app "$work"
    folio_publish_app "$work"
fi
