#!/bin/bash
# One-time setup: checks the tools Hobby Hub needs, installs the missing ones
# with Homebrew, builds the app from this folder and installs it in
# ~/Applications. Run it from anywhere:
#
#   ./scripts/install.sh
#
# It never uses sudo and changes nothing outside Homebrew, this folder,
# ~/Applications and Hobby Hub's own app data folder.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"

step() { printf '\n==> %s\n' "$1"; }
fail() {
  printf '\nStopped: %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '  %s\n' "$line" >&2; done
  exit 1
}

step "Checking this is a Mac"
[ "$(uname -s)" = "Darwin" ] || fail "Hobby Hub only builds on macOS for now."

step "Checking for Homebrew"
BREW=""
for candidate in "$(command -v brew || true)" /opt/homebrew/bin/brew /usr/local/bin/brew; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    BREW="$candidate"
    break
  fi
done
# shellcheck disable=SC2016 # the install command is printed for the user, not run
[ -n "$BREW" ] || fail "Homebrew is not installed." \
  "Install it with the command on https://brew.sh :" \
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"' \
  "Then open a new Terminal window and run this script again."
"$BREW" --version | head -n 1
# Homebrew's folders on this process's PATH, as a new Terminal would have.
eval "$("$BREW" shellenv)"

step "Checking for git and the Xcode Command Line Tools"
if ! xcode-select -p >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1; then
  fail "The Xcode Command Line Tools are missing (they include git and the C compiler)." \
    "Install them with: xcode-select --install" \
    "Then run this script again."
fi
git --version

step "Checking for Node.js and Rust"
if ! command -v node >/dev/null 2>&1; then
  echo "Installing Node.js with Homebrew"
  brew install node || fail "brew install node did not work." "Run 'brew doctor', fix what it reports, then run this script again."
fi
node --version
if ! command -v rustup >/dev/null 2>&1; then
  if ! brew list --versions rustup >/dev/null 2>&1; then
    echo "Installing rustup (the Rust installer) with Homebrew"
    brew install rustup || fail "brew install rustup did not work." "Run 'brew doctor', fix what it reports, then run this script again."
  fi
  # Homebrew does not link rustup into its bin folder.
  RUSTUP_BIN="$(brew --prefix rustup)/bin"
  export PATH="$RUSTUP_BIN:$PATH"
  RUSTUP_FROM_BREW=1
fi
cd "$REPO"
# Installs the Rust version this folder pins (rust-toolchain.toml). Older
# rustup versions do that on `rustup show` instead.
rustup toolchain install || rustup show || fail "rustup could not install Rust." "Check your internet connection, then run this script again."
cargo --version

step "Installing the app's JavaScript packages (npm ci)"
npm ci || fail "npm ci did not work." "Check your internet connection, then run this script again."

step "Building Hobby Hub (this takes several minutes the first time)"
npm run release || fail "The build did not work." "The lines above say why. Run this script again after fixing it."

step "Done"
echo "Hobby Hub is in ~/Applications/Hobby Hub.app. Open it from Finder or with:"
echo "  open \"\$HOME/Applications/Hobby Hub.app\""
echo
echo "To use the AI features, connect your own Claude:"
echo "  - Claude Code: install it with 'brew install --cask claude-code'"
echo "    (or 'curl -fsSL https://claude.ai/install.sh | bash'), run 'claude' once and sign in."
echo "  - Or add an Anthropic API key in Hobby Hub's Settings (it is kept in the macOS Keychain)."
echo
echo "Later, to update: ./scripts/update.sh"
if [ "${RUSTUP_FROM_BREW:-}" = 1 ]; then
  echo
  echo "Rust activities run cargo in Hobby Hub's terminal. To make it available there, add this"
  echo "line to ~/.zprofile, then open a new Terminal window:"
  echo "  export PATH=\"$(brew --prefix rustup)/bin:\$PATH\""
fi
