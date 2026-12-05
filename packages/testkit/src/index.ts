// @ttasks/testkit: fixture generators and the sample space. Private, and imported only by
// tests and scripts (the dependency rules). Fixture text only.
export { digestSpace } from "./digest.ts";
export { CAN_HOLD_FILES, holdFile } from "./hold.ts";
export { posixProcesses, processesWith, type ListedProcess } from "./processes.ts";
export { testEnv } from "./env.ts";
export { NO_MONITOR } from "./no-monitor.ts";
export { layoutTestInstall, type TestInstall } from "./install.ts";
export {
  checkedDriver,
  DEFAULT_SEED,
  DEFAULT_TASKS,
  MAX_TASKS,
  MIRA,
  type MiraOptions,
  type SeededSpace,
} from "./mira.ts";
export { seedMira } from "./mira-tree.ts";
export { Rng } from "./rng.ts";
export {
  FAKE_AGENT,
  FAKE_CLI_AGENT,
  FAKE_CLIPBOARD,
  FAKE_SHELL,
  FAKE_SYSTEMD_RUN,
  FAKE_TERMINAL,
  FAKE_TTAM,
  FakeSpawner,
  fakeTtam,
  interactiveAgentArgv,
  readJsonLines,
  TTAM_CONVERSATIONS,
  ttamAgent,
  ttamHome,
  ttamPath,
  type FakeSpawnerOptions,
  type FakeSpawnRequest,
  type CliAgentReport,
  type InteractiveAgentReport,
  type SpawnRecord,
} from "./fakes/index.ts";
export {
  createLaunchSpace,
  LAUNCH_MACHINE,
  openLaunchSpace,
  openLaunchSpaceAt,
  openLaunchSpaceInWorker,
  type LaunchSpace,
  type LaunchSpaceFolder,
  type WorkerLaunchSpace,
} from "./launch-space.ts";
/**
 * Storage's copies of the launch rules, which the launch package's tests compare with its own:
 * launch code never imports storage, and the writer checks the same rules again.
 */
export {
  isLaunchRef as storageIsLaunchRef,
  LAUNCH_EDGES as STORAGE_LAUNCH_EDGES,
  LAUNCH_EVIDENCE_FIELDS as STORAGE_LAUNCH_EVIDENCE_FIELDS,
  LAUNCH_EVIDENCE_ID as STORAGE_LAUNCH_EVIDENCE_ID,
  LAUNCH_FAIL_REASONS as STORAGE_LAUNCH_FAIL_REASONS,
  LAUNCH_STATES as STORAGE_LAUNCH_STATES,
  LAUNCH_UNKNOWN_REASONS as STORAGE_LAUNCH_UNKNOWN_REASONS,
  OPEN_LAUNCH_STATES as STORAGE_OPEN_LAUNCH_STATES,
  OPEN_SETS as STORAGE_OPEN_SETS,
} from "@ttasks/storage";
/** Storage's normalisation of a stored text, which the launch package's tests compare with its own. */
export { normaliseStored as storageNormaliseText } from "@ttasks/storage";
