#!/bin/bash
# Package an existing build. For a clean rebuild and optional notarization,
# use tools/release.sh instead. This entry point never submits to Apple.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source tools/build.sh

folio_notarize() {
    local submission=$1 target=$2 report=$3 status
    xcrun notarytool submit "$submission" --keychain-profile "$FOLIO_NOTARY_PROFILE" \
        --wait --output-format plist >"$report"
    status=$(plutil -extract status raw "$report")
    if [[ "$status" != Accepted ]]; then
        echo "Apple 公证状态：$status。提交编号 $(plutil -extract id raw "$report")" >&2
        return 1
    fi
    xcrun stapler staple "$target"
    xcrun stapler validate "$target"
}

folio_verify_dmg() (
    set -euo pipefail
    local image=$1 mount=$2
    hdiutil verify -quiet "$image"
    mkdir "$mount"
    hdiutil attach -readonly -quiet -nobrowse -noautoopen -mountpoint "$mount" "$image"
    trap 'hdiutil detach -quiet "$mount"' EXIT
    [[ "$(readlink "$mount/Applications")" == '/Applications' ]]
    codesign --verify --strict --all-architectures "$mount/Folio.app"
    xcrun lipo "$mount/Folio.app/Contents/MacOS/Folio" -verify_arch arm64 x86_64
)

folio_make_archives() {
    local work=$1 notarize=$2 app="$1/Folio.app"
    local base="Folio-$folio_version-macOS-universal"
    local zip="$work/$base.zip" dmg="$work/$base.dmg"
    local artifacts=("$base.zip" "$base.dmg")
    codesign --verify --strict --all-architectures "$app"
    xcrun lipo "$app/Contents/MacOS/Folio" -verify_arch arm64 x86_64
    [[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" == "$folio_version" ]] || {
        echo "版本不匹配，请先构建应用。" >&2
        return 1
    }
    if [[ "$notarize" == yes ]]; then
        # Apple accepts a ZIP for submission. Staple the .app inside, then zip again.
        ditto -c -k --keepParent "$app" "$work/submit.zip"
        folio_notarize "$work/submit.zip" "$app" "$work/app.plist"
    fi
    ditto -c -k --keepParent "$app" "$zip"
    ditto -x -k "$zip" "$work/unpacked"
    codesign --verify --strict --all-architectures "$work/unpacked/Folio.app"
    if [[ "$notarize" == yes ]]; then xcrun stapler validate "$work/unpacked/Folio.app"; fi

    mkdir "$work/volume"
    ditto "$app" "$work/volume/Folio.app"
    cp -X "$app/Contents/Resources/Folio-Guide.md" "$work/volume/使用指南.md"
    cp -X "$app/Contents/Resources/LICENSE" "$work/volume/LICENSE.txt"
    ln -s /Applications "$work/volume/Applications"
    hdiutil create -quiet -fs HFS+ -format UDZO -volname Folio -srcfolder "$work/volume" "$dmg"
    if [[ "$folio_signing_identity" != - ]]; then
        codesign --force --sign "$folio_signing_identity" --timestamp "$dmg"
        codesign --verify --strict "$dmg"
    fi
    if [[ "$notarize" == yes ]]; then folio_notarize "$dmg" "$dmg" "$work/dmg.plist"; fi
    folio_verify_dmg "$dmg" "$work/mount"

    mkdir -p dist
    node tools/source.mjs
    artifacts+=("Folio-$folio_version-source.zip")
    mv -f "$zip" "$dmg" dist/
    (cd dist && shasum -a 256 "${artifacts[@]}" > SHA256SUMS.txt && shasum -a 256 -c SHA256SUMS.txt)
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    [[ $# == 0 ]] || { echo "用法：bash tools/archive.sh" >&2; exit 2; }
    work=$(mktemp -d /private/tmp/folio-archive.XXXXXXXX)
    trap 'rm -rf -- "$work"' EXIT
    ditto --noextattr --norsrc dist/Folio.app "$work/Folio.app"
    folio_make_archives "$work" no
fi
