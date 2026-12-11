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
const backups = String.raw`C:\Users\p\.ttasks-backups`;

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
  backups,
  home: undefined,
  service: true,
  agents: true,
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
      `             the backups of your spaces, in ${backups}`,
    ]);
    // Nothing runs: no row for it.
    expect(uninstallPlanMessage(daily, [], PLAIN_STYLE)).not.toMatch(/Ends/);
  });

  test("the plan names only what there is: no service entry, no agent app's entry and no backups, none named", () => {
    const bare = {
      ...daily,
      windowsEntries: { startMenu: false, path: false, apps: false },
      backups: undefined,
      service: false,
      agents: false,
    };
    expect(lines(uninstallPlanMessage(bare, [], PLAIN_STYLE))).toEqual([
      "This removes TTasks's program from this account.",
      `  Removes    the program (1.1.0 and 1.2.0), in ${root}`,
      `             the ttasks command, in ${bin}`,
      `  Keeps      your data, in ${daily.data}`,
    ]);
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
      `             the backups of your spaces, in ${backups}`,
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
      `             the backups of your spaces, in ${backups}`,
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

  test("macOS: the app in ~/Applications while it is the install's own, and the PATH line; an app that is not stays and is named", () => {
    const macRoot = "/Users/p/.local/share/ttasks";
    const app = "/Users/p/Applications/TTasks.app";
    const facts: UninstallFacts = {
      ...daily,
      platform: "darwin",
      root: macRoot,
      bin: "/Users/p/.local/bin",
      removals: [
        { path: "/Users/p/.local/bin/ttasks", kind: "file" },
        { path: `${macRoot}/current`, kind: "file" },
      ],
      windowsEntries: { startMenu: false, path: false, apps: false },
      mac: { app, own: true, present: true, pathLine: true },
    };
    const plan = uninstallPlanMessage(facts, [], PLAIN_STYLE);
    expect(plan).toContain(`the TTasks app, in ${app}\n`);
    expect(plan).toContain("the PATH line it added, in ~/.zprofile\n");
    const done = uninstalledMessage(
      facts,
      {
        ...clean,
        windowsEntries: { ...clean.windowsEntries, startMenu: false, apps: false },
        removed: facts.removals.map((r) => r.path),
        mac: { app: "removed", pathLine: true },
      },
      PLAIN_STYLE,
    );
    expect(done).toContain(`the TTasks app, in ${app}\n`);
    expect(done).toContain("the PATH line it added, in ~/.zprofile\n");

    const foreign = { ...facts, mac: { app, own: false, present: true, pathLine: false } };
    const kept = uninstallPlanMessage(foreign, [], PLAIN_STYLE);
    expect(kept).not.toContain("the TTasks app, in");
    expect(kept).toContain(`${app}, which is not the app this install put there, or was changed`);
  });

  test("in a terminal that shows colour the same words, the result in colour and the paths dim; elsewhere the words alone", () => {
    const colour = terminalStyle(true, {});
    const plan = uninstallPlanMessage(daily, [], colour);
    const result = uninstalledMessage(daily, clean, colour);
    expect(plan).toMatch(ANSI);
    expect(result).toContain("\u001b[32mTTasks's program is uninstalled\u001b[39m");
    expect(result).toContain(`\u001b[2m${daily.data}`);
    const words = terminalStyle(true, { NO_COLOR: "1" });
    expect(plan.replace(ANSI, "")).toBe(uninstallPlanMessage(daily, [], words));
    expect(result.replace(ANSI, "")).toBe(uninstalledMessage(daily, clean, words));
    expect(terminalStyle(false, {})).toBe(PLAIN_STYLE);
  });

  test("every path below the home shows the home as ~, as the page does", () => {
    const facts = { ...daily, home: String.raw`C:\Users\p`, deletion: deletion("data") };
    const said = [
      uninstallPlanMessage(facts, [], terminalStyle(true, {})).replace(ANSI, ""),
      uninstalledMessage(facts, clean, PLAIN_STYLE),
    ].join("\n");
    expect(said).not.toContain(String.raw`C:\Users\p`);
    expect(said).toContain(String.raw`the space Work, in ~\.ttasks\spaces\work`);
    expect(said).toContain(String.raw`the program (1.1.0 and 1.2.0), in ~\.local\share\ttasks`);
  });
});

