// Files on a note and on a run's request: each a row that names a whole file of the space's store,
// refused by its place in the list when the store no longer holds it, compared when a request ID
// comes again, and kept from the clean-up once a row names it. Every file is made here.
import { createHash } from "node:crypto";
import { existsSync, utimesSync } from "node:fs";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { receiveFile, storedPath, type Received } from "../src/attachments/store.ts";
import type { TreeResult } from "../src/tree/core.ts";
import { TreeSpaceWriter } from "../src/tree/space-writer.ts";
import { checkedDriver, tempFolders, TEST_MACHINE } from "./space-helpers.ts";
import { openTree, treeHistoryProblems, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-attachments");
afterEach(temp.cleanup);

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const TEXT = new TextEncoder().encode("Invoice 7 of the café\n");
const DAY = 86_400_000;
const LIMITS = { max_turns: 50, wall_ms: 1_800_000, idle_ms: 600_000 };

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const upload = (bytes: Uint8Array, name: string) => ({
  sha256: sha(bytes),
  size: bytes.length,
  name,
});

describe("[A1.5.attachments.rows] the files a note and a run carry", () => {
  let fx: TreeFixture;
  let folder: string;
  let space: TreeSpaceWriter;
  let now: number;
  beforeEach(async () => {
    folder = temp.make();
    now = Date.now();
    fx = openTree(await checkedDriver(), folder, true);
    space = new TreeSpaceWriter(
      fx.conn,
      { id: TEST_MACHINE, name: "test", os: "windows" },
      () => now,
      {},
      folder,
    );
  });
  afterEach(() => {
    const problems = treeHistoryProblems(fx.conn);
    fx.close();
    expect(problems).toEqual([]);
  });

  const ok = (result: TreeResult): Record<string, unknown> => {
    expect(result.status).toBe("applied");
    return (result.result ?? {}) as Record<string, unknown>;
  };
  const publish = async (bytes: Uint8Array): Promise<Received> => {
    const received = await receiveFile(folder, Readable.from([bytes]));
    space.publishFile(received);
    return received;
  };
  const rows = (where: string, id: string) =>
    fx.conn
      .prepare(`SELECT * FROM attachments WHERE ${where} = $id ORDER BY name`)
      .all({ id })
      .map((row) => ({ ...row }));
  const task = (): string =>
    (
      ok(fx.send("tasks.add", { tasks: [{ title: "Pay the invoice" }] })) as {
        tasks: { id: string }[];
      }
    ).tasks[0]?.id ?? "";

  test("a note carries the files the store holds, each a row with its sniffed type", async () => {
    const id = task();
    await publish(PNG);
    await publish(TEXT);
    const said = ok(
      fx.send("note.add", {
        on: "M-1",
        body: "The scan and the invoice",
        uploads: [upload(PNG, "scan.png"), upload(TEXT, "invoice.txt"), upload(PNG, "again.png")],
      }),
    ) as { note: { id: string }; files: string[] };
    expect(said.files).toHaveLength(3);
    expect(rows("note_id", said.note.id)).toMatchObject([
      { name: "again.png", type: "image/png", sha256: sha(PNG), owner_id: id, run_id: null },
      { name: "invoice.txt", type: "application/octet-stream", size: TEXT.length },
      { name: "scan.png", type: "image/png", created_by: fx.human.principal_id },
    ]);
    // A note without files says none.
    expect(ok(fx.send("note.add", { on: "M-1", body: "Paid" }))).not.toHaveProperty("files");
  });

  test("a text names its own file at a place by the file's place in its write, and keeps it by ID", async () => {
    task();
    await publish(PNG);
    await publish(TEXT);
    const said = ok(
      fx.send("note.add", {
        on: "M-1",
        body: "The scan: ![scan.png](attachment:2). The invoice is below.",
        uploads: [upload(TEXT, "invoice.txt"), upload(PNG, "scan.png")],
      }),
    ) as { note: { id: string }; files: string[] };
    const body = fx.conn.prepare("SELECT body FROM notes WHERE id = $id").get({ id: said.note.id });
    expect(body?.["body"]).toBe(
      `The scan: ![scan.png](attachment:${String(said.files[1])}). The invoice is below.`,
    );
    // A place the write has no file for is refused, and nothing is written.
    const refused = fx.send("note.add", {
      on: "M-1",
      body: "![scan.png](attachment:3)",
      uploads: [upload(PNG, "scan.png")],
    });
    expect(refused.error).toMatchObject({ code: "VALIDATION_FAILED", field: "body" });
    expect(fx.conn.prepare("SELECT count(*) AS n FROM attachments").get()?.["n"]).toBe(2);
  });

  test("a file the store no longer holds whole is refused by its place, and nothing is written", async () => {
    task();
    await publish(PNG);
    const notes = () => fx.conn.prepare("SELECT count(*) AS n FROM notes").get()?.["n"];
    const before = notes();
    const refused = (uploads: unknown[]) =>
      fx.send("note.add", { on: "M-1", body: "With the scan", uploads }).error;
    expect(refused([upload(PNG, "scan.png"), upload(TEXT, "invoice.txt")])).toMatchObject({
      code: "NOT_FOUND",
      field: "uploads.1",
    });
    expect(refused([{ ...upload(PNG, "scan.png"), size: PNG.length + 1 }])?.field).toBe(
      "uploads.0",
    );
    expect(refused([{ ...upload(PNG, "scan.png"), sha256: "nope" }])?.field).toBe(
      "uploads.0.sha256",
    );
    expect(refused([upload(PNG, "two\nlines.png")])?.field).toBe("uploads.0.name");
    expect(notes()).toBe(before);
    expect(fx.conn.prepare("SELECT count(*) AS n FROM attachments").get()?.["n"]).toBe(0);
  });

  test("a run carries its request's files, and its request ID comes again only with the same files", async () => {
    const id = task();
    await publish(PNG);
    await publish(TEXT);
    const create = (uploads: unknown[]) => ({
      task: id,
      instance: "codex-work",
      adapter: "codex",
      folder: null,
      request: "Read the scan and pay the invoice.",
      brief_hash: "a1b2c3d4".repeat(8),
      permission: "full-access",
      limits: LIMITS,
      uploads,
    });
    const first = create([upload(PNG, "scan.png")]);
    const made = fx.send("run.create", first, { request_id: "run-request-0000007" });
    const run = (ok(made) as { run: { id: string } }).run.id;
    expect(rows("run_id", run)).toMatchObject([
      { name: "scan.png", owner_id: id, note_id: null, type: "image/png" },
    ]);
    expect(fx.send("run.create", first, { request_id: "run-request-0000007" })).toMatchObject({
      replayed: true,
      result: { run: { id: run } },
    });
    const other = fx.send("run.create", create([upload(TEXT, "invoice.txt")]), {
      request_id: "run-request-0000007",
    });
    expect(other.error?.code).toBe("REQUEST_ID_REUSED");
    expect(rows("run_id", run)).toHaveLength(1);
  });

  test("the clean-up keeps a file a row names and takes one no row names after a week", async () => {
    task();
    await publish(PNG);
    await publish(TEXT);
    ok(fx.send("note.add", { on: "M-1", body: "The scan", uploads: [upload(PNG, "scan.png")] }));
    // Fresh, an unnamed upload waits for the operation that names it.
    expect(space.sweepFiles()).toBe(0);
    const old = new Date(now - 8 * DAY);
    for (const bytes of [PNG, TEXT]) utimesSync(storedPath(folder, sha(bytes)), old, old);
    expect(space.sweepFiles()).toBe(1);
    expect(existsSync(storedPath(folder, sha(PNG)))).toBe(true);
    expect(existsSync(storedPath(folder, sha(TEXT)))).toBe(false);
    // An upload of the same bytes after the clean-up publishes them again, fresh.
    await publish(TEXT);
    expect(space.sweepFiles()).toBe(0);
  });
});
