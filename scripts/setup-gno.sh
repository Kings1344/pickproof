#!/usr/bin/env bash
# Gets gnolang/gno at PR #6268 (gno toolchain + drand realm) into .cache/gno
# and installs gno, gnokey, gnodev and the gnodrand relayer.
#
# Usage: ./scripts/setup-gno.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GNO="${GNO_SRC:-$HOME/.cache/fairqueue-gno}"

if [ ! -d "$GNO/.git" ]; then
  mkdir -p "$GNO"
  git -C "$GNO" init -q
  git -C "$GNO" remote add origin https://github.com/gnolang/gno
fi
echo "Fetching gnolang/gno PR #6268 (gno toolchain + drand realm)..."
git -C "$GNO" fetch -q --depth 1 origin pull/6268/head
git -C "$GNO" checkout -q FETCH_HEAD

echo "Installing gno, gnokey, gnodev..."
make -C "$GNO" install
echo "Installing the gnodrand relayer..."
(cd "$GNO/contribs/gnodrand" && go install .)

echo
echo "Done. Add these to your shell profile:"
echo "  export GNOROOT=$GNO"
echo '  export PATH=$PATH:$(go env GOPATH)/bin'
