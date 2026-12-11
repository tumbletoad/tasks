#!/bin/sh
# @@PRODUCT_NAME@@ @@VERSION@@ for Linux and macOS, installed for you alone, without root, in one line:
#
#   curl -fsSL @@BASE_TEXT@@/install.sh | sh
#
# It puts the program in ~/.local/share/@@PRODUCT@@, the command `@@PRODUCT@@` in ~/.local/bin,
# @@PRODUCT_NAME@@ in your app menu (Linux) or in ~/Applications (macOS), and its service, which
# starts when you sign in. Your data goes to ~/.@@PRODUCT@@, which `@@PRODUCT@@ uninstall` leaves
# alone.
#
# What this script does, all of it:
#   1. downloads, by this release's exact tag v@@VERSION@@, its installer, its archive for this
#      computer, SHA256SUMS and the two signatures of SHA256SUMS, into a private temporary folder;
#   2. checks the installer against the SHA-256 written below, and stops if it differs;
#   3. runs the installer. It checks the signature of SHA256SUMS against the release keys it pins
#      and the archive against SHA256SUMS before anything from the archive runs, and changes
#      nothing when a check fails. A first install ends with @@PRODUCT_NAME@@ open in its window
#      when there is a display.
# `--source <folder>` takes these files from a folder instead of downloading them. `--sample`, for a
# test or rehearsal build (`| sh -s -- --sample`), also makes a test sample and a demo to try it on.
# Everything is in functions that the last line runs: a download cut off before it runs nothing.

PRODUCT='@@PRODUCT@@'
PRODUCT_NAME='@@PRODUCT_NAME@@'
VERSION='@@VERSION@@'
BASE='@@BASE_TEXT@@'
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

# tell <words>: a step that takes a while, on stderr, ending in an ellipsis.
tell() {
  printf '%s \342\200\246\n' "$1" >&2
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
  case $(uname -s) in
    Linux)
      case $(uname -m) in
        x86_64 | amd64) ARCHIVE="$PRODUCT-$VERSION-linux-x64.tar.gz" ;;
        aarch64 | arm64) ARCHIVE="$PRODUCT-$VERSION-linux-arm64.tar.gz" ;;
        *) fail "There is no $PRODUCT_NAME build for this processor ($(uname -m))." ;;
      esac
      ;;
    Darwin)
      # A shell under Rosetta says x86_64 on Apple silicon; the machine itself says it has arm64.
      if [ "$(uname -m)" != arm64 ] && [ "$(sysctl -n hw.optional.arm64 2> /dev/null || true)" != 1 ]; then
        fail "$PRODUCT_NAME for Mac needs Apple silicon (an M1 or later). This Mac has an Intel processor."
      fi
      ARCHIVE="$PRODUCT-$VERSION-darwin-arm64.tar.gz"
      ;;
    *) fail "This installer is for Linux and macOS." ;;
  esac

  source_dir=''
  sample=''
  while [ $# -gt 0 ]; do
    case $1 in
      --source)
        [ $# -ge 2 ] || fail '--source needs a folder.'
        source_dir=$2
        shift 2
        ;;
      --sample)
        sample=1
        shift
        ;;
      *) fail "Unknown argument $1. The arguments are --source <folder> and --sample." ;;
    esac
  done

  work=$(mktemp -d) || fail 'Cannot make a temporary folder.'
  trap 'rm -rf -- "$work"' EXIT
  trap 'rm -rf -- "$work"; exit 130' INT TERM HUP

  [ -n "$source_dir" ] || tell "Downloading $PRODUCT_NAME $VERSION"
  fetch "$INSTALLER"
  if command -v sha256sum > /dev/null 2>&1; then
    digest=$(sha256sum < "$work/$INSTALLER")
  else
    digest=$(shasum -a 256 < "$work/$INSTALLER")
  fi
  [ "${digest%% *}" = "$INSTALLER_SHA256" ] ||
    fail "$INSTALLER is not the installer of this release. Nothing was installed."
  for name in "$ARCHIVE" SHA256SUMS SHA256SUMS.sig SHA256SUMS.sshsig; do fetch "$name"; done

  set -- --source "$work"
  [ -z "$sample" ] || set -- "$@" --sample
  # The installer reads its questions from the terminal, never from this script's own input,
  # which is the script itself when it is piped into sh.
  if (: < /dev/tty) 2> /dev/null; then
    sh "$work/$INSTALLER" "$@" < /dev/tty
  else
    sh "$work/$INSTALLER" "$@" < /dev/null
  fi
}

main "$@"
