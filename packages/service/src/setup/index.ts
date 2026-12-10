// @ttasks/service/setup: `ttasks setup agents`. The CLI runs it in the
// person's session, with the person's environment, and keeps the agent-home rows through the
// service. Doctor's agent checks read through the same functions.
export * from "./agents.ts";
export * from "./answer.ts";
export * from "./block.ts";
export { unifiedDiff } from "./diff.ts";
export {
  claudeDesktopFolders,
  codexAppEngines,
  codexSharedHome,
  t3Homes,
  t3ProviderInstances,
  type HostsInput,
  type T3ProviderInstance,
  type T3Skip,
} from "./hosts.ts";
export { blockOf, wireOf, type Offer } from "./offers.ts";
export { revokeWithoutService, rowAccess, type RowCall } from "./rows.ts";
export { gitOnPath } from "./managed.ts";
export * from "./print.ts";
export { foundByName, homesReadiness } from "./readiness.ts";
export * from "./run.ts";
export * from "./state.ts";
