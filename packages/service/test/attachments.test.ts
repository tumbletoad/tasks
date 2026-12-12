// Files on notes, through the service: an agent or a command line attaches files by path, which its
// own process reads and sends, and reads one back as a copy on this computer, the page uploads a file and attaches it by its hash, a phone
// sees a file by its name only, and a file the space lost is said as lost. Every file is made here.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { httpHeader } from "@ttasks/brand";
import { readFileChunk } from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import { storedPath } from "@ttasks/storage";
import { PHONE_CALLS, project } from "../src/link/allowed.ts";
import { opCall, type Caller } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { post, send } from "./http-client.ts";
import { signIn } from "./http-world.ts";
import { classSession } from "./ops-helpers.ts";

/** A PNG's header up to its image data, 1280 × 720, then bytes that stand for the image. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 5, 0, 0, 0, 2, 0xd0, 8, 2, 0, 0, 0]),
  Buffer.from([0, 0, 0, 0, 0, 0, 1, 0, 0x49, 0x44, 0x41, 0x54]),
  Buffer.alloc(300, 7),
]);
const SHOWN = { width: 1280, height: 720 };
const TEXT = Buffer.from("Invoice 7, paid on the 3rd.\n");
const sha = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

let w: ContractWorld & { root: string };
let token: string;
let port: number;
let ref: string;
const closers: (() => void)[] = [];
let requests = 0;
const rid = (): string => `attachments-test-${String((requests += 1)).padStart(6, "0")}`;

const call = (
  entry: string,
  input: Record<string, unknown>,
  caller: Partial<Caller> = {},
): Promise<Record<string, unknown>> =>
  opCall(
    w.service.ops,
    { class: "cli-interactive", env: {}, ...caller },
    { op: entry, input, space: w.space },
  ) as Promise<Record<string, unknown>>;

/** A caller that reads the files it attaches where it works, in `cwd`, as a CLI or a bridge does. */
const at = (cwd: string): Partial<Caller> => ({
  readFile: (path, offset) => readFileChunk({ path, at: offset }, cwd),
});

const refusal = async (made: Promise<unknown>): Promise<AppError> => {
  const error: unknown = await made.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof AppError)) throw new Error("expected a refusal");
  return error;
};

/** The page's own headers on a call to the listener. */
const page = (extra: Record<string, string> = {}): Record<string, string> => ({
  authorization: `Bearer ${token}`,
  origin: `http://127.0.0.1:${String(port)}`,
  "sec-fetch-site": "same-origin",
  "ttasks-build": "source",
  [httpHeader("space")]: w.space,
  ...extra,
});

const spaceFolder = (): string => {
  const folder = w.service.ops.spaces().find((s) => s.id === w.space)?.folder;
  if (folder === undefined) throw new Error("The space has no folder");
  return folder;
};

beforeAll(async () => {
  w = await contractWorld("attach", { http: {} });
  const signed = await signIn({
    user: async () => {
      const opened = await classSession(w.home, w.path, "cli-interactive");
      closers.push(() => {
        opened.close();
      });
      return opened;
    },
  });
  token = signed.token;
  port = w.service.status().http?.port ?? 0;
  const added = await call("task.add", {
    tasks: [{ title: "Pay the invoice" }],
    request_id: rid(),
  });
  ref = String((added["tasks"] as { ref: string }[])[0]?.ref);
  writeFileSync(join(w.portal, "shot.png"), PNG);
  writeFileSync(join(w.portal, "invoice.txt"), TEXT);
}, 120_000);
afterAll(async () => {
  for (const close of closers) close();
  await w.close();
});

