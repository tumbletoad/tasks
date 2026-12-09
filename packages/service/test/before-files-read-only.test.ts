// A space from before files (revision 1.1) whose upgrade cannot take its backup: this machine set
// its backups folder on a drive that is not connected. The service serves it read-only, and its
// tasks and notes read as a space's without files. The contract world's space is made one by
// removing the one table 1.2 added. Fixture text only.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { encodeRevision } from "@ttasks/storage";
import { rawWriter } from "../../storage/test/backup-helpers.ts";
import { opCall } from "../src/ops/index.ts";
import { contractWorld } from "./contract/suite.ts";
import { classSession } from "./ops-helpers.ts";

const BEFORE_FILES = { major: 1, minor: 1 } as const;

/** Gives the closed space in `folder` the revision before files: 1.2 only added `attachments`. */
async function beforeFiles(folder: string): Promise<void> {
  const db = await rawWriter(folder);
  try {
    db.exec("DROP TABLE attachments");
    db.exec(
      `UPDATE space SET format_major = ${String(BEFORE_FILES.major)}, ` +
        `format_minor = ${String(BEFORE_FILES.minor)}`,
    );
    db.pragma("user_version", encodeRevision(BEFORE_FILES));
  } finally {
    db.close();
  }
  const manifest = join(folder, "space.json");
  const json = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
  writeFileSync(manifest, `${JSON.stringify({ ...json, format: BEFORE_FILES }, null, 2)}\n`);
}

describe("[A1.5.attachments.older-read-only] a space from before files, served read-only, still reads", () => {
  test("an upgrade whose backups folder is away leaves the space read-only, and its tasks and notes read without files", async () => {
    const world = await contractWorld("before-files-read-only");
    try {
      const folder = world.service.ops.spaces().find((s) => s.id === world.space)?.folder;
      if (folder === undefined) throw new Error("The world's space is not served");
      const user = { class: "cli-interactive", env: {} } as const;
      const call = (op: string, input: Record<string, unknown>) =>
        opCall(world.service.ops, user, { op, input, space: world.space });
      const added = (await call("task.add", {
        tasks: [{ title: "Fixture mend the fence", under: "Garden" }],
        request_id: "before-files-0001",
      })) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";
      await call("entry.add", {
        task: ref,
        kind: "note",
        text: "Fixture posts are ordered",
        request_id: "before-files-0002",
      });
      const person = await classSession(world.home, world.path, "cli-interactive");
      try {
        await person.call("space/close", { space: world.space });
        await beforeFiles(folder);
        const settings = join(world.home, "state", "spaces");
        mkdirSync(settings, { recursive: true });
        writeFileSync(
          join(settings, `${world.space}.json`),
          JSON.stringify({ backup: { dir: join(world.root, "away") } }),
        );
        await person.call("space/open", { path: folder });
      } finally {
        person.close();
      }
      const served = world.service.ops.spaces().find((s) => s.id === world.space);
      expect(served).toMatchObject({ state: "read_only", reason: "migration_failed" });
      const read = (await call("task.get", { task: ref, sections: ["notes", "log"] })) as {
        task: { ref: string };
        sections: { notes: Record<string, unknown>[] };
      };
      expect(read.task.ref).toBe(ref);
      expect(read.sections.notes).toEqual([
        expect.objectContaining({ text: "Fixture posts are ordered" }),
      ]);
      expect(read.sections.notes[0]).not.toHaveProperty("files");
    } finally {
      await world.close();
    }
  });
});
