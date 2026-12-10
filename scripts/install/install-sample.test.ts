// The install's samples: with --sample (-Sample) a test build's install makes the test sample
// "Sample" in <data>/spaces/sample and the demo "Maren" in <data>/spaces/maren, each complete or not
// at all, beside the spaces that are there and touching none of them; a later install with the
// option keeps the folders that are there; without the option there are none. A release's script refuses the option before it changes anything. Every install
// goes into a root below this file's own temporary folder.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe as suite, expect, test } from "vitest";
import { renderTestInstaller } from "./render.ts";
import { HAS_INSTALLER, KIND, listing, snapshot } from "./test/kit.ts";
import {
  expectInstalled,
  homes,
  install,
  output,
  release,
  SLOW,
  useInstallFolder,
} from "./test/install-file.ts";

/** The installers: install.sh on Linux and macOS, install.ps1 on Windows. */
const describe = suite.runIf(HAS_INSTALLER);

useInstallFolder("sample");

describe("[A2.3.12.4.install.sample] the install's sample space, on request only", () => {
  test(
    "made only when asked, beside a space that is there, and kept as it is by a later install",
    () => {
      const root = join(homes, "sample");
      const spaces = join(root, "spaces");
      const sample = join(spaces, "sample");
      const demo = join(spaces, "maren");
      expectInstalled(root, install({ root }));
      expect([existsSync(sample), existsSync(demo)], "made without --sample").toEqual([
        false,
        false,
      ]);

      // A space of the person's own, which the sample leaves as it is.
      const own = join(spaces, "work");
      mkdirSync(own, { recursive: true });
      writeFileSync(join(own, "space.json"), "{}\n");
      const theirs = snapshot(own);

      const made = install({ root, sample: true });
      expectInstalled(root, made);
      expect(made.stdout, output(made)).toContain("Found on this computer");
      const name = (folder: string) =>
        (JSON.parse(readFileSync(join(folder, "space.json"), "utf8")) as { name: string }).name;
      expect(name(sample)).toBe("Sample");
      expect(name(demo)).toBe("Maren");
      expect(readdirSync(spaces).sort()).toEqual(["maren", "sample", "work"]);
      expect(snapshot(own)).toEqual(theirs);

      const before = [snapshot(sample), snapshot(demo)];
      const again = install({ root, sample: true });
      expectInstalled(root, again);
      expect(again.stdout, output(again)).toMatch(/is there already, so it stays as it is/);
      expect([snapshot(sample), snapshot(demo)]).toEqual(before);
    },
    SLOW,
  );

  test("a release's script refuses the option before it changes anything", () => {
    const script = join(homes, `install-release.${KIND}`);
    writeFileSync(script, renderTestInstaller(KIND, "0.1.0", release.publicKey));
    const root = join(homes, "release");
    const before = listing(homes);
    const ran = install({ root, installer: script, sample: true });
    expect(ran.status, output(ran)).not.toBe(0);
    expect(ran.stderr).toMatch(/This is a release, which makes no sample space/);
    expect(listing(homes)).toEqual(before);
  });
});
