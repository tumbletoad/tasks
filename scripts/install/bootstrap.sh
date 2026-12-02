#!/bin/sh
# @@PRODUCT_NAME@@ @@VERSION@@ for Linux, installed for you alone, without root, in one line:
#
#   curl -fsSL https://github.com/@@REPOSITORY@@/releases/latest/download/install.sh | sh
#
# It puts the program in ~/.local/share/@@PRODUCT@@, the command `@@PRODUCT@@` in ~/.local/bin,
# @@PRODUCT_NAME@@ in your app grid, and its service, which starts when you sign in. Your data goes
# to ~/.@@PRODUCT@@, which `@@PRODUCT@@ uninstall` leaves alone.
#
# What this script does, all of it:
#   1. downloads, by this release's exact tag v@@VERSION@@, its installer, its archive for this
#      computer, SHA256SUMS and the two signatures of SHA256SUMS, into a private temporary folder;
#   2. checks the installer against the SHA-256 written below, and stops if it differs;
#   3. runs the installer. It checks the signature of SHA256SUMS against the release keys it pins
#      and the archive against SHA256SUMS before anything from the archive runs, and changes
#      nothing when a check fails;
#   4. opens @@PRODUCT_NAME@@ when there is a display.
# `--source <folder>` takes these files from a folder instead of the release page.
# Everything is in functions that the last line runs: a download cut off before it runs nothing.

PRODUCT='@@PRODUCT@@'
PRODUCT_NAME='@@PRODUCT_NAME@@'
VERSION='@@VERSION@@'
BASE='https://github.com/@@REPOSITORY@@/releases/download/v@@VERSION@@'
INSTALLER='@@INSTALLER@@'
INSTALLER_SHA256='@@INSTALLER_SHA256@@'

# say <colour> <words>: one line of the install on stderr, "<product> install:" in its colour (31
# red for a failure, 33 yellow for a warning) when stderr is a terminal that shows colour.
say() {
  if [ -t 2 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != dumb ]; then
    printf '\033[%sm%s install:\033[39m %s\n' "$1" "$PRODUCT" "$2" >&2
  else
    printf '%s install: %s\n' "$PRODUCT" "$2" >&2
  fi
}

fail() {
  say 31 "$1"
  exit 1
}

# fetch <name>: the release file into the private folder, or the install stops.
fetch() {
  if [ -n "$source_dir" ]; then
    cp -- "$source_dir/$1" "$work/$1" || fail "$1 is not in $source_dir. Nothing was installed."
  elif command -v curl > /dev/null 2>&1; then
    curl -fsSL --proto '=https' --tlsv1.2 -o "$work/$1" "$BASE/$1" ||
      fail "Cannot download $1. Nothing was installed."
  elif command -v wget > /dev/null 2>&1; then
    wget -q --https-only -O "$work/$1" "$BASE/$1" ||
      fail "Cannot download $1. Nothing was installed."
  else
    fail 'This needs curl or wget to download the release. Install one, then run this again.'
  fi
}

main() {
  set -eu
  umask 077
  [ "$(uname -s)" = Linux ] || fail "This installer is for Linux."
  case $(uname -m) in
    x86_64 | amd64) ARCHIVE="$PRODUCT-$VERSION-linux-x64.tar.gz" ;;
    aarch64 | arm64) ARCHIVE="$PRODUCT-$VERSION-linux-arm64.tar.gz" ;;
    *) fail "There is no $PRODUCT_NAME build for this processor ($(uname -m))." ;;
  esac

  source_dir=''
  while [ $# -gt 0 ]; do
    case $1 in
      --source)
        [ $# -ge 2 ] || fail '--source needs a folder.'
        source_dir=$2
        shift 2
        ;;
      *) fail "Unknown argument $1. The only one is --source <folder>." ;;
    esac
  done

  work=$(mktemp -d) || fail 'Cannot make a temporary folder.'
  trap 'rm -rf -- "$work"' EXIT
  trap 'rm -rf -- "$work"; exit 130' INT TERM HUP

  fetch "$INSTALLER"
  [ "$(sha256sum < "$work/$INSTALLER" | cut -d ' ' -f 1)" = "$INSTALLER_SHA256" ] ||
    fail "$INSTALLER is not the installer of this release. Nothing was installed."
  for name in "$ARCHIVE" SHA256SUMS SHA256SUMS.sig SHA256SUMS.sshsig; do fetch "$name"; done

  # The installer reads its questions from the terminal, never from this script's own input,
  # which is the script itself when it is piped into sh.
  if (: < /dev/tty) 2> /dev/null; then
    sh "$work/$INSTALLER" --source "$work" < /dev/tty
  else
    sh "$work/$INSTALLER" --source "$work" < /dev/null
  fi

  command=$(getent passwd "$(id -u)" | cut -d : -f 6)/.local/bin/$PRODUCT
  if [ -z "${@@HOME_VAR@@:-}" ] && [ -x "$command" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    "$command" open < /dev/null || true
  fi
}

main "$@"
