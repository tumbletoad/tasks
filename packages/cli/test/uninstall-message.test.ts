// What an uninstall says, as a person reads it: before the question what goes, what is ended and
// what stays; after it the result and a row each, the same words with colour and without.
import { describe, expect, test } from "vitest";
import { PLAIN_STYLE, terminalStyle } from "@ttasks/brand/terminal";
import {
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
  agents: { changed: false, lines: [] },
  service: true,
  windowsEntries: { startMenu: true, path: false, apps: true, kept: [] },
  ended: [],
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
            changed: true,
            lines: ["Codex · C:\\Users\\p\\.codex (instance default)", "  removed"],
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
      "               Codex · C:\\Users\\p\\.codex (instance default)",
      "                 removed",
      "  Ended      ttasks.exe (process 4242, started by pwsh.exe)",
      `  Kept       your data, in ${daily.data}`,
      `             the backups of your spaces, in ${daily.backups}`,
      "  Reinstall  install TTasks again, and your spaces are there as you left them",
    ]);
  });

  test("what could not go is left for the person, named, and the data still stands", () => {
    const said = uninstalledMessage(
      daily,
      {
        ...clean,
        removed: [`${bin}\\ttasks.exe`, `${bin}\\ttasksw.exe`, `${root}\\current`],
        failed: [`${root}\\versions\\1.2.0 (EBUSY)`],
        kept: [root],
      },
      PLAIN_STYLE,
    );
    expect(lines(said)[0]).toBe(
      "TTasks's program is not fully uninstalled: remove what is left by hand.",
    );
    expect(said).toContain(`  Left       ${root}\\versions\\1.2.0 (EBUSY)\n`);
    expect(said).toContain(`  Kept       your data, in ${daily.data}\n`);
    expect(said).toContain(`${root}, which holds files the install did not place`);
    expect(said).not.toMatch(/Reinstall/);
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
