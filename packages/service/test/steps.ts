// The work a service's storage does, counted: a storage worker whose statements add their SQLite
// steps to one total (steps-worker.ts), and the question for that total. Each test file runs in a
// process of its own, so one channel name serves every file. Tests only.
import { basename, dirname } from "node:path";
import { BroadcastChannel } from "node:worker_threads";
import { DEFAULT_DRIVER, StorageWorker } from "@ttasks/storage";

export const STEPS = "ttasks-test-steps";
/** What the test asks on the channel. */
export const STEPS_QUESTION = "steps";

/** A storage worker that counts its steps, for `spaceOptions.startWorker`. */
export const countingWorker = (): Promise<StorageWorker> =>
  StorageWorker.start({
    driver: DEFAULT_DRIVER,
    entry: new URL("./steps-worker.ts", import.meta.url),
  });

/** A counting worker's answer: its steps so far, and the files it holds open. */
export interface Counted {
  readonly total: number;
  readonly files: readonly (string | undefined)[];
}

/** The steps so far of the counting worker that holds the space in folder `name` open. */
export function stepsSoFar(name: string): Promise<number> {
  const channel = new BroadcastChannel(STEPS);
  return new Promise<number>((resolve) => {
    channel.onmessage = (event) => {
      const answer = (event as { readonly data: Counted }).data;
      if (!answer.files.some((file) => file !== undefined && basename(dirname(file)) === name)) {
        return;
      }
      channel.close();
      resolve(answer.total);
    };
    channel.postMessage(STEPS_QUESTION);
  });
}
