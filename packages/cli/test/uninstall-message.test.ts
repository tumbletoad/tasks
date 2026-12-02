// What an uninstall says, as a person reads it: before the question what goes, what is ended and
// what stays; after it the result and a row each, the same words with colour and without.
import { win32 } from "node:path";
import { describe, expect, test } from "vitest";
import { PLAIN_STYLE, terminalStyle } from "@ttasks/brand/terminal";
import type { DeletionPlan } from "@ttasks/service/version-uninstall";
import {
  deletionStoppedMessage,
  uninstalledMessage,
  uninstallPlanMessage,
  type UninstallDone,
  type UninstallFacts,
} from "../src/uninstall-message.ts";

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");
const root = String.raw`C:\Users\p\.local\share\ttasks`;
const bin = String.raw`C:\Users\p\.local\bin`;

const daily: UninstallFacts = {
  platform: "win32",
  root,
  bin,
  desktopEntry: undefined,
  removals: [
    { path: `${bin}\\ttasks.exe`, kind: "file" },
    { path: `${bin}\\ttasksw.exe`, kind: "file" },
    { path: `${root}\\current`, kind: "file" },
    { path: `${root}\\versions\\1.1.0`, kind: "version" },
    { path: `${root}\\versions\\1.2.0`, kind: "version" },
    { path: `${root}\\versions`, kind: "empty-folder" },
    { path: root, kind: "empty-folder" },
  ],
  unproven: [],
  windowsEntries: { startMenu: true, path: false, apps: true },
  data: String.raw`C:\Users\p\.ttasks`,
  backups: String.raw`C:\Users\p\.ttasks-backups`,
};

const clean: UninstallDone = {
  agents: { removed: [], kept: [], failed: [] },
  service: true,
  windowsEntries: { startMenu: true, path: false, apps: true, kept: [], failed: [] },
  ended: [],
  running: [],
  removed: daily.removals.map((r) => r.path),
  kept: [],
  failed: [],
};

const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");

