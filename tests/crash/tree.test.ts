// The crash test of the tree writer in pnpm verify: a few rounds of tree-rounds.ts whose kills
// are fixed, before a COMMIT, after one and by a timer, in one of the tree's own commands and
// inside a request of several of today's operations. `pnpm crash --tree` runs the long form.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { FilesProjector } from "../../packages/projection/src/index.ts";
import type { Connection } from "../../packages/storage/src/driver.ts";
import {
  checkedDriver,
  tempFolders,
  TEST_MACHINE,
} from "../../packages/storage/test/space-helpers.ts";
import { openTree } from "../../packages/storage/test/tree-helpers.ts";
import { decodeReceipt } from "../../packages/storage/src/write/receipts.ts";
import { Normaliser, Transcript } from "../../packages/testkit/src/transcript.ts";
import { run, TreeCrashSpace, type TreeKill } from "./tree-rounds.ts";

const temp = tempFolders("tree-crash");
afterAll(temp.cleanup);

describe("[S2.tree.crash] the tree writer survives a kill at each write point and a lost reply", () => {
  test(
    "before and after a COMMIT and by a timer, in a command, in a request of several and in a capture's block of drafts, each followed by a resend: nothing lost, nothing twice",
    { timeout: 300_000 },
    async () => {
      const space = new TreeCrashSpace(await checkedDriver(), temp.make());
      // Requests 1 to 11 are one command each, 12 to 17 and 19 lists of a tool's commands as the
      // service sends them, 19 a capture's draft with its log and sources in one block. The last
      // round runs to its end.
      const kills: TreeKill[] = [
        { point: "before-commit", request: 3 },
        { point: "after-commit", request: 3 },
        { afterMs: 5 },
        { point: "before-commit", request: 12 },
        { point: "after-commit", request: 15 },
        { point: "before-commit", request: 19 },
        { point: "after-commit", request: 19 },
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
      expect(resent).toMatchObject({ fresh: 3, stored: 3 });
    },
  );

  test(
    "after rounds killed at write points, every receipt the space holds reopens as recorded",
    { timeout: 300_000 },
    async () => {
      const checked = await checkedDriver();
      const folder = temp.make();
      // The space's own IDs from a count, so its ID, and with it every fingerprint, is the same.
      let made = 0;
      // Each round's writer at a fixed time, so a receipt's time is the same every run too.
      const space = new TreeCrashSpace(checked, folder, {
        random: (bytes) => {
          made += 1;
          bytes.fill(made);
        },
        clock: (n) => Date.parse("2026-12-02T10:00:00Z") + (n + 1) * 60_000,
      });
      // Only kills at write points: what is decided, and in which round, is the same every run.
      const kills: TreeKill[] = [
        { point: "before-commit", request: 3 },
        { point: "after-commit", request: 12 },
        { point: "before-commit", request: 15 },
        { point: "after-commit", request: 18 },
        { point: "before-commit", request: 19 },
        { point: "after-commit", request: 19 },
        null,
      ];
      for (const [n, kill] of kills.entries()) {
        expect((await space.round(n, kill)).problems).toEqual([]);
      }
      // The child's acknowledgement keeps a status and a seq; a receipt keeps the whole result.
      const transcript = new Transcript(
        join(import.meta.dirname, "transcripts", "receipts.jsonl"),
        true,
      );
      const named = new Normaliser({ space: folder });
      const fx = openTree(checked, folder, false);
      try {
        const rows = fx.conn
          .prepare("SELECT * FROM receipts ORDER BY scope_id, request_id")
          .all()
          .map(decodeReceipt);
        for (const receipt of rows) transcript.add(named.value(receipt));
      } finally {
        fx.close();
      }
      transcript.close();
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
  test(
    "a pass of the readable files killed right after it renamed a folder: at the next start the person's file is in the folder's new place",
    { timeout: 120_000 },
    async () => {
      const checked = await checkedDriver();
      const folder = temp.make();
      const dir = join(folder, "view");
      const record = join(folder, "view.json");
      const projector = (conn: Connection) =>
        new FilesProjector({
          conn,
          machine: TEST_MACHINE,
          dir,
          spaceFolder: folder,
          record,
          timeZone: "UTC",
        });
      const fx = openTree(checked, folder, true);
      const project = (
        fx.send("project.create", { title: "Client work" }).result as { project: { id: string } }
      ).project.id;
      fx.send("tasks.add", { tasks: [{ title: "Fixture task", under: project }] });
      const first = projector(fx.conn);
      first.start();
      first.pass();
      writeFileSync(join(dir, "client-work", "sketch.txt"), "sketch");
      // The project renamed and the names refreshed: the next pass renames its folder.
      fx.send("project.set", { project, title: "Clients" });
      fx.send("projects.refresh_names", {});
      fx.close();
      const end = await run({
        folder,
        arm: null,
        requests: [],
        files: { dir, record, stop: "client-work" },
      });
      expect(end.killed).toBe(true);
      expect(end.messages).toContainEqual(
        expect.objectContaining({ t: "at", point: "files-renamed" }),
      );
      const again = openTree(checked, folder, false);
      const next = projector(again.conn);
      next.start();
      expect(next.pass().failed).toBe(0);
      expect(readFileSync(join(dir, "clients", "sketch.txt"), "utf8")).toBe("sketch");
      again.close();
    },
  );
});
