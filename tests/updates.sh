#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d /private/tmp/folio-updates.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
swiftc -swift-version 5 native/Release.swift tests/releases.swift -o "$work/versions"
"$work/versions"
swiftc -swift-version 5 native/ReleaseFeed.swift tests/feed.swift -o "$work/transport"
"$work/transport" "$@"
swiftc -swift-version 5 native/{Release,ReleaseFeed,UpdateChecker}.swift tests/updates.swift -o "$work/checks"
"$work/checks"
