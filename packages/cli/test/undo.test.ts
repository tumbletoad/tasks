// `ttasks undo` and `ttasks redo` as a person reads them:
// the change taken back and redone, named with its tasks and the space, the part a partial
// undo kept, and the exit codes of the user-only rule and of nothing to redo. The CLI in this
// process against a service in this process; fixture text and temporary folders only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EXIT_CODES } from "@ttasks/contracts";
import { contractWorld, type ContractWorld } from "@ttasks/service/test/contract";
import { runMain, type Ran } from "./cli-harness.ts";

let w: ContractWorld & { root: string };
const LONG = 120_000;

beforeAll(async () => {
  w = await contractWorld("cu");
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

/** `ttasks <args>` from a terminal (the person), or from a script. */
const tasks = (args: readonly string[], terminal = true): Promise<Ran> =>
  runMain(args, { home: w.home, tty: terminal });

describe("[A3.3.2.3.history] ttasks undo and ttasks redo", () => {
  test(
    "the person undoes and redoes; a script is refused; nothing to redo is not found",
    async () => {
      expect((await tasks(["add", "Fixture task"])).code).toBe(0);
      expect((await tasks(["set", "M-1", "title=Fixture task, renamed"])).code).toBe(0);
      const undone = await tasks(["undo"]);
      expect(undone.code).toBe(0);
      expect(undone.stdout).toBe("Undid your edit of M-1 in Mira\n");
      const redone = await tasks(["redo"]);
      expect(redone.stdout).toBe("Redid your edit of M-1 in Mira\n");
      // A check-off is named as the page names it: undone, the task is open again.
      expect((await tasks(["done", "M-1"])).code).toBe(0);
      expect((await tasks(["undo"])).stdout).toBe("Reopened M-1 in Mira\n");
      expect((await tasks(["redo"])).stdout).toBe("Checked off M-1 again in Mira\n");
      expect((await tasks(["undo"])).code).toBe(0);

      // Another actor changes the field since: the undo keeps theirs and says so.
      expect((await tasks(["set", "M-1", "brief=Fixture second step"])).code).toBe(0);
      expect((await tasks(["set", "M-1", "brief=Fixture script step"], false)).code).toBe(0);
      // The other actor is a script: --yes undoes the person's older change without asking.
      const kept = await tasks(["undo", "--yes"]);
      expect(kept.code).toBe(0);
      expect(kept.stdout).toMatch(
        /^Not undone to M-1: .*script.*, so it stays as it is\. Run the command again for your change before it\n$/,
      );
      // The next undo reaches the change before it.
      expect((await tasks(["undo", "--yes"])).stdout).toMatch(/^Undid your edit of M-1 in Mira\n/);

      // A script is not the person: user-only.
      expect((await tasks(["undo"], false)).code).toBe(EXIT_CODES.forbidden);
      // A new step ends the redo.
      expect((await tasks(["set", "M-1", "brief=Fixture third step"])).code).toBe(0);
      const nothing = await tasks(["redo", "--json"]);
      expect(nothing.code).toBe(EXIT_CODES.not_found);
      expect(JSON.parse(nothing.stdout)).toMatchObject({
        error: { code: "not_found", data: { cause: "NOTHING_TO_REDO" } },
      });
    },
    LONG,
  );
});
