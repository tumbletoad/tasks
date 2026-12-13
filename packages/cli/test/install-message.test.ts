// The end of a first install, as a person reads it: the result, how to open it, whether it starts by
// itself, and how to undo each; the same words with colour and without.
import { describe, expect, test } from "vitest";
import { PLAIN_STYLE, terminalStyle } from "@ttasks/brand/terminal";
import { installedMessage, type InstalledFacts } from "../src/install.ts";

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");

const daily: InstalledFacts = {
  platform: "win32",
  version: "1.2.0",
  build: "0123456789ab",
  root: "C:\\Users\\p\\.local\\share\\ttasks",
  command: "C:\\Users\\p\\.local\\bin\\ttasks.exe",
  data: "C:\\Users\\p\\.ttasks",
  backups: "C:\\Users\\p\\.ttasks-backups",
  home: undefined,
  daily: true,
  onPath: false,
  window: true,
  service: { ok: true, installed: { starts: "sign_in", runs: true, note: "" } },
};

const APP = "/Users/p/Applications/TTasks.app";

const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");

describe("[A2.3.12.4.install.message] the end of an install says what was done and what to do next", () => {
  test("the result first, then how to open it, then when it starts, with each undo named", () => {
    const said = lines(installedMessage(daily, PLAIN_STYLE));
    expect(said[0]).toBe(`TTasks 1.2.0 is installed in ${daily.root}.`);
    expect(said[1]).toMatch(/^ {2}Open it +from the Start menu, or: ttasks open$/);
    expect(said.join("\n")).toMatch(
      /Starts +when you sign in, and it runs now\.\n {13}To turn that off: ttasks service uninstall/,
    );
    expect(said.join("\n")).toMatch(/Remove +ttasks uninstall, which keeps your data and backups/);
    // The command works in a new window; this one has it by its full path.
    expect(said.join("\n")).toContain(daily.command);
    expect(said.join("\n")).not.toMatch(/This will|install ID/);
  });

  test("over a service that still runs an older version, the Starts row does not say it runs: the lines after it say what runs", () => {
    const said = installedMessage({ ...daily, olderRuns: true }, PLAIN_STYLE);
    expect(said).toMatch(/Starts +when you sign in\.\n/);
    expect(said).not.toContain("runs now");
    const off = installedMessage(
      {
        ...daily,
        olderRuns: true,
        service: { ok: true, installed: { starts: "turned_off", runs: true, note: "" } },
      },
      PLAIN_STYLE,
    );
    expect(off).toContain("turned off in Startup apps (Task Manager).");
    expect(off).not.toContain("runs now");
  });

  test("a service that could not be set up is said, with why and the command to run once that is fixed", () => {
    const said = installedMessage(
      {
        ...daily,
        service: { ok: false, said: "ttasks service install does not run as administrator.\n" },
      },
      PLAIN_STYLE,
    );
    expect(said).toMatch(/Starts +not by itself yet/);
    expect(said).toContain("does not run as administrator");
    expect(said).toContain("Once that is fixed: ttasks service install");
    const off = installedMessage(
      {
        ...daily,
        service: { ok: true, installed: { starts: "turned_off", runs: true, note: "" } },
      },
      PLAIN_STYLE,
    );
    expect(off).toContain("turned off in Startup apps (Task Manager)");
  });

  test("a separate install names its own command and only offers the service", () => {
    const said = installedMessage({ ...daily, daily: false, service: undefined }, PLAIN_STYLE);
    expect(said).toContain(`${daily.command} open`);
    expect(said).toContain(`To have it start: ${daily.command} service install`);
    expect(said).not.toContain("Start menu");
  });

  test("macOS: open it from Spotlight or Launchpad; the command by its name where the PATH line went, else by its full path", () => {
    const mac: InstalledFacts = {
      ...daily,
      platform: "darwin",
      root: "/Users/p/.local/share/ttasks",
      command: "/Users/p/.local/bin/ttasks",
      data: "/Users/p/.ttasks",
      backups: "/Users/p/.ttasks-backups",
      mac: { app: APP, copy: "placed", pathLine: "added" },
    };
    const added = installedMessage(mac, PLAIN_STYLE);
    expect(added).toMatch(/Open it +from Spotlight or Launchpad, or: ttasks open\n/);
    expect(added).toMatch(
      /Command +ttasks, in a new terminal window\. In this one: \/Users\/p\/\.local\/bin\/ttasks\n/,
    );
    // Another shell, or a ~/.zprofile that is a link: no edit, so the command goes by its path.
    const other = installedMessage(
      { ...mac, mac: { app: APP, copy: "placed", pathLine: "not_added" } },
      PLAIN_STYLE,
    );
    expect(other).toMatch(/Command +\/Users\/p\/\.local\/bin\/ttasks\n/);
    expect(other).toContain("/Users/p/.local/bin/ttasks uninstall");
    // An app at that path that is not the install's is left, and said so.
    const foreign = installedMessage(
      { ...mac, mac: { app: APP, copy: "foreign", pathLine: "added" } },
      PLAIN_STYLE,
    );
    expect(foreign).toMatch(/Open it +ttasks open\n/);
    expect(foreign).toContain(
      "/Users/p/Applications/TTasks.app is not this install's own, so it was left as it is.",
    );
  });

  test("colour adds no words: the coloured message without its codes is the plain one", () => {
    for (const facts of [daily, { ...daily, platform: "linux" as const, onPath: true }]) {
      const colored = installedMessage(facts, terminalStyle(true, {}));
      expect(colored).toMatch(ANSI);
      expect(colored.replace(ANSI, "")).toBe(
        installedMessage(facts, terminalStyle(true, { NO_COLOR: "1" })),
      );
    }
  });

  test("at a terminal every line fits 80 columns, each row's lines under its column; in a pipe the lines stay whole", () => {
    const mac: InstalledFacts = {
      ...daily,
      platform: "darwin",
      root: "/Users/p/.local/share/ttasks",
      command: "/Users/p/.local/bin/ttasks",
      data: "/Users/p/.ttasks",
      backups: "/Users/p/.ttasks-backups",
      mac: { app: APP, copy: "placed", pathLine: "not_added" },
      build: "0123456789ab0123",
    };
    const said = installedMessage(mac, terminalStyle(true, {})).replace(ANSI, "").split("\n");
    expect(said.filter((line) => line.length > 80)).toEqual([]);
    // The command to turn it off has a line of its own, so it is not cut.
    expect(said).toContain(
      "             To turn that off: /Users/p/.local/bin/ttasks service uninstall",
    );
  });

  test("the home shows as ~ in every path, as the page shows it", () => {
    const said = installedMessage(
      {
        ...daily,
        platform: "darwin",
        root: "/Users/p/.local/share/ttasks",
        command: "/Users/p/.local/bin/ttasks",
        data: "/Users/p/.ttasks",
        backups: "/Users/p/.ttasks-backups",
        home: "/Users/p",
        mac: { app: APP, copy: "placed", pathLine: "added" },
      },
      PLAIN_STYLE,
    );
    expect(said).not.toContain("/Users/p");
    expect(said).toContain("TTasks 1.2.0 is installed in ~/.local/share/ttasks.");
    expect(said).toContain("In this one: ~/.local/bin/ttasks\n");
    expect(said).toMatch(/Data +~\/\.ttasks, and backups in ~\/\.ttasks-backups\n/);
  });
});
