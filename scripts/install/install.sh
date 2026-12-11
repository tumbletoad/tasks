#!/bin/sh
# @@PRODUCT_NAME@@ install script for Linux and macOS, version @@VERSION@@.
# Rendered from scripts/install/install.sh by scripts/install/render.ts (@@BUILD_KIND@@ build).
# Do not edit it: the release keys below are what it trusts.
#
# Usage: sh @@INSTALLER@@ --source <folder> [--root <folder>] [--verifier <tool>] [--sample]
#
#   --source <folder>  the release files, in one local folder: @@PRODUCT@@-@@VERSION@@-<platform>.tar.gz,
#                      SHA256SUMS, SHA256SUMS.sig and SHA256SUMS.sshsig.
#   --root <folder>    a separate install's root, an absolute path whose parent folder exists.
#                      Default: $@@HOME_VAR@@. The whole install lives in it: versions/, current,
#                      bin/@@PRODUCT@@, config/, state/, cache/ and home.marker, and nothing outside.
#                      Without either, the daily install for this account: the program in
#                      ~/.local/share/@@PRODUCT@@ (versions/ and current), the command in ~/.local/bin,
#                      the data in ~/.@@PRODUCT@@; the version's own `install --finish` adds the
#                      login service and the app: its desktop entry on Linux; on macOS its copy in
#                      ~/Applications and, for zsh, one PATH line in ~/.zprofile.
#   --verifier <tool>  ssh-keygen or openssl: the tool that checks the signature. Default:
#                      ssh-keygen (OpenSSH 8.1 or later) when it is there, else openssl (3.0 or
#                      later). Each accepts only a signature by a key pinned below.
#   --sample           a test or rehearsal build also makes two spaces to try it on, the test
#                      sample "Sample" and the demo "Maren", in spaces/sample and spaces/maren of
#                      the data, each unless its folder is there already. A release refuses it. A
#                      space cut off halfway (the install killed) leaves a hidden .<folder>.creating-*
#                      folder there, which nothing opens or removes.
#
# What it needs, all part of a usual Linux or macOS: a POSIX sh, uname, id, mkdir, mktemp, cp, mv,
# ln, rm, rmdir, cat, wc, cut, tail, tr, sed, awk, grep, find, sort, cmp, readlink, base64, gzip and
# tar; on Linux also getconf, timeout, getent, flock (util-linux), sha256sum and GNU's find and mv;
# on macOS lockf, stat and shasum; and ssh-keygen or openssl. Each is checked first, with a message
# naming what is missing.
#
# The order is the point. Nothing from the archive is unpacked, run,
# sourced or loaded until the Ed25519 signature of SHA256SUMS verifies against a pinned key and
# the archive's SHA-256 matches its line in SHA256SUMS. Then its entries are checked (plain files
# and folders, relative names without . or .. segments), it is unpacked into a staging folder
# inside the install root, the links manifest.json lists are made (the macOS app's frameworks),
# every file and link is checked against manifest.json, and the folder is renamed
# into versions/. Only then does the new version run: its own version-local launcher runs
# `@@PRODUCT@@ install --finish`, which runs the self-test (doctor's integrity, runtime and candidate
# rows) and, only once that passed, switches `current`. A failure at any point leaves the previous
# install as it was and removes what this run created, and nothing else.

