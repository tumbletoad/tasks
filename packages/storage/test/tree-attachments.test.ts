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

  test("a picture keeps the size its header gives; one it cannot read, and any other file, none", async () => {
    task();
    // A PNG's header up to its image data: 1280 × 720.
    const header = Uint8Array.from([
      ...PNG.subarray(0, 8),
      ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 5, 0, 0, 0, 2, 0xd0, 8, 2, 0, 0, 0],
      ...[0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 0],
    ]);
    for (const bytes of [header, PNG, TEXT]) await publish(bytes);
    const said = ok(
      fx.send("note.add", {
        on: "M-1",
        body: "The screen, a scrap and the invoice",
        uploads: [upload(header, "a.png"), upload(PNG, "b.png"), upload(TEXT, "c.txt")],
      }),
    ) as { note: { id: string } };
    expect(rows("note_id", said.note.id)).toMatchObject([
      { name: "a.png", width: 1280, height: 720 },
      { name: "b.png", type: "image/png", width: null, height: null },
      { name: "c.txt", width: null, height: null },
    ]);
  });

  test("a note on a project, the space and a page carries its files on the node that holds it", async () => {
    await publish(PNG);
    const project = (
      ok(fx.send("project.create", { title: "Billing" })) as { project: { id: string } }
    ).project.id;
    const page = (
      ok(
        fx.send("page.create", { on: project, title: "Invoices", brief: "", body: "Paid ones" }),
      ) as {
        page: { id: string; ref: string };
      }
    ).page;
    const space = String(
      fx.conn.prepare("SELECT id FROM nodes WHERE kind = 'space'").get()?.["id"],
    );
    for (const [on, node] of [
      [project, project],
      [space, space],
      [page.ref, project],
    ] as const) {
      const said = ok(
        fx.send("note.add", { on, body: "The scan", uploads: [upload(PNG, "scan.png")] }),
      ) as { note: { id: string }; files: string[] };
      expect(rows("note_id", said.note.id)).toMatchObject([{ name: "scan.png", owner_id: node }]);
    }
  });

  test("a text names its own file at a place by the file's place in its write, and keeps it by ID", async () => {
    task();
    await publish(PNG);
    await publish(TEXT);
    const said = ok(
      fx.send("note.add", {
        on: "M-1",
        body: "The scan: ![scan.png](attachment:2). The invoice is below: [](attachment:1).",
        uploads: [upload(TEXT, "invoice.txt"), upload(PNG, "scan.png")],
      }),
    ) as { note: { id: string }; files: string[] };
    const body = fx.conn.prepare("SELECT body FROM notes WHERE id = $id").get({ id: said.note.id });
    expect(body?.["body"]).toBe(
      `The scan: ![scan.png](attachment:${String(said.files[1])}). The invoice is below: ` +
        `[](attachment:${String(said.files[0])}).`,
    );
    // A reference never stops a save: a place the write has no file for, one in code, and any in
    // a write without files stay as written.
    const kept = (body: string, uploads?: unknown[]) => {
      const note = ok(fx.send("note.add", { on: "M-1", body, ...(uploads ? { uploads } : {}) }));
      const id = (note as { note: { id: string } }).note.id;
      return fx.conn.prepare("SELECT body FROM notes WHERE id = $id").get({ id })?.["body"];
    };
    const literal = "![a](attachment:3) and `](attachment:1)` and\n```\n](attachment:1)\n```";
    expect(kept(literal, [upload(PNG, "scan.png")])).toBe(literal);
    expect(kept("Write `](attachment:1)` or ](attachment:1)")).toBe(
      "Write `](attachment:1)` or ](attachment:1)",
    );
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

  test("a description and a page's body place their own pictures, each a row on the text's node", async () => {
    const id = task();
    await publish(PNG);
    const shot = [upload(PNG, "shot.png")];
    const placed = (text: unknown, file: string) => {
      expect(text).toBe(`Before ![shot.png](attachment:${file}) after`);
    };
    const words = "Before ![shot.png](attachment:1) after";
    const only = (where: string, owner: string) => {
      const found = rows(where, owner).filter((row) => row["note_id"] === null);
      expect(found).toMatchObject([{ name: "shot.png", type: "image/png", run_id: null }]);
      return String(found.at(-1)?.["id"]);
    };
    // A task's description.
    ok(fx.send("task.patch", { task: "M-1", set: { description: words }, uploads: shot }));
    const description = () =>
      fx.conn.prepare("SELECT description FROM nodes WHERE id = $id").get({ id })?.["description"];
    placed(description(), only("owner_id", id));
    // A project's description.
    const project = (
      ok(fx.send("project.create", { title: "Billing" })) as { project: { id: string } }
    ).project.id;
    ok(fx.send("node.set", { node: project, description: words, uploads: shot }));
    const projectFile = only("owner_id", project);
    placed(
      fx.conn.prepare("SELECT description FROM nodes WHERE id = $id").get({ id: project })?.[
        "description"
      ],
      projectFile,
    );
    // A page's body: the row is on the node that holds the page.
    const page = (
      ok(fx.send("page.create", { on: project, title: "Invoices", brief: "", body: "" })) as {
        page: { id: string; ref: string };
      }
    ).page;
    ok(fx.send("page.set", { page: page.ref, body: words, uploads: shot }));
    const body = fx.conn.prepare("SELECT body FROM pages WHERE id = $id").get({ id: page.id });
    const pageFile = rows("owner_id", project).find((row) => row["id"] !== projectFile)?.["id"];
    placed(body?.["body"], String(pageFile));
    // A new task's description: the row is on the task it makes.
    const made =
      (
        ok(
          fx.send("tasks.add", {
            tasks: [{ title: "Read it", description: words, uploads: shot }],
          }),
        ) as { tasks: { id: string }[] }
      ).tasks[0]?.id ?? "";
    const madeFile = only("owner_id", made);
    placed(
      fx.conn.prepare("SELECT description FROM nodes WHERE id = $id").get({ id: made })?.[
        "description"
      ],
      madeFile,
    );
  });

  test("a save with a picture is one Undo step: the words go back, the file stays, Redo places it again", async () => {
    const id = task();
    await publish(PNG);
    const shot = [upload(PNG, "shot.png")];
    const project = (
      ok(fx.send("project.create", { title: "Billing" })) as { project: { id: string } }
    ).project.id;
    const page = (
      ok(fx.send("page.create", { on: project, title: "Invoices", brief: "", body: "Before" })) as {
        page: { id: string; ref: string };
      }
    ).page;
    const words = "Before ![shot.png](attachment:1)";
    const texts = [
      {
        save: () =>
          fx.send("task.patch", { task: "M-1", set: { description: words }, uploads: shot }),
        read: () =>
          fx.conn.prepare("SELECT description AS t FROM nodes WHERE id = $id").get({ id })?.["t"],
        before: "",
      },
      {
        save: () => fx.send("node.set", { node: project, description: words, uploads: shot }),
        read: () =>
          fx.conn
            .prepare("SELECT description AS t FROM nodes WHERE id = $id")
            .get({ id: project })?.["t"],
        before: "",
      },
      {
        save: () => fx.send("page.set", { page: page.ref, body: words, uploads: shot }),
        read: () =>
          fx.conn.prepare("SELECT body AS t FROM pages WHERE id = $id").get({ id: page.id })?.["t"],
        before: "Before",
      },
    ];
    const files = () => fx.conn.prepare("SELECT count(*) AS n FROM attachments").get()?.["n"];
    for (const [i, text] of texts.entries()) {
      ok(text.save());
      const placed = String(text.read());
      expect(placed).toMatch(/^Before !\[shot\.png\]\(attachment:at_[0-9a-z]{26}\)$/u);
      ok(fx.send("undo", {}));
      expect(text.read()).toBe(text.before);
      // The file stays: an earlier version, and the Redo, still name it.
      expect(files()).toBe(i + 1);
      ok(fx.send("redo", {}));
      expect(text.read()).toBe(placed);
    }
  });

  test("an upload the saved text does not name gets no row, and goes as an unsent one does", async () => {
    task();
    await publish(PNG);
    await publish(TEXT);
    ok(
      fx.send("task.patch", {
        task: "M-1",
        set: { description: "Only ![the scan](attachment:2), not `attachment:1`" },
        uploads: [upload(PNG, "shot.png"), upload(TEXT, "scan.txt")],
      }),
    );
    expect(
      fx.conn
        .prepare("SELECT name FROM attachments")
        .all()
        .map((row) => row["name"]),
    ).toEqual(["scan.txt"]);
  });

  test("files go with the text that names them, and one the store lost refuses the save", async () => {
    task();
    await publish(PNG);
    const shot = [upload(PNG, "shot.png")];
    expect(
      fx.send("task.patch", { task: "M-1", set: { title: "Pay it" }, uploads: shot }).error,
    ).toMatchObject({ code: "VALIDATION_FAILED", field: "uploads" });
    expect(
      fx.send("task.patch", {
        task: "M-1",
        set: { description: "![a](attachment:1)" },
        uploads: [upload(TEXT, "a.txt")],
      }).error,
    ).toMatchObject({ code: "NOT_FOUND", field: "uploads.0" });
    expect(
      fx.conn.prepare("SELECT description FROM nodes WHERE kind = 'task'").get()?.["description"],
    ).toBe("");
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
