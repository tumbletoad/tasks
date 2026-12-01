import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  desktopEntryPath,
  escapeExecArgument,
  isOwnDesktopEntry,
  placeDesktopEntry,
  removeDesktopEntry,
  renderDesktopEntry,
} from "./desktop.ts";

const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** `<home>/.local/share/ttasks`, the daily root, in a folder of the test's own. */
function dailyRoot(): string {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-entry-")));
  work.push(home);
  const root = join(home, ".local", "share", "ttasks");
  mkdirSync(root, { recursive: true });
  return root;
}

describe("[A2.install.desktop-entry] the daily Linux install's launcher entry", () => {
  test("it runs the stable command's open, names the window's class and the icon through current", () => {
    const text = renderDesktopEntry({
      command: "/home/a b/.local/bin/ttasks",
      icon: "/home/a b/.local/share/ttasks/current/app/resources/app/icon.svg",
    });
    expect(text).toContain('Exec="/home/a b/.local/bin/ttasks" open\n');
    expect(text).toContain("TryExec=/home/a b/.local/bin/ttasks\n");
    expect(text).toContain("StartupWMClass=com.tumbletoad.ttasks\n");
    expect(text).toContain(
      "Icon=/home/a b/.local/share/ttasks/current/app/resources/app/icon.svg\n",
    );
    expect(text.startsWith("[Desktop Entry]\nType=Application\nName=TTasks\n")).toBe(true);
  });

  test("a path with the characters the specification reserves is quoted and escaped", () => {
    // Exec: the general escape of \ first, then the argument's quoting of ", `, $ and \, and %%.
    expect(escapeExecArgument('/home/x"$`\\%/ttasks')).toBe(
      '"/home/x\\\\"\\\\$\\\\`\\\\\\\\%%/ttasks"',
    );
  });

  test("placed beside the program, its own text is removed and an edited one stays", () => {
    const root = dailyRoot();
    const command = join(root, "..", "..", "bin", "ttasks");
    const created = placeDesktopEntry(root, command);
    const path = desktopEntryPath(root);
    expect(path).toBe(join(root, "..", "applications", "com.tumbletoad.ttasks.desktop"));
    expect(created).toEqual([join(root, "..", "applications"), path]);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o644);
    expect(isOwnDesktopEntry(root, command)).toBe(true);
    // Placed again (an install over it): nothing new is created.
    expect(placeDesktopEntry(root, command)).toEqual([]);
    expect(removeDesktopEntry(root, command)).toBe(true);
    placeDesktopEntry(root, command);
    writeFileSync(path, `${readFileSync(path, "utf8")}NoDisplay=true\n`);
    expect(removeDesktopEntry(root, command)).toBe(false);
    expect(readFileSync(path, "utf8")).toContain("NoDisplay=true");
  });
});
