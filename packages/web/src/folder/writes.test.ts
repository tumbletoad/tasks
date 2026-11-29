// What the page sends for a new project on a tree space: its name alone for the top, and under the
// ID of the project it goes in otherwise, so the service makes it there whatever else has its name.
import { describe, expect, test } from "vitest";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import type { Edits } from "../edit/edits.ts";
import { folderWrites } from "./writes.ts";

function sent(): { writes: ReturnType<typeof folderWrites>; inputs: Record<string, unknown>[] } {
  const inputs: Record<string, unknown>[] = [];
  const client = {
    group: {
      manage: (input: Record<string, unknown>) => {
        inputs.push(input);
        return Promise.resolve({
          result: "created",
          as_of: "1.1.x",
          group: { kind: "project", id: "p_1", name: "Maps" },
        });
      },
    },
  } as unknown as Client;
  const edits = {
    write: (send: (request: string, base: string | undefined) => Promise<unknown>) =>
      send("request-1", undefined),
  } as unknown as Pick<Edits, "write">;
  return { writes: folderWrites(client, edits, (items) => items.join(", ")), inputs };
}

describe("[S2.tree.naming.web] the page names where a new project on a tree goes", () => {
  test("at the top by its name alone, inside a project by that project's ID", async () => {
    const { writes, inputs } = sent();
    await writes.addProject({ name: "Maps", tree: true });
    await writes.addProject({ name: "Maps", tree: true, area: "p_6ckpyb8bk0e0604qk2p8g3d04a" });
    expect(inputs.map((input) => input["path"])).toEqual([
      "Maps",
      "p_6ckpyb8bk0e0604qk2p8g3d04a/Maps",
    ]);
    expect(inputs.every((input) => input["action"] === "create")).toBe(true);
  });
});
