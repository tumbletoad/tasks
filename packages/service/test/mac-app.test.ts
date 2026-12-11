// The daily macOS install's app in ~/Applications and its PATH line, on folders of the test's own:
// the copy keeps the app's links and modes, is this install's own only while it is exactly what it
// put there, follows the version current names when no window runs from it, and goes at the
// uninstall only while it is its own. The PATH line goes into an absent or ordinary ~/.zprofile for
// zsh, once, and the uninstall removes exactly that line.
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  copyState,
  isOwnCopy,
  macAppPath,
  placeCopy,
  refreshCopy,
  removeCopy,
  treeDigest,
  versionApp,
} from "../src/install/mac-app.ts";
import {
  addPathLine,
  hasPathLine,
  PATH_LINE,
  removePathLine,
  zprofilePath,
} from "../src/install/zprofile.ts";
import { writeVersionManifest } from "../src/version/folder.ts";

const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-mac-app-")));
  work.push(dir);
  return dir;
}

/** A version folder with an app shaped as TTasks.app is: a program, a framework's links. */
function versionFolder(dir: string, version: string): string {
  const folder = join(dir, "versions", version);
  const app = versionApp(folder);
  const contents = join(app, "Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(join(contents, "MacOS", "TTasks"), `program ${version}\n`, { mode: 0o755 });
  mkdirSync(join(contents, "Resources", "app"), { recursive: true });
  writeFileSync(
    join(contents, "Resources", "app", "package.json"),
    JSON.stringify({ version, build: `b${version.replaceAll(".", "")}` }),
  );
  const framework = join(contents, "Frameworks", "Lib.framework");
  mkdirSync(join(framework, "Versions", "A"), { recursive: true });
  writeFileSync(join(framework, "Versions", "A", "Lib"), "library\n", { mode: 0o755 });
  symlinkSync("A", join(framework, "Versions", "Current"));
  symlinkSync("Versions/Current/Lib", join(framework, "Lib"));
  writeVersionManifest(folder, {
    version,
    build: `b${version.replaceAll(".", "")}`,
    platform: "darwin-arm64",
    node: "26.0.0",
    sqlite: "3.50.0",
    protocol: { min: 1, max: 1 },
  });
  return folder;
}

function world() {
  const dir = scratch();
  const home = join(dir, "home");
  const state = join(dir, "state");
  mkdirSync(home);
  mkdirSync(state);
  return { dir, home, state, copy: macAppPath(home) };
}

const never = () => false;

describe.skipIf(process.platform === "win32")(
  "[A2.macos.app-copy] the daily install's app in ~/Applications",
  () => {
    test("a copy keeps the app's links and modes, and is the install's own while it is unchanged", () => {
      const w = world();
      const v1 = versionFolder(w.dir, "1.0.0");
      expect(refreshCopy(w.copy, v1, w.state, never)).toEqual({ state: "placed", app: w.copy });
      const lib = join(w.copy, "Contents", "Frameworks", "Lib.framework");
      expect(readlinkSync(join(lib, "Lib"))).toBe("Versions/Current/Lib");
      expect(lstatSync(join(lib, "Versions", "Current")).isSymbolicLink()).toBe(true);
      expect(statSync(join(w.copy, "Contents", "MacOS", "TTasks")).mode & 0o111).not.toBe(0);
      expect(treeDigest(w.copy)).toBe(treeDigest(versionApp(v1)));
      expect(isOwnCopy(w.state, w.copy)).toBe(true);
      expect(copyState(w.copy, v1, w.state)).toBe("current");
      // ~/Applications did not exist: the install made it, private.
      expect(statSync(join(w.home, "Applications")).mode & 0o777).toBe(0o700);

      writeFileSync(join(w.copy, "Contents", "MacOS", "TTasks"), "changed\n");
      expect(isOwnCopy(w.state, w.copy)).toBe(false);
    });

    test("it follows current: an own copy of another version is replaced unless a window runs from it", () => {
      const w = world();
      const v1 = versionFolder(w.dir, "1.0.0");
      const v2 = versionFolder(w.dir, "2.0.0");
      placeCopy(versionApp(v1), w.copy, w.state);
      expect(copyState(w.copy, v2, w.state)).toBe("stale");
      // A window of the old copy runs: it takes the request, and nothing is swapped under it.
      expect(refreshCopy(w.copy, v2, w.state, () => true)).toEqual({ state: "stale", app: w.copy });
      expect(readFileSync(join(w.copy, "Contents", "MacOS", "TTasks"), "utf8")).toBe(
        "program 1.0.0\n",
      );
      expect(refreshCopy(w.copy, v2, w.state, never)).toEqual({ state: "placed", app: w.copy });
      expect(readFileSync(join(w.copy, "Contents", "MacOS", "TTasks"), "utf8")).toBe(
        "program 2.0.0\n",
      );
      expect(isOwnCopy(w.state, w.copy)).toBe(true);
      // Nothing is left beside it from the swap.
      expect(existsSync(join(w.home, "Applications"))).toBe(true);
      expect(readdirNames(join(w.home, "Applications"))).toEqual(["TTasks.app"]);
    });

    test("a stale copy that cannot be replaced is not started: the version's own app is", () => {
      const w = world();
      const v1 = versionFolder(w.dir, "1.0.0");
      const v2 = versionFolder(w.dir, "2.0.0");
      placeCopy(versionApp(v1), w.copy, w.state);
      const folder = join(w.home, "Applications");
      chmodSync(folder, 0o500);
      try {
        expect(refreshCopy(w.copy, v2, w.state, never)).toEqual({
          state: "stale",
          app: versionApp(v2),
        });
      } finally {
        chmodSync(folder, 0o700);
      }
      expect(isOwnCopy(w.state, w.copy)).toBe(true);
    });

    test("an app the install did not put there, or that changed, is left as it is and the version's own starts", () => {
      const w = world();
      const v1 = versionFolder(w.dir, "1.0.0");
      const v2 = versionFolder(w.dir, "2.0.0");
      mkdirSync(join(w.copy, "Contents"), { recursive: true });
      writeFileSync(join(w.copy, "Contents", "mine"), "a person's app\n");
      expect(refreshCopy(w.copy, v2, w.state, never)).toEqual({
        state: "foreign",
        app: versionApp(v2),
      });
      expect(readFileSync(join(w.copy, "Contents", "mine"), "utf8")).toBe("a person's app\n");
      expect(removeCopy(w.copy, w.state)).toBe("foreign");
      expect(existsSync(join(w.copy, "Contents", "mine"))).toBe(true);

      // One of the very build the version is, that the install did not put there, is not started.
      const same = world();
      cpSync(versionApp(v2), same.copy, { recursive: true, verbatimSymlinks: true });
      expect(refreshCopy(same.copy, v2, same.state, never)).toEqual({
        state: "foreign",
        app: versionApp(v2),
      });

      // An own copy changed after it was placed is no longer the install's either.
      const other = world();
      placeCopy(versionApp(v1), other.copy, other.state);
      writeFileSync(join(other.copy, "Contents", "extra"), "x");
      expect(refreshCopy(other.copy, v2, other.state, never)?.state).toBe("foreign");
      expect(removeCopy(other.copy, other.state)).toBe("foreign");
      expect(existsSync(other.copy)).toBe(true);
    });

    test("the uninstall removes its own copy, and ~/Applications when it made it and it is empty", () => {
      const w = world();
      const v1 = versionFolder(w.dir, "1.0.0");
      placeCopy(versionApp(v1), w.copy, w.state);
      expect(removeCopy(w.copy, w.state)).toBe("removed");
      expect(existsSync(join(w.home, "Applications"))).toBe(false);
      expect(readdirNames(w.state)).toEqual([]);

      // A folder that was there stays, with what else is in it.
      const kept = world();
      mkdirSync(join(kept.home, "Applications"));
      writeFileSync(join(kept.home, "Applications", "Other.app"), "");
      placeCopy(versionApp(v1), kept.copy, kept.state);
      expect(removeCopy(kept.copy, kept.state)).toBe("removed");
      expect(readdirNames(join(kept.home, "Applications"))).toEqual(["Other.app"]);
      expect(removeCopy(kept.copy, kept.state)).toBe("absent");
    });

    test("a version folder without the app has no copy", () => {
      const w = world();
      const folder = join(w.dir, "versions", "1.0.0");
      mkdirSync(folder, { recursive: true });
      expect(refreshCopy(w.copy, folder, w.state, never)).toBeUndefined();
      expect(existsSync(w.copy)).toBe(false);
    });
  },
);

const readdirNames = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

describe.skipIf(process.platform === "win32")(
  "[A2.macos.path-line] the PATH line in ~/.zprofile",
  () => {
    const bin = "/Users/m/.local/bin";
    const zsh = { SHELL: "/bin/zsh", PATH: "/usr/bin:/bin" };

    test("for zsh, once, into an absent or ordinary ~/.zprofile, and only when the command is not on the PATH", () => {
      const home = scratch();
      expect(addPathLine(home, bin, { ...zsh, PATH: `/usr/bin:${bin}` })).toBe("on_path");
      expect(existsSync(zprofilePath(home))).toBe(false);
      expect(addPathLine(home, bin, { ...zsh, SHELL: "/bin/bash" })).toBe("not_added");
      // Made by the install under its private umask, it is still a profile like the person's own.
      const umask = process.umask(0o077);
      try {
        expect(addPathLine(home, bin, zsh)).toBe("added");
      } finally {
        process.umask(umask);
      }
      expect(readFileSync(zprofilePath(home), "utf8")).toBe(`${PATH_LINE}\n`);
      expect(statSync(zprofilePath(home)).mode & 0o777).toBe(0o644);
      expect(addPathLine(home, bin, zsh)).toBe("present");
      expect(readFileSync(zprofilePath(home), "utf8")).toBe(`${PATH_LINE}\n`);

      const own = scratch();
      writeFileSync(zprofilePath(own), "eval mine", { mode: 0o600 });
      expect(addPathLine(own, bin, zsh)).toBe("added");
      expect(readFileSync(zprofilePath(own), "utf8")).toBe(`eval mine\n${PATH_LINE}\n`);
      expect(statSync(zprofilePath(own)).mode & 0o777).toBe(0o600);
    });

    test("a ~/.zprofile that is a link is someone's own setup: no edit", () => {
      const home = scratch();
      writeFileSync(join(home, "dotfiles-zprofile"), "eval mine\n");
      symlinkSync(join(home, "dotfiles-zprofile"), zprofilePath(home));
      expect(addPathLine(home, bin, zsh)).toBe("not_added");
      expect(readFileSync(join(home, "dotfiles-zprofile"), "utf8")).toBe("eval mine\n");
      expect(hasPathLine(home)).toBe(false);
    });

    test("the uninstall removes exactly that line, and keeps the rest and the file's mode", () => {
      const home = scratch();
      writeFileSync(zprofilePath(home), `eval mine\n${PATH_LINE}\nexport EDITOR=vi\n`);
      chmodSync(zprofilePath(home), 0o640);
      expect(hasPathLine(home)).toBe(true);
      expect(removePathLine(home)).toBe(true);
      expect(readFileSync(zprofilePath(home), "utf8")).toBe("eval mine\nexport EDITOR=vi\n");
      expect(statSync(zprofilePath(home)).mode & 0o777).toBe(0o640);
      expect(removePathLine(home)).toBe(false);
    });

    test("a ~/.zprofile that held only the line stays, empty", () => {
      const home = scratch();
      expect(addPathLine(home, bin, zsh)).toBe("added");
      expect(removePathLine(home)).toBe(true);
      expect(readFileSync(zprofilePath(home), "utf8")).toBe("");
    });
  },
);
