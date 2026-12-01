// A block of drafts as a tool's request sends it (`tasks.draft`): every draft that finds no task
// lands once, under the group it names; groups two drafts share are made once; a draft that finds
// its task by a source's key makes no task, leaves its groups unmade and its folder as it is; and
// every part answers in its own slot. Fixture text only.
import { afterAll, describe, expect, test } from "vitest";
import { newId } from "../src/ids.ts";
import type { WriteResult } from "../src/write/request.ts";
import { checkedDriver, tempFolders } from "./space-helpers.ts";
import { openTree } from "./tree-helpers.ts";

const temp = tempFolders("tree-drafts");
afterAll(temp.cleanup);

const ticket = (key: string) => ({ key: `fixture:${key}`, kind: "ticket", title: "Ticket" });

describe("[S2.tree.drafts] a block of drafts makes each new task once, where it says", () => {
  test("shared new groups made once, each draft under its own, a match making nothing, every part in its slot", async () => {
    const fx = openTree(await checkedDriver(), temp.make(), true);
    try {
      const count = (sql: string) => Number(fx.conn.prepare(sql).get()?.["n"]);
      // A task the third draft finds by its source's key.
      expect(
        fx.send("tasks.add", { tasks: [{ title: "Fix the gate", sources: [ticket("gate")] }] })
          .status,
      ).toBe("applied");
      const tasks = count("SELECT count(*) AS n FROM tasks");
      const farm = newId("p");
      const barn = newId("p");
      const yard = newId("p");
      const [a, b, c] = [newId("t"), newId("t"), newId("t")];
      const folder = (name: string) =>
        fx.conn.prepare("SELECT os FROM machines LIMIT 1").get()?.["os"] === "windows"
          ? `C:${String.fromCharCode(92)}srv${String.fromCharCode(92)}${name}`
          : `/srv/${name}`;
      const sent: WriteResult = fx.writer.submitCommand({
        space_id: fx.spaceId,
        request_id: newId("op").slice(3),
        actor: fx.human,
        base: fx.asOf(),
        commands: [
          {
            command: "tasks.draft",
            input: {
              groups: [
                { id: farm, title: "Farm" },
                { id: barn, title: "Barn", under: farm },
                { id: yard, title: "Yard" },
              ],
              drafts: [
                {
                  draft: { id: a, title: "Sand the fence", under: barn },
                  log: "Two coats",
                  sources: [ticket("fence")],
                },
                { draft: { id: b, title: "Stain the fence", under: barn }, sources: [] },
                {
                  draft: { id: c, title: "Gate again", under: yard },
                  log: "Seen again",
                  sources: [ticket("gate")],
                },
              ],
              folders: [
                { task: a, path: folder("fence") },
                { task: c, path: folder("gate") },
              ],
            },
          },
        ],
        intent: { entry: "task.add", input: {} },
      });
      expect(sent.status).toBe("applied");
      // Two tasks more, not three nor four: the match made none, and none is doubled.
      expect(count("SELECT count(*) AS n FROM tasks")).toBe(tasks + 2);
      const parent = (id: string) =>
        fx.conn.prepare("SELECT parent_id FROM nodes WHERE id = $id").get({ id })?.["parent_id"];
      expect([parent(a), parent(b), parent(barn)]).toEqual([barn, barn, farm]);
      // Barn and Farm once each; Yard, named only by the match, not at all.
      expect(
        count(`SELECT count(*) AS n FROM nodes WHERE id IN ('${farm}', '${barn}', '${yard}')`),
      ).toBe(2);
      // Each part in its slot: three groups, a's create, log and source (newly attached, so its
      // own writes are none), b's create, the match's create, the log it takes and the source it
      // leaves, then the two folders.
      expect(sent.results.map((r) => [r.i, r.status])).toEqual([
        [0, "created"],
        [1, "created"],
        [2, "unchanged"],
        [3, "created"],
        [4, "created"],
        [5, "unchanged"],
        [6, "created"],
        [7, "existing"],
        [8, "created"],
        [9, "existing"],
        [10, "created"],
        [11, "existing"],
      ]);
      // The match's folder is left as it is.
      expect(count("SELECT count(*) AS n FROM folders")).toBe(1);
    } finally {
      fx.close();
    }
  });
});
