// A tree space's served reader (tree.ts): a statement of today's reads runs on the tree's tables
// under today's names, and the reads written for the tree reach its own tables, also through a
// wrapper that passes the reader's properties on, as a test's failing reader does.
import { describe, expect, test } from "vitest";
import type { WorkerConnection } from "@ttasks/storage";
import { servedReader, treeTables } from "./tree.ts";

/** A reader of the tree that says which statement it was given. */
const tree = (): WorkerConnection =>
  ({ backend: "tree", get: (sql: string) => Promise.resolve({ sql }) }) as never;

describe("[S2.tree.reader] a tree space's reader under today's names and its own", () => {
  test("today's statement reads the tree's tables, and its own tables are found through a wrapper", async () => {
    const own = tree();
    const served = servedReader(own);
    expect(((await served.get("SELECT 1")) as { sql: string }).sql).toMatch(/^WITH /u);
    expect(treeTables(served)).toBe(own);
    const wrapped = new Proxy(served, {
      get: (target, key) => Reflect.get(target, key, target) as unknown,
    });
    expect(treeTables(wrapped)).toBe(own);
    expect(treeTables(own)).toBe(own);
  });
});
