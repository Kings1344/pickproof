#!/usr/bin/env bash
# Moves the packages from the placeholder namespace "kingsley" to yours.
#
# Usage: ./scripts/set-namespace.sh <namespace>
#   <namespace> is your Gno address (g1...) or a username you own on Onyx.
set -euo pipefail

NEW="${1:?usage: set-namespace.sh <namespace>}"
OLD="${OLD_NS:-kingsley}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/gno.land"

if [ "$NEW" = "$OLD" ]; then
  echo "Namespace is already $NEW"
  exit 0
fi

for kind in p r; do
  if [ -d "$kind/$OLD" ]; then
    mkdir -p "$kind/$NEW"
    cp -R "$kind/$OLD/." "$kind/$NEW/"
    rm -rf "${kind:?}/$OLD"
  fi
done

grep -rl --include='*.gno' --include='*.toml' "/$OLD/" . | while read -r f; do
  perl -pi -e "s#/$OLD/#/$NEW/#g" "$f"
done
# The web app's realm paths too.
perl -pi -e "s#/$OLD/#/$NEW/#g" "$ROOT/web/js/config.js"

echo "Namespace set to $NEW:"
find . -name gnomod.toml -exec grep -H module {} \;