# A clean start: no function a parent shell exported may stand in for a tool or a
# builtin (bash, which is sh on some systems, imports them even in POSIX mode), and no option or
# loader variable may change what GNU tar, gzip, grep or OpenSSL read and write, or what cd prints.
unset -f printf command cd pwd read test [ echo umask readlink uname getconf id mkdir mktemp cp \
  mv ln rm rmdir cat wc cut tail tr sed awk grep find sort timeout cmp flock lockf stat sha256sum \
  shasum sysctl base64 gzip tar ssh ssh-keygen openssl getent 2> /dev/null || true
unset TAR_OPTIONS GZIP GREP_OPTIONS GREP_COLOR GREP_COLORS POSIXLY_CORRECT CDPATH ENV BASH_ENV \
  OPENSSL_CONF OPENSSL_CONF_INCLUDE OPENSSL_MODULES OPENSSL_ENGINES 2> /dev/null || true
set -eu
umask 077
LC_ALL=C
export LC_ALL

PRODUCT='@@PRODUCT@@'
PRODUCT_NAME='@@PRODUCT_NAME@@'
VERSION='@@VERSION@@'
BUILD_KIND='@@BUILD_KIND@@'
# yes for a test or rehearsal build, whose version carries the sample; a release refuses --sample.
SAMPLE_BUILD='@@SAMPLE_BUILD@@'
NAMESPACE="$PRODUCT-release"
# Path length: the Windows launchers' longest path below the root must stay under
# MAX_PATH. The same limit holds here, in bytes, so a root works on both systems alike.
MAX_ROOT=168

# ---- The pinned release keys -------------------------------------------------------------------
# One per line: the current key and, during a rotation, the next one. Written by render.ts from
# packages/service/src/version/release-keys.ts; a release build refuses that file's placeholder.
RELEASE_KEYS='@@RELEASE_KEYS@@'
# -------------------------------------------------------------------------------------------------

NL='
'
work=''
staging=''
target_new=''
marker_new=''
versions_new=''
root_made=''
root_new=''
root=''

# Whether current names this version. The finish puts current back when it fails, so only a crash,
# a signal or Ctrl+C at its question after its switch leaves it so.
current_is_new() {
  [ -L "$root/current" ] && [ "$(readlink -- "$root/current" 2> /dev/null)" = "versions/$VERSION" ]
}

# Whether the root has a current at all, naming any version (a link, even a dangling one).
has_current() {
  [ -e "$root/current" ] || [ -L "$root/current" ]
}

# Removes what this run created, and nothing else: the download and staging folders, a version
# folder it renamed into place, home.marker and versions/ when it made them, and the root when it
# made the root and holds the install lock (then everything in it came from this run; before the
# lock, only while it is still empty). Called on every failure.
# Once the root has a current, it is an install that works, and only the download and staging
# folders go: current names this version (a crash or a signal after the finish's switch), the
# version an earlier install made current, or one an update made current after the finish let go
# of update.lock. An update may also use, meanwhile, a version folder this run renamed into place
# (it takes an equal folder that is there, and holds update.lock, not this
# script's lock), so that folder stays too, verified and unused.
cleanup() {
  if [ -n "$root_new$target_new$marker_new$versions_new" ] && has_current; then
    [ -z "$work" ] || rm -rf -- "$work"
    [ -z "$staging" ] || rm -rf -- "$staging"
    if current_is_new; then
      say 33 "$PRODUCT_NAME $VERSION is installed, but the install stopped before its end."
    fi
  elif [ -n "$root_new" ]; then
    rm -rf -- "$root_new"
  elif [ -n "$root_made" ]; then
    rmdir -- "$root_made" 2> /dev/null || true
  else
    [ -z "$work" ] || rm -rf -- "$work"
    [ -z "$staging" ] || rm -rf -- "$staging"
    [ -z "$target_new" ] || rm -rf -- "$target_new"
    [ -z "$marker_new" ] || rm -f -- "$marker_new"
    [ -z "$versions_new" ] || rmdir -- "$versions_new" 2> /dev/null || true
  fi
  work=''
  staging=''
  target_new=''
  marker_new=''
  versions_new=''
  root_made=''
  root_new=''
}
trap 'cleanup' EXIT
trap 'cleanup; exit 130' INT TERM HUP

# say <colour> <words>: one line of the install on stderr, "<product> install:" in its colour (31
# red for a failure, 33 yellow for a warning) when stderr is a terminal that shows colour.
say() {
  if [ -t 2 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != dumb ]; then
    printf '\033[%sm%s install:\033[39m %s\n' "$1" "$PRODUCT" "$2" >&2
  else
    printf '%s install: %s\n' "$PRODUCT" "$2" >&2
  fi
}

# tell <words>: a step that takes a while, on stderr, ending in an ellipsis.
tell() {
  printf '%s \342\200\246\n' "$1" >&2
}

fail() {
  say 31 "$1"
  cleanup
  exit 1
}

cannot_verify() {
  fail "Cannot verify this download ($1). Stopped before anything from the archive ran."
}

need() {
  for tool in "$@"; do
    command -v "$tool" > /dev/null 2>&1 ||
      fail "This installer needs $tool, which is not installed. Install it, then run the installer again."
  done
}

if [ "$BUILD_KIND" = test ]; then
  say 33 'this installer was made by a test and trusts a throwaway key. Never use it for a real install.'
fi

# ---- Arguments ---------------------------------------------------------------------------------
source_dir=''
root=${@@HOME_VAR@@:-}
verifier=''
sample=''
while [ $# -gt 0 ]; do
  case $1 in
    --sample)
      [ "$SAMPLE_BUILD" = yes ] || fail 'This is a release, which makes no sample space: --sample is for a test or rehearsal build. Nothing was installed.'
      sample=1
      shift
      ;;
    --source | --root | --verifier)
      [ $# -ge 2 ] || fail "$1 needs a value"
      case $1 in
        --source) source_dir=$2 ;;
        --root) root=$2 ;;
        --verifier) verifier=$2 ;;
      esac
      shift 2
      ;;
    *) fail "unknown argument (usage: sh @@INSTALLER@@ --source <folder> [--root <folder>] [--verifier ssh-keygen|openssl] [--sample])" ;;
  esac
