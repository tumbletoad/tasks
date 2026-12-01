// The daily install's stable command and its uninstall, on a fixture of an install in a home of
// the test's own: what the install placed goes, and the person's data, backups and files stay.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { PRODUCT_ID } from "@ttasks/brand";
import { desktopEntryPath, placeDesktopEntry } from "../install/desktop.ts";
import { resolveLayout, type Layout } from "../hub/paths.ts";
import { commandFolder } from "./folder.ts";
import { recordedPath, stablePlan, writeCurrent, currentFor } from "./switch.ts";
import { applyUninstall, planUninstall } from "./uninstall.ts";

const platform = process.platform;
const windows = platform === "win32";
const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The daily layout of a home of the test's own: `<home>/.local/share/ttasks` and the rest. */
function dailyLayout(): Layout {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-uninstall-")));
  work.push(home);
  return resolveLayout({ platform, env: {}, accountHome: home, uid: undefined });
}

/** An install as the installer leaves it, with its install.json. */
function installed(layout: Layout): string[] {
  const { root } = layout;
  const version = "1.0.0";
  mkdirSync(join(root, "versions", version, "bin"), { recursive: true });
  writeFileSync(join(root, "versions", version, "manifest.json"), "{}\n");
  writeCurrent(root, currentFor(version, platform), platform);
  const bin = commandFolder(root);
  mkdirSync(bin, { recursive: true });
  const created = [".", "versions", `versions/${version}`, "current", recordedPath(root, bin)];
  for (const step of stablePlan(root, join(root, "versions", version), platform)) {
    if (step.link !== undefined) symlinkSync(step.link, step.path);
    else writeFileSync(step.path, "launcher");
    created.push(recordedPath(root, step.path));
  }
  if (platform === "linux") created.push(...placeDesktopEntry(root, join(bin, PRODUCT_ID)));
  mkdirSync(layout.state, { recursive: true });
  writeFileSync(
    join(layout.state, "install.json"),
    `${JSON.stringify({ format: 1, method: "script", root, created, versions: [version] })}\n`,
  );
  return created;
}

describe("[A2.install.daily-uninstall] the daily install's command and its uninstall", () => {
  test("the stable command goes to ~/.local/bin, recorded by its absolute path", () => {
    const layout = dailyLayout();
    expect(commandFolder(layout.root)).toBe(layout.bin);
    const [step] = stablePlan(layout.root, join(layout.root, "versions", "1.0.0"), "linux");
    expect(step?.link).toBe(`../share/${PRODUCT_ID}/current/bin/${PRODUCT_ID}`);
    expect(recordedPath(layout.root, join(layout.bin, PRODUCT_ID))).toBe(
      join(layout.bin, PRODUCT_ID),
    );
    expect(recordedPath(layout.root, join(layout.root, "current"))).toBe("current");
    expect(recordedPath(layout.root, layout.root)).toBe(".");
  });

  test("it names what it removes, removes it, and leaves data, backups and files it did not place", () => {
    const layout = dailyLayout();
    installed(layout);
    // The person's: a space, a backup, a file in the root and another tool's command.
    mkdirSync(join(layout.spaces, "mine"), { recursive: true });
    writeFileSync(join(layout.spaces, "mine", "space.db"), "tasks");
    mkdirSync(layout.backups, { recursive: true });
    writeFileSync(join(layout.backups, "backup.db"), "backup");
    writeFileSync(join(layout.root, "notes.txt"), "mine");
    writeFileSync(join(layout.bin, "other-tool"), "theirs");

    const plan = planUninstall(layout, platform);
    const named = plan.removals.map((r) => r.path);
    expect(new Set(named).size, "each path is named once").toBe(named.length);
    expect(named).toContain(join(layout.root, "versions", "1.0.0"));
    expect(named).toContain(join(layout.root, "current"));
    expect(named).toContain(join(layout.bin, windows ? `${PRODUCT_ID}.exe` : PRODUCT_ID));
    expect(named).toContain(join(layout.state, "install.json"));
    if (platform === "linux") expect(named).toContain(desktopEntryPath(layout.root));
    expect(named.some((path) => path.startsWith(layout.spaces))).toBe(false);
    expect(named.some((path) => path.startsWith(layout.backups))).toBe(false);
    expect(plan.kept).toEqual([layout.data, layout.backups]);

    const done = applyUninstall(plan);
    expect(done.failed).toEqual([]);
    expect(existsSync(join(layout.root, "versions"))).toBe(false);
    expect(existsSync(join(layout.root, "current"))).toBe(false);
    expect(existsSync(join(layout.bin, PRODUCT_ID))).toBe(false);
    expect(existsSync(join(layout.state, "install.json"))).toBe(false);
    if (platform === "linux") expect(existsSync(desktopEntryPath(layout.root))).toBe(false);
    // What the install did not place stays, and so do the folders that hold it.
    expect(readFileSync(join(layout.root, "notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(layout.bin, "other-tool"), "utf8")).toBe("theirs");
    expect(readFileSync(join(layout.spaces, "mine", "space.db"), "utf8")).toBe("tasks");
    expect(readFileSync(join(layout.backups, "backup.db"), "utf8")).toBe("backup");
    expect(done.kept).toEqual(expect.arrayContaining([layout.root, layout.bin]));
  });

  test("an empty root and command folder the install made go too; no install, nothing to plan", () => {
    const layout = dailyLayout();
    installed(layout);
    const done = applyUninstall(planUninstall(layout, platform));
    expect(done.failed).toEqual([]);
    expect(existsSync(layout.root)).toBe(false);
    expect(existsSync(layout.bin)).toBe(false);
    expect(() => planUninstall(layout, platform)).toThrow(/nothing to uninstall/);
  });
});
