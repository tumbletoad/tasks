// What a test run that was killed before its end left: folders named after the process that made
// them, removed by a later run once that process is gone.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Removes each folder in `parent` named `<prefix><process ID>-…` whose process is gone. */
export function reclaimLeftovers(parent: string, prefix: string): void {
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const owner = /^(\d+)-/u.exec(name.slice(prefix.length))?.[1];
    if (owner !== undefined && Number(owner) !== process.pid && !alive(Number(owner))) {
      rmSync(join(parent, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
}