done
[ -n "$source_dir" ] || fail '--source <folder> is required: the folder with the release files.'
case $verifier in '' | ssh-keygen | openssl) ;; *) fail '--verifier is ssh-keygen or openssl.' ;; esac

# ---- The keys this script trusts ---------------------------------------------------------------
keys=0
saved_ifs=$IFS
IFS=$NL
set -f
for key in $RELEASE_KEYS; do
  case $key in
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI'*) ;;
    *) fail 'This install script pins no valid release key: it is a template or damaged, not a release. Nothing was installed.' ;;
  esac
  [ ${#key} -eq 80 ] || fail 'This install script pins a damaged release key. Nothing was installed.'
  keys=$((keys + 1))
done
set +f
IFS=$saved_ifs
[ "$keys" -ge 1 ] && [ "$keys" -le 2 ] || fail 'This install script pins no release key. Nothing was installed.'

# ---- The machine -------------------------------------------------------------------------------
need uname id mkdir mktemp cp mv ln rm rmdir cat wc cut tail tr sed awk grep find sort cmp readlink \
  base64 gzip tar
OS=$(uname -s)
case $OS in
  Linux)
    need getconf timeout getent flock sha256sum
    case $(uname -m) in
      x86_64 | amd64) PLATFORM=linux-x64 ;;
      aarch64 | arm64) PLATFORM=linux-arm64 ;;
      *) fail "There is no $PRODUCT_NAME build for this processor ($(uname -m))." ;;
    esac
    case $(getconf GNU_LIBC_VERSION 2> /dev/null || true) in
      'glibc '*) ;;
      *) fail "This build needs glibc. Systems with musl, such as Alpine, are not supported." ;;
    esac
    ;;
  Darwin)
    need lockf stat shasum
    # A shell under Rosetta says x86_64 on Apple silicon; the machine itself says it has arm64.
    if [ "$(uname -m)" != arm64 ] && [ "$(sysctl -n hw.optional.arm64 2> /dev/null || true)" != 1 ]; then
      fail "$PRODUCT_NAME for Mac needs Apple silicon (an M1 or later). This Mac has an Intel processor."
    fi
    PLATFORM=darwin-arm64
    ;;
  *) fail "This installer is for Linux and macOS." ;;
esac
[ "$(id -u)" != 0 ] || fail "Run the installer as yourself, not as root: $PRODUCT_NAME installs per user."
ARCHIVE="$PRODUCT-$VERSION-$PLATFORM.tar.gz"

