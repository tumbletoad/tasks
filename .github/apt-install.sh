#!/usr/bin/env bash
# Installs Ubuntu packages for a workflow step. A mirror in the middle of a sync answers
# `apt-get update` with a file of the wrong size for a minute or so: the package list is fetched
# again after a pause, up to four times. A step that still cannot install fails here, with apt's
# own words, before anything that needs the packages runs.
#
# Usage: apt-install.sh <package>...
set -euo pipefail
bash "$(dirname "$0")/apt-image-sources.sh"
for try in 1 2 3 4; do
  if sudo apt-get update -qq; then break; fi
  if [ "$try" -eq 4 ]; then
    echo "apt-get update failed 4 times: the packages ($*) were not installed." >&2
    exit 1
  fi
  echo "apt-get update failed (try $try of 4); trying again in 15 s." >&2
  sleep 15
done
sudo apt-get install -y -qq "$@"
