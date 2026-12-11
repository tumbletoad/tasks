// @ttasks/testkit: fixture generators and fakes. Private, and imported only by tests and scripts
// (the dependency rules). Fixture text only.
export { digestSpace } from "./digest.ts";
export { CAN_HOLD_FILES, holdFile } from "./hold.ts";
export { posixProcesses, processesWith } from "./processes.ts";
export { testEnv } from "./env.ts";
export { layoutTestInstall, type TestInstall } from "./install.ts";
export { checkedDriver } from "./driver.ts";
export {
  FAKE_CLI_AGENT,
  FAKE_CLIPBOARD,
  FAKE_SHELL,
  FAKE_SYSTEMD_RUN,
  FAKE_TERMINAL,
  FakeSpawner,
  fakeTtam,
  interactiveAgentArgv,
  readJsonLines,
  TTAM_CONVERSATIONS,
  ttamAgent,
  ttamHome,
  ttamHomeId,
  ttamPath,
  type CliAgentReport,
  type InteractiveAgentReport,
} from "./fakes/index.ts";
export {
  createLaunchSpace,
  openLaunchSpace,
  openLaunchSpaceAt,
  openLaunchSpaceInWorker,
  type LaunchSpace,
  type LaunchSpaceFolder,
  type WorkerLaunchSpace,
} from "./launch-space.ts";
/** Storage's normalisation of a stored text, which the launch package's tests compare with its own. */
export { normaliseStored as storageNormaliseText } from "@ttasks/storage";