# ---- The install root --------------------------------------------------------------------------
# No root named: the daily install, in this account's ~/.local/share. The home is the account's in
# the user database, as @@PRODUCT_NAME@@ itself reads it, not $HOME. Its folders above the root are
# made when missing (a new account has no ~/.local yet), as the person's own.
daily=''
if [ -z "$root" ]; then
  if [ "$OS" = Darwin ]; then
    account_home=$(id -P | cut -d : -f 9) || account_home=''
  else
    account_home=$(getent passwd "$(id -u)" | cut -d : -f 6) || account_home=''
  fi
  case $account_home in
    /*) ;;
    *) fail 'This account has no home folder in the user database, so there is no ~/.local/share to install into.' ;;
  esac
  daily=1
  root="$account_home/.local/share/$PRODUCT"
  mkdir -p -- "$account_home/.local/share" || fail "Cannot create $account_home/.local/share."
fi
case $root in
  /*) ;;
  *) fail 'The install root must be an absolute path.' ;;
esac
case $root in
  *"$NL"*) fail 'The install root may not hold a line break.' ;;
esac
while [ "$root" != / ] && [ "${root%/}" != "$root" ]; do root=${root%/}; done
case "$root/" in
  */./* | */../*) fail 'The install root may not hold . or .. as a folder name.' ;;
esac
[ "$root" != / ] || fail 'The install root cannot be / itself.'

# Its length, under the launchers' path limit.
too_long() {
  length=$(printf '%s' "$1" | wc -c | tr -d ' ')
  [ "$length" -gt "$MAX_ROOT" ]
}
too_long "$root" &&
  fail "The install root is $length bytes long. At most $MAX_ROOT are allowed, so every path the launchers use below it stays short enough."

# Safe for code: nothing from the archive may run from, or write
# to, a folder that someone else can change. The root and the folders the install uses in it
# (versions, bin with the stable command, state, config, cache) must be this user's plain folders;
# every folder above the root must belong to this user or to root, because an account that can
# change one could rename the root away after the checks. Neither every user nor a group may write
# any of them, with two exceptions: the person's own private group (umask 002 under user private
# groups), and a sticky folder above the root (/tmp), where nobody can rename or remove what
# another user made. A version folder that is already there is checked whole before it is used
# (step 5). The service holds the same rule (packages/service/src/hub/permissions.ts), and one
# table of cases runs through both (packages/service/test/group-rule.test.ts).

# rule: begin
# own_group <user name> <primary group ID> <primary group's name>: the ID of the person's own
# private group, the one group that may write what the install uses: the primary group, when its
# name is the user's name. Nothing when the names differ or cannot be read.
own_group() {
  if [ -n "$1" ] && [ "$1" = "$3" ]; then printf '%s' "$2"; fi
}
# judge <whose> <owner UID> <group ID> <mode in octal>: what lets someone else change a folder with
# these facts, and the chmod that takes it away: "other_owner -", "world_writable o-w" (go-w when a
# group that is not the person's may write too) or "group_writable g-w"; nothing when no one else
# can. <whose> is `mine`, a folder the install uses, which must be this user's, or `above`, a folder
# above the root, which may be root's too and may be open to all when it is sticky. Reads $me and
# $own_gid.
judge() {
  if [ "$2" != "$me" ] && { [ "$1" != above ] || [ "$2" != 0 ]; }; then
    echo 'other_owner -'
    return 0
  fi
  bits=$((0$4))
  [ "$1" != above ] || [ $((bits & 01000)) -eq 0 ] || return 0
  group=''
  if [ $((bits & 020)) -ne 0 ] && [ "$3" != "$own_gid" ]; then group=g; fi
  if [ $((bits & 02)) -ne 0 ]; then
    echo "world_writable ${group}o-w"
  elif [ -n "$group" ]; then
    echo 'group_writable g-w'
  fi
  return 0
}
# rule: end

me=$(id -u)
# bounded <command>...: the command, ended after 5 s where timeout is there (Linux, where a question
# may go to a slow directory service).
bounded() {
  if command -v timeout > /dev/null 2>&1; then timeout -k 1 5 "$@"; else "$@"; fi
}
# facts <path>: "<owner UID> <group ID> <mode in octal>" of the path itself, never what a link names.
facts() {
  if [ "$OS" = Darwin ]; then
    stat -f '%u %g %Mp%Lp' "$1"
  else
    find "$1" -prune -printf '%U %G %m\n'
  fi
}
# group_name <path>: the name of the path's group, which may be a directory service's question.
group_name() {
  if [ "$OS" = Darwin ]; then
    stat -f '%Sg' "$1"
  else
    timeout -k 1 5 find "$1" -prune -printf '%g\n'
  fi
}
# read_own_group: sets own_gid (own_group) once, and only when a folder's group may write it. The
# person's private group is their account's primary group, asked by their user name: not this
# shell's group, which newgrp or sg changes for a while. Each question may go to a directory
# service, so each gets 5 s; one that fails leaves no group of the person's own.
own_gid=''
own_read=''
read_own_group() {
  [ -z "$own_read" ] || return 0
  own_read=1
  user_name=$(bounded id -un 2> /dev/null) || user_name=''
  [ -n "$user_name" ] || return 0
  primary_gid=$(bounded id -g -- "$user_name" 2> /dev/null) || primary_gid=''
  case $primary_gid in '' | *[!0-9]*) return 0 ;; esac
  primary_name=$(bounded id -gn -- "$user_name" 2> /dev/null) || primary_name=''
  own_gid=$(own_group "$user_name" "$primary_gid" "$primary_name")
}

# A path as a person pastes it into a shell: as it is when it holds only plain characters, else in
# single quotes. A root holds no line break, so neither does a folder on its way.
pasted() {
  case $1 in
    *[!A-Za-z0-9_./+-]*) printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")" ;;
    *) printf '%s' "$1" ;;
  esac
}

# check_folder <path> <whose> <what>: fails when someone else could change the folder, naming it
# (<what> says which folder it is), its group, and the one command that fixes it. Only the folder's
# owner can run that command, so a folder of root's above the root gets none.
check_folder() {
  facts=$(facts "$1" 2> /dev/null) || facts=''
  case $facts in
    '' | *[!0-9' ']*) fail "Cannot look at $1, $3. Nothing was installed." ;;
  esac
  owner=${facts%% *}
  rest=${facts#* }
  gid=${rest%% *}
  [ $((0${rest#* } & 020)) -eq 0 ] || read_own_group
  verdict=$(judge "$2" "$owner" "$gid" "${rest#* }")
  [ -n "$verdict" ] || return 0
  if [ "$owner" = "$me" ]; then
    fix="To fix it, run: chmod ${verdict#* } $(pasted "$1")"
  else
    fix='Choose an install root among your own folders.'
  fi
  case ${verdict%% *} in
    other_owner) fail "$1, $3, belongs to another user, so nothing was installed. $fix" ;;
    world_writable) fail "Every user on this machine can change $1, $3, so nothing was installed. $fix" ;;
    *)
      name=$(group_name "$1" 2> /dev/null) || name=''
      case $name in '' | *[!0-9]*) ;; *) name='' ;; esac
      fail "The members of the group ${name:-with ID $gid} can change $1, $3, not only you, so nothing was installed. $fix"
      ;;
  esac
}

# tree_unsafe <folder>: what lets someone else change a file or folder in it, by the rule; nothing
# when no one else can. On Linux a link has every bit, so it counts too (a version folder there has
# none). The macOS app's links are judged by their folders, the only way to change a link there, and
# checked against manifest.json with the files.
tree_unsafe() {
  [ -z "$(find "$1" ! -type l -perm -0020 -print -quit)" ] || read_own_group
  if [ "$OS" = Darwin ]; then
    find "$1" ! -type l -exec stat -f '%u %g %Mp%Lp' {} +
  else
    find "$1" -printf '%U %G %m\n'
  fi | sort -u | while read -r owner gid mode; do
    judge mine "$owner" "$gid" "$mode"
  done
}

check_safe() {
  check_folder "$1" mine 'the install root'
  for inner in "$1/versions" "$1/bin" "$1/state" "$1/config" "$1/cache"; do
    if [ -e "$inner" ] || [ -L "$inner" ]; then
      [ -d "$inner" ] && [ ! -L "$inner" ] || fail "$inner is not a plain folder. Nothing was installed."
      check_folder "$inner" mine 'a folder the install uses'
    fi
  done
  # What the new version writes while it installs, deeper down: the candidate's checks in
  # state/tmp, its compile cache in cache, the receipt and update.lock. A link there would take
  # those writes out of the root.
  for inner in "$1/state/tmp" "$1/cache"; do
    if [ -e "$inner" ] || [ -L "$inner" ]; then
      [ -d "$inner" ] && [ ! -L "$inner" ] || fail "$inner is not a plain folder. Nothing was installed."
      [ -z "$(find "$inner" -type l -print)" ] ||
        fail "$inner holds a link, which would take the install's writes out of the root. Nothing was installed."
    fi
  done
  for inner in "$1/state/install.json" "$1/state/update.lock"; do
    [ ! -L "$inner" ] || fail "$inner is a link. Nothing was installed."
  done
  above=${1%/*}
  while :; do
    [ -n "$above" ] || above=/
    check_folder "$above" above 'a folder above the install root'
    [ "$above" != / ] || break
    above=${above%/*}
  done
}

parent=${root%/*}
[ -n "$parent" ] || parent=/
if [ ! -e "$root" ] && [ ! -L "$root" ]; then
  [ -d "$parent" ] || fail "The install root's parent folder $parent does not exist. Create it first."
  mkdir -- "$root" || fail "Cannot create the install root $root."
  root_made=$root
fi
[ -d "$root" ] && [ ! -L "$root" ] || fail "The install root $root is not a folder (or is a link). Nothing was installed."
# From here on the root is its real path, as the launchers resolve it (readlink -f) and the install
# ID is computed from it. Its length and the folders above it are checked again.
real=$(cd -- "$root" && pwd -P) || fail "Cannot read the install root $root."
if [ "$real" != "$root" ]; then
  [ -z "$root_made" ] || root_made=$real
  root=$real
  too_long "$root" &&
    fail "The install root's real path is $length bytes long. At most $MAX_ROOT are allowed."
fi

# One install into a root at a time, from here to the end of the clean-up (an update holds
# update.lock for a whole install; a script cannot take a SQLite lock). A lock on the root folder
# itself (flock, or lockf on macOS), held by this script's descriptor 9, which the system lets go
# when this script ends, however it ends. Only while it holds the lock may a failure remove the root
# it made: until then another install may be using it.
exec 9< "$root" || fail "Cannot open the install root $root."
if [ "$OS" = Darwin ]; then
  lock_root() { lockf -s -t 0 9; }
else
  lock_root() { flock -n 9; }
fi
if ! lock_root; then
  root_made=''
  fail "Another install into $root is running. Run the installer again once it has finished."
fi
# A root this run made stays its own only while it is still empty: between the mkdir and the lock
# another install may have taken it, installed and let go.
if [ -n "$root_made" ] && [ -n "$(find "$root" -mindepth 1 -maxdepth 1 -print)" ]; then
  root_made=''
fi
root_new=$root_made
root_made=''
check_safe "$root"
versions="$root/versions"
target="$versions/$VERSION"

# ---- 1. A private copy of the release files: what is verified is what gets unpacked ------------
# The checks, the unpacking and the self-test take some seconds: the person hears so first.
tell "Installing $PRODUCT_NAME $VERSION"
[ -d "$source_dir" ] || cannot_verify "the folder $source_dir does not exist"
if [ ! -d "$versions" ]; then
  mkdir -- "$versions" || fail "Cannot create $versions."
  versions_new=$versions
fi
work=$(mktemp -d "$versions/.download-XXXXXXXX") || fail "Cannot create a folder in $versions."
for name in "$ARCHIVE" SHA256SUMS SHA256SUMS.sig SHA256SUMS.sshsig; do
  if [ -f "$source_dir/$name" ]; then
    cp -- "$source_dir/$name" "$work/$name" || cannot_verify "$name cannot be read"
  fi
done
[ -f "$work/SHA256SUMS" ] || cannot_verify 'SHA256SUMS is missing'
[ -f "$work/$ARCHIVE" ] || cannot_verify "$ARCHIVE is missing"

# ---- 2. The signature of SHA256SUMS, by a pinned key ---------------------------------------------
keygen_can_verify() {
  # ssh-keygen -Y came with OpenSSH 8.1. ssh -V names the version of the same package.
  command -v ssh-keygen > /dev/null 2>&1 || return 1
  openssh=$(ssh -V 2>&1) || return 0
  case $openssh in
    OpenSSH_[1-7].* | OpenSSH_8.0*) return 1 ;;
  esac
  return 0
}
# OpenSSL 3.0 checks an Ed25519 signature; LibreSSL (macOS's own openssl) and older OpenSSL do not.
openssl_can_verify() {
  command -v openssl > /dev/null 2>&1 || return 1
  case $(openssl version 2> /dev/null) in
    'OpenSSL '[3-9].* | 'OpenSSL '[1-9][0-9].*) return 0 ;;
  esac
  return 1
}
if [ -z "$verifier" ]; then
  if keygen_can_verify; then
    verifier=ssh-keygen
  elif openssl_can_verify; then
    verifier=openssl
  else
    fail "This installer checks the download's signature with ssh-keygen (OpenSSH 8.1 or later) or OpenSSL 3.0 or later, and finds neither here. Install openssh-client, then run the installer again. Nothing was installed."
  fi
fi
need "$verifier"
if [ "$verifier" = openssl ] && ! openssl_can_verify; then
  fail "--verifier openssl needs OpenSSL 3.0 or later, and this openssl is $(openssl version 2> /dev/null || echo 'of unknown version'). Run the installer with --verifier ssh-keygen, or without --verifier. Nothing was installed."
fi

verify_with_ssh_keygen() {
  [ -f "$work/SHA256SUMS.sshsig" ] || cannot_verify 'SHA256SUMS.sshsig is missing'
  printf '%s\n' "$RELEASE_KEYS" | while IFS= read -r line; do
    printf '%s namespaces="%s" %s\n' "$NAMESPACE" "$NAMESPACE" "$line"
  done > "$work/allowed_signers"
  if ! verdict=$(ssh-keygen -Y verify -f "$work/allowed_signers" -I "$NAMESPACE" -n "$NAMESPACE" \
    -s "$work/SHA256SUMS.sshsig" < "$work/SHA256SUMS" 2>&1); then
    printf '%s\n' "$verdict" >&2
    cannot_verify 'the signature of SHA256SUMS does not verify (ssh-keygen)'
  fi
}

verify_with_openssl() {
  [ -f "$work/SHA256SUMS.sig" ] || cannot_verify 'SHA256SUMS.sig is missing'
  [ "$(wc -c < "$work/SHA256SUMS.sig" | tr -d ' ')" -eq 64 ] ||
    cannot_verify 'the signature of SHA256SUMS does not verify (openssl): SHA256SUMS.sig is not an Ed25519 signature'
  verified=no
  n=0
  saved_ifs=$IFS
  IFS=$NL
  set -f
  for line in $RELEASE_KEYS; do
    n=$((n + 1))
    # The key's 32 bytes, from the end of its OpenSSH blob, behind the fixed DER prefix of an
    # Ed25519 SubjectPublicKeyInfo (RFC 8410): a PEM public key for openssl.
    {
      printf -- '-----BEGIN PUBLIC KEY-----\n'
      {
        printf '\060\052\060\005\006\003\053\145\160\003\041\000'
        printf '%s' "${line#ssh-ed25519 }" | base64 -d | tail -c 32
      } | base64 | tr -d '\n'
      printf -- '\n-----END PUBLIC KEY-----\n'
    } > "$work/key-$n.pem"
    if openssl pkeyutl -verify -pubin -inkey "$work/key-$n.pem" -rawin -in "$work/SHA256SUMS" \
      -sigfile "$work/SHA256SUMS.sig" > /dev/null 2>&1; then
      verified=yes
    fi
  done
  set +f
  IFS=$saved_ifs
  [ "$verified" = yes ] || cannot_verify 'the signature of SHA256SUMS does not verify (openssl)'
}

case $verifier in
  ssh-keygen) verify_with_ssh_keygen ;;
  openssl) verify_with_openssl ;;
esac

# ---- 3. The archive's SHA-256 against its one line in the signed SHA256SUMS -------------------
# sha256 [-c]: sha256sum's output and check, from shasum on macOS.
sha256() {
  if [ "$OS" = Darwin ]; then shasum -a 256 "$@"; else sha256sum "$@"; fi
}
expected=$(awk -v name="$ARCHIVE" '
  NF == 2 && ($2 == name || $2 == ("*" name)) { print $1; n++ }
  END { if (n != 1) exit 1 }' "$work/SHA256SUMS") ||
  cannot_verify "SHA256SUMS does not list $ARCHIVE exactly once"
case $expected in
  *[!0-9a-f]* | '') cannot_verify 'SHA256SUMS holds a malformed digest' ;;
esac
[ ${#expected} -eq 64 ] || cannot_verify 'SHA256SUMS holds a malformed digest'
actual=$(sha256 < "$work/$ARCHIVE" | cut -d ' ' -f 1)
[ "$actual" = "$expected" ] || cannot_verify "$ARCHIVE does not match SHA256SUMS"

# ---- 4. The archive's entries, then unpacking into a staging folder in the root ----------------
# The archive is authentic now; these checks keep even a signed archive inside its folder. Every
# entry must be a plain file or folder (no link, hard link or device) with a relative name of
# plain segments, none of them . or .., as manifest.json's paths are: words of letters, digits and
# ._()- with single spaces between them (the macOS app's helpers are `TTasks Helper (GPU).app`).
WORD='[A-Za-z0-9._()-]+( [A-Za-z0-9._()-]+)*'
SAFE_PATH="^$WORD(/$WORD)*\$"
DOT_SEGMENT='(^|/)\.\.?(/|$)'
tar -tzf "$work/$ARCHIVE" > "$work/names" 2> /dev/null || fail 'The archive cannot be read.'
tar -tvzf "$work/$ARCHIVE" > "$work/entries" 2> /dev/null || fail 'The archive cannot be read.'
[ "$(wc -l < "$work/names")" -eq "$(wc -l < "$work/entries")" ] ||
  fail 'The archive lists its entries inconsistently. Nothing was unpacked.'
if grep -qv '^[-d]' "$work/entries"; then
  fail 'The archive holds an entry that is not a plain file or folder (a link or a device). Nothing was unpacked.'
fi
if sed 's,/$,,' "$work/names" | grep -Evq "$SAFE_PATH" ||
  grep -Eq "$DOT_SEGMENT" "$work/names"; then
  fail 'The archive holds a name that could leave its folder. Nothing was unpacked.'
fi
staging=$(mktemp -d "$versions/.staging-XXXXXXXX") || fail "Cannot create a folder in $versions."
tar -xzf "$work/$ARCHIVE" -C "$staging" --no-same-owner --no-same-permissions ||
  fail 'The archive cannot be unpacked.'

# manifest.json lists its files as one `"<path>": "<hex>"` line each in its "files" object, and
# its links, when it has any, as one `"<path>": "<target>"` line each in its "links" object, which
# comes last (folder.ts in packages/service/src/version owns the format). section <manifest> <name>
# prints the lines of one of the two.
section() {
  sed -n "/^  \"$2\": {\$/,/^  }/p" "$1"
}

# links_of <manifest>: its links, one `<path>|<target>` line each, only when every path and target
# is a manifest path: a target is read from the link's own folder, so it only goes down. Fails
# otherwise.
links_of() {
  section "$1" links | sed -n '2,$p' | sed '$d' > "$work/links.json"
  sed -n 's/^    "\([^"]*\)": "\([^"]*\)",\{0,1\}$/\1|\2/p' "$work/links.json" > "$work/links"
  [ "$(wc -l < "$work/links")" -eq "$(wc -l < "$work/links.json")" ] || return 1
  if tr '|' '\n' < "$work/links" | grep -Evq "$SAFE_PATH" ||
    tr '|' '\n' < "$work/links" | grep -Eq "$DOT_SEGMENT"; then
    return 1
  fi
  cat "$work/links"
}

# Makes the links of the staged folder's manifest.json, with the folders they sit in. The staged
# folder holds only the archive's plain files and folders, so a path that is taken stops it.
place_links() {
  links_of "$staging/manifest.json" > "$work/placing" || return 1
  while IFS='|' read -r path to; do
    case $path in */*) mkdir -p -- "$staging/${path%/*}" || return 1 ;; esac
    ln -s -- "$to" "$staging/$path" || return 1
  done < "$work/placing"
}