describe("[A2.cli.uninstall.message] what an uninstall says before and after", () => {
  test("before the question: what goes in a few lines, what is ended, and where the data stays", () => {
    const said = lines(
      uninstallPlanMessage(daily, ["ttasks.exe (process 4242, started by pwsh.exe)"], PLAIN_STYLE),
    );
    expect(said).toEqual([
      "This removes TTasks's program from this account.",
      `  Removes    the program (1.1.0 and 1.2.0), in ${root}`,
      `             the ttasks command, in ${bin}`,
      "             its service, its Start menu entry and its entry in Settings > Apps",
      "             its entries and instruction blocks in your agent apps",
      "  Ends       ttasks.exe (process 4242, started by pwsh.exe)",
      `  Keeps      your data, in ${daily.data}`,
      `             the backups of your spaces, in ${daily.backups}`,
    ]);
    // Nothing runs: no row for it.
    expect(uninstallPlanMessage(daily, [], PLAIN_STYLE)).not.toMatch(/Ends/);
  });

  test("after it: the result first, then what was removed, what was ended, what stays and how to come back", () => {
    const said = lines(
      uninstalledMessage(
        daily,
        {
          ...clean,
          agents: {
            removed: [
              { app: "Claude Code", home: "C:\\Users\\p\\.claude", instance: "default" },
              { app: "Claude Code", home: "C:\\Users\\p\\.claude-work", instance: "work" },
              { app: "Codex", home: "C:\\Users\\p\\.codex" },
            ],
            kept: [
              {
                what: "its instruction block",
                file: "C:\\Users\\p\\.codex\\AGENTS.md",
                why: "you changed it",
              },
            ],
            failed: [],
          },
          ended: ["ttasks.exe (process 4242, started by pwsh.exe)"],
        },
        PLAIN_STYLE,
      ),
    );
    expect(said).toEqual([
      "TTasks's program is uninstalled.",
      `  Removed    the program, in ${root}`,
      `             the ttasks command, in ${bin}`,
      "             its service, its Start menu entry and its entry in Settings > Apps",
      "             its entries in your agent apps",
      "               Claude Code (instance default), in C:\\Users\\p\\.claude",
      "               Claude Code (instance work), in C:\\Users\\p\\.claude-work",
      "               Codex, in C:\\Users\\p\\.codex",
      "  Ended      ttasks.exe (process 4242, started by pwsh.exe)",
      `  Kept       your data, in ${daily.data}`,
      `             the backups of your spaces, in ${daily.backups}`,
      "             its instruction block, in C:\\Users\\p\\.codex\\AGENTS.md: you changed it",
      "  Reinstall  install TTasks again, and your spaces are there as you left them",
    ]);
  });

  test("what could not go is left for the person, named in words, and only what went is called removed", () => {
    const said = uninstalledMessage(
      daily,
      {
        ...clean,
        removed: [
          `${bin}\\ttasks.exe`,
          `${bin}\\ttasksw.exe`,
          `${root}\\current`,
          `${root}\\versions\\1.1.0`,
        ],
        failed: [
          { path: `${root}\\versions\\1.2.0`, code: "EBUSY" },
          { path: `${bin}\\ttasksw.exe`, code: "EPERM" },
        ],
        windowsEntries: { ...clean.windowsEntries, apps: false, failed: ["windows:apps"] },
      },
      PLAIN_STYLE,
    );
    expect(lines(said)).toEqual([
      "TTasks's program is not fully uninstalled: remove what is left by hand.",
      `  Removed    version 1.1.0, in ${root}`,
      `             the ttasks command, in ${bin}`,
      "             its service and its Start menu entry",
      `  Left       ${root}\\versions\\1.2.0: in use by a running program`,
      `             ${bin}\\ttasksw.exe: no permission`,
      "             its entry in Settings > Apps: it could not be taken back",
      `  Kept       your data, in ${daily.data}`,
      `             the backups of your spaces, in ${daily.backups}`,
    ]);
    expect(said).not.toMatch(/EBUSY|EPERM/);
  });

  test("what was not seen gone is not called ended; what still runs is left, and goes once it ends", () => {
    const said = lines(
      uninstalledMessage(
        daily,
        { ...clean, running: ["ttasks.exe (process 70, started by pwsh.exe)"] },
        PLAIN_STYLE,
      ),
    );
    expect(said[0]).toBe("TTasks's program is uninstalled.");
    expect(said).toContain(
      "  Left       ttasks.exe (process 70, started by pwsh.exe): its files go once it ends",
    );
    expect(said.join("\n")).not.toMatch(/Ended/);
  });

  test("Linux: its entry in your apps, no Windows entries", () => {
    const linuxRoot = "/home/p/.local/share/ttasks";
    const facts: UninstallFacts = {
      ...daily,
      platform: "linux",
      root: linuxRoot,
      bin: "/home/p/.local/bin",
      desktopEntry: "/home/p/.local/share/applications/ttasks.desktop",
      removals: [
        { path: "/home/p/.local/share/applications/ttasks.desktop", kind: "file" },
        { path: "/home/p/.local/bin/ttasks", kind: "file" },
        { path: `${linuxRoot}/current`, kind: "file" },
      ],
      windowsEntries: { startMenu: false, path: false, apps: false },
    };
    expect(uninstallPlanMessage(facts, [], PLAIN_STYLE)).toContain(
      "             its service and its entry in your apps\n",
    );
  });

  test("in a terminal that shows colour the same words, the result in colour and the paths dim; elsewhere the words alone", () => {
    const colour = terminalStyle(true, {});
    const plan = uninstallPlanMessage(daily, [], colour);
    const result = uninstalledMessage(daily, clean, colour);
    expect(plan).toMatch(ANSI);
    expect(result).toContain("\u001b[32mTTasks's program is uninstalled\u001b[39m");
    expect(result).toContain(`\u001b[2m${daily.data}`);
    expect(plan.replace(ANSI, "")).toBe(uninstallPlanMessage(daily, [], PLAIN_STYLE));
    expect(result.replace(ANSI, "")).toBe(uninstalledMessage(daily, clean, PLAIN_STYLE));
    expect(terminalStyle(false, {})).toBe(PLAIN_STYLE);
  });
});

const at = win32.join;
const home = String.raw`C:\Users\p`;
const WORK = "sp_000000000000000000000000a";
const deletion = (what: "data" | "settings"): DeletionPlan => ({
  what,
  home: daily.data,
  own: true,
  spaces: [
    {
      id: WORK,
      name: "Work",
      folder: at(daily.data, "spaces", "work"),
      inside: true,
      backups: at(daily.backups, WORK),
      chosen: false,
    },
    {
      id: "sp_000000000000000000000000b",
      name: "Life",
      folder: at(home, "Documents", "life"),
      inside: false,
      backups: at(home, "Backups", "life"),
      chosen: true,
    },
  ],
  folders: (what === "data"
    ? ["config", "cache", "skills", "state"]
    : ["config", "cache", "state"]
  ).map((name) => ({ name, path: at(daily.data, name) })),
  backups: what === "data" ? daily.backups : undefined,
  workdirs: [at(daily.data, "state", "workdirs", `space-${WORK}`)],
  strangers: what === "data" ? [at(daily.data, "notes.txt")] : [],
  pairings: { t3: true, phone: false },
  runtimeDir: undefined,
  state: at(daily.data, "state"),
});

/** The lines of a row: its label's line and the lines under it. */
function row(text: string, label: string): string[] {
  const all = text.split("\n");
  const start = all.findIndex((line) => line.startsWith(`  ${label.padEnd(9)}  `));
  if (start < 0) return [];
  const end = all.findIndex((line, n) => n > start && !line.startsWith(" ".repeat(13)));
  return all.slice(start, end < 0 ? undefined : end).map((line) => line.slice(13));
}

