// The person's home, for a test that checks its output never names it: a generated file, a built
// page, a picture, a stream. Never a place to write, and never given to a process a test starts:
// those get the run's scratch home (scratch-home.ts). The one module of the test kit and the tests
// that may read it (eslint.config.js).
import { homedir } from "node:os";

/** The home of the account the tests run as. */
export const realHome = (): string => homedir();