# Checks folder $1 against the manifest $2: its format, product, version and platform, every file
# in $1 but its own manifest.json listed with its SHA-256, every link with its target, and nothing
# else in it: no device or pipe.
verify_folder() {
  dir=$1
  manifest=$2
  [ -f "$manifest" ] && [ ! -L "$manifest" ] || return 1
  grep -Fqx '  "format": 1,' "$manifest" || return 1
  grep -Fqx "  \"name\": \"$PRODUCT\"," "$manifest" || return 1
  grep -Fqx "  \"version\": \"$VERSION\"," "$manifest" || return 1
  grep -Fqx "  \"platform\": \"$PLATFORM\"," "$manifest" || return 1
  section "$manifest" files |
    sed -n 's/^    "\([A-Za-z0-9._()/ -]*\)": "\([0-9a-f]\{64\}\)",\{0,1\}$/\2  .\/\1/p' \
      > "$work/files.sha256"
  listed=$(wc -l < "$work/files.sha256")
  present=$(cd -- "$dir" && find . -type f ! -path ./manifest.json | wc -l)
  links_of "$manifest" > "$work/listed-links" || return 1
  linked=$(cd -- "$dir" && find . -type l | wc -l)
  others=$(cd -- "$dir" && find . ! -type f ! -type d ! -type l | wc -l)
  [ "$listed" -gt 0 ] && [ "$listed" -eq "$present" ] && [ "$others" -eq 0 ] || return 1
  [ "$(wc -l < "$work/listed-links")" -eq "$linked" ] || return 1
  while IFS='|' read -r path to; do
    [ -L "$dir/$path" ] && [ "$(readlink -- "$dir/$path")" = "$to" ] || return 1
  done < "$work/listed-links"
  (cd -- "$dir" && sha256 -c --strict --quiet "$work/files.sha256") > /dev/null 2>&1
}

