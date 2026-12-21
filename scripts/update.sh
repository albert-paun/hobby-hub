#!/bin/bash
# Gets the latest code and publishes a new build to the installed app:
#
#   ./scripts/update.sh
#
# Hobby Hub then shows "Update ready" and installs it when you quit it or
# press Restart now. Your progress and files are not touched.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

for brew in /opt/homebrew/bin/brew /usr/local/bin/brew; do
  if [ -x "$brew" ]; then
    eval "$("$brew" shellenv)"
    break
  fi
done
if command -v brew >/dev/null 2>&1 && brew list --versions rustup >/dev/null 2>&1; then
  RUSTUP_BIN="$(brew --prefix rustup)/bin"
  export PATH="$RUSTUP_BIN:$PATH"
fi

echo "==> Getting the latest code (git pull --ff-only)"
git pull --ff-only || {
  echo "Stopped: git could not update this folder, usually because files here were changed." >&2
  echo "  'git status' lists them. Keep a copy of anything you need, then run 'git stash'" >&2
  echo "  and run this script again." >&2
  exit 1
}

echo "==> Installing the app's JavaScript packages (npm ci)"
npm ci

echo "==> Building and publishing the update"
npm run release

echo
echo "Hobby Hub shows Update ready; it installs when you quit it or press Restart now."
