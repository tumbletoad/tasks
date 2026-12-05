// Imported by Vitest's setup (setup.ts), Playwright's config and the test-ID check, so every process
// a test starts inherits it. macOS's own temporary folder (/var/folders/…/T/) is a link of about 60
// bytes, which leaves a test's service too little of the 100 its socket path may hold. /private/tmp
// is short and already canonical, as /tmp is on Linux; a folder in it that a caller chose stays.
const SHORT = "/private/tmp";
const given = process.env["TMPDIR"] ?? "";
if (process.platform === "darwin" && given !== SHORT && !given.startsWith(`${SHORT}/`)) {
  process.env["TMPDIR"] = SHORT;
}
