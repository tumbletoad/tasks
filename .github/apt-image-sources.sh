#!/usr/bin/env bash
# Takes the runner image's own packages.microsoft.com source out of `apt-get update`. Nothing we
# install comes from it, and when it answers 403 ("is no longer signed") every update fails before
# a package is read. Ubuntu's sources stay, so a failure of the packages we need still fails.
set -euo pipefail
for file in $(grep -rl 'packages\.microsoft\.com' /etc/apt/sources.list.d/ || true); do
  echo "Leaving the image's apt source out of the update: $file"
  sudo rm -f -- "$file"
done
