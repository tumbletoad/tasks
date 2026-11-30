// A storage worker entry that holds the reply to one write after its COMMIT, as a slow disk or a
// thread not scheduled would: the first request that names the operation kind in HELD_REPLY's
// setting commits, then the worker writes `held` in the setting's folder and answers only once
// the test writes `release` there. Every other request is served as the product's entry serves it.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { loadDriver } from "../src/drivers.ts";
import { serve } from "../src/worker/host.ts";
import type { WorkerConfig } from "../src/worker/protocol.ts";

/** The environment variable that holds the setting, which a worker thread copies at its start. */
export const HELD_REPLY = "TTASKS_TEST_HELD_REPLY";

/** The folder the worker signals in and is released through, and the operation kind it holds. */
export interface HeldReply {
  dir: string;
  kind: string;
}

// Only a thread started by heldReplyWorker has the setting: a test runner's own thread may be a
// worker thread too, and imports this module for its names.
const setting = process.env[HELD_REPLY];
if (parentPort !== null && setting !== undefined) {
  const { dir, kind } = JSON.parse(setting) as HeldReply;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let held = false;
  serve(parentPort, () => loadDriver((workerData as WorkerConfig).driver), {
    faults: {
      write: (point, { request }) => {
        if (held || point !== "after-commit" || !JSON.stringify(request).includes(`"${kind}"`)) {
          return;
        }
        held = true;
        writeFileSync(join(dir, "held"), "");
        while (!existsSync(join(dir, "release"))) Atomics.wait(pause, 0, 0, 5);
      },
    },
  });
}
