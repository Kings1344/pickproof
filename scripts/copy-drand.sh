#!/usr/bin/env bash
# Copies the drand packages from .cache/gno (see setup-gno.sh) into this repo
# under your namespace, rewriting their import paths.
#
# Usage: ./scripts/copy-drand.sh <namespace>
set -euo pipefail

NS="${1:?usage: copy-drand.sh <namespace>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GNO="${GNO_SRC:-$HOME/.cache/fairqueue-gno}"
[ -d "$GNO/examples/gno.land/r/drand/v0" ] || { echo "run ./scripts/setup-gno.sh first"; exit 1; }

P="$ROOT/gno.land/p/$NS/drand"
R="$ROOT/gno.land/r/$NS/drand"
rm -rf "$P" "$R"
mkdir -p "$P" "$R"
cp "$GNO"/examples/gno.land/p/drand/v0/* "$P/"
cp "$GNO"/examples/gno.land/r/drand/v0/* "$R/"
# gno.land/p/drand/v0 -> gno.land/p/<ns>/drand/v0 (same for r/)
perl -pi -e "s#([pr])/drand/v0#\$1/$NS/drand/v0#g" "$P"/* "$R"/*
echo "drand copied to gno.land/p/$NS/drand and gno.land/r/$NS/drand"