describe("[A1.5.attachments.service] files on notes, through the service", () => {
  test("an agent attaches files by path, sees them on the note, and reads one as a copy", async () => {
    const made = await call(
      "entry.add",
      {
        task: ref,
        kind: "note",
        text: "The screenshot and the invoice.",
        // One relative to the caller's working folder, one absolute.
        files: ["shot.png", join(w.portal, "invoice.txt")],
        request_id: rid(),
      },
      at(w.portal),
    );
    const files = made["files"] as string[];
    expect(files).toHaveLength(2);

    const read = JSON.stringify(await call("task.get", { task: ref }));
    expect(read).toContain(
      `{"id":"${String(files[0])}","name":"shot.png","type":"image/png","size":${String(PNG.length)},"width":1280,"height":720}`,
    );
    expect(read).toContain(
      `"name":"invoice.txt","type":"application/octet-stream","size":${String(TEXT.length)}}`,
    );

    const copy = await call("file.get", { file: files[0] });
    expect(copy).toMatchObject({ id: files[0], name: "shot.png", type: "image/png", ...SHOWN });
    expect(copy["path"]).toBe(join(w.home, "state", "files", String(files[0]), "shot.png"));
    expect(readFileSync(String(copy["path"]))).toEqual(PNG);
    // Asked again, the same copy; one someone changed is replaced by the file's own bytes.
    expect((await call("file.get", { file: files[0] }))["path"]).toBe(copy["path"]);
    writeFileSync(String(copy["path"]), "changed");
    expect((await call("file.get", { file: files[0] }))["path"]).toBe(copy["path"]);
    expect(readFileSync(String(copy["path"]))).toEqual(PNG);

    // A file whose bytes the space lost is said as lost; its note keeps it by name.
    rmSync(storedPath(spaceFolder(), sha(TEXT)));
    const lost = await refusal(call("file.get", { file: files[1] }));
    expect(lost.code).toBe("not_found");
    expect(lost.message).toContain("lost");
    expect(JSON.stringify(await call("task.get", { task: ref }))).toContain("invoice.txt");
    writeFileSync(join(w.portal, "invoice.txt"), TEXT);
  });

  test("a note on the space carries its files, and the space's read lists them", async () => {
    const made = await call(
      "entry.add",
      { on: "space", kind: "note", text: "The plan", files: ["shot.png"], request_id: rid() },
      at(w.portal),
    );
    const [file] = made["files"] as string[];
    const read = JSON.stringify(await call("page.read", { target: "space" }));
    expect(read).toContain(`{"id":"${String(file)}","name":"shot.png","type":"image/png"`);
  });

  test("a path that names no file where the caller works, or a folder, is refused by its place", async () => {
    const add = (files: string[]) =>
      refusal(
        call(
          "entry.add",
          { task: ref, kind: "note", text: "x", files, request_id: rid() },
          at(w.portal),
        ),
      );
    const issue = (error: AppError) =>
      (error.data["issues"] as { path: string }[] | undefined)?.[0]?.path;
    expect(issue(await add(["shot.png", "gone.png"]))).toBe("files.1");
    mkdirSync(join(w.portal, "a-folder"), { recursive: true });
    expect(issue(await add(["a-folder"]))).toBe("files.0");
    // A caller that cannot send a file's bytes, as the page, names no path.
    const pathless = await refusal(
      call("entry.add", {
        task: ref,
        kind: "note",
        text: "x",
        files: ["shot.png"],
        request_id: rid(),
      }),
    );
    expect(issue(pathless)).toBe("files");
  });

  test("a read the caller does not answer ends the call, and leaves no temporary file", async () => {
    // The first chunk comes; then the caller stops answering, and its read fails as a time limit,
    // a cancellation or the connection's end fail it (local/asked.ts).
    const store = join(spaceFolder(), "attachments");
    const temporary = () => readdirSync(store).filter((name) => name.startsWith("."));
    const before = temporary();
    let asked = 0;
    const silent: Partial<Caller> = {
      readFile: () =>
        (asked += 1) === 1
          ? Promise.resolve({ size: 2 * 1024 * 1024, data: Buffer.alloc(1024).toString("base64") })
          : Promise.reject(new Error("The client did not answer in time")),
    };
    const refused = await refusal(
      call(
        "entry.add",
        { task: ref, kind: "note", text: "x", files: ["big.bin"], request_id: rid() },
        silent,
      ),
    );
    expect(refused.data["issues"]).toEqual([
      expect.objectContaining({ path: "files.0", message: "This file cannot be read" }),
    ]);
    expect(temporary()).toEqual(before);
  });

  test("the page uploads a file, attaches it at a place in the note, and reads its bytes", async () => {
    const upload = (body: Buffer, type = "application/octet-stream") =>
      send(port, {
        method: "POST",
        path: "/api/v1/files/upload",
        headers: page({ "content-type": type }),
        body,
      });
    const uploaded = await upload(TEXT);
    expect(uploaded.status).toBe(200);
    const answer = (JSON.parse(uploaded.body) as { result: { sha256: string; size: number } })
      .result;
    expect(answer).toEqual({ sha256: sha(TEXT), size: TEXT.length });
    // An upload is raw bytes, and JSON is no upload.
    expect((await upload(TEXT, "application/json")).status).toBe(415);
    // A file over 25 MB is refused before a byte of it is read.
    const large = await send(port, {
      method: "POST",
      path: "/api/v1/files/upload",
      headers: page({
        "content-type": "application/octet-stream",
        "content-length": String(25 * 1024 * 1024 + 1),
      }),
    });
    expect(large.status).toBe(413);

    const noted = await post(
      port,
      "/api/v1/op/entry.add",
      {
        task: ref,
        kind: "note",
        text: "Paid: [invoice.txt](attachment:1)",
        uploads: [{ ...answer, name: "invoice.txt" }],
        request_id: rid(),
      },
      { token, headers: page() },
    );
    expect(noted.status).toBe(200);
    const file = (JSON.parse(noted.body) as { result: { files: string[] } }).result.files[0];
    expect(JSON.stringify(await call("task.get", { task: ref }))).toContain(
      `Paid: [invoice.txt](attachment:${String(file)})`,
    );

    const bytes = await post(port, "/api/v1/files/read", { file }, { token, headers: page() });
    expect(bytes.status).toBe(200);
    expect(bytes.headers["content-type"]).toBe("application/octet-stream");
    expect(bytes.body).toBe(TEXT.toString("utf8"));

    // The page names no path: a path names a file of the computer that reads it.
    const byPath = await post(
      port,
      "/api/v1/op/entry.add",
      { task: ref, kind: "note", text: "x", files: ["/etc/hosts"], request_id: rid() },
      { token, headers: page() },
    );
    expect(byPath.status).toBe(400);
  });

  test("the page places a picture in a description, a routine's, a page and a new task, and reads it typed", async () => {
    const uploaded = await send(port, {
      method: "POST",
      path: "/api/v1/files/upload",
      headers: page({ "content-type": "application/octet-stream" }),
      body: PNG,
    });
    const answer = (JSON.parse(uploaded.body) as { result: { sha256: string; size: number } })
      .result;
    const shot = [{ ...answer, name: "shot.png" }];
    const op = async (entry: string, input: Record<string, unknown>) => {
      const reply = await post(
        port,
        `/api/v1/op/${entry}`,
        entry === "file.list" ? input : { ...input, request_id: rid() },
        { token, headers: page() },
      );
      return { status: reply.status, body: JSON.parse(reply.body) as { result?: never } };
    };
    const words = "Before ![shot.png](attachment:1) after";
    const placed = (id: string) => `Before ![shot.png](attachment:${id}) after`;

    const base = String((await call("task.get", { task: ref }))["as_of"]);
    const updated = await op("task.update", {
      task: ref,
      description: { mode: "replace", text: words },
      uploads: shot,
      base,
    });
    const [described] = (updated.body.result as unknown as { files: string[] }).files;
    expect(JSON.stringify(await call("task.get", { task: ref }))).toContain(
      placed(String(described)),
    );
    // Files go with the text that names them.
    expect(
      (await op("task.update", { task: ref, set: { priority: 2 }, uploads: shot })).status,
    ).toBe(400);

    const made = await op("page.write", { action: "create", on: "space", title: "Shots" });
    const target = (made.body.result as unknown as { target: string }).target;
    const set = await op("page.write", {
      action: "set",
      target,
      body: words,
      uploads: shot,
      base: (made.body.result as unknown as { as_of: string }).as_of,
    });
    const [inPage] = (set.body.result as unknown as { files: string[] }).files;
    expect(
      (await op("page.write", { action: "create", on: "space", title: "x", uploads: shot })).status,
    ).toBe(400);

    const added = await op("task.add", {
      tasks: [{ title: "Look at the shot", description: words, uploads: shot }],
    });
    const newRef = (added.body.result as unknown as { tasks: { ref: string }[] }).tasks[0]?.ref;
    const fresh = JSON.stringify(await call("task.get", { task: String(newRef) }));
    expect(fresh).toMatch(/Before !\[shot\.png\]\(attachment:at_[0-9a-z]{26}\) after/u);

    // A text comes with the files it places, so the page gives each its place at once: a task's
    // description, a page's body and the space's description.
    const shown = (id: unknown) => [
      { id, name: "shot.png", type: "image/png", size: PNG.length, ...SHOWN },
    ];
    const sections = await call("task.get", { task: ref, sections: ["description"] });
    expect(sections["sections"]).toMatchObject({ description_files: shown(described) });
    // A routine's notes come with their files, as a task's do.
    const repeated = await call("task.add", {
      tasks: [{ title: "Look at the shot weekly", repeat: "every friday", inbox: false }],
      request_id: rid(),
    });
    const routine = String((repeated["tasks"] as { ref: string }[])[0]?.ref);
    const noted = await call(
      "entry.add",
      { task: routine, kind: "note", text: "This week's.", files: ["shot.png"], request_id: rid() },
      at(w.portal),
    );
    expect(await call("task.get", { task: routine, sections: ["notes"] })).toMatchObject({
      view: "routine",
      sections: { notes: [{ files: shown((noted["files"] as string[])[0]) }] },
    });
    // A routine's description places its pictures as a task's does, and names them in the answer.
    const changed = await op("routine.manage", {
      action: "change",
      routine,
      description: words,
      uploads: shot,
      base: (await call("task.get", { task: routine }))["as_of"],
    });
    const [inRoutine] = (changed.body.result as unknown as { files: string[] }).files;
    expect(await call("task.get", { task: routine, sections: ["description"] })).toMatchObject({
      sections: { description: placed(String(inRoutine)), description_files: shown(inRoutine) },
    });
    // Files go with the text that names them.
    const alone = await op("routine.manage", {
      action: "change",
      routine,
      priority: 2,
      uploads: shot,
      base: (await call("task.get", { task: routine }))["as_of"],
    });
    expect(alone.status).toBe(400);
    expect(JSON.stringify(alone.body)).toContain("Files go with the text that names them");
    expect(await call("page.read", { target })).toMatchObject({ files: shown(inPage) });
    const space = await call("page.read", { target: "space" });
    const onSpace = await op("page.write", {
      action: "set",
      target: "space",
      description: words,
      uploads: shot,
      base: space["as_of"],
    });
    const [inSpace] = (onSpace.body.result as unknown as { files: string[] }).files;
    expect(await call("page.read", { target: "space" })).toMatchObject({
      description_files: shown(inSpace),
    });

    // The page learns what each placed file is, and an ID the space has no file for is left out.
    const listed = await op("file.list", {
      files: [String(described), String(inPage), "at_00000000000000000000000000"],
    });
    expect(listed.body.result).toEqual({
      files: expect.arrayContaining([
        { id: described, name: "shot.png", type: "image/png", size: PNG.length, ...SHOWN },
        { id: inPage, name: "shot.png", type: "image/png", size: PNG.length, ...SHOWN },
      ]) as unknown,
    });
    expect((listed.body.result as unknown as { files: unknown[] }).files).toHaveLength(2);
    // A picture's bytes come typed as the picture it is.
    const bytes = await post(
      port,
      "/api/v1/files/read",
      { file: described },
      { token, headers: page() },
    );
    expect(bytes.headers["content-type"]).toBe("image/png");
  });

  test("a phone sees a note's files by name, type and size only", () => {
    const spec = PHONE_CALLS["/api/v1/op/task.get"]?.output;
    if (spec === undefined) throw new Error("The phone reads tasks");
    const file = { id: "at_4k8q2w6z0r4c8f2h6j0n4p8s2v", name: "shot.png", type: "image/png" };
    const shown = project(
      { notes: [{ ref: "n1", text: "See", files: [{ ...file, size: 300 }] }] },
      spec,
      (who) => who,
    );
    expect(shown).toEqual({
      notes: [
        { ref: "n1", text: "See", files: [{ name: "shot.png", type: "image/png", size: 300 }] },
      ],
    });
  });
});

describe("[A1.5.backup.page-lost] Back up now names the files the space lost, as the command does", () => {
  test("a backup made from the page leaves out a file whose bytes the space lost, and says which", async () => {
    const receipt = Buffer.from("Receipt 12, kept for the tax year.\n");
    writeFileSync(join(w.portal, "receipt.txt"), receipt);
    await call(
      "entry.add",
      { task: ref, kind: "note", text: "The receipt.", files: ["receipt.txt"], request_id: rid() },
      at(w.portal),
    );
    rmSync(storedPath(spaceFolder(), sha(receipt)));
    const made = await post(
      port,
      "/api/v1/space/backup",
      { space: w.space },
      { token, headers: page() },
    );
    expect(made.status, made.body).toBe(200);
    const { result } = JSON.parse(made.body) as { result: { id: string; missing?: string[] } };
    expect(result.id).toBe(w.space);
    expect(result.missing).toContain("receipt.txt");
  });
});
