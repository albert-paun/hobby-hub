#!/bin/bash
# Builds Hobby Hub and publishes it to the local update channel.
#
#   npm run release   # build, publish, install on first run
#
# The installed copy, ~/Applications/Hobby Hub.app, reads the channel's
# latest.json at start and when its window gains focus, shows "Update ready"
# and installs the new build when it closes or on Restart now. The first run
# installs the app there, since there is nothing to update yet.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Hobby Hub.app"
# The channel lives in the app data folder of the bundle identifier.
IDENTIFIER=$(node -p "require('$REPO/src-tauri/tauri.conf.json').identifier")
CHANNEL="$HOME/Library/Application Support/$IDENTIFIER/updates"
INSTALLED="$HOME/Applications/$APP_NAME"
BUNDLE="$REPO/src-tauri/target/release/bundle/macos/$APP_NAME"
build=$(date -u +%Y%m%d%H%M%S)
commit=$(git -C "$REPO" rev-parse --short HEAD)
if [ -n "$(git -C "$REPO" status --porcelain)" ]; then
  commit="$commit-dirty"
fi
version=$(node -p "require('$REPO/src-tauri/tauri.conf.json').version")
cd "$REPO"
# update::current_build() and current_commit() read these at compile time.
HOBBYHUB_BUILD=$build HOBBYHUB_COMMIT=$commit npx tauri build --bundles app ${@+"$@"}
mkdir -p "$CHANNEL"
zip="Hobby Hub-$build.zip"
rm -f "$CHANNEL/.partial.zip"
ditto -c -k --keepParent "$BUNDLE" "$CHANNEL/.partial.zip"
sha=$(shasum -a 256 "$CHANNEL/.partial.zip" | cut -d ' ' -f 1)
mv "$CHANNEL/.partial.zip" "$CHANNEL/$zip"
# latest.json goes last, in one rename, so the app never sees a half release.
cat > "$CHANNEL/.latest.json" <<EOF
{
  "build": $build,
  "version": "$version",
  "commit": "$commit",
  "file": "$zip",
  "sha256": "$sha"
}
EOF
mv "$CHANNEL/.latest.json" "$CHANNEL/latest.json"
find "$CHANNEL" -maxdepth 1 -name 'Hobby Hub-*.zip' ! -name "$zip" -delete
echo "Published build $build ($commit) to $CHANNEL"
if [ ! -d "$INSTALLED" ]; then
  mkdir -p "$(dirname "$INSTALLED")"
  ditto "$BUNDLE" "$INSTALLED"
  echo "Installed $INSTALLED"
else
  echo "$INSTALLED shows Update ready and installs it when it closes."
fi