place_links ||
  fail 'The links manifest.json lists cannot be made. Nothing from the archive ran.'
verify_folder "$staging" "$staging/manifest.json" ||
  fail 'The unpacked files do not match manifest.json. Nothing from them ran.'

# ---- 5. Into versions/<version> ------------------------------------------------------------------
if [ -e "$target" ] || [ -L "$target" ]; then
  # The same version is already there. It runs only if it is exactly this signed
  # release: a plain folder that only this user can change, all through (checked before its files
  # are, so none can change after), its manifest.json byte for byte the staged one, every file
  # checked against that. Otherwise it is left as it is: a running TTasks may use it.
  if [ -L "$target" ] || [ ! -d "$target" ]; then
    problem='it is a link or not a folder'
  elif [ -n "$(tree_unsafe "$target")" ]; then
    problem='another user can change something in it'
  elif ! cmp -s "$staging/manifest.json" "$target/manifest.json" 2> /dev/null; then
    problem='its manifest.json is not the signed one'
  elif ! verify_folder "$target" "$staging/manifest.json"; then
    problem='its files do not match the signed manifest'
  else
    problem=''
  fi
  [ -z "$problem" ] ||
    fail "versions/$VERSION already exists but is not this signed release: $problem. It was left as it is and nothing in it ran. Stop $PRODUCT_NAME if it runs from that folder, move the folder out of $versions, and run the installer again."
  rm -rf -- "$staging"
