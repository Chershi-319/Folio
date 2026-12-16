#!/bin/bash
# Local by default. Only --notarize explicitly authorizes submitting to Apple.
set -euo pipefail
cd "$(dirname "$0")/.."
source tools/archive.sh

notarize=no
if [[ $# == 1 && "$1" == --notarize ]]; then
    if [[ "$folio_signing_identity" == - || -z "${FOLIO_NOTARY_PROFILE:-}" ]]; then
        echo "公证需要 FOLIO_SIGN_IDENTITY 和 FOLIO_NOTARY_PROFILE（钥匙串配置名称）。" >&2
        exit 2
    fi
    notarize=yes
elif [[ $# != 0 ]]; then
    echo "用法：bash tools/release.sh [--notarize]" >&2
    exit 2
fi
work=$(mktemp -d /private/tmp/folio-release.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
folio_build_app "$work"
folio_make_archives "$work" "$notarize"
folio_publish_app "$work"