const at = win32.join;
const home = String.raw`C:\Users\p`;
const WORK = "sp_000000000000000000000000a";
const LIFE = "sp_000000000000000000000000b";
const spacesFolder = at(daily.data, "spaces");
const deletion = (what: "data" | "settings"): DeletionPlan => ({
  what,
  home: daily.data,
  own: true,
  spaces: [
    {
      id: WORK,
      name: "Work",
      folder: at(spacesFolder, "work"),
      backups: what === "data" ? at(backups, WORK) : undefined,
    },
  ],
  elsewhere: [{ id: LIFE, name: "Life", folder: at(home, "Documents", "life") }],
  chosen: [{ name: "Life", dir: at(home, "Backups", "life") }],
  folders: (what === "data"
    ? ["config", "cache", "skills", "state"]
    : ["config", "cache", "state"]
  ).map((name) => ({ name, path: at(daily.data, name) })),
  backups: what === "data" ? backups : undefined,
  backupsLeft: what === "data",
  links: [],
  identity: what === "settings" ? at(daily.data, "state", "machine.json") : undefined,
  skills: what === "settings" ? at(daily.data, "skills") : undefined,
  workdirs: [at(daily.data, "state", "workdirs", `space-${WORK}`)],
  strangers: what === "data" ? [at(daily.data, "notes.txt")] : [],
  unreadable: undefined,
  pairings: { t3: true, phone: false },
  runtimeDir: undefined,
  spacesFolder,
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
  test("--delete-data: each space and its backups and every folder that goes, agent work to look in, and what it leaves with why", () => {
    const facts = { ...daily, deletion: deletion("data") };
    const plan = uninstallPlanMessage(facts, [], PLAIN_STYLE);
    expect(plan).toContain("and deletes your data.");
    const deletes = row(plan, "Deletes");
    expect(deletes.slice(0, 2)).toEqual([
      `the space Work, in ${at(spacesFolder, "work")}`,
      `the backups of Work, in ${at(backups, WORK)}`,
    ]);
    for (const folder of ["config", "cache", "skills", "state"]) {
      expect(deletes.some((line) => line.endsWith(`, in ${at(daily.data, folder)}`))).toBe(true);
    }
    expect(row(plan, "Look in")).toEqual([
      `${at(daily.data, "state", "workdirs", `space-${WORK}`)}: what an agent made there outside a project folder may be its only copy`,
    ]);
    expect(row(plan, "Leaves")).toEqual([
      `the space Life, in ${at(home, "Documents", "life")}, and its backups: after a new install, open it again from its folder`,
      `the backups folder set by hand for Life, ${at(home, "Backups", "life")}: what is in it stays`,
      `what else is in ${backups}: backups of spaces this does not delete`,
      `${at(daily.data, "notes.txt")}, which is not TTasks's`,
      "T3 Code's record of the pairing: remove TTasks there",
    ]);
    expect(row(plan, "Keeps")).toEqual([]);
    expect(plan).toContain(
      "Everything in the folders under Deletes goes, and cannot be brought back.",
    );
  });

  test("after it, Deleted names only what went: a marker that did not go gets no line", () => {
    const facts = { ...daily, deletion: deletion("data") };
    const done = uninstalledMessage(
      facts,
      {
        ...clean,
        deleted: [
          at(backups, WORK),
          at(spacesFolder, "work", "space.json"),
          at(spacesFolder, "work"),
          at(daily.data, "cache"),
        ],
      },
      PLAIN_STYLE,
    );
    expect(done).toContain("TTasks's program is uninstalled, and your data is deleted.");
    expect(row(done, "Deleted")).toEqual([
      `the space Work, in ${at(spacesFolder, "work")}`,
      `the backups of Work, in ${at(backups, WORK)}`,
      `the cache, in ${at(daily.data, "cache")}`,
    ]);
    expect(row(done, "Reinstall")).toEqual(["install TTasks again to start afresh"]);
    const marked = uninstalledMessage(
      facts,
      { ...clean, deleted: [at(home, "code", "project", ".ttasks-marker")] },
      PLAIN_STYLE,
    );
    expect(row(marked, "Deleted")).toEqual([
      "the markers TTasks put in these spaces' project folders, where no other space uses one",
    ]);
  });

  test("--delete-settings: what goes, and each space, the backups, this computer's identity, the skills and an agent's work it keeps; a chosen backup folder is forgotten", () => {
    const facts = { ...daily, deletion: deletion("settings") };
    const plan = uninstallPlanMessage(facts, [], PLAIN_STYLE);
    expect(plan).toContain("and deletes its settings.");
    expect(row(plan, "Deletes")).toHaveLength(3);
    expect(row(plan, "Look in")).toEqual([]);
    expect(row(plan, "Keeps")).toEqual([
      `the space Work, in ${at(spacesFolder, "work")}`,
      `the space Life, in ${at(home, "Documents", "life")}: after a new install, open it again from its folder`,
      `the backups of your spaces, in ${backups}`,
      `this computer's identity, in ${at(daily.data, "state", "machine.json")}: with it a new install works in your spaces again`,
      `your skills, in ${at(daily.data, "skills")}`,
      `${at(daily.data, "state", "workdirs", `space-${WORK}`)}: what an agent made there outside a project folder`,
    ]);
    expect(row(plan, "Leaves")).toContain(
      `the backups folder set by hand for Life, ${at(home, "Backups", "life")}: it stays, and TTasks forgets this setting`,
    );
    // Skills are named only when there are some.
    const none = { ...daily, deletion: { ...deletion("settings"), skills: undefined } };
    expect(uninstallPlanMessage(none, [], PLAIN_STYLE)).not.toContain("your skills");
    const done = uninstalledMessage(
      facts,
      { ...clean, deleted: [at(daily.data, "config")] },
      PLAIN_STYLE,
    );
    expect(done).toContain("TTasks's program is uninstalled, and its settings are deleted.");
    expect(row(done, "Reinstall")).toEqual([
      `install TTasks again: its welcome offers the spaces in ${spacesFolder}; for a space elsewhere, choose I already have a space`,
    ]);
  });

  test("a registration that cannot be read and a spaces folder that is a link are said in one line each", () => {
    const facts = {
      ...daily,
      deletion: {
        ...deletion("data"),
        elsewhere: [],
        chosen: [],
        unreadable: at(daily.data, "config", "machine.toml"),
        links: [{ path: spacesFolder, target: at("D:", "spaces") }],
      },
    };
    const leaves = row(uninstallPlanMessage(facts, [], PLAIN_STYLE), "Leaves");
    expect(leaves).toContain(
      `${at("D:", "spaces")}, where the link ${spacesFolder} leads: the link goes, and this stays`,
    );
    expect(leaves).toContain(
      `${at(daily.data, "config", "machine.toml")} cannot be read, so a space outside ${spacesFolder} is not named here; nothing of it is deleted`,
    );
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
      deletion("data"),
      {
        deleted: [at(spacesFolder, "work")],
        failed: { path: at(daily.data, "cache"), code: "EBUSY" },
      },
      "--delete-data",
      "win32",
      undefined,
      PLAIN_STYLE,
    );
    expect(said).toContain("TTasks is not uninstalled: deleting stopped, and the program stays.");
    expect(row(said, "Deleted")).toEqual([`the space Work, in ${at(spacesFolder, "work")}`]);
    expect(row(said, "Stopped")).toEqual([
      `${at(daily.data, "cache")}: in use by a running program; it may be partly gone`,
    ]);
    expect(row(said, "Go on")).toEqual([
      "fix what is named, then run ttasks uninstall --delete-data again",
    ]);
  });

  test("a stop inside a space: the space is not called deleted, and the stop names it with the path", () => {
    const stuck = at(spacesFolder, "work", "files", "report.pdf");
    const said = deletionStoppedMessage(
      deletion("data"),
      {
        deleted: [at(backups, WORK), at(spacesFolder, "work", "tasks.db")],
        failed: { path: stuck, code: "EBUSY" },
      },
      "--delete-data",
      "win32",
      undefined,
      PLAIN_STYLE,
    );
    expect(row(said, "Deleted")).toEqual([`the backups of Work, in ${at(backups, WORK)}`]);
    expect(row(said, "Stopped")).toEqual([
      `the space Work, in ${at(spacesFolder, "work")}, at ${stuck}: in use by a running program; the space may be partly gone`,
    ]);
  });

  test("a space whose copy elsewhere stays: its backups are not deleted, and the copy keeps them", () => {
    const plan = deletion("data");
    const copy: DeletionPlan["elsewhere"][number] = {
      id: WORK,
      name: "Work",
      folder: at(home, "Documents", "work"),
    };
    const said = uninstallPlanMessage(
      {
        ...daily,
        deletion: {
          ...plan,
          spaces: plan.spaces.map((s) => ({ ...s, backups: undefined })),
          elsewhere: [copy],
        },
      },
      [],
      PLAIN_STYLE,
    );
    expect(row(said, "Deletes")).toContain(
      `the space Work, in ${at(spacesFolder, "work")}: its backups stay with its copy in ${copy.folder}`,
    );
    expect(row(said, "Deletes").join("\n")).not.toContain("the backups of Work");
    expect(row(said, "Leaves")).toContain(
      `the space Work, in ${copy.folder}, and its backups: after a new install, open it again from its folder`,
    );
  });
});
