// The crash test of the tree writer in pnpm verify: a few rounds of tree-rounds.ts whose kills
// are fixed, before a COMMIT, after one and by a timer, in one of the tree's own commands and
// inside a request of several of today's operations. `pnpm crash --tree` runs the long form.
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver, tempFolders } from "../../packages/storage/test/space-helpers.ts";
import { openTree } from "../../packages/storage/test/tree-helpers.ts";
import { TreeCrashSpace, type TreeKill } from "./tree-rounds.ts";

const temp = tempFolders("tree-crash");
afterAll(temp.cleanup);

describe("[S2.tree.crash] the tree writer survives a kill at each write point and a lost reply", () => {
  test(
    "before and after a COMMIT and by a timer, in a command and in a request of today's operations, each followed by a resend: nothing lost, nothing twice",
    { timeout: 300_000 },
    async () => {
      const space = new TreeCrashSpace(await checkedDriver(), temp.make());
      // Requests 1 to 11 are the tree's own commands, 12 to 18 today's operations. The last
      // round runs to its end.
      const kills: TreeKill[] = [
        { point: "before-commit", request: 3 },
        { point: "after-commit", request: 3 },
        { afterMs: 5 },
        { point: "before-commit", request: 12 },
        { point: "after-commit", request: 15 },
        null,
      ];
      const resent = { fresh: 0, stored: 0, "after-timer": 0 };
      for (const [n, kill] of kills.entries()) {
        const end = await space.round(n, kill);
        expect(end.problems).toEqual([]);
        if (end.resent !== undefined) resent[end.resent] += 1;
        if (kill !== null) expect(end.killed).toBe(true);
        // Where a round stops is fixed unless a timer kills it: at its armed request, which the
        // writer applied, or at its end.
        if (kill === null || "point" in kill) {
          expect(end.committed).toBeGreaterThan(0);
          expect(end.lost).toBe(end.at?.request_id);
        }
        if (kill !== null && "point" in kill) {
          expect(end.at).toMatchObject({ point: kill.point, status: "applied" });
        }
      }
      // Each round after a kill at a write point began with the request the kill left
      // unanswered: decided again after a kill before its COMMIT, answered as stored after one.
      expect(resent).toMatchObject({ fresh: 2, stored: 2 });
    },
  );

  test(
    "a space that lost a receipt of a request the writer acknowledged is reported",
    { timeout: 60_000 },
    async () => {
      const checked = await checkedDriver();
      const folder = temp.make();
      const space = new TreeCrashSpace(checked, folder);
      expect((await space.round(0, null)).problems).toEqual([]);
      const fx = openTree(checked, folder, false);
      fx.conn
        .prepare("DELETE FROM receipts WHERE request_id = $request")
        .run({ request: "round-0-request-17" });
      fx.close();
      expect((await space.round(1, null)).problems).not.toEqual([]);
    },
  );
});
