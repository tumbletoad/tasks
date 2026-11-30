// A refresh of a tree space's readable files: every project's folder takes the name its project
// has now, moved whole with what a person put in it. Fixture text only.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { tempFolders, TEST_MACHINE } from "../../storage/test/space-helpers.ts";
import { nodePath, readSnapshot, type Level } from "../src/index.ts";
import { expectConverged, filesWorld, Killed, settle, type FilesWorld } from "./files-helpers.ts";

const temp = tempFolders("files-refresh");
afterAll(temp.cleanup);

const own = (w: FilesWorld, path: string, text: string): void => {
  writeFileSync(join(w.view, ...path.split("/")), text);
};
const read = (w: FilesWorld, path: string): string =>
  readFileSync(join(w.view, ...path.split("/")), "utf8");
const there = (w: FilesWorld, path: string): boolean =>
  existsSync(join(w.view, ...path.split("/")));
const refresh = (w: FilesWorld) => w.fx.send("projects.refresh_names", {});

describe("[S3.files.refresh] a refresh gives every project's folder its name now, and keeps a person's files", () => {
  test("a renamed project keeps its folder until a refresh, which moves the folder with the person's own file in it", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    const ink = w.add({ under: paper, title: "Order ink" });
    const p = w.projector();
    p.start();
    settle(p);
    own(w, "paper/my-notes.txt", "mine");

    w.ok("project.set", { project: paper, title: "Print" });
    settle(p);
    expect(there(w, "paper/_index.md")).toBe(true);
    expect(there(w, "print")).toBe(false);

    expect(refresh(w).status).toBe("applied");
    settle(p);
    expect(there(w, "paper")).toBe(false);
    expect(read(w, "print/my-notes.txt")).toBe("mine");
    expect(read(w, `print/${ink}-order-ink.md`)).toContain("# Order ink");
    expectConverged(w, new Set(["print/my-notes.txt"]));
    expect(existsSync(join(w.space, "rescued"))).toBe(false);
    w.fx.close();
  });

  test("a second refresh changes nothing", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    w.add({ under: paper, title: "Order ink" });
    w.ok("project.set", { project: paper, title: "Print" });
    const p = w.projector();
    p.start();
    settle(p);
    refresh(w);
    settle(p);
    const before = readdirSync(w.view);

    expect(refresh(w).status).toBe("unchanged");
    expect(p.pass()).toMatchObject({ written: 0, removed: 0, failed: 0 });
    expect(readdirSync(w.view)).toEqual(before);
    w.fx.close();
  });

  test("a name one project leaves goes to another that waited for it, with the person's file in each", async () => {
    const w = await filesWorld(temp.make());
    const old = w.project("Paper");
    w.ok("project.set", { project: old, title: "Print" });
    // Made while the first still held the name: its folder is paper-2.
    w.project("Paper");
    const p = w.projector();
    p.start();
    settle(p);
    own(w, "paper/first.txt", "first");
    own(w, "paper-2/second.txt", "second");

    refresh(w);
    settle(p);
    expect(read(w, "print/first.txt")).toBe("first");
    expect(read(w, "paper/second.txt")).toBe("second");
    expect(there(w, "paper-2")).toBe(false);
    expectConverged(w, new Set(["print/first.txt", "paper/second.txt"]));
    w.fx.close();
  });

  test("a project inside a renamed project gets its own new name below its parent's", async () => {
    const w = await filesWorld(temp.make());
    const client = w.project("Client work");
    const site = w.project("Website", client);
    const p = w.projector();
    p.start();
    settle(p);
    own(w, "client-work/website/sketch.txt", "sketch");
    w.ok("project.set", { project: client, title: "Clients" });
    w.ok("project.set", { project: site, title: "Shop" });

    refresh(w);
    settle(p);
    expect(read(w, "clients/shop/sketch.txt")).toBe("sketch");
    expect(there(w, "client-work")).toBe(false);
    expectConverged(w, new Set(["clients/shop/sketch.txt"]));
    w.fx.close();
  });

  test("a task's path, as an agent is told it, is its file after a refresh", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    const ink = w.add({ under: paper, title: "Order ink" });
    w.ok("project.set", { project: paper, title: "Print" });
    const p = w.projector();
    p.start();
    settle(p);
    refresh(w);
    settle(p);

    const snapshot = readSnapshot(w.fx.conn, TEST_MACHINE);
    const level = (kind: string, title?: string): Level => {
      const node = snapshot.nodes.find((n) => n.kind === kind && (title ?? n.title) === n.title);
      if (node === undefined) throw new Error("No such node");
      return {
        kind: node.kind,
        title: node.title,
        slug: node.slug,
        ref: node.task?.ref ?? null,
        settled: false,
      };
    };
    const place = nodePath(snapshot.refPrefix, [
      level("space"),
      level("project", "Print"),
      level("task", "Order ink"),
    ]);
    expect(place.file).toBe(`print/${ink}-order-ink.md`);
    expect(read(w, place.file)).toContain("# Order ink");
    w.fx.close();
  });

  test("a folder that cannot be renamed leaves the files as they were, and the next pass moves it", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    let held = false;
    const p = w.projector((act, path) => {
      if (held && act === "rename" && path === "paper") {
        throw Object.assign(new Error("Held by another program"), { code: "EBUSY" });
      }
    });
    p.start();
    settle(p);
    own(w, "paper/my-notes.txt", "mine");
    w.ok("project.set", { project: paper, title: "Print" });
    refresh(w);

    held = true;
    expect(p.pass()).toMatchObject({ failed: 1, code: "EBUSY", written: 0, removed: 0 });
    expect(read(w, "paper/my-notes.txt")).toBe("mine");
    expect(there(w, "print")).toBe(false);

    held = false;
    settle(p);
    expect(read(w, "print/my-notes.txt")).toBe("mine");
    expectConverged(w, new Set(["print/my-notes.txt"]));
    w.fx.close();
  });

  test("a rename, a restart of the service, then a refresh: the person's file is in the new folder", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    const before = w.projector();
    before.start();
    settle(before);
    own(w, "paper/my-notes.txt", "mine");
    w.ok("project.set", { project: paper, title: "Print" });
    settle(before);

    const after = w.projector();
    after.start();
    refresh(w);
    settle(after);
    expect(read(w, "print/my-notes.txt")).toBe("mine");
    expect(there(w, "paper")).toBe(false);
    expectConverged(w, new Set(["print/my-notes.txt"]));
    w.fx.close();
  });

  test("a stop right after a folder's rename is finished by the next start, a project inside it too", async () => {
    const w = await filesWorld(temp.make());
    const client = w.project("Client work");
    const site = w.project("Website", client);
    const first = w.projector();
    first.start();
    settle(first);
    own(w, "client-work/website/sketch.txt", "sketch");
    w.ok("project.set", { project: client, title: "Clients" });
    w.ok("project.set", { project: site, title: "Shop" });
    refresh(w);

    let renamed = false;
    const killed = w.projector((act, path) => {
      if (act === "rename" && path === "client-work") renamed = true;
      else if (renamed && act === "record") throw new Killed();
    });
    killed.start();
    expect(() => killed.pass()).toThrow(Killed);
    expect(there(w, "clients/website/sketch.txt")).toBe(true);

    const again = w.projector();
    again.start();
    settle(again);
    expect(read(w, "clients/shop/sketch.txt")).toBe("sketch");
    expect(existsSync(join(w.space, "rescued"))).toBe(false);
    expectConverged(w, new Set(["clients/shop/sketch.txt"]));
    w.fx.close();
  });

  test("a project moved into a project made since the last pass goes into it with the person's file", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    const p = w.projector();
    p.start();
    settle(p);
    own(w, "paper/my-notes.txt", "mine");
    const office = w.project("Office");
    w.ok("project.move", { project: paper, under: office });

    settle(p);
    expect(read(w, "office/paper/my-notes.txt")).toBe("mine");
    expect(there(w, "paper")).toBe(false);
    expectConverged(w, new Set(["office/paper/my-notes.txt"]));
    w.fx.close();
  });

  test("a folder of the person's at the new name is in the way: nothing is written into it, the project keeps its folder, and it moves once the way is free", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    const p = w.projector();
    p.start();
    settle(p);
    own(w, "paper/my-notes.txt", "mine");
    mkdirSync(join(w.view, "print"));
    own(w, "print/theirs.txt", "theirs");
    w.ok("project.set", { project: paper, title: "Print" });
    refresh(w);

    expect(p.pass()).toMatchObject({ failed: 1, code: "EEXIST", inTheWay: "print" });
    expect(readdirSync(join(w.view, "print"))).toEqual(["theirs.txt"]);
    expect(read(w, "paper/my-notes.txt")).toBe("mine");
    expect(there(w, "paper/_index.md")).toBe(true);
    // A second refresh, with the folder still there, takes it no more than the first.
    refresh(w);
    expect(p.pass()).toMatchObject({ failed: 1, inTheWay: "print" });
    expect(readdirSync(join(w.view, "print"))).toEqual(["theirs.txt"]);

    renameSync(join(w.view, "print"), join(w.view, "kept"));
    settle(p);
    expect(read(w, "print/my-notes.txt")).toBe("mine");
    expect(read(w, "kept/theirs.txt")).toBe("theirs");
    expectConverged(w, new Set(["print/my-notes.txt", "kept/theirs.txt"]));
    w.fx.close();
  });

  test("a new project given the name of one that waits waits too, and both get their folders once the way is free", async () => {
    const w = await filesWorld(temp.make());
    const paper = w.project("Paper");
    const p = w.projector();
    p.start();
    settle(p);
    own(w, "paper/my-notes.txt", "mine");
    mkdirSync(join(w.view, "print"));
    own(w, "print/theirs.txt", "theirs");
    w.ok("project.set", { project: paper, title: "Print" });
    refresh(w);
    expect(p.pass()).toMatchObject({ failed: 1, inTheWay: "print" });

    const again = w.project("Paper");
    const pens = w.add({ under: again, title: "Buy pens" });
    expect(p.pass()).toMatchObject({ failed: 1, inTheWay: "print" });
    expect(there(w, `paper/${pens}-buy-pens.md`)).toBe(false);
    expect(read(w, "paper/my-notes.txt")).toBe("mine");

    renameSync(join(w.view, "print"), join(w.view, "kept"));
    const restarted = w.projector();
    restarted.start();
    settle(restarted);
    expect(read(w, "print/my-notes.txt")).toBe("mine");
    expect(read(w, `paper/${pens}-buy-pens.md`)).toContain("# Buy pens");
    expect(there(w, "paper/my-notes.txt")).toBe(false);
    expectConverged(w, new Set(["print/my-notes.txt", "kept/theirs.txt"]));
    w.fx.close();
  }, 20_000);
});