describe("[A2.cli.uninstall.delete] what --delete-data and --delete-settings say", () => {
  test("--delete-data: every folder that goes by name and path, agent work to look in, and what it leaves with why", () => {
    const facts = { ...daily, deletion: deletion("data") };
    const plan = uninstallPlanMessage(facts, [], PLAIN_STYLE);
    expect(plan).toContain("and deletes your data.");
    const deletes = row(plan, "Deletes");
    expect(deletes[0]).toBe(`the space Work, in ${at(daily.data, "spaces", "work")}`);
    expect(deletes).toContain(`the backups of your spaces, in ${daily.backups}`);
    for (const folder of ["config", "cache", "skills", "state"]) {
      expect(deletes.some((line) => line.endsWith(`, in ${at(daily.data, folder)}`))).toBe(true);
    }
    expect(row(plan, "Look in")).toEqual([
      `${at(daily.data, "state", "workdirs", `space-${WORK}`)}: what an agent made there outside a project folder may be its only copy`,
    ]);
    expect(row(plan, "Leaves")).toEqual([
      `the space Life, in ${at(home, "Documents", "life")}, and its backups: a new install opens it again from its folder`,
      `the backup folder you chose for Life, ${at(home, "Backups", "life")}: what is in it stays`,
      `${at(daily.data, "notes.txt")}, which is not TTasks's`,
      "T3 Code's record of the pairing: remove TTasks there",
    ]);
    expect(row(plan, "Keeps")).toEqual([]);
    expect(plan).toContain(
      "Everything in the folders under Deletes goes, and cannot be brought back.",
    );
    const done = uninstalledMessage(facts, clean, PLAIN_STYLE);
    expect(done).toContain("TTasks's program is uninstalled, and your data is deleted.");
    expect(row(done, "Deleted")).toEqual(deletes);
    expect(row(done, "Reinstall")).toEqual(["install TTasks again to start afresh"]);
  });

  test("--delete-settings: what goes, and each space, the backups and the skills it keeps; a chosen backup folder is forgotten", () => {
    const facts = { ...daily, deletion: deletion("settings") };
    const plan = uninstallPlanMessage(facts, [], PLAIN_STYLE);
    expect(plan).toContain("and deletes its settings.");
    expect(row(plan, "Deletes")).toHaveLength(3);
    expect(row(plan, "Keeps")).toEqual([
      `the space Work, in ${at(daily.data, "spaces", "work")}`,
      `the space Life, in ${at(home, "Documents", "life")}: a new install opens it again from its folder`,
      `the backups of your spaces, in ${daily.backups}`,
      `your skills, in ${at(daily.data, "skills")}`,
    ]);
    expect(row(plan, "Leaves")).toContain(
      `the backup folder you chose for Life, ${at(home, "Backups", "life")}: it stays, and TTasks forgets this choice`,
    );
    const done = uninstalledMessage(facts, clean, PLAIN_STYLE);
    expect(done).toContain("TTasks's program is uninstalled, and its settings are deleted.");
    expect(row(done, "Reinstall")).toEqual([
      `install TTasks again: it starts as on a first install, and finds your spaces in ${at(daily.data, "spaces")}`,
    ]);
  });

  test("a home that was a folder before the install: nothing in it is deleted, in one sentence", () => {
    const work = at("D:", "work");
    const plan = uninstallPlanMessage(
      { ...daily, deletion: { ...deletion("data"), own: false, home: work } },
      [],
      PLAIN_STYLE,
    );
    expect(plan).toContain("This removes TTasks's program from this account.\n");
    expect(row(plan, "Deletes")).toEqual([]);
    expect(row(plan, "Leaves")).toEqual([]);
    expect(row(plan, "Keeps")[0]).toBe(`your data, in ${daily.data}`);
    expect(plan).toContain(
      `${work} was a folder before TTasks was installed in it, so nothing in it is deleted: delete what you want gone yourself.`,
    );
  });

  test("a deletion that stopped: what went, the path that may be partly gone and why, and how to go on", () => {
    const said = deletionStoppedMessage(
      {
        deleted: [at(daily.data, "spaces", "work")],
        failed: { path: at(daily.data, "cache"), code: "EBUSY" },
      },
      "--delete-data",
      PLAIN_STYLE,
    );
    expect(said).toContain("TTasks is not uninstalled: deleting stopped, and the program stays.");
    expect(row(said, "Deleted")).toEqual([at(daily.data, "spaces", "work")]);
    expect(row(said, "Stopped")).toEqual([
      `${at(daily.data, "cache")}: in use by a running program; it may be partly gone`,
    ]);
    expect(row(said, "Go on")).toEqual([
      "fix what is named, then run ttasks uninstall --delete-data again",
    ]);
  });
});
