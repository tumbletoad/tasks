// What an administrator runs once so TTasks's window may use Chromium's sandbox on a system whose
// AppArmor refuses user namespaces to unconfined apps (stock Ubuntu 24.04): Ubuntu's own form for
// such an app, for the window of every person's install under /home. The page shows it; the CI
// smoke (tests/desktop/smoke.ts) runs it and then needs the window to start with its sandbox.
import { PRODUCT_ID } from "@ttasks/brand";

export const APPARMOR_COMMANDS = [
  `sudo tee /etc/apparmor.d/${PRODUCT_ID} > /dev/null <<'END'`,
  "abi <abi/4.0>,",
  "include <tunables/global>",
  "",
  `profile ${PRODUCT_ID} /home/*/.local/share/${PRODUCT_ID}/versions/*/app/${PRODUCT_ID}-app flags=(unconfined) {`,
  "  userns,",
  "}",
  "END",
  `sudo apparmor_parser -r /etc/apparmor.d/${PRODUCT_ID}`,
].join("\n");
