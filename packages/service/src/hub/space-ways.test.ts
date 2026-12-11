import { CLI_NAME } from "@ttasks/brand";
import { describe, expect, test } from "vitest";
import { SPACE_REASONS } from "./log.ts";
import { pageWayOf, wayOutOf } from "./space-ways.ts";

/** Reasons whose open writes its own message, with its way out (spaces.ts). */
const OWN_MESSAGE = ["network_filesystem", "synced_folder", "migration_failed"];

describe("[A2.3.1.hub.space-way-out] every space that is not open for writing names its way out", () => {
  test("each reason has its own message or a way out; an open space has none", () => {
    for (const reason of SPACE_REASONS) {
      if (OWN_MESSAGE.includes(reason)) continue;
      const way = wayOutOf("unavailable", reason) ?? wayOutOf("read_only", reason);
      expect(way, reason).toBeDefined();
    }
    expect(wayOutOf("unavailable", "needs_recovery")).toContain(
      `${CLI_NAME} space recover <folder>`,
    );
    expect(wayOutOf("read_only", "read_only_copy")).toContain(`${CLI_NAME} space claim <folder>`);
    expect(wayOutOf("read_only", "not_authority")).toContain(`${CLI_NAME} space claim <folder>`);
    expect(wayOutOf("open", "needs_recovery")).toBeUndefined();
    expect(wayOutOf("opening", undefined)).toBeUndefined();
  });

  test("where the page has a button, its words say what happened and name no command; elsewhere they are the command line's", () => {
    const pressed = {
      missing: "again",
      locked_elsewhere: "again",
      open_failed: "again",
      needs_recovery: "recover",
    } as const;
    for (const reason of Object.keys(pressed) as (keyof typeof pressed)[]) {
      expect(pageWayOf("unavailable", reason), reason).toBe(pressed[reason]);
      const page = wayOutOf("unavailable", reason, "page") ?? "";
      const cli = wayOutOf("unavailable", reason) ?? "";
      // One cause, two endings; the page names the folder it has no column for.
      expect(
        cli.startsWith(page.split(". ")[0]?.replace("<folder>", "this folder") ?? "-"),
        reason,
      ).toBe(true);
      expect(page, reason).not.toContain(`${CLI_NAME} space open`);
      expect(page, reason).not.toContain(`${CLI_NAME} space recover`);
      expect(page, reason).not.toContain("service restart");
    }
    expect(wayOutOf("unavailable", "missing", "page")).toMatch(
      /^There is no space in <folder> now\. /u,
    );
    expect(wayOutOf("unavailable", "missing")).toMatch(/^There is no space in this folder now\. /u);
    expect(wayOutOf("unavailable", "needs_recovery", "page")).toContain(
      "The folder as it was is kept beside it.",
    );
    // The page cannot restore: a space that keeps failing to open still names the restore.
    expect(wayOutOf("unavailable", "open_failed", "page")).toContain(
      `${CLI_NAME} space restore latest`,
    );
    expect(pageWayOf("unavailable", "migration_failed")).toBe("upgrade");
    // A damaged space, served or not, has its one way back: the page's Restore, which asks first.
    expect(pageWayOf("read_only", "damaged")).toBe("restore");
    expect(pageWayOf("unavailable", "damaged")).toBe("restore");
    // Where its folder takes no new database (synced, not confirmed), its words name a new folder.
    expect(pageWayOf("read_only", "damaged", false)).toBeUndefined();
    expect(wayOutOf("read_only", "damaged")).toContain(
      `${CLI_NAME} space restore latest --in-place <folder>`,
    );
    expect(wayOutOf("read_only", "damaged", "page")).not.toContain(CLI_NAME);
    // Nothing to press for these: their words stay, without a button that cannot work.
    for (const reason of [
      "format_too_new",
      "format_too_old",
      "other_space",
      "linked_database",
    ] as const) {
      expect(pageWayOf("unavailable", reason), reason).toBeUndefined();
      expect(wayOutOf("unavailable", reason, "page")).toBe(wayOutOf("unavailable", reason));
    }
    expect(pageWayOf("open", undefined)).toBeUndefined();
    expect(pageWayOf("read_only", "read_only_copy")).toBeUndefined();
  });
});
