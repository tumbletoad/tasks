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
  daily: true,
  onPath: false,
  window: true,
  service: { ok: true, installed: { starts: "sign_in", runs: true, note: "" } },
};

const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");

describe("[A2.3.12.4.install.message] the end of an install says what was done and what to do next", () => {
  test("the result first, then how to open it, then when it starts, with each undo named", () => {
    const said = lines(installedMessage(daily, PLAIN_STYLE));
    expect(said[0]).toBe(`TTasks 1.2.0 is installed in ${daily.root}.`);
    expect(said[1]).toMatch(/^ {2}Open it +from the Start menu, or: ttasks open$/);
    expect(said.join("\n")).toMatch(
      /Starts +when you sign in, and it runs now\. .*ttasks service uninstall/,
    );
    expect(said.join("\n")).toMatch(/Remove +ttasks uninstall, which keeps your data and backups/);
    // The command works in a new window; this one has it by its full path.
    expect(said.join("\n")).toContain(daily.command);
    expect(said.join("\n")).not.toMatch(/This will|install ID/);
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

  test("colour adds no words: the coloured message without its codes is the plain one", () => {
    for (const facts of [daily, { ...daily, platform: "linux" as const, onPath: true }]) {
      const colored = installedMessage(facts, terminalStyle(true, {}));
      expect(colored).toMatch(ANSI);
      expect(colored.replace(ANSI, "")).toBe(installedMessage(facts, PLAIN_STYLE));
    }
  });
});
