#!/usr/bin/env bash
# Prepares an Ubuntu runner for the product tests, as check.yml and bisect.yml run them.
#
# The process-group tests need real cgroups: transient systemd user units with Delegate=yes, as the
# service's own unit has. They make such units only where TTASKS_TEST_USER_UNITS says the user
# manager is the runner's own, never in a person's session (packages/runs/test/stand-ins/service.ts).
# Linger starts the runner user's manager.
#
# nss_wrapper gives a test that installs "for this account" (the daily Linux install) a throwaway
# account of its own (packages/testkit/src/account.ts): no test installs into the runner's home, and
# none can into a person's. On a developer's machine without it, such a test is skipped; here
# TTASKS_REQUIRE_THROWAWAY makes it run, so a missing library fails.
set -euo pipefail
sudo loginctl enable-linger "$USER"
for _ in $(seq 1 100); do
  [ -S "/run/user/$(id -u)/systemd/private" ] && break
  sleep 0.1
done
bash "$(dirname "$0")/apt-install.sh" libnss-wrapper
{
  echo "TTASKS_TEST_USER_UNITS=1"
  echo "TTASKS_REQUIRE_THROWAWAY=1"
} >> "$GITHUB_ENV"
