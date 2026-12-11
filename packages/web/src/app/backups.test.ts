// Settings > Backups' model: a space is one group whichever folders hold its backups, and a delete's
// confirmation claims only what the list shows.
import { describe, expect, test } from "vitest";
import type { BackupRow, BackupsRead, BackupsView } from "@ttasks/contracts/backups";
import { deletionOf, groupsOf, leftBehind, sizeText, unreadOf } from "./backups.ts";

const row = (id: string, created_at: string, state: BackupRow["state"] = "ok"): BackupRow => ({
  id,
  name: id,
  kind: "daily",
  created_at,
  state,
  size: 1000,
});

const VIEW: BackupsView = {
  own: "~/.ttasks-backups",
  chosen: "/media/drive",
  key: "drive",
  spaces: [
    { id: "sp_work", key: "drive", name: "Work", checked: "2026-12-10T12:00:00.000Z" },
    { id: "sp_life", key: "other", name: "Life", folder: "/media/other" },
  ],
  removed: [{ id: "sp_old", name: "Old" }],
  folders: [
    { key: "own", path: "~/.ttasks-backups" },
    { key: "drive", path: "/media/drive" },
    { key: "other", path: "/media/other" },
  ],
};

const READS = new Map<string, BackupsRead>([
  [
    "own",
    {
      key: "own",
      state: "read",
      spaces: [
        {
          space: "sp_work",
          backups: [row("w1", "2026-12-01T12:00:00.000Z")],
          files_size: 500,
        },
        { space: "sp_old", backups: [row("o1", "2026-11-01T12:00:00.000Z")], files_size: 0 },
      ],
    },
  ],
  [
    "drive",
    {
      key: "drive",
      state: "read",
      spaces: [
        {
          space: "sp_work",
          backups: [row("w3", "2026-12-11T12:00:00.000Z"), row("w2", "2026-12-10T12:00:00.000Z")],
          files_size: 0,
        },
      ],
    },
  ],
]);

describe("[A1.5.backup.page-model] the page's list and what a delete claims", () => {
  test("a space is one group, its folder now first; a removed space is named; a folder not read yet says so", () => {
    const groups = groupsOf(VIEW, READS);
    expect(groups.map((g) => [g.id, g.listed])).toEqual([
      ["sp_work", true],
      ["sp_life", true],
      ["sp_old", false],
    ]);
    const [work, life, old] = groups;
    expect(work?.folders.map((f) => [f.key, f.current])).toEqual([
      ["drive", true],
      ["own", false],
    ]);
    expect(work?.folders[1] !== undefined && leftBehind(work.folders[1])).toBe(true);
    expect(life?.folders).toMatchObject([{ key: "other", current: true, state: "reading" }]);
    expect(old?.name).toBe("Old");
  });

  test("the confirmation says when the choice takes a space's newest backup, all of them, or the one checked by a restore", () => {
    const groups = groupsOf(VIEW, READS);
    const newest = deletionOf(groups, new Set(["w3"]), undefined);
    expect(newest).toMatchObject({ count: 1, size: 1000, unchecked: false });
    expect(newest.newest.map((g) => g.id)).toEqual(["sp_work"]);
    expect(newest.all).toEqual([]);

    const checked = deletionOf(groups, new Set(["w2"]), undefined);
    expect(checked.unchecked).toBe(true);
    expect(checked.newest).toEqual([]);

    const all = deletionOf(groups, new Set(["w1", "w2", "w3"]), undefined);
    expect(all.all.map((g) => g.id)).toEqual(["sp_work"]);

    // A folder a space left goes with its attached files: their room is counted.
    const left = groups[0]?.folders[1];
    expect(deletionOf(groups, new Set(["w1"]), left).size).toBe(1500);
    // A removed space's backups claim nothing about the spaces here.
    expect(deletionOf(groups, new Set(["o1"]), undefined)).toMatchObject({ newest: [], all: [] });
  });

  test("a folder a space left that holds only attached files still lists, with Delete all", () => {
    const reads = new Map(READS).set("own", {
      key: "own",
      state: "read",
      spaces: [{ space: "sp_work", backups: [], files_size: 500 }],
    });
    const [work] = groupsOf(VIEW, reads);
    const left = work?.folders.find((f) => f.key === "own");
    expect(left).toMatchObject({ current: false, backups: [], filesSize: 500 });
    expect(left !== undefined && leftBehind(left)).toBe(true);
  });

  test("a folder of the space that has not given its backups is named, and counts for nothing", () => {
    const reads = new Map(READS);
    reads.delete("own");
    const groups = groupsOf(VIEW, reads);
    const unread = unreadOf(VIEW, reads);
    const all = deletionOf(groups, new Set(["w2", "w3"]), undefined, unread);
    expect(all.all.map((g) => g.id)).toEqual(["sp_work"]);
    expect(all.uncounted.map((f) => [f.key, f.state])).toEqual([
      ["own", "reading"],
      ["other", "reading"],
    ]);
  });

  test("the folder in use is found by its key, whatever text names it", () => {
    const view: BackupsView = {
      ...VIEW,
      spaces: [{ id: "sp_life", key: "other", name: "Life", folder: "/Volumes/Other/" }],
    };
    const [life] = groupsOf(view, READS);
    expect(life?.folders.map((f) => [f.key, f.current])).toEqual([["other", true]]);
  });

  test("a folder read only in part is named as not counted, and its backups still list", () => {
    const reads = new Map(READS).set("own", {
      key: "own",
      state: "read",
      incomplete: true,
      spaces: [
        { space: "sp_work", backups: [row("w1", "2026-12-01T12:00:00.000Z")], files_size: 500 },
      ],
    });
    const unread = unreadOf(VIEW, reads);
    expect(unread.map((f) => [f.key, f.state])).toEqual([
      ["own", "unreadable"],
      ["other", "reading"],
    ]);
    expect(groupsOf(VIEW, reads)[0]?.folders.find((f) => f.key === "own")?.backups).toHaveLength(1);
  });

  test("the confirmation lists each chosen backup itself, oldest first", () => {
    const deletion = deletionOf(groupsOf(VIEW, READS), new Set(["w3", "w2"]), undefined);
    expect(deletion.spaces.map((s) => s.picked.map((b) => b.id))).toEqual([["w2", "w3"]]);
  });

  test("sizes read in the unit that fits", () => {
    expect([950, 9_500, 312_000, 3_100_000].map(sizeText)).toEqual([
      "950 B",
      "9.5 kB",
      "312 kB",
      "3.1 MB",
    ]);
  });
});
