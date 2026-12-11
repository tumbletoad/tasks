// The top-level keys of machine.toml, by owner. A closed list: logs name these. Kept
// apart from machine-toml.ts so the log's catalogue can import it without a cycle.
export const SECTIONS = [
  "service",
  "http",
  "ui",
  "updates",
  "backups",
  "log",
  "spaces",
  "terminal",
  "instance",
  "approvals",
  // Background runs' guidelines: how many at once, and for how long.
  "runs",
  // `[setup.managed] paths`, files setup treats as managed by another source.
  "setup",
  // This machine's preferences, by their whole name.
  "preferences",
  "custom_target",
  "override",
  "remote",
  "security",
] as const;
export type Section = (typeof SECTIONS)[number];