else
  # GNU's -T never moves the staged folder into a folder that appeared meanwhile; macOS's mv has
  # no -T, and there only an update of this root could make one.
  if [ "$OS" = Darwin ]; then
    mv -- "$staging" "$target" || fail "Cannot move the new version into $target."
  else
    mv -T -- "$staging" "$target" || fail "Cannot move the new version into $target."
  fi
  target_new=$target
fi
staging=''
rm -rf -- "$work"
work=''

# ---- 6. home.marker: the launchers set @@HOME_VAR@@ to a separate install's root ----------------
if [ -z "$daily" ] && [ ! -e "$root/home.marker" ]; then
  : > "$root/home.marker" || fail "Cannot write $root/home.marker."
  marker_new="$root/home.marker"
fi

# ---- 7. The new version's own launcher: self-test, then current ----------------------------------
set -- install --finish
[ -z "$root_new" ] || set -- "$@" --created .
[ -z "$versions_new" ] || set -- "$@" --created versions
[ -z "$target_new" ] || set -- "$@" --created "versions/$VERSION"
[ -z "$marker_new" ] || set -- "$@" --created home.marker
[ -z "$sample" ] || set -- "$@" --sample
code=0
"$target/bin/$PRODUCT" "$@" 9<&- || code=$?
# A finish that stopped after its switch (Ctrl+C at its question whether to restart the service)
# has installed this version all the same.
[ "$code" -eq 0 ] || current_is_new ||
  fail "The new version did not finish the install (exit $code): see above."
# Done: nothing of this run is removed any more.
target_new=''
marker_new=''
versions_new=''
root_new=''
if [ "$code" -ne 0 ]; then
  say 33 "$PRODUCT_NAME $VERSION is installed, but the install stopped before its end (exit $code): see above."
  exit "$code"
fi
